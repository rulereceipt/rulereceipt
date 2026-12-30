import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * While checkout is not live (`TEAM_PLAN.live === false`), the licence-gated
 * team entry points must be a soft, honest wall — a "coming soon" line and a
 * contact address — never a dead end, a stack trace, a licence error, or a
 * network call. Payments are not open, so nobody can hold a key; a command
 * that tried to activate or push would only fail in a confusing way.
 *
 * `team preview` is deliberately NOT gated: it is a free, fully local feature
 * (merge export files into one HTML report) and still works, so it is proven
 * elsewhere, not here.
 *
 * Rule 7 (tests must be able to fail): verified red by hand before committing.
 * With the flag flipped to live and the build redone, `team status` prints
 * "No active Team licence ..." and `activate <key>` prints a licence-verify
 * result instead of the coming-soon line, so every `toContain` below fails.
 * These run the built binary as a real subprocess, with an isolated HOME so a
 * real local licence on the dev machine can never change the outcome.
 */

const CLI = resolve(__dirname, "..", "dist", "cli.js");

let home: string;
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), "rr-team-soon-"));
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

function run(args: string[]): { out: string; code: number } {
  try {
    const out = execFileSync("node", [CLI, ...args], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, HOME: home, USERPROFILE: home },
    });
    return { out, code: 0 };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; status?: number };
    return { out: `${e.stdout ?? ""}${e.stderr ?? ""}`, code: e.status ?? -1 };
  }
}

// A real, not-secret-shaped placeholder key (built from pieces so no literal
// ever looks like a credential to a scanner).
const FAKE_KEY = ["not", "a", "real", "key"].join("-");

describe("team commands show 'coming soon' and exit 0 while checkout is not live", () => {
  const cases: Array<{ name: string; args: string[] }> = [
    { name: "team status", args: ["team", "status"] },
    { name: "team login <key>", args: ["team", "login", FAKE_KEY] },
    { name: "team push", args: ["team", "push"] },
    { name: "team push --dry-run", args: ["team", "push", "--dry-run"] },
    { name: "team pull <pack>", args: ["team", "pull", "starter"] },
    { name: "activate <key>", args: ["activate", FAKE_KEY] },
  ];

  for (const c of cases) {
    it(`\`${c.name}\` prints the coming-soon line, exits 0, no stack trace`, () => {
      const { out, code } = run(c.args);
      expect(out, `expected coming-soon for ${c.name}; got:\n${out}`).toContain("Team plan coming soon");
      expect(out).toContain("hello@rulereceipt.dev");
      expect(code, `${c.name} must exit 0; got ${code}`).toBe(0);
      // Structural stack-trace guard (a Node "    at <frame>" line), so reworded
      // copy cannot silently disable it.
      expect(out).not.toMatch(/^\s+at\s+/m);
    });
  }

  it("`team push` short-circuits before building any payload (no JSON, no send)", () => {
    const { out, code } = run(["team", "push", "--dry-run"]);
    expect(code).toBe(0);
    // The real push path prints a JSON payload object; the gate runs first,
    // so no "{" and no endpoint ever appears.
    expect(out).not.toContain("{");
    expect(out.toLowerCase()).not.toContain("payload");
  });
});

/**
 * `team preview` is NOT gated — it is a free, local feature and must keep
 * working — but while checkout is not live it carries the same one-line
 * "coming soon" pointer so a reader always sees where Team is. It still merges
 * the export files into an HTML report and exits 0.
 *
 * Rule 7: verified red by hand — remove the coming-soon line from the preview
 * action and the `toContain` below fails while the "wrote ...html" assertion
 * still passes, proving the two checks are independent.
 */
describe("team preview still works and shows the coming-soon pointer", () => {
  it("merges an export to HTML, prints the coming-soon line, exits 0", () => {
    const dir = mkdtempSync(join(tmpdir(), "rr-team-preview-"));
    const exp = {
      tool: "rulereceipt",
      kind: "export",
      schema: 1,
      version: "0.1.123",
      dev: "alice",
      project: "demo",
      date: "2026-12-30",
      summary: { total: 2, pass: 1, fail: 1, unclear: 0 },
      rules: [
        { title: "No push to main", source: "CLAUDE.md", status: "broken", evidence: "git push origin main" },
        { title: "Run the tests", source: "CLAUDE.md", status: "followed", evidence: "npm test" },
      ],
    };
    writeFileSync(join(dir, "alice.json"), JSON.stringify(exp));
    try {
      const { out, code } = run(["team", "preview", dir]);
      expect(code).toBe(0);
      expect(out).toContain("Team plan coming soon, hello@rulereceipt.dev");
      // Proof it still did the real work: it wrote the HTML report.
      expect(out).toMatch(/wrote .*team-report\.html/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
