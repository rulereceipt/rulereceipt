import type { Rule } from "./types.js";
import type { HistorySummary } from "./historyReport.js";
import { classifyRule } from "./checks/classify.js";
import { blockHintFor } from "./blockHint.js";

/**
 * Per-rule recommendation — what to DO about each rule, from how it has actually
 * behaved across the history window plus whether a machine can check it. Four
 * outcomes:
 *   - hook   : broken, and mechanically enforceable → block it with a hook/guard.
 *   - reword : can't be checked as written (documentation, or broken but only a
 *              human can judge it) → rewrite it as something a check can catch.
 *   - delete : its trigger never arose in any session → likely dead (kept only if
 *              it is a safety rule you want regardless).
 *   - watch  : followed, or needs-judgment with no signal → leave it, keep watching.
 *
 * This NEVER edits a file. It is advice; the user decides.
 */

export type Recommendation = "hook" | "reword" | "delete" | "watch";

export interface RuleRecommendation {
  ruleTitle: string;
  ruleSource: "global" | "project";
  recommendation: Recommendation;
  reason: string;
}

export function recommendRules(rules: Rule[], s: HistorySummary): RuleRecommendation[] {
  const brokenCount = new Map<string, number>();
  for (const b of s.breaks) brokenCount.set(b.ruleTitle, b.count);
  const neverUsed = new Set(s.neverUsedTitles);
  const followed = new Set(s.followedTitles);

  const recs: RuleRecommendation[] = [];
  for (const rule of rules) {
    const cls = classifyRule(rule);
    const broke = brokenCount.get(rule.title);
    let recommendation: Recommendation;
    let reason: string;

    if (cls.kind === "notARule") {
      recommendation = "reword";
      reason = "reads as documentation, not an instruction a session can be checked against — reword it as a concrete do/don't, or move it out of the rules file";
    } else if (broke) {
      const hint = blockHintFor(cls);
      if (hint?.preventable) {
        recommendation = "hook";
        reason = `broken ${broke} time${broke === 1 ? "" : "s"} in the window and mechanically enforceable — block it with a hook/guard (\`rulereceipt protect\`) so the next one is prevented, not just reported`;
      } else {
        recommendation = "reword";
        reason = `broken ${broke} time${broke === 1 ? "" : "s"} but only a human can judge it as written — reword to something a check can catch, or accept it stays a judgment call`;
      }
    } else if (neverUsed.has(rule.title)) {
      recommendation = "delete";
      reason = `its trigger never arose in ${s.sessionsScanned} session${s.sessionsScanned === 1 ? "" : "s"} — consider removing it, unless it is a safety rule you want kept regardless`;
    } else if (cls.kind === "judgment") {
      recommendation = "watch";
      reason = "needs your judgment and showed no mechanical signal — keep watching, or add `--llm` for a labelled opinion";
    } else if (followed.has(rule.title)) {
      recommendation = "watch";
      reason = "followed every time it applied — working as intended, nothing to change";
    } else {
      recommendation = "watch";
      reason = "not enough signal yet — keep watching";
    }
    recs.push({ ruleTitle: rule.title, ruleSource: rule.source, recommendation, reason });
  }
  return recs;
}

const ORDER: Recommendation[] = ["hook", "reword", "delete", "watch"];
const HEADING: Record<Recommendation, string> = {
  hook: "Enforce with a hook",
  reword: "Reword to make it checkable",
  delete: "Consider deleting (never used)",
  watch: "Keep watching",
};

function clip(s: string, n: number): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length <= n ? one : one.slice(0, n - 1).replace(/\s+\S*$/, "") + "…";
}

export function renderRecommendations(recs: RuleRecommendation[], projectName: string, sessionsScanned: number): string {
  const out: string[] = [];
  out.push(`RuleReceipt · ${projectName} · per-rule recommendations · from ${sessionsScanned} session${sessionsScanned === 1 ? "" : "s"}`);
  out.push("(advice only — this never edits your rules files)");
  out.push("");
  if (recs.length === 0) {
    out.push("No rules found for this project. Add a CLAUDE.md or AGENTS.md first.");
    return out.join("\n");
  }
  for (const rec of ORDER) {
    const group = recs.filter((r) => r.recommendation === rec);
    if (group.length === 0) continue;
    out.push(`${HEADING[rec]} (${group.length}):`);
    for (const r of group) {
      out.push(`  • ${clip(r.ruleTitle, 60)}`);
      out.push(`      ${r.reason}`);
    }
    out.push("");
  }
  out.push("Nothing here changed a file. Enforce a rule:  rulereceipt protect");
  return out.join("\n").trimEnd();
}
