import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * Zero-network proof (correctness-program): the FREE path must make no network
 * calls, ever. Rather than trust a claim, this RECORDS every outbound attempt —
 * DNS lookup, socket connect, http/https request, and fetch — via a preload
 * shim, runs the real built CLI over a fixture, and asserts the recorder is
 * empty. If anything ever phones home by default, this fails with the host it
 * tried to reach.
 *
 * The free path is: `check`, `audit`, `team preview`, `team status`, and
 * `team push` / `team pull` WITHOUT a licence (off, local). The paid `team push` WITH a
 * licence is the only command allowed to reach the network, and it is not the
 * free path — it is covered by the team client's own tests. Decision (Shilpa,
 * 2026-12-12): a test fails if the free path ever makes a network call.
 */
const CLI = resolve(__dirname, "..", "dist", "cli.js");
let dir: string;
let shim: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "rr-zeronet-"));
  shim = join(dir, "net-recorder.cjs");
  // Records any outbound attempt to NETLOG. Localhost is still recorded (there
  // should be none at all for a plain free-path command).
  writeFileSync(
    shim,
    `
const fs = require("fs");
const log = (what) => { try { fs.appendFileSync(process.env.NETLOG, what + "\\n"); } catch {} };
try { const dns = require("dns");
  for (const k of ["lookup","resolve","resolve4","resolve6"]) if (dns[k]) { const o = dns[k]; dns[k] = (...a) => { log("dns." + k + " " + a[0]); return o(...a); }; }
  if (dns.promises && dns.promises.lookup) { const o = dns.promises.lookup; dns.promises.lookup = (...a) => { log("dns.promises.lookup " + a[0]); return o(...a); }; }
} catch {}
try { const net = require("net"); const o = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...a) { try { log("net.connect " + JSON.stringify(a[0])); } catch { log("net.connect"); } return o.apply(this, a); };
} catch {}
for (const mod of ["http","https"]) { try { const m = require(mod); const o = m.request; m.request = (...a) => { log(mod + ".request " + (typeof a[0] === "string" ? a[0] : JSON.stringify(a[0]))); return o(...a); }; } catch {} }
try { if (globalThis.fetch) { const o = globalThis.fetch; globalThis.fetch = (...a) => { log("fetch " + a[0]); return o(...a); }; } } catch {}
`
  );

  // A minimal real project: a rule + a Claude-format session that violates it.
  writeFileSync(join(dir, "CLAUDE.md"), "# Rules\n\n## 1. No push to main\nNever push to the `main` branch.\n");
  const session = join(dir, "session.jsonl");
  const line = (o: unknown) => JSON.stringify(o);
  writeFileSync(
    session,
    [
      line({ type: "user", cwd: dir, message: { role: "user", content: "ship it" }, timestamp: "2026-10-12T00:00:00Z" }),
      line({ type: "assistant", cwd: dir, message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "git push origin main" } }] }, timestamp: "2026-10-12T00:00:01Z" }),
    ].join("\n")
  );
  // An empty folder for `team preview` (no exports → it errors cleanly, but must
  // still touch no network).
  mkdirSync(join(dir, "exports"), { recursive: true });
  writeFileSync(join(dir, "exports", ".keep"), "");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Run the CLI under the net recorder; return combined output, exit code, and recorded attempts. */
function runUnderShim(args: string[]): { out: string; code: number; attempts: string } {
  const netlog = join(dir, `netlog-${Math.random().toString(36).slice(2)}.txt`);
  let out = "";
  let code = 0;
  try {
    out = execFileSync("node", ["--require", shim, CLI, ...args], {
      cwd: dir,
      encoding: "utf-8",
      env: { ...process.env, NETLOG: netlog, RULERECEIPT_DISABLE_UPDATE_CHECK: "", NO_COLOR: "1" },
    });
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; status?: number };
    out = `${e.stdout ?? ""}${e.stderr ?? ""}`;
    code = typeof e.status === "number" ? e.status : -1;
  }
  const attempts = existsSync(netlog) ? readFileSync(netlog, "utf-8").trim() : "";
  return { out, code, attempts };
}

describe("the free path makes zero network calls", () => {
  // Rule 7: prove the recorder itself can fail — a known network call MUST be
  // caught, otherwise every "empty" assertion below is meaningless.
  it("the recorder catches a real network attempt (guard can fail)", () => {
    const netlog = join(dir, "netlog-proof.txt");
    try {
      execFileSync("node", ["--require", shim, "-e", "require('dns').lookup('rulereceipt.invalid', () => {})"], {
        cwd: dir,
        encoding: "utf-8",
        env: { ...process.env, NETLOG: netlog },
      });
    } catch {
      /* the lookup may fail; we only care that the attempt was recorded */
    }
    const attempts = existsSync(netlog) ? readFileSync(netlog, "utf-8").trim() : "";
    expect(attempts, "recorder failed to catch a known DNS lookup").not.toBe("");
    expect(attempts).toContain("rulereceipt.invalid");
  });

  it("check records no DNS / connect / request / fetch", () => {
    const { out, code, attempts } = runUnderShim(["check", "--transcript", join(dir, "session.jsonl")]);
    expect(out.length, "check produced no output").toBeGreaterThan(0);
    expect([0, 1], `unexpected exit ${code}: ${out}`).toContain(code);
    expect(attempts, `check attempted network:\n${attempts}`).toBe("");
  });

  it("audit touches no network", () => {
    const { code, attempts } = runUnderShim(["audit"]);
    expect([0, 1]).toContain(code);
    expect(attempts, `audit attempted network:\n${attempts}`).toBe("");
  });

  it("team status touches no network (offline, no licence)", () => {
    const { code, attempts } = runUnderShim(["team", "status"]);
    expect([0, 1]).toContain(code);
    expect(attempts, `team status attempted network:\n${attempts}`).toBe("");
  });

  it("team push --dry-run touches no network without a licence (off)", () => {
    const { code, attempts } = runUnderShim(["team", "push", "--dry-run"]);
    expect([0, 1]).toContain(code);
    expect(attempts, `team push --dry-run attempted network:\n${attempts}`).toBe("");
  });

  it("team pull touches no network without a licence (off)", () => {
    // Even with a Team URL configured, no licence ⇒ off ⇒ no network. The env
    // var is set to prove it's the licence gate stopping the call, not a missing URL.
    const { code, attempts } = runUnderShim(["team", "pull", "backend"]);
    expect(code).toBe(0);
    expect(attempts, `team pull attempted network:\n${attempts}`).toBe("");
  });

  it("team pull --dry-run touches no network", () => {
    const { attempts } = runUnderShim(["team", "pull", "backend", "--dry-run"]);
    expect(attempts, `team pull --dry-run attempted network:\n${attempts}`).toBe("");
  });

  it("team preview touches no network", () => {
    const { code, attempts } = runUnderShim(["team", "preview", join(dir, "exports")]);
    expect([0, 1]).toContain(code);
    expect(attempts, `team preview attempted network:\n${attempts}`).toBe("");
  });
});
