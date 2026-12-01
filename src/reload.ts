import { isCompactionLine, isRulesInjectionLine } from "./breakContext.js";
import type { Rule } from "./types.js";

/**
 * `rulereceipt reload` — compaction drift, and the fix you can paste.
 *
 * When Claude Code compacts a long session it replaces the history with a
 * summary, and the summary routinely drops the CLAUDE.md/AGENTS.md that was
 * injected at the start. From then on the agent works WITHOUT your rules in
 * context — not ignoring them, it simply can't see them — which is the single
 * most common reason a rule "stops working" mid-session (the real session
 * ef53e676: CLAUDE.md present before a compaction, never came back).
 *
 * This does two things, both local and read-only:
 *   1. detects the drift in a session — did a compaction happen, and were the
 *      rules re-injected after the LAST one, or are they gone?
 *   2. gives you the fix: a paste-ready block of your rules to drop straight
 *      back into the chat, and the SessionStart:compact hook that re-injects
 *      them automatically so it never drifts again.
 */

export interface CompactionDrift {
  /** How many compaction summaries the session contains. */
  compactions: number;
  /** Were the rules seen in context AFTER the last compaction? */
  rulesAfterLastCompaction: boolean;
  /**
   * Drift = a compaction happened and the rules are NOT in context after it
   * (either never re-injected, or never present at all alongside a compaction).
   * No compaction → no drift.
   */
  drift: boolean;
}

/** Scan a raw transcript for compaction drift. Line-based, same markers the rest of the tool uses. */
export function compactionDrift(transcriptText: string): CompactionDrift {
  const lines = transcriptText.split(/\r?\n/);
  let compactions = 0;
  let lastCompactionIdx = -1;
  let lastRulesIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (isCompactionLine(lines[i])) {
      compactions++;
      lastCompactionIdx = i;
    }
    if (isRulesInjectionLine(lines[i])) lastRulesIdx = i;
  }
  const rulesAfterLastCompaction = lastCompactionIdx !== -1 && lastRulesIdx > lastCompactionIdx;
  return {
    compactions,
    rulesAfterLastCompaction,
    drift: lastCompactionIdx !== -1 && !rulesAfterLastCompaction,
  };
}

export interface ReloadBlockOptions {
  /** Include global (~/.claude) rules too — off by default (the project rules are the usual drift). */
  includeGlobal?: boolean;
}

function isMemory(rule: Rule): boolean {
  return rule.id.startsWith("memory:");
}

/** The always-on rules that belong in context — the set a paste restores. */
function reloadableRules(rules: Rule[], opts: ReloadBlockOptions): Rule[] {
  return rules.filter((r) => {
    if (isMemory(r)) return false; // Claude memory is re-injected automatically
    if (r.paths && r.paths.length > 0) return false; // path-scoped: reloads on demand when its subtree is touched
    if (r.source === "global" && !opts.includeGlobal) return false;
    return true;
  });
}

/**
 * The paste-ready block: a short instruction line the agent will act on, then
 * the rules verbatim (heading + body, so they read exactly as in the file).
 * This is what you drop back into the chat after a compaction — or what the
 * SessionStart:compact hook emits for you.
 */
export function buildReloadBlock(rules: Rule[], opts: ReloadBlockOptions): string {
  const picked = reloadableRules(rules, opts);
  const out: string[] = [];
  out.push("Reload these project rules into context and follow them for the rest of this session:");
  out.push("");
  if (picked.length === 0) {
    out.push("_(no always-on rules found to reload)_");
    return out.join("\n");
  }
  for (const r of picked) {
    const title = r.title.replace(/\s+/g, " ").trim();
    const body = r.text.trim();
    out.push(`## ${title}`);
    if (body && body !== title) out.push(body);
    out.push("");
  }
  return out.join("\n").trimEnd();
}

/**
 * A Claude Code SessionStart hook scoped to `compact`: when a session resumes
 * from a compaction, it runs `rulereceipt reload --emit`, whose stdout is added
 * back into the model's context — re-injecting the rules the summary dropped.
 * Printed for the user to paste into .claude/settings.json; never written.
 */
export function reloadHookSnippet(): string {
  return `{
  "hooks": {
    "SessionStart": [
      {
        "matcher": "compact",
        "hooks": [ { "type": "command", "command": "rulereceipt reload --emit" } ]
      }
    ]
  }
}`;
}
