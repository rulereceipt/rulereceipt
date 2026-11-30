import { describe, it, expect } from "vitest";
import { recommendRules, renderRecommendations, type Recommendation } from "../src/recommend.js";
import { parseClaudeMdText } from "../src/parsers/claudeMdParser.js";
import type { HistorySummary } from "../src/historyReport.js";

const rules = parseClaudeMdText(
  "## 1. Never push to `main`\nNever push to `main`.\n" +
    "## 2. Never run `terraform destroy`\nNever run `terraform destroy`.\n" +
    "## 3. Keep functions small\nKeep functions small and readable.\n" +
    "## 4. Uses TypeScript\nThis project is written in TypeScript.\n",
  "project"
);

function summary(over: Partial<HistorySummary>): HistorySummary {
  return {
    sessionsScanned: 5, days: 30, tools: ["claude-code"], breaks: [], totalBrokenCount: 0,
    followedRules: 0, judgmentRules: 0, notVisibleRules: 0, neverLoadedRules: 0, neverUsedRules: 0,
    followedTitles: [], neverUsedTitles: [], worstSessions: [], cacheHits: 0, elapsedMs: 1,
    ...over,
  };
}
const brk = (ruleTitle: string, count: number) => ({ ruleId: "x", ruleTitle, ruleSource: "project" as const, count, lastMs: Date.now(), quote: "q" });
const recFor = (recs: ReturnType<typeof recommendRules>, titleIncludes: string): Recommendation | undefined =>
  recs.find((r) => r.ruleTitle.toLowerCase().includes(titleIncludes))?.recommendation;

describe("per-rule recommendation", () => {
  it("broken + mechanically enforceable -> hook; never-used -> delete; judgment -> watch; documentation -> reword", () => {
    const s = summary({ breaks: [brk("Never push to `main`", 3)], neverUsedTitles: ["Never run `terraform destroy`"] });
    const recs = recommendRules(rules, s);
    expect(recFor(recs, "push to `main`")).toBe("hook");
    expect(recFor(recs, "terraform")).toBe("delete");
    expect(recFor(recs, "functions small")).toBe("watch"); // judgment, no signal
    expect(recFor(recs, "typescript")).toBe("reword"); // documentation
  });

  it("broken but NOT mechanically enforceable -> reword (not hook)", () => {
    // terraform-destroy is deterministic-forbid but has no native hook -> reword.
    const s = summary({ breaks: [brk("Never run `terraform destroy`", 1)] });
    expect(recFor(recommendRules(rules, s), "terraform")).toBe("reword");
  });

  it("a followed checkable rule -> watch", () => {
    const s = summary({ followedTitles: ["Never push to `main`"] });
    expect(recFor(recommendRules(rules, s), "push to `main`")).toBe("watch");
  });

  it("renders grouped advice and states it never edits files", () => {
    const s = summary({ breaks: [brk("Never push to `main`", 2)], neverUsedTitles: ["Never run `terraform destroy`"] });
    const out = renderRecommendations(recommendRules(rules, s), "proj", s.sessionsScanned);
    expect(out).toMatch(/never edits your rules files/);
    expect(out).toMatch(/Enforce with a hook/);
    expect(out).toMatch(/Consider deleting/);
  });
});
