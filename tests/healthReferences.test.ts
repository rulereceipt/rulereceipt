import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadRules } from "../src/rules.js";
import { findReferenceIssues, runHealth, type HealthFindingKind } from "../src/health.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "rr-refhealth-"));
  mkdirSync(join(dir, ".git"), { recursive: true }); // make it a repo root so the scan stops here
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function write(rel: string, content: string) {
  const p = join(dir, rel);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, content);
}
const kinds = (fs: ReturnType<typeof findReferenceIssues>): HealthFindingKind[] => fs.map((f) => f.kind);

describe("rules-file reference health", () => {
  it("flags a broken @import by its raw token", () => {
    write("CLAUDE.md", "# Rules\n\nSee the shared rules: @shared/MISSING.md\n\n## 1. Keep it clean\nKeep code clean.\n");
    const issues = findReferenceIssues(dir, loadRules(dir));
    const broken = issues.find((f) => f.kind === "broken-import");
    expect(broken).toBeTruthy();
    expect(broken!.subject).toBe("shared/MISSING.md");
  });

  it("does NOT flag an @import that resolves to a real file", () => {
    write("AGENTS.md", "## real\nReal imported rule text goes here.\n");
    write("CLAUDE.md", "# Rules\n\n@AGENTS.md\n");
    expect(kinds(findReferenceIssues(dir, loadRules(dir)))).not.toContain("broken-import");
  });

  it("flags an npm script the rule names that package.json does not define", () => {
    write("package.json", JSON.stringify({ scripts: { test: "vitest" } }));
    write("CLAUDE.md", "## 1. Always run the gate\nBefore every commit run `npm run gates`.\n");
    const issues = findReferenceIssues(dir, loadRules(dir));
    const miss = issues.find((f) => f.kind === "missing-command");
    expect(miss).toBeTruthy();
    expect(miss!.subject).toBe("gates");
  });

  it("does NOT flag an npm script that package.json DOES define", () => {
    write("package.json", JSON.stringify({ scripts: { gates: "bash scripts/gates.sh", test: "vitest" } }));
    write("CLAUDE.md", "## 1. Always run the gate\nBefore every commit run `npm run gates`.\n");
    expect(kinds(findReferenceIssues(dir, loadRules(dir)))).not.toContain("missing-command");
  });

  it("does NOT flag a missing command when there is no package.json to be sure against", () => {
    write("CLAUDE.md", "## 1. gate\nRun `npm run gates`.\n");
    expect(kinds(findReferenceIssues(dir, loadRules(dir)))).not.toContain("missing-command");
  });

  it("flags a dead repo path the rule points at, but NOT one it forbids", () => {
    write("docs/real.md", "real");
    write(
      "CLAUDE.md",
      "## 1. Roadmap\nThe plan lives in `local/ROADMAP.md`.\n\n## 2. Docs\nSee `docs/real.md` for details.\n\n## 3. Secrets\nNever commit `config/secrets.env`.\n"
    );
    const issues = findReferenceIssues(dir, loadRules(dir));
    const dead = issues.filter((f) => f.kind === "dead-path").map((f) => f.subject);
    expect(dead).toContain("local/ROADMAP.md"); // pointed at, missing
    expect(dead).not.toContain("docs/real.md"); // exists
    expect(dead).not.toContain("config/secrets.env"); // forbid context
  });

  it("does not flag a glob/path-scope or a URL as a dead path", () => {
    write("CLAUDE.md", "## 1. Scope\nThis applies to `packages/**/*.ts`. See `https://example.com/docs.md`.\n");
    expect(kinds(findReferenceIssues(dir, loadRules(dir)))).not.toContain("dead-path");
  });

  it("runHealth includes reference issues only when a cwd is given", () => {
    write("package.json", JSON.stringify({ scripts: {} }));
    write("CLAUDE.md", "## 1. gate\nRun `npm run gates`.\n");
    const rules = loadRules(dir);
    expect(runHealth(rules).findings.some((f) => f.kind === "missing-command")).toBe(false);
    const withCwd = runHealth(rules, { cwd: dir });
    expect(withCwd.findings.some((f) => f.kind === "missing-command")).toBe(true);
    expect(withCwd.missingCommands).toBe(1);
  });
});
