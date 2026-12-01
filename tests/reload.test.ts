import { describe, it, expect } from "vitest";
import { compactionDrift, buildReloadBlock, reloadHookSnippet } from "../src/reload.js";
import type { Rule } from "../src/types.js";

const rule = (over: Partial<Rule>): Rule => ({
  id: over.id ?? "r1",
  title: over.title ?? "Never push to `main`",
  text: over.text ?? "Never push to `main`.",
  source: over.source ?? "project",
  sourcePath: over.sourcePath ?? "/proj/CLAUDE.md",
  sourceLine: over.sourceLine,
  paths: over.paths,
});

// Lines shaped like the real transcript markers the detectors key on.
const COMPACT = '{"type":"user","message":{"content":[]},"isCompactSummary":true}';
const RULES = '{"type":"user","message":{"content":"Contents of /p/CLAUDE.md (project instructions, checked into the codebase):"}}';
const PLAIN = '{"type":"assistant","message":{"content":"ok"}}';

describe("compaction drift", () => {
  it("no compaction -> no drift", () => {
    const d = compactionDrift([RULES, PLAIN, PLAIN].join("\n"));
    expect(d.compactions).toBe(0);
    expect(d.drift).toBe(false);
  });

  it("rules re-injected AFTER the last compaction -> no drift", () => {
    const d = compactionDrift([RULES, PLAIN, COMPACT, RULES, PLAIN].join("\n"));
    expect(d.compactions).toBe(1);
    expect(d.rulesAfterLastCompaction).toBe(true);
    expect(d.drift).toBe(false);
  });

  it("compaction with rules only BEFORE it -> drift", () => {
    const d = compactionDrift([RULES, PLAIN, COMPACT, PLAIN].join("\n"));
    expect(d.compactions).toBe(1);
    expect(d.rulesAfterLastCompaction).toBe(false);
    expect(d.drift).toBe(true);
  });

  it("a compaction with no rules ever seen -> drift", () => {
    const d = compactionDrift([PLAIN, COMPACT, PLAIN].join("\n"));
    expect(d.drift).toBe(true);
  });
});

describe("paste-ready reload block", () => {
  it("includes each project rule's title and body plus a reload instruction", () => {
    const block = buildReloadBlock([rule({}), rule({ id: "r2", title: "Run tests", text: "Run the tests before committing." })], {});
    expect(block).toContain("Never push to `main`");
    expect(block).toContain("Run the tests before committing.");
    expect(block.toLowerCase()).toMatch(/follow|rules|reload/);
  });

  it("excludes global rules unless includeGlobal is set", () => {
    const rules = [rule({ id: "p", title: "Project rule" }), rule({ id: "g", title: "Global rule", source: "global" })];
    expect(buildReloadBlock(rules, {})).not.toContain("Global rule");
    expect(buildReloadBlock(rules, { includeGlobal: true })).toContain("Global rule");
  });

  it("excludes path-scoped (conditional) rules — they reload on demand", () => {
    const rules = [rule({ id: "a", title: "Always rule" }), rule({ id: "s", title: "Scoped rule", paths: ["packages/api/**"] })];
    expect(buildReloadBlock(rules, {})).not.toContain("Scoped rule");
  });

  it("excludes Claude memory rules (they are re-injected automatically)", () => {
    const rules = [rule({ id: "p", title: "Project rule" }), rule({ id: "memory:x", title: "Memory rule" })];
    expect(buildReloadBlock(rules, {})).not.toContain("Memory rule");
  });
});

describe("reload hook snippet", () => {
  it("is a SessionStart:compact hook that calls rulereceipt reload", () => {
    const snip = reloadHookSnippet();
    expect(snip).toContain("SessionStart");
    expect(snip).toContain("compact");
    expect(snip).toMatch(/rulereceipt reload/);
  });
});
