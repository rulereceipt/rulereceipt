import { describe, it, expect } from "vitest";
import { extractRulesFile } from "../src/extract.js";
import type { Rule } from "../src/types.js";

const rule = (over: Partial<Rule>): Rule => ({
  id: over.id ?? "r1",
  title: over.title ?? "Never push to `main`",
  text: over.text ?? "Never push to `main`.",
  source: over.source ?? "project",
  sourcePath: over.sourcePath ?? "/proj/CLAUDE.md",
  sourceLine: over.sourceLine ?? 12,
  paths: over.paths,
  alsoSources: over.alsoSources,
});

const meta = { projectName: "proj", version: "9.9.9", now: new Date("2026-12-01T00:00:00Z") };

describe("extract — editable rules snapshot", () => {
  it("writes each rule's title and body, with a header count and the safety note", () => {
    const out = extractRulesFile([rule({}), rule({ id: "r2", title: "Run tests", text: "Run the tests." })], meta);
    expect(out).toContain("Never push to `main`");
    expect(out).toContain("Never push to `main`.");
    expect(out).toContain("Run tests");
    expect(out).toMatch(/2 rules/);
    // Must make explicit it did NOT modify the user's real rules files.
    expect(out.toLowerCase()).toMatch(/did not (change|modify|touch)/);
  });

  it("annotates each rule with where it came from and whether it's checkable", () => {
    const out = extractRulesFile([rule({})], meta);
    expect(out).toContain("/proj/CLAUDE.md:12");
    expect(out.toLowerCase()).toContain("checkable"); // a branch rule is mechanically checkable
  });

  it("groups global, project and memory rules under separate sections", () => {
    const out = extractRulesFile(
      [
        rule({ id: "g1", title: "Global rule", source: "global", sourcePath: "/home/.claude/CLAUDE.md" }),
        rule({ id: "p1", title: "Project rule", source: "project" }),
        rule({ id: "memory:note-1", title: "A remembered correction", source: "project", sourcePath: "/home/.claude-personal/.../MEMORY.md" }),
      ],
      meta
    );
    expect(out).toMatch(/Global rules/i);
    expect(out).toMatch(/Project rules/i);
    expect(out).toMatch(/memory/i);
    // the memory rule lands in the memory section, not among project rules
    const memoryIdx = out.indexOf("A remembered correction");
    const projectIdx = out.indexOf("Project rule");
    expect(memoryIdx).toBeGreaterThan(projectIdx);
  });

  it("shows a path-scoped rule's scope and notes duplicate sources", () => {
    const out = extractRulesFile(
      [rule({ paths: ["packages/api/**"], alsoSources: [{ sourcePath: "/proj/AGENTS.md", sourceLine: 4 }] })],
      meta
    );
    expect(out).toContain("packages/api/**");
    expect(out).toContain("/proj/AGENTS.md");
  });

  it("documentation (not-a-rule) is labelled as such, not as checkable", () => {
    const out = extractRulesFile([rule({ id: "d1", title: "Uses TypeScript", text: "This project is written in TypeScript." })], meta);
    expect(out.toLowerCase()).toMatch(/documentation|not a (checkable )?instruction/);
  });

  it("empty rule set produces a clear, still-valid file (no crash)", () => {
    const out = extractRulesFile([], meta);
    expect(out).toMatch(/0 rules|no rules/i);
  });
});
