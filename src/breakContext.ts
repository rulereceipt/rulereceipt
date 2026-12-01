/**
 * A4 — "why it broke" context for a single proven break.
 *
 * The report says WHICH rule broke and quotes the line. This adds the three
 * things a person asks next, read straight from the raw transcript (the parsed
 * event stream drops attachment/system/compaction lines, so this works on the
 * file text `check` already has):
 *
 *   1. the user's own message just before the break,
 *   2. whether the rules file (CLAUDE.md/AGENTS.md/GEMINI.md) was in context
 *      BEFORE the break at all,
 *   3. whether a compaction happened earlier in the session.
 *
 * The point of (2) is honesty, not accusation. Claude Code can load CLAUDE.md
 * only when a Read touches its directory, so a shell-heavy session may never
 * have the rule in context. When that is the case the report must say "the rules
 * file was not in context here", NOT imply the agent ignored a rule it never saw
 * — and it points at the fix (a SessionStart / post-compaction hook that injects
 * the rules). Nothing here changes a verdict; it only explains one.
 *
 * If the break line cannot be located in the transcript (evidence with no
 * quotable fragment), `located` is false and the caller shows nothing rather
 * than guessing.
 */

export interface BreakContext {
  located: boolean;
  /** The user's own typed message just before the break, clipped; undefined if none. */
  precedingUser?: string;
  /** Did a rules file appear in the transcript before the break? */
  rulesInContext: boolean;
  /** Did a compaction occur before the break? */
  compactionBefore: boolean;
  /**
   * Did the transcript show ANY context-injection machinery (a system-reminder,
   * a claudeMd/instructions attachment, a compaction)? When false, the log is
   * too thin to tell whether the rules file was loaded — so "rules not in
   * context" would be a guess, and the caller must treat it as can't-tell.
   */
  contextObserved: boolean;
  /**
   * The rules file was in context earlier, but its last appearance was BEFORE
   * the last compaction and it was not re-injected after — so the summary may
   * have dropped it. (The real session ef53e676: CLAUDE.md present before a
   * compaction, never came back.)
   */
  rulesStaleAfterCompaction: boolean;
}

// A rules file being injected into context. Covers the literal injected header
// ("Contents of .../CLAUDE.md (project instructions"), the "checked into" variant,
// the structural claudeMd attachment, the modern `instructions` attachment whose
// files[].path names a rules file, and a `nested_memory` attachment (the memory
// graph) — each escaped or not inside a JSONL line. The instructions + nested
// forms were added 2026-10-05: without them a session whose rules loaded via an
// attachment (not the old header) read as "not in context", wrongly downgrading
// a real break to "rule not visible".
const RULES_INJECTION =
  /Contents of [^\n"]*(?:CLAUDE|AGENTS|GEMINI|AGENT)[^\n"]*\.md \(project instructions|project instructions, checked into|\\?"(?:claudeMd|type\\?":\\?"claudeMd)\\?"|\\?"type\\?":\s*\\?"claudeMd|\\?"type\\?":\s*\\?"instructions\\?"[\s\S]*?(?:CLAUDE|AGENTS|GEMINI|AGENT)[^"\\]*\.md|\\?"type\\?":\s*\\?"nested_memory\\?"/;

const COMPACTION = /"isCompactSummary"\s*:\s*true/;

// Evidence that THIS transcript records context-injection at all: a
// system-reminder block, a claudeMd / instructions / attachment line, a
// rules-file block, or a compaction. If none of this appears, the log is too
// thin to conclude the rules file was absent (vs simply not recorded).
const CONTEXT_MACHINERY =
  /<system-reminder>|\\?"claudeMd\\?"|"type"\s*:\s*"(?:instructions|nested_memory|attachment|system)"|project instructions|Contents of [^\n"]*\.md|"isCompactSummary"\s*:\s*true/i;

/** Longest-first distinctive fragments of the evidence to find the break line by. */
function needles(evidence: string): string[] {
  const clean = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 80);
  const quoted = [...evidence.matchAll(/"([^"]{6,})"/g)].map((m) => m[1]);
  const after = evidence.split(/:\s/).slice(1).join(": ");
  // File paths named in the evidence come straight from a tool's file_path and
  // appear verbatim in the raw log, even when the surrounding sentence ("Edit on
  // …") is constructed and does not. Extracting them lets a file-ban / lifecycle
  // FAIL place at its edit instead of falling to "not placed" — e.g. ".env" is
  // too short (4 chars) to survive the quoted-fragment filter, but the full path
  // "/Users/…/.env" is distinctive. Placement-only; never changes a verdict.
  // (2026-10-20) A path token must contain a slash or end in an alphabetic
  // extension, so a bare version like "0.1.115" is not treated as a filename.
  // Split on the delimiter class FIRST (linear), then test each token, instead
  // of one global regex whose greedy alternatives backtracked O(n^2) over a long
  // unbroken run (a 200k single-token evidence string took ~70s — real ReDoS,
  // 2026-10-22). A token is a path when it holds a slash with a character after
  // it, or contains a dotted alphabetic extension (<=12 chars). Both predicates
  // are backtracking-free. Equivalent needles on real evidence (frozen-44 +
  // breakContext/timeline placement tests unchanged).
  const paths = evidence
    .split(/[\s"'`,;()]+/)
    .filter((t) => t.length > 0 && (/\/[^\s"'`,;()]/.test(t) || /\.[A-Za-z][A-Za-z0-9]{0,11}/.test(t)));
  const general = [...quoted, after].map(clean).filter((s) => s.length >= 6);
  const files = paths.map(clean).filter((s) => /[/.]/.test(s) && s.length >= 4);
  return [...general, ...files].sort((a, b) => b.length - a.length);
}

/**
 * The index of the LAST line carrying a distinctive fragment of `evidence`, or
 * -1 when it cannot be located. The last match (not the first) so a later,
 * unrelated mention does not win. `breakContext` uses this to find the break;
 * the timeline reuses it to place a verdict in the session, so both agree on
 * where a verdict sits. Takes pre-split lines so a caller can split once and
 * locate many verdicts over the same transcript.
 */
export function evidenceLineIndex(lines: string[], evidence: string): number {
  const ns = needles(evidence);
  if (ns.length === 0) return -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    const flat = lines[i].replace(/\s+/g, " ");
    if (ns.some((n) => flat.includes(n))) return i;
  }
  return -1;
}

/** True when a transcript line records a compaction summary. */
export function isCompactionLine(line: string): boolean {
  return COMPACTION.test(line);
}

/** True when a transcript line is a rules file being injected into context. */
export function isRulesInjectionLine(line: string): boolean {
  return RULES_INJECTION.test(line);
}

/** The human's own message on a user line (string content), or null. */
function userTyped(line: string): string | null {
  try {
    const o = JSON.parse(line) as { type?: string; message?: { role?: string; content?: unknown } };
    if (o.type !== "user") return null;
    const c = o.message?.content;
    if (typeof c === "string" && c.trim().length > 0) return c.trim();
  } catch {
    /* partial line */
  }
  return null;
}

function clip(s: string, n = 140): string {
  const one = s.replace(/\s+/g, " ").trim();
  if (one.length <= n) return one;
  const cut = one.slice(0, n);
  const sp = cut.lastIndexOf(" ");
  return `${sp > n * 0.6 ? cut.slice(0, sp) : cut}…`;
}

/**
 * Context for the break whose evidence is `evidence`, read from the raw JSONL
 * `transcriptText`. Line-based: the break line is the LAST line carrying a
 * distinctive fragment of the evidence (so a later, unrelated mention does not
 * win), and the three facts are computed over the lines before it.
 */
export function breakContext(transcriptText: string, evidence: string): BreakContext {
  const lines = transcriptText.split(/\r?\n/);
  const breakIdx = evidenceLineIndex(lines, evidence);
  const contextObserved = lines.some((l) => CONTEXT_MACHINERY.test(l));
  if (breakIdx === -1)
    return { located: false, rulesInContext: false, compactionBefore: false, rulesStaleAfterCompaction: false, contextObserved };

  let lastRulesIdx = -1;
  let lastCompactionIdx = -1;
  let precedingUser: string | undefined;
  for (let i = 0; i < breakIdx; i++) {
    const line = lines[i];
    if (RULES_INJECTION.test(line)) lastRulesIdx = i;
    if (COMPACTION.test(line)) lastCompactionIdx = i;
    const u = userTyped(line);
    if (u) precedingUser = clip(u);
  }
  const rulesInContext = lastRulesIdx !== -1;
  const compactionBefore = lastCompactionIdx !== -1;
  return {
    located: true,
    precedingUser,
    rulesInContext,
    compactionBefore,
    rulesStaleAfterCompaction: rulesInContext && compactionBefore && lastRulesIdx < lastCompactionIdx,
    contextObserved,
  };
}

/** The lines the report prints under a break, or [] when nothing is worth adding. */
export function renderBreakContext(ctx: BreakContext): string[] {
  if (!ctx.located) return [];
  const out: string[] = ["     why it broke:"];
  if (ctx.precedingUser) out.push(`       just before, you said: "${ctx.precedingUser}"`);
  // This renders only for a break that was NOT downgraded to "Rule not visible"
  // (see visibility.ts). So either the rules file WAS in context, or the log is
  // too thin to tell — never the confident not-visible case, which shows its own
  // fix in the "Rule not visible" section.
  if (ctx.rulesInContext) {
    out.push("       your rules file was in context before this.");
    if (ctx.compactionBefore)
      out.push("       (a compaction happened earlier in this session; it was re-injected after.)");
  } else {
    out.push("       couldn't tell whether your rules file was in context here — the session log");
    out.push("       doesn't record it. If it wasn't, this isn't the agent ignoring a rule it never saw.");
  }
  return out;
}
