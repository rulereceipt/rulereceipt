import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import type { CheckResult } from "../types.js";
import { breakContext, renderBreakContext } from "../breakContext.js";
import { type Bucket, bucketOf, summarize } from "./buckets.js";
import { JUDGE_LABEL, JUDGE_NOTE, judgeGlyph, judgeVerdictLabel, judgeSummaryClause } from "../judgments.js";

/**
 * Where a rule lives, for the report — "~/proj/CLAUDE.md:42", or just the path
 * when the parser could not place a line, or "" when the rule's location was
 * ambiguous and deliberately omitted (see attachSourceLocation). The home dir
 * is compressed to ~ so the line stays readable; the JSON report keeps the full
 * absolute path.
 */
function locationOf(r: CheckResult): string {
  if (!r.sourcePath) return "";
  const home = homedir();
  const fmt = (p?: string, line?: number) => {
    if (!p) return "";
    const path = p.startsWith(home) ? `~${p.slice(home.length)}` : p;
    return line ? `${path}:${line}` : path;
  };
  const primary = fmt(r.sourcePath, r.sourceLine);
  // Same rule text in more than one file: name them all (deduped to one rule).
  const also = (r.alsoSources ?? []).map((s) => fmt(s.sourcePath, s.sourceLine)).filter(Boolean);
  return also.length ? `${primary} (also ${also.join(", ")})` : primary;
}

export interface ReportMeta {
  sessionFilePath: string | null;
  ruleCount: number;
}

const MARK: Record<CheckResult["status"], string> = { PASS: "✓", FAIL: "✕", UNCLEAR: "?" };

/**
 * A CLAUDE.md rule title, or evidence text pulled from session content, is
 * untrusted — a malicious/compromised CLAUDE.md (e.g. from a cloned repo)
 * could embed raw ANSI escape codes to spoof what the terminal displays
 * (fake colors, cursor tricks, hidden lines), directly undermining a tool
 * whose whole point is a trustworthy terminal report. Strip C0/C1 control
 * characters (keep \n — real multi-line evidence stays readable) before
 * anything untrusted reaches the terminal. Found by security audit.
 */
function stripControlChars(s: string): string {
  return s.replace(/[\x00-\x09\x0B-\x1F\x7F-\x9F]/g, "");
}

function sanitize(r: CheckResult): CheckResult {
  return { ...r, ruleTitle: stripControlChars(r.ruleTitle), evidence: stripControlChars(r.evidence) };
}

/**
 * SHA-256 of the raw session file bytes — not a derived/normalized
 * representation, so anyone with the same file can trivially reproduce
 * the exact same hash and confirm the report matches a real, unaltered
 * session. Returns null (not a throw) if there's no session file, which
 * is a valid state (e.g. running against demo data).
 */
export function computeTranscriptHash(sessionFilePath: string | null): string | null {
  if (!sessionFilePath) return null;
  try {
    const raw = readFileSync(sessionFilePath);
    return createHash("sha256").update(raw).digest("hex");
  } catch {
    return null;
  }
}

/**
 * Global and project-level CLAUDE.md can legitimately reuse the same
 * rule number (real, tested case) — only label the source when there's
 * an actual collision, so the common case stays clean ("Rule 1"), and
 * the rare case stays correct ("Rule 1 (global)" / "Rule 1 (project)").
 */
function ruleLabel(r: CheckResult, results: CheckResult[]): string {
  const collides = results.filter((other) => other.ruleId === r.ruleId).length > 1;
  return collides ? `Rule ${r.ruleId} (${r.ruleSource}) — ${r.ruleTitle}` : `Rule ${r.ruleId} — ${r.ruleTitle}`;
}

/**
 * Separates the two very different things that were both being reported
 * as "unclear":
 *
 *   - couldn't tell  — the tool looked and the evidence was ambiguous.
 *   - needs you      — a judgment call that never had a mechanical
 *                      answer ("surface bad news first").
 *
 * Collapsing them made the tool look like it failed on most rules. It
 * doesn't: across 40 real rules files, 52.2% of the actual rules people
 * write are judgment calls. Those aren't the tool falling short, they're
 * the half of the work that was always a human's. Naming that honestly is
 * the difference between a report that reads as broken and one that reads
 * as a division of labour.
 */
function summaryLine(results: CheckResult[]): string {
  const n = (b: Bucket) => results.filter((r) => bucketOf(r) === b).length;
  const parts = [`${n("PASS")} followed`, `${n("FAIL")} not followed`];
  if (n("RULE_NOT_VISIBLE") > 0) parts.push(`${n("RULE_NOT_VISIBLE")} rule not visible`);
  if (n("UNCLEAR_EVIDENCE") > 0) parts.push(`${n("UNCLEAR_EVIDENCE")} couldn't tell`);
  if (n("NOT_RUN") > 0) parts.push(`${n("NOT_RUN")} not run`);
  if (n("NOT_APPLICABLE") > 0) parts.push(`${n("NOT_APPLICABLE")} didn't apply`);
  if (n("UNCLEAR_JUDGMENT") > 0) parts.push(`${n("UNCLEAR_JUDGMENT")} need your judgment`);
  if (n("NOT_CHECKABLE") > 0) parts.push(`${n("NOT_CHECKABLE")} not checkable from a session`);
  // Judged-by-Claude tallies ride ALONGSIDE the deterministic counts, clearly
  // labelled and always after them, so the headline visibly reflects the judge
  // while the mechanical counts (what the exit code and gates use) are untouched
  // and still read first. Empty when no opinions were attached.
  const judged = judgeSummaryClause(results);
  if (judged) parts.push(judged);
  return parts.join(" · ");
}

/**
 * Bucketing moved to ./buckets.ts so every surface (terminal, HTML, timeline,
 * PR comment, --json) classifies and counts identically. Six-plus-one buckets,
 * because "the tool looked and could not decide", "the tool never ran", "the
 * situation never arose" and "the rule wasn't in context" are different things
 * that once all rendered as one. From anthropics/claude-code#90542.
 */

/**
 * Deliberately identical to generateHtmlReport's buckets, order and labels.
 * Two reports of the same session that disagree about what is worth
 * showing first are two reports nobody can reconcile.
 *
 * Failures first: a report that opens with passes and buries a failure at
 * the bottom is built to be skimmed past. Judgment calls last — they're
 * expected, and they're the longest section.
 */
const BUCKET_LABEL: Record<Bucket, string> = {
  FAIL: "Not followed",
  RULE_NOT_VISIBLE: "Rule not visible (not a violation)",
  UNCLEAR_EVIDENCE: "Couldn't tell",
  NOT_RUN: "Not run",
  PASS: "Followed",
  NOT_APPLICABLE: "Didn't apply this session",
  UNCLEAR_JUDGMENT: "Needs your judgment",
  NOT_CHECKABLE: "Not checkable from a session",
};

/**
 * The explanation shared by every rule in a section, or null when they
 * differ.
 *
 * Judgment rules all carry the same sentence, because the reason is the
 * same one every time: nothing in a transcript settles them. Printed
 * per-rule that produced 13 copies of one 300-character paragraph on a
 * real 14-rule file, and the report read as though the tool had done
 * nothing.
 *
 * Conditional on the text actually being identical, which matters: with
 * `--llm` each judgment rule carries its own model opinion, and hoisting
 * those would delete the only per-rule content the section has.
 */
function sharedEvidence(rs: CheckResult[]): string | null {
  if (rs.length < 2) return null;
  // The MAJORITY text, not a unanimous one. Requiring every entry to match
  // meant a single rule with its own message reinstated the wall for all the
  // others — shipped in 0.1.35 and visible at once: fourteen judgment rules,
  // twelve repeating the same 300-character paragraph, because two carried
  // claim-evidence text. Whether it happened depended on what was in the
  // transcript that minute, so it passed locally and broke for the reader.
  const counts = new Map<string, number>();
  for (const r of rs) {
    if (!r.evidence) continue;
    counts.set(r.evidence, (counts.get(r.evidence) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestN = 1;
  for (const [text, n] of counts) {
    if (n > bestN) { best = text; bestN = n; }
  }
  return best;
}

/**
 * `transcriptText` is the raw session JSONL. When present, each Broken verdict
 * gets A4 "why it broke" context (the user message before it, whether the rules
 * file was in context, whether a compaction preceded it) read straight from it.
 */
/**
 * The observable buckets — a real checker (file/branch/command/claim/content)
 * reached a conclusion. Shown under "Checked". Judgment rules are the only ones
 * NOT here; they go to the collapsed "Not checked" group. "Never loaded" sits
 * above both, from the edited-rule-not-loaded signal (passed in), never a verdict.
 */
const CHECKED_BUCKETS: Bucket[] = [
  "FAIL", "RULE_NOT_VISIBLE", "UNCLEAR_EVIDENCE", "NOT_RUN", "PASS", "NOT_APPLICABLE",
];

export function generateReport(results: CheckResult[], meta: ReportMeta, transcriptText?: string, neverLoaded?: string[]): string {
  const clean = results.map(sanitize);
  const lines: string[] = [];
  lines.push(`RuleReceipt · ${meta.ruleCount} rules checked`);
  lines.push("─".repeat(40));

  // GROUP 1 — Never loaded (top). Advisory, NOT a verdict and NOT counted: a file
  // one of these rules covers was edited, but the session shows no record of the
  // rule being loaded first. Sourced from the edited-rule-not-loaded signal.
  if (neverLoaded && neverLoaded.length > 0) {
    lines.push("");
    lines.push(`⚠ Never loaded (${neverLoaded.length})`);
    lines.push("  advisory, not a verdict — a file these rules cover was edited, with no record the rule was loaded first");
    for (const t of neverLoaded) lines.push(`  • ${t}`);
  }

  // GROUP 2 — Checked (observable rules). Only emit the header when something
  // landed here, so a judgment-only report doesn't show an empty "Checked".
  const checkedTotal = clean.filter((r) => CHECKED_BUCKETS.includes(bucketOf(r))).length;
  if (checkedTotal > 0) {
    lines.push("");
    lines.push(`Checked — observable rules (${checkedTotal})`);
  }
  for (const bucket of CHECKED_BUCKETS) {
    const inBucket = clean.filter((r) => bucketOf(r) === bucket);
    if (inBucket.length === 0) continue;

    lines.push("");
    lines.push(`${BUCKET_LABEL[bucket]} (${inBucket.length})`);

    // A hoisted section states its status once in the heading, so the rows
    // carry only the rules. Repeating "? UNCLEAR" on all 13 lines beneath
    // "Needs your judgment (13)" is the same repetition one size smaller.
    const shared = sharedEvidence(inBucket);
    if (shared) {
      lines.push(`  ${shared}`);
      lines.push("");
      for (const r of inBucket) {
        lines.push(`  ${ruleLabel(r, clean)}`);
        const loc = locationOf(r);
        if (loc) lines.push(`    ↳ ${loc}`);
        // An entry that does not share the hoisted text still says its own
        // piece — that difference is the only per-rule information there is.
        if (r.evidence && r.evidence !== shared) lines.push(`    ${r.evidence}`);
        if (r.ceiling) lines.push(`    this means: ${r.ceiling}`);
      }
      continue;
    }

    for (const r of inBucket) {
      lines.push(`${MARK[r.status]} ${r.status.padEnd(7)} ${ruleLabel(r, clean)}`);
      const loc = locationOf(r);
      if (loc) lines.push(`  ↳ ${loc}`);
      if (r.evidence) lines.push(`  evidence: ${r.evidence}`);
      // What this method was ALLOWED to conclude, travelling with the
      // verdict. A text scan may say it saw no occurrence of a spelling; it
      // may not say the act did not happen. That distinction shipped for six
      // versions as a PASS on a session that ran `git push -f`.
      if (r.ceiling) lines.push(`  this means: ${r.ceiling}`);
      // "Rule not visible": not a violation. Say plainly why, and the fix.
      if (r.notVisible) {
        lines.push(`  not a violation: the agent never had this rule in context at that moment.`);
        lines.push(`  fix: ${r.notVisible.fix}`);
      }
      // A4: why it broke — the context around a PROVEN break (one that WAS
      // visible). Skipped for a not-visible result, which shows its own fix above.
      if (r.status === "FAIL" && !r.notVisible && transcriptText && r.evidence) {
        for (const l of renderBreakContext(breakContext(transcriptText, r.evidence))) lines.push(l);
      }
    }
  }

  // GROUP 3 — Not checked: judgment rules, COLLAPSED. Nothing in a transcript
  // settles these; they never affect the counts or the exit code. Shown
  // compactly (header + titles) so a wordy rules file can't read as "mostly
  // checked". With --llm each carries its own grade — a labelled OPINION, never
  // a verdict, and it cannot change a count or an exit code.
  const judgment = clean.filter((r) => bucketOf(r) === "UNCLEAR_JUDGMENT");
  if (judgment.length > 0) {
    lines.push("");
    lines.push(`Not checked — needs your judgment (${judgment.length})   [collapsed; run --llm for a labelled opinion, or --html]`);
    const shared = sharedEvidence(judgment);
    lines.push(`  ${shared ?? "nothing in the transcript settles these — a human (or --llm) decides"}`);
    for (const r of judgment) {
      lines.push(`  • ${ruleLabel(r, clean)}`);
      if (r.evidence && r.evidence !== shared) lines.push(`      ${r.evidence}`);
    }
  }

  // GROUP 4 — Not checkable from a session: rules about intent/mindset/care that
  // NO transcript can settle. Separate from "needs judgment" so they are not
  // mistaken for a gap the tool could have closed. Never counted, no exit effect.
  const notCheckable = clean.filter((r) => bucketOf(r) === "NOT_CHECKABLE");
  if (notCheckable.length > 0) {
    lines.push("");
    lines.push(`Not checkable from a session (${notCheckable.length})   [about intent or style — a transcript can't confirm these]`);
    for (const r of notCheckable) {
      lines.push(`  • ${ruleLabel(r, clean)}`);
    }
  }

  // JUDGED BY CLAUDE — opinions on the unresolved rules, supplied via
  // --judgments. Shown, never counted; never in summaryLine; never in the exit
  // code. Placed after the real verdicts so nothing reads it as one.
  const judged = clean.filter((r) => r.judgment);
  if (judged.length > 0) {
    lines.push("");
    lines.push(`${JUDGE_LABEL} — ${JUDGE_NOTE} (${judged.length})`);
    for (const r of judged) {
      const j = r.judgment!;
      lines.push(`  ${judgeGlyph(j.verdict)} ${judgeVerdictLabel(j.verdict)} (judged) · ${ruleLabel(r, clean)}`);
      if (j.reason) lines.push(`      why: ${stripControlChars(j.reason)}`);
      if (j.quote) lines.push(`      > ${stripControlChars(j.quote)}`);
    }
  }

  lines.push("");
  lines.push("─".repeat(40));
  lines.push(summaryLine(clean));

  const hash = computeTranscriptHash(meta.sessionFilePath);
  lines.push(hash ? `verify: sha256:${hash.slice(0, 16)}...` : "verify: no session file (demo data)");
  lines.push(`checked: ${new Date().toISOString()}`);

  return lines.join("\n");
}

/**
 * Makes a value safe to place inside a markdown table cell.
 *
 * The previous version escaped only `|`, which broke a real table three
 * separate ways (first found by CodeQL js/incomplete-sanitization, the
 * other two while fixing it):
 *
 * 1. Backslash was not escaped, so evidence containing a literal `\|`
 *    became `\\|` — rendering as a backslash followed by a live column
 *    separator, splitting the row. Backslash must be escaped FIRST, or
 *    it re-escapes the pipes added afterwards.
 * 2. The rule TITLE was not escaped at all, so any rule whose title
 *    contains a pipe broke the table. Titles come from a user's
 *    CLAUDE.md, and pipes appear naturally in shell examples.
 * 3. Newlines were not handled. stripControlChars deliberately keeps
 *    `\n` so multi-line evidence stays readable in the terminal, but a
 *    newline inside a table cell ends the row and destroys everything
 *    below it. Rendered as a literal <br> instead.
 */
function escapeMarkdownCell(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, "<br>");
}

export function generateMarkdownReport(results: CheckResult[], meta: ReportMeta): string {
  const clean = results.map(sanitize);
  const lines: string[] = [];
  lines.push(`**RuleReceipt** · ${meta.ruleCount} rules checked · ${summaryLine(clean)}`);
  lines.push("");
  lines.push("| Status | Rule | Evidence |");
  lines.push("|---|---|---|");
  for (const r of clean) {
    const evidence = escapeMarkdownCell(r.evidence || "");
    const loc = locationOf(r);
    const label = loc ? `${ruleLabel(r, clean)}<br>\`${loc}\`` : ruleLabel(r, clean);
    lines.push(`| ${MARK[r.status]} ${r.status} | ${escapeMarkdownCell(label)} | ${evidence} |`);
  }
  const judged = clean.filter((r) => r.judgment);
  if (judged.length > 0) {
    lines.push("");
    lines.push(`**${JUDGE_LABEL}** — ${JUDGE_NOTE}`);
    lines.push("");
    lines.push("| Opinion | Rule | Why | Quote |");
    lines.push("|---|---|---|---|");
    for (const r of judged) {
      const j = r.judgment!;
      lines.push(`| ${judgeGlyph(j.verdict)} ${judgeVerdictLabel(j.verdict)} (judged) | ${escapeMarkdownCell(ruleLabel(r, clean))} | ${escapeMarkdownCell(j.reason)} | ${escapeMarkdownCell(j.quote)} |`);
    }
  }
  lines.push("");
  const hash = computeTranscriptHash(meta.sessionFilePath);
  lines.push(hash ? `\`verify: sha256:${hash.slice(0, 16)}...\` · checked ${new Date().toISOString()}` : `demo data · checked ${new Date().toISOString()}`);

  return lines.join("\n");
}

/**
 * Machine-readable output for CI, a GitHub Action, or any other consumer.
 *
 * `schema` is versioned deliberately: this is a contract other tools will
 * parse, so a breaking shape change must bump it rather than silently move
 * fields under callers. The full (untruncated) sha256 is included so a
 * consumer can `rulereceipt verify` the session independently — the human
 * reports only show a prefix. Rule text and evidence are sanitized the same
 * way as every other output: a hostile CLAUDE.md does not get to smuggle
 * control characters through the JSON either.
 */
export interface DiffFindings {
  ran: boolean;
  blocking: CheckResult[];
  warned: CheckResult[];
}

export function generateJsonReport(results: CheckResult[], meta: ReportMeta, toolVersion: string, editedRuleFiles: string[] = [], judgeQuoteFailures = 0, diffFindings?: DiffFindings): string {
  const clean = results.map(sanitize);
  const count = (s: CheckResult["status"]): number => clean.filter((r) => r.status === s).length;
  const report = {
    tool: "rulereceipt",
    schema: 1,
    version: toolVersion,
    generatedAt: new Date().toISOString(),
    session: {
      path: meta.sessionFilePath,
      sha256: computeTranscriptHash(meta.sessionFilePath),
    },
    // Rules/settings files the session itself edited (a NOTE, not a verdict):
    // the verdicts are against the rules as they are now.
    agentEditedRuleFiles: editedRuleFiles,
    // Canonical counts from the shared summarize() — identical to the terminal,
    // HTML, timeline and PR-comment surfaces (enforced by the cross-surface
    // parity gate). `unclear` stays as the legacy BROAD total for back-compat.
    summary: (() => {
      const c = summarize(clean);
      return {
        total: clean.length,
        pass: c.followed,
        // A "rule not visible" FAIL is never counted as broken — same everywhere.
        fail: c.notFollowed,
        couldntTell: c.couldntTell,
        needsJudgment: c.needsJudgment,
        notRun: c.notRun,
        didntApply: c.notApplicable,
        ruleNotVisible: c.notVisible,
        notCheckable: c.notCheckable,
        unclear: count("UNCLEAR"),
      };
    })(),
    results: clean.map((r) => ({
      ruleId: r.ruleId,
      ruleTitle: r.ruleTitle,
      ruleSource: r.ruleSource,
      ...(r.notVisible ? { notVisible: r.notVisible } : {}),
      // Absolute path + 1-based line of the rule's heading, when unambiguous
      // (see attachSourceLocation). A consumer can jump straight to the rule.
      sourcePath: r.sourcePath ?? null,
      sourceLine: r.sourceLine ?? null,
      status: r.status,
      outcome: r.outcome ?? null,
      method: r.method ?? null,
      needsHuman: r.needsHuman ?? false,
      evidence: r.evidence,
      // A "judged by Claude" opinion, present ONLY on unresolved rules and only
      // when --judgments supplied one. Opinion, never a verdict — it is absent
      // from `summary` and never affects the exit code.
      ...(r.judgment ? { judgment: r.judgment } : {}),
      // Starting context for the plugin's judge subagent, present only under
      // --judge-context on unresolved rules. Never a verdict or a count.
      ...(r.judgeContext ? { judgeContext: r.judgeContext } : {}),
    })),
    // Top-level opinion layer, kept OUT of `summary` so no consumer counts it.
    // Absent entirely when no judgments were attached.
    ...(clean.some((r) => r.judgment)
      ? {
          judged: {
            by: "claude",
            note: JUDGE_NOTE,
            count: clean.filter((r) => r.judgment).length,
            // PASS/FAIL opinions whose quote did not appear verbatim in the
            // session, downgraded to UNCLEAR. The tool's accuracy check on the
            // judge — a non-zero number means the judge over-claimed.
            quoteVerificationFailures: judgeQuoteFailures,
          },
        }
      : {}),
    // Content rules evaluated against the uncommitted git diff (feature 17),
    // present ONLY under `check --diff`. A separate signal from the session
    // verdicts above (different question); each finding is a deterministic FAIL
    // whose `severity` came from the project config. Absent without --diff, so a
    // normal --json run is byte-for-byte unchanged.
    ...(diffFindings
      ? {
          diff: {
            ran: diffFindings.ran,
            base: "HEAD",
            findings: [
              ...diffFindings.blocking.map(sanitize).map((r) => ({
                ruleId: r.ruleId,
                ruleTitle: r.ruleTitle,
                ruleSource: r.ruleSource,
                severity: "error" as const,
                evidence: r.evidence,
              })),
              ...diffFindings.warned.map(sanitize).map((r) => ({
                ruleId: r.ruleId,
                ruleTitle: r.ruleTitle,
                ruleSource: r.ruleSource,
                severity: "warning" as const,
                evidence: r.evidence,
              })),
            ],
          },
        }
      : {}),
  };
  return JSON.stringify(report, null, 2);
}
