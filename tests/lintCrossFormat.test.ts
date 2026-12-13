import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadAllRuleFiles } from "../src/rules.js";
import { crossFileContradictions } from "../src/health.js";

/**
 * `lint` must catch contradictions ACROSS every rule-file format a repo
 * carries, not only CLAUDE.md vs AGENTS.md. A repo that tells Claude one thing
 * in CLAUDE.md and Cursor the opposite in .cursorrules is handing two agents
 * conflicting instructions on the same code — exactly the defect lint exists to
 * surface. These pin the union loader and the deterministic cross-file finder.
 */
describe("lint — contradictions across all rule-file formats", () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "rr-crossfmt-"));
    mkdirSync(join(dir, ".git"), { recursive: true }); // mark a repo root so levels stop here
    writeFileSync(join(dir, "CLAUDE.md"), "# Project rules\n\n- Always push to the `release` branch after tests.\n");
    writeFileSync(join(dir, ".cursorrules"), "# Cursor rules\n\n- Never push to the `release` branch.\n");
    mkdirSync(join(dir, ".github"), { recursive: true });
    writeFileSync(join(dir, ".github", "copilot-instructions.md"), "# Copilot\n\n- Keep pull requests under 300 lines.\n");
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("loadAllRuleFiles unions every present format, each rule tagged with its own file", () => {
    const rules = loadAllRuleFiles(dir);
    const sources = new Set(rules.map((r) => r.sourcePath));
    // All three distinct files are represented.
    expect([...sources].some((p) => p?.endsWith("CLAUDE.md"))).toBe(true);
    expect([...sources].some((p) => p?.endsWith(".cursorrules"))).toBe(true);
    expect([...sources].some((p) => p?.endsWith("copilot-instructions.md"))).toBe(true);
  });

  it("flags the CLAUDE.md-vs-.cursorrules contradiction and names both files", () => {
    const { findings, filesExamined } = crossFileContradictions(dir);
    expect(filesExamined).toBeGreaterThanOrEqual(3);
    const release = findings.find((f) => f.subject === "release");
    expect(release).toBeDefined();
    // The two conflicting rules come from two DIFFERENT files.
    const paths = new Set((release!.rules ?? []).map((r) => r.sourcePath));
    expect(paths.size).toBeGreaterThanOrEqual(2);
  });

  it("does NOT invent a contradiction where the formats merely differ in topic", () => {
    // copilot-instructions.md adds an unrelated rule; it must not manufacture a conflict.
    const { findings } = crossFileContradictions(dir);
    expect(findings.filter((f) => f.subject === "release")).toHaveLength(1);
    expect(findings.some((f) => f.subject?.includes("300"))).toBe(false);
  });
});
