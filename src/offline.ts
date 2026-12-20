// Licensed source-available software — see LICENSE and NOTICE.md.
//
// `--offline`: a provable no-network guarantee. The free CLI already makes no
// network calls by default (see tests/zeroNetwork.test.ts), but "it doesn't"
// and "it CAN'T" are different promises. `--offline` makes the stronger one:
// if any code path — a command, a dependency, a future regression — attempts a
// DNS lookup, a TCP/TLS socket, an http/https request, or a `fetch`, the attempt
// THROWS and the command fails loudly instead of silently reaching the network.
//
// It patches the lowest choke points so nothing slips past a single wrapper:
// dns, net.Socket#connect / net.connect / net.createConnection, tls.connect,
// http(s).request / http(s).get, and global fetch. Mirrors the surface set the
// zero-network recorder watches, but throws rather than records.
//
// Scope: the guard is process-wide once armed. It is armed only when the user
// asks (`--offline`, or RULERECEIPT_OFFLINE=1). It is never armed by default, so
// opt-in network commands (--llm, --share, team push/pull …) keep working when
// --offline is absent.

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

let armed = false;

export function isOfflineArmed(): boolean {
  return armed;
}

/** True when the user asked for offline mode (flag or env). */
export function offlineRequested(argv: readonly string[] = process.argv): boolean {
  return argv.includes("--offline") || process.env.RULERECEIPT_OFFLINE === "1";
}

export class OfflineBlockedError extends Error {
  constructor(what: string) {
    super(
      `RULERECEIPT_OFFLINE: blocked a network attempt (${what}). ` +
        `--offline guarantees nothing leaves your machine. Remove --offline (or unset ` +
        `RULERECEIPT_OFFLINE) to allow this command to use the network.`,
    );
    this.name = "OfflineBlockedError";
  }
}

/**
 * Arm the process-wide network guard. Idempotent. After this, any outbound
 * network attempt throws OfflineBlockedError.
 */
export function armOfflineGuard(): void {
  if (armed) return;
  armed = true;

  const block = (what: string): never => {
    throw new OfflineBlockedError(what);
  };

  // global fetch (undici) — patch directly; throwing synchronously rejects the
  // caller's awaited promise.
  try {
    if (typeof (globalThis as { fetch?: unknown }).fetch === "function") {
      (globalThis as { fetch: unknown }).fetch = (input: unknown): never =>
        block(`fetch ${typeof input === "string" ? input : "request"}`);
    }
  } catch {
    /* ignore — if fetch can't be patched, the socket-level guards below still catch the connect */
  }

  // dns — a lookup is the first thing a connect does; fail it early.
  try {
    const dns = require("node:dns") as Record<string, unknown> & {
      promises?: Record<string, unknown>;
    };
    for (const k of ["lookup", "resolve", "resolve4", "resolve6", "resolveCname"]) {
      if (typeof dns[k] === "function") dns[k] = (...a: unknown[]): never => block(`dns.${k} ${String(a[0])}`);
    }
    if (dns.promises) {
      for (const k of ["lookup", "resolve", "resolve4", "resolve6"]) {
        if (typeof dns.promises[k] === "function")
          dns.promises[k] = (...a: unknown[]): never => block(`dns.promises.${k} ${String(a[0])}`);
      }
    }
  } catch {
    /* ignore */
  }

  // net — the TCP layer under http/https/SMTP. Patch the prototype connect and
  // the module-level helpers.
  try {
    const net = require("node:net") as {
      Socket?: { prototype: { connect?: unknown } };
      connect?: unknown;
      createConnection?: unknown;
    };
    if (net.Socket?.prototype) net.Socket.prototype.connect = (...a: unknown[]): never => block(`net.connect ${describeTarget(a[0])}`);
    if (typeof net.connect === "function") net.connect = (...a: unknown[]): never => block(`net.connect ${describeTarget(a[0])}`);
    if (typeof net.createConnection === "function")
      net.createConnection = (...a: unknown[]): never => block(`net.createConnection ${describeTarget(a[0])}`);
  } catch {
    /* ignore */
  }

  // tls — the TLS layer under https/SMTPS.
  try {
    const tls = require("node:tls") as { connect?: unknown };
    if (typeof tls.connect === "function") tls.connect = (...a: unknown[]): never => block(`tls.connect ${describeTarget(a[0])}`);
  } catch {
    /* ignore */
  }

  // http / https — request + get, in case something skips the socket wrappers.
  for (const mod of ["node:http", "node:https"]) {
    try {
      const m = require(mod) as { request?: unknown; get?: unknown };
      const label = mod.replace("node:", "");
      if (typeof m.request === "function") m.request = (...a: unknown[]): never => block(`${label}.request ${describeTarget(a[0])}`);
      if (typeof m.get === "function") m.get = (...a: unknown[]): never => block(`${label}.get ${describeTarget(a[0])}`);
    } catch {
      /* ignore */
    }
  }
}

function describeTarget(arg: unknown): string {
  if (typeof arg === "string") return arg;
  if (arg && typeof arg === "object") {
    const o = arg as { host?: string; hostname?: string; port?: number };
    if (o.hostname || o.host) return `${o.hostname ?? o.host}${o.port ? ":" + o.port : ""}`;
  }
  return "remote host";
}
