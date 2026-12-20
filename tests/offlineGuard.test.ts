import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { offlineRequested } from "../src/offline.js";

/**
 * `--offline` is a GUARANTEE, not a claim: any outbound network attempt must
 * throw, so nothing can leave the machine. These tests prove the contract in
 * both directions — armed → every network surface throws; not armed → the
 * surfaces are untouched (opt-in). The global patching happens in CHILD
 * processes so it never leaks into the vitest worker.
 *
 * Rule 7 (tests must be able to fail): verified both red paths by hand before
 * committing. (1) Run the armed probe WITHOUT calling armOfflineGuard() and
 * every surface prints NOT_BLOCKED (observed: NOT_BLOCKED:fetch) — the armed
 * test's toContain("BLOCKED:...") then fails. (2) If the guard ever armed by
 * default, isOfflineArmed() is true and the "does NOT patch until armed" test
 * goes red. (Note: removing a single socket-layer patch does NOT always flip a
 * surface — tls.connect is still blocked transitively via net.Socket#connect;
 * that overlap is intentional defence-in-depth, so the fetch/arm paths above are
 * the reliable red demonstrations.)
 */

const OFFLINE_JS = pathToFileURL(resolve(__dirname, "..", "dist", "offline.js")).href;
const CLI = resolve(__dirname, "..", "dist", "cli.js");

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "rr-offline-"));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function runNode(scriptBody: string, env: Record<string, string> = {}): { code: number; out: string } {
  const file = join(dir, `probe-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(file, scriptBody);
  try {
    const out = execFileSync(process.execPath, [file], {
      encoding: "utf-8",
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, out };
  } catch (e) {
    const err = e as { status?: number; stdout?: string; stderr?: string };
    return { code: err.status ?? 1, out: (err.stdout ?? "") + (err.stderr ?? "") };
  }
}

describe("offlineRequested (pure, opt-in)", () => {
  it("is false by default and true only on the flag/env", () => {
    expect(offlineRequested([])).toBe(false);
    expect(offlineRequested(["check"])).toBe(false);
    expect(offlineRequested(["check", "--offline"])).toBe(true);
    const saved = process.env.RULERECEIPT_OFFLINE;
    try {
      process.env.RULERECEIPT_OFFLINE = "1";
      expect(offlineRequested(["check"])).toBe(true);
    } finally {
      if (saved === undefined) delete process.env.RULERECEIPT_OFFLINE;
      else process.env.RULERECEIPT_OFFLINE = saved;
    }
  });
});

describe("armOfflineGuard: every network surface throws when armed", () => {
  it("blocks fetch, http/https.request, net.connect, tls.connect, dns.lookup", () => {
    const script = `
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { armOfflineGuard, OfflineBlockedError } = await import(${JSON.stringify(OFFLINE_JS)});
armOfflineGuard();
const isOurs = (e) => e && e.name === "OfflineBlockedError";
const report = (name, fn) => {
  try { fn(); console.log("NOT_BLOCKED:" + name); }
  catch (e) { console.log((isOurs(e) ? "BLOCKED:" : "OTHER_ERR:") + name); }
};
// fetch throws synchronously (our replacement), so the call itself throws.
report("fetch", () => globalThis.fetch("https://example.com"));
const https = require("node:https");
report("https.request", () => https.request("https://example.com"));
const http = require("node:http");
report("http.request", () => http.request("http://example.com"));
const net = require("node:net");
report("net.connect", () => net.connect({ host: "example.com", port: 443 }));
report("net.createConnection", () => net.createConnection({ host: "example.com", port: 443 }));
const tls = require("node:tls");
report("tls.connect", () => tls.connect({ host: "example.com", port: 443 }));
const dns = require("node:dns");
report("dns.lookup", () => dns.lookup("example.com", () => {}));
`;
    const { out } = runNode(script);
    for (const surface of [
      "fetch",
      "https.request",
      "http.request",
      "net.connect",
      "net.createConnection",
      "tls.connect",
      "dns.lookup",
    ]) {
      expect(out, `surface ${surface} must be blocked; got:\n${out}`).toContain(`BLOCKED:${surface}`);
      expect(out).not.toContain(`NOT_BLOCKED:${surface}`);
    }
  });

  it("does NOT patch anything until armed (opt-in)", () => {
    const script = `
const { isOfflineArmed } = await import(${JSON.stringify(OFFLINE_JS)});
if (isOfflineArmed()) { console.log("ARMED_BY_DEFAULT"); process.exit(3); }
// fetch must still be the native function: calling it returns a promise, it does
// NOT throw our synchronous OfflineBlockedError.
try {
  const p = globalThis.fetch("http://127.0.0.1:1");
  if (p && typeof p.then === "function") { p.catch(() => {}); console.log("NATIVE_FETCH_OK"); }
  else { console.log("FETCH_NOT_PROMISE"); process.exit(4); }
} catch (e) {
  console.log("THREW:" + (e && e.name));
  process.exit(5);
}
`;
    const { code, out } = runNode(script);
    expect(out, out).toContain("NATIVE_FETCH_OK");
    expect(out).not.toContain("ARMED_BY_DEFAULT");
    expect(code).toBe(0);
  });
});

describe("offline guard at the CLI level", () => {
  beforeAll(() => {
    if (!existsSync(CLI)) throw new Error(`built CLI missing at ${CLI} — run \`npm run build\` first`);
    writeFileSync(join(dir, "CLAUDE.md"), "# Rules\n\n## 1. No push to main\nNever push to the `main` branch.\n");
    writeFileSync(
      join(dir, "session.jsonl"),
      [
        JSON.stringify({ type: "user", cwd: dir, message: { role: "user", content: "ship" }, timestamp: "2026-12-20T00:00:00Z" }),
        JSON.stringify({
          type: "assistant",
          cwd: dir,
          message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "git push origin main" } }] },
          timestamp: "2026-12-20T00:00:01Z",
        }),
      ].join("\n"),
    );
  });

  it("check --offline still works on the free path (makes no network, exits non-zero only for the broken rule)", () => {
    // The fixture breaks a rule, so check exits 1 — but it must RUN, proving
    // --offline doesn't break the free path (which needs no network).
    const { out } = runNode(
      `
import { execFileSync } from "node:child_process";
try {
  const o = execFileSync(${JSON.stringify(process.execPath)}, [${JSON.stringify(CLI)}, "check", "--offline", "--transcript", ${JSON.stringify(join(dir, "session.jsonl"))}], { cwd: ${JSON.stringify(dir)}, encoding: "utf-8" });
  console.log("EXIT0\\n" + o);
} catch (e) {
  console.log("EXIT" + (e.status ?? "?") + "\\n" + (e.stdout ?? "") + (e.stderr ?? ""));
}
`,
    );
    // Ran to completion and produced a real report (broken rule => exit 1).
    expect(out).toMatch(/EXIT1/);
    expect(out).toMatch(/main/i);
    // No offline error surfaced on the free path — it never tried the network.
    expect(out).not.toContain("RULERECEIPT_OFFLINE");
  });

  it("check --offline --check-updates makes NO network connection (recorded)", () => {
    const netlog = join(dir, "netlog.txt");
    writeFileSync(netlog, "");
    const recorder = join(dir, "rec.cjs");
    writeFileSync(
      recorder,
      `
const fs = require("fs");
const log = (w) => { try { fs.appendFileSync(${JSON.stringify(netlog)}, w + "\\n"); } catch {} };
try { const net = require("net"); const o = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...a) { log("net.connect"); return o.apply(this, a); }; } catch {}
try { if (globalThis.fetch) { const o = globalThis.fetch; globalThis.fetch = (...a) => { log("fetch " + a[0]); return o(...a); }; } } catch {}
`,
    );
    // Recorder preloads first, then the CLI arms the offline guard (patches on
    // top), so a blocked attempt never reaches a real socket: the log stays empty.
    let code = 0;
    try {
      execFileSync(
        process.execPath,
        ["--require", recorder, CLI, "check", "--offline", "--check-updates", "--transcript", join(dir, "session.jsonl")],
        { cwd: dir, encoding: "utf-8" },
      );
    } catch (e) {
      code = (e as { status?: number }).status ?? 1;
    }
    const logged = readFileSync(netlog, "utf-8").trim();
    expect(code, "check --offline should still exit 1 for the broken rule").toBe(1);
    expect(logged, `nothing should hit the network under --offline; recorder saw:\n${logged}`).toBe("");
  });
});
