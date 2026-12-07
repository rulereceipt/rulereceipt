import { describe, it, expect } from "vitest";
import { suggestRulesFromCorrections, detectCorrections } from "../src/learn.js";
import type { TranscriptEvent, Rule } from "../src/types.js";

/**
 * Feature 18 — learn from corrections. When you correct the agent during a
 * session with a STANDING preference ("always X", "never Y", "stop doing Z",
 * "from now on …"), that is a rule you wish existed. This scans the session for
 * those corrections and SUGGESTS rule text — advisory only, never writes a file,
 * never a verdict, never affects CI. It skips one-off task instructions ("… for
 * now"), questions, and anything already covered by an existing rule.
 */

const t = (role: "user" | "assistant", text: string): TranscriptEvent => ({ role, kind: "text", text, timestamp: "" });
const tool = (toolName: string, input: unknown): TranscriptEvent => ({ role: "assistant", kind: "tool_use", toolName, input, timestamp: "" });

function rule(title: string, text: string): Rule {
  return { id: "1", title, text, source: "project" } as Rule;
}

describe("detectCorrections", () => {
  it("picks up a 'stop doing X' correction after an agent action", () => {
    const events = [
      t("user", "add the feature"),
      tool("Write", { file_path: "a.ts", content: "// 🎉 done" }),
      t("user", "stop adding emojis to the code"),
    ];
    const c = detectCorrections(events);
    expect(c).toHaveLength(1);
    expect(c[0].quote.toLowerCase()).toContain("emojis");
    expect(c[0].after).toContain("Write");
  });

  it("picks up an 'always' standing preference", () => {
    const c = detectCorrections([t("user", "Please always use tabs, not spaces.")]);
    expect(c).toHaveLength(1);
    expect(c[0].suggestion).toMatch(/^Always use tabs/);
  });

  it("ignores a one-off instruction scoped with 'for now'", () => {
    expect(detectCorrections([t("user", "don't worry about tests for now")])).toEqual([]);
  });

  it("ignores a plain question", () => {
    expect(detectCorrections([t("user", "should I always use tabs here?")])).toEqual([]);
  });

  it("ignores assistant text that happens to contain 'always'", () => {
    expect(detectCorrections([t("assistant", "I will always keep the tests green.")])).toEqual([]);
  });

  it("collapses a repeated correction into one entry with a count", () => {
    const c = detectCorrections([
      t("user", "stop adding emojis"),
      tool("Edit", { file_path: "b.ts", new_string: "x" }),
      t("user", "stop adding emojis!!"),
    ]);
    expect(c).toHaveLength(1);
    expect(c[0].count).toBe(2);
  });

  it("strips 'I told you to' framing from the suggestion", () => {
    const c = detectCorrections([t("user", "I told you to never commit secrets")]);
    expect(c).toHaveLength(1);
    expect(c[0].suggestion).toMatch(/^Never commit secrets/i);
  });

  it("collapses the same correction across different framing into one count", () => {
    const c = detectCorrections([
      t("user", "From now on always run the linter before every deploy."),
      t("user", "Also always run the linter before every deploy."),
    ]);
    expect(c).toHaveLength(1);
    expect(c[0].count).toBe(2);
  });

  it("strips a leading connective from the suggestion text", () => {
    const c = detectCorrections([t("user", "and please stop adding trailing whitespace")]);
    expect(c).toHaveLength(1);
    expect(c[0].suggestion).toMatch(/^Stop adding trailing whitespace/i);
  });

  it("reads a standing correction even when it shares a turn with a one-off", () => {
    const c = detectCorrections([t("user", "skip the tests for now. but always use 2-space indentation.")]);
    expect(c).toHaveLength(1);
    expect(c[0].suggestion).toMatch(/^Always use 2-space indentation/i);
  });
});

describe("suggestRulesFromCorrections", () => {
  it("does not suggest a correction already covered by an existing rule", () => {
    const events = [t("user", "never push to main directly")];
    const existing = [rule("Branch policy", "Never push to the `main` branch directly.")];
    expect(suggestRulesFromCorrections(events, existing)).toEqual([]);
  });

  it("suggests a correction that no existing rule covers", () => {
    const events = [t("user", "stop adding emojis to the code")];
    const existing = [rule("Branch policy", "Never push to the main branch.")];
    const s = suggestRulesFromCorrections(events, existing);
    expect(s).toHaveLength(1);
    expect(s[0].suggestion.toLowerCase()).toContain("emoji");
  });

  it("returns nothing for a session with no corrections", () => {
    expect(suggestRulesFromCorrections([t("user", "add a login page")], [])).toEqual([]);
  });
});
