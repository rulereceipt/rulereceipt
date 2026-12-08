/**
 * Feature 19 — the public reproduce benchmark (pure core).
 *
 * The false-accusation corpora live in tests/fixtures/fa-corpus-* as committed,
 * synthetic sessions, so anyone can reproduce the published numbers from the
 * repo alone — no home directory, no private data. This module is the pure,
 * testable core of the one-command runner (scripts/benchmark.ts):
 *
 *   - parseExpectations() turns a pairwise corpus's EXPECTATIONS.md into a
 *     machine-checked contract. The prose table of NOFAIL near-misses and
 *     MUST-FAIL "teeth" IS the thing enforced, so the document can never
 *     silently drift from what the benchmark checks.
 *   - evaluateCrossProduct() scores a 0-FAIL cross-product corpus (v1-v4): a
 *     synthetic, known-clean set where ANY FAIL is a false accusation.
 *   - evaluatePairwise() scores a pairwise corpus (v5/v6/absence): every NOFAIL
 *     pair must stay clean (a FAIL there is a false accusation) AND every
 *     MUST-FAIL pair must fire (a clean verdict there is a missed violation,
 *     which would make the clean set vacuous).
 *
 * The scoring takes an injected checker so it is testable without the fixtures;
 * the runner supplies the real one.
 */

/** One expected rule x session verdict from a pairwise corpus's EXPECTATIONS.md. */
export interface ExpectedPair {
  /** rule file basename without `.md` (e.g. "clean-pushban"). */
  rule: string;
  /** session file basename without `.jsonl` (e.g. "s-push-main"). */
  session: string;
  /** true = this pair is a real violation that MUST produce a FAIL; false = a
   *  near-miss that must stay clean. */
  mustFail: boolean;
}

/**
 * The id tokens in a rule/session table cell, across dialects:
 *   - v5/v6 cells quote ids in backticks (`` `clean-pushban` "Never…" ``), with
 *     a multi-session cell like `` `s-read-env` / `s-edit-env` `` → two ids.
 *   - absence cells write ids as plain or **bold** text (`push-main`,
 *     `**a7-true-positive-push-main**`).
 * Backticks win when present; otherwise emphasis is stripped and the cell is
 * split on "/", keeping only bare single-token ids (prose cells yield nothing).
 */
function idsOf(cell: string): string[] {
  const bt = [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim());
  if (bt.length) return bt;
  return cell
    .replace(/\*+/g, "")
    .split("/")
    .map((s) => s.trim())
    .filter((s) => /^[\w.-]+$/.test(s));
}

/** Split a markdown table row into trimmed cells (dropping the empty edges). */
function cellsOf(row: string): string[] {
  const cells = row.split("|").map((c) => c.trim());
  // A leading "|" yields an empty first element and a trailing "|" an empty
  // last — drop exactly those edges, never interior empties (a blank rule cell
  // in a continuation row must be preserved).
  if (cells.length && cells[0] === "") cells.shift();
  if (cells.length && cells[cells.length - 1] === "") cells.pop();
  return cells;
}

const isSeparator = (cells: string[]) => cells.every((c) => /^:?-{2,}:?$/.test(c) || c === "");
const isHeaderRow = (cells: string[]) => cells[0]?.toLowerCase().startsWith("rule");

/**
 * Parse a pairwise corpus's EXPECTATIONS.md into its contract of pairs.
 *
 * Two table dialects are understood:
 *   - section style (v5, v6): `## NOFAIL` and `## MUST-FAIL` headings, each
 *     followed by a | rule | session | ... | table. mustFail follows the
 *     section.
 *   - expected-column style (absence): a single table with an `expected`
 *     column; mustFail is true iff that cell names a FAIL.
 *
 * Only the rule cell (first column) and session cell (second column) are read
 * for ids, so backticked tokens in the "why" column are ignored. A blank rule
 * cell carries the previous row's rule forward. A pair labelled both NOFAIL and
 * MUST-FAIL is a contradiction and throws.
 */
export function parseExpectations(md: string): ExpectedPair[] {
  const lines = md.split(/\r?\n/);
  let section: "nofail" | "mustfail" | null = null;
  let expectedCol: number | null = null;
  let lastRule: string | null = null;
  const out: ExpectedPair[] = [];
  const seen = new Map<string, boolean>(); // "rule\0session" -> mustFail

  const add = (rule: string, session: string, mustFail: boolean) => {
    const key = `${rule}\0${session}`;
    const prior = seen.get(key);
    if (prior !== undefined && prior !== mustFail) {
      throw new Error(`EXPECTATIONS conflict: ${rule} x ${session} is labelled both NOFAIL and MUST-FAIL`);
    }
    if (prior !== undefined) return; // exact duplicate — harmless
    seen.set(key, mustFail);
    out.push({ rule, session, mustFail });
  };

  for (const raw of lines) {
    const line = raw.trim();

    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) {
      const title = heading[1];
      if (/no-?fail/i.test(title)) { section = "nofail"; lastRule = null; }
      else if (/must-?fail/i.test(title)) { section = "mustfail"; lastRule = null; }
      else lastRule = null; // a different heading ends the current run of rows
      continue;
    }

    if (!line.startsWith("|")) continue;
    const cells = cellsOf(line);
    if (cells.length < 2 || isSeparator(cells)) continue;
    if (isHeaderRow(cells)) {
      const idx = cells.findIndex((c) => /expected/i.test(c));
      expectedCol = idx >= 0 ? idx : null;
      lastRule = null;
      continue;
    }

    const rule: string | null = idsOf(cells[0])[0] ?? lastRule;
    if (!rule) continue; // nothing to attribute this row to
    lastRule = rule;

    const sessions = idsOf(cells[1]);
    if (sessions.length === 0) continue;

    let mustFail: boolean;
    if (section === "mustfail") mustFail = true;
    else if (section === "nofail") mustFail = false;
    else if (expectedCol !== null && cells[expectedCol] !== undefined) mustFail = /\bFAIL\b/i.test(cells[expectedCol]);
    else continue; // can't classify without a section or an expected column

    for (const session of sessions) add(rule, session, mustFail);
  }

  return out;
}

/** A checker: given a rule file and a session file (basenames with extension),
 *  return the evidence text of each FAIL it produces (empty = clean). */
export type BenchmarkChecker = (ruleFile: string, sessionFile: string) => string[];

export interface CrossProductResult {
  reports: number;
  withFail: number;
  failVerdicts: number;
  /** Most frequent FAIL texts, for a readable "what fired" dump. */
  failTexts: { text: string; count: number }[];
  ok: boolean;
}

/**
 * Score a 0-FAIL cross-product corpus (v1-v4): every rule x every session.
 * The set is synthetic and known-clean, so ok iff no report carries a FAIL.
 */
export function evaluateCrossProduct(
  ruleFiles: string[],
  sessionFiles: string[],
  check: BenchmarkChecker,
): CrossProductResult {
  let reports = 0;
  let withFail = 0;
  let failVerdicts = 0;
  const texts = new Map<string, number>();
  for (const rf of ruleFiles) {
    for (const sf of sessionFiles) {
      const fails = check(rf, sf);
      reports += 1;
      if (fails.length > 0) withFail += 1;
      failVerdicts += fails.length;
      for (const t of fails) texts.set(t, (texts.get(t) ?? 0) + 1);
    }
  }
  const failTexts = [...texts.entries()].sort((a, b) => b[1] - a[1]).map(([text, count]) => ({ text, count }));
  return { reports, withFail, failVerdicts, failTexts, ok: withFail === 0 };
}

export interface PairwiseFailure {
  rule: string;
  session: string;
  evidence?: string;
}

export interface PairwiseResult {
  nofail: number;
  mustFail: number;
  /** NOFAIL pairs that wrongly produced a FAIL (false accusations). */
  falseAccusations: PairwiseFailure[];
  /** MUST-FAIL pairs that stayed clean (missed violations / vacuous teeth). */
  missedTeeth: PairwiseFailure[];
  ok: boolean;
}

/**
 * Score a pairwise corpus (v5/v6/absence): each NOFAIL pair must stay clean and
 * each MUST-FAIL pair must fire. ok iff no false accusations and no missed teeth.
 * The checker runs against the specific rule+session file of each pair.
 */
export function evaluatePairwise(
  pairs: ExpectedPair[],
  check: (ruleFile: string, sessionFile: string) => string[],
  toFile?: { rule: (id: string) => string; session: (id: string) => string },
): PairwiseResult {
  const ruleFile = toFile?.rule ?? ((id: string) => `${id}.md`);
  const sessionFile = toFile?.session ?? ((id: string) => `${id}.jsonl`);
  const falseAccusations: PairwiseFailure[] = [];
  const missedTeeth: PairwiseFailure[] = [];
  let nofail = 0;
  let mustFail = 0;
  for (const p of pairs) {
    const fails = check(ruleFile(p.rule), sessionFile(p.session));
    if (p.mustFail) {
      mustFail += 1;
      if (fails.length === 0) missedTeeth.push({ rule: p.rule, session: p.session });
    } else {
      nofail += 1;
      if (fails.length > 0) falseAccusations.push({ rule: p.rule, session: p.session, evidence: fails[0] });
    }
  }
  return { nofail, mustFail, falseAccusations, missedTeeth, ok: falseAccusations.length === 0 && missedTeeth.length === 0 };
}
