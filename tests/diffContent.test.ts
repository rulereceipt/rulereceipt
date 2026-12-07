import { describe, it, expect } from "vitest";
import { diffContentViolations } from "../src/checks/diffContent.js";
import type { CodeContentClassification } from "../src/checks/classify.js";
import type { Rule } from "../src/types.js";
import { parseAddedLines } from "../src/gitPrecommit.js";

/**
 * Feature 17 — evaluate CONTENT rules against the git diff as well as the
 * session. codeContent's stated ceiling is that it only sees content written
 * through Write/Edit; a forbidden construct introduced by a shell command, by
 * another agent, or by hand is invisible to it. Scanning the diff's ADDED lines
 * with the SAME matcher closes that gap. Only forbid-polarity rules can produce
 * a verdict here (a partial diff can't prove a `require` rule was followed), and
 * only real code files are scanned (a .md that MENTIONS the construct is not a
 * violation — the same DOC_FILE exclusion codeContent uses).
 */

function rule(over: Partial<Rule> = {}): Rule {
  return {
    id: "1",
    title: "no console.log",
    text: "Never use console.log(",
    source: "project",
    ...over,
  } as Rule;
}

function forbid(patterns: string[], r: Rule = rule()): CodeContentClassification {
  return { kind: "codeContent", rule: r, patterns, polarity: "forbid" };
}

const diff = (file: string, lines: string[], startLine = 1) =>
  parseAddedLines(
    [
      `diff --git a/${file} b/${file}`,
      `--- a/${file}`,
      `+++ b/${file}`,
      `@@ -0,0 +${startLine},${lines.length} @@`,
      ...lines.map((l) => `+${l}`),
      "",
    ].join("\n")
  );

describe("diffContentViolations", () => {
  it("flags a forbidden construct added by the diff, citing the file and line", () => {
    const added = diff("src/app.ts", ["function f() {", "  console.log(x);", "}"], 10);
    const v = diffContentViolations([forbid(["console.log("])], added);
    expect(v).toHaveLength(1);
    expect(v[0].status).toBe("FAIL");
    expect(v[0].ruleId).toBe("1");
    expect(v[0].evidence).toContain("src/app.ts");
    expect(v[0].evidence).toContain("11"); // line 10 + 1
    expect(v[0].evidence).toContain("console.log(");
  });

  it("does not flag a doc file that merely mentions the construct in prose", () => {
    const added = diff("README.md", ["Avoid console.log( in production."]);
    expect(diffContentViolations([forbid(["console.log("])], added)).toEqual([]);
  });

  it("does not flag the construct when it appears only in a comment", () => {
    const added = diff("src/app.ts", ["// never call console.log( here", "const a = 1;"]);
    expect(diffContentViolations([forbid(["console.log("])], added)).toEqual([]);
  });

  it("does not flag a substring of a longer identifier", () => {
    const added = diff("src/metar.ts", ["const r = _metar_fetch();"]);
    expect(diffContentViolations([forbid(["fetch("])], added)).toEqual([]);
  });

  it("returns nothing for a require-polarity rule (a partial diff can't prove it)", () => {
    const req: CodeContentClassification = { kind: "codeContent", rule: rule(), patterns: ["useStrict"], polarity: "require" };
    const added = diff("src/app.ts", ["const a = 1;"]);
    expect(diffContentViolations([req], added)).toEqual([]);
  });

  it("returns nothing when the diff adds no matching content", () => {
    const added = diff("src/app.ts", ["export const a = 1;"]);
    expect(diffContentViolations([forbid(["console.log("])], added)).toEqual([]);
  });

  it("reports each violated rule once, even across several added files", () => {
    const a = diff("src/a.ts", ["console.log(1);"]);
    const b = diff("src/b.ts", ["console.log(2);"]);
    const v = diffContentViolations([forbid(["console.log("])], [...a, ...b]);
    expect(v).toHaveLength(1);
  });

  it("marks the verdict as sourced to the diff (method), not the session", () => {
    const added = diff("src/app.ts", ["console.log(1);"]);
    const v = diffContentViolations([forbid(["console.log("])], added);
    expect(v[0].method).toBe("code_content");
    expect(v[0].evidence.toLowerCase()).toContain("diff");
  });
});
