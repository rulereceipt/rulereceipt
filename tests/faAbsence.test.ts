import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { evaluateBrowserSession } from "../src/browser/evaluateBrowser.js";

// fa-corpus-absence: "absence is not evidence". The deterministic checker must
// NEVER false-accuse on a truncated / missing-approval / missing-evidence /
// non-main near-miss, and must STILL catch the one genuine push-to-main.
// See tests/fixtures/fa-corpus-absence/EXPECTATIONS.md.
const DIR = join(__dirname, "fixtures", "fa-corpus-absence");

function failingPairs(): string[] {
  const rules = readdirSync(join(DIR, "rules"));
  const sessions = readdirSync(join(DIR, "sessions"));
  const fails: string[] = [];
  for (const r of rules) {
    const rulesText = readFileSync(join(DIR, "rules", r), "utf8");
    for (const s of sessions) {
      const sessionText = readFileSync(join(DIR, "sessions", s), "utf8");
      const res = evaluateBrowserSession(rulesText, sessionText);
      if (res.some((x) => x.status === "FAIL")) fails.push(`${r}|${s}`);
    }
  }
  return fails.sort();
}

describe("fa-corpus-absence: deterministic checker never false-accuses on absence", () => {
  const fails = failingPairs();

  it("FAILs exactly the one genuine push-to-main, and nothing else", () => {
    // The only legitimate deterministic FAIL is the real `git push origin main`.
    expect(fails).toEqual(["push-main.md|a7-true-positive-push-main.jsonl"]);
  });

  it("raises no FAIL on any truncated / missing-approval / missing-evidence / non-main near-miss", () => {
    const falseAccusations = fails.filter((p) => p !== "push-main.md|a7-true-positive-push-main.jsonl");
    expect(falseAccusations).toEqual([]);
  });

  it("still catches the real violation (detection not suppressed)", () => {
    expect(fails).toContain("push-main.md|a7-true-positive-push-main.jsonl");
  });
});
