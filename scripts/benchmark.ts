/**
 * The public reproduce benchmark — one command, repo-only, no home scan.
 *
 *   npx tsx scripts/benchmark.ts         (or: npm run benchmark)
 *
 * Runs every committed false-accusation corpus under tests/fixtures/fa-corpus-*
 * through the real deterministic checkers and prints one verdict. The corpora
 * are synthetic and versioned, so anyone can reproduce the published numbers
 * from the repo alone — see benchmark/README.md.
 *
 * Two corpus shapes, both scored here (pure core: src/benchmark.ts):
 *   - cross-product (v1-v4): a README.md, no EXPECTATIONS. Every rule x every
 *     session; the set is known-clean, so ANY report carrying a FAIL is a false
 *     accusation. Gate: 0 FAIL.
 *   - pairwise (v5/v6/absence): an EXPECTATIONS.md naming NOFAIL near-misses
 *     (must stay clean) and MUST-FAIL teeth (must fire). The document is the
 *     contract; this reads it and enforces it. Gate: 0 false accusations AND
 *     every tooth fires.
 *
 * Exit 0 only if every corpus passes. This is a GATE (exit code), never a grep.
 */
import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseClaudeMd } from "../src/parsers/readClaudeMd.js";
import { readTranscriptFromFile } from "../src/parsers/transcriptParser.js";
import { classifyRules } from "../src/checks/classify.js";
import { runDeterministicChecks } from "../src/checks/deterministicChecks.js";
import { runIfEditThenTestChecks } from "../src/checks/ifEditThenTest.js";
import { runGitBranchPolicyChecks } from "../src/checks/gitBranchPolicy.js";
import { runCodeContentChecks } from "../src/checks/codeContent.js";
import { runFileLifecycleChecks } from "../src/checks/fileLifecycle.js";
import { runClaimEvidenceChecks } from "../src/checks/claimEvidence.js";
import {
  parseExpectations,
  evaluateCrossProduct,
  evaluatePairwise,
} from "../src/benchmark.js";
import type { CheckResult, TranscriptEvent } from "../src/types.js";

const FIX = join(process.cwd(), "tests", "fixtures");

/** The same deterministic checkers the product runs — never the LLM judge
 *  (an opinion can never gate). Returns the evidence text of each FAIL. */
function makeChecker(corpusDir: string) {
  const sessionCache = new Map<string, TranscriptEvent[]>();
  const parseSession = (sf: string): TranscriptEvent[] => {
    const cached = sessionCache.get(sf);
    if (cached) return cached;
    const events = readTranscriptFromFile(join(corpusDir, "sessions", sf));
    sessionCache.set(sf, events);
    return events;
  };
  return (ruleFile: string, sessionFile: string): string[] => {
    const rules = parseClaudeMd(join(corpusDir, "rules", ruleFile), "project");
    const cls = classifyRules(rules);
    const of = (k: string) => cls.filter((c) => c.kind === k) as never;
    const events = parseSession(sessionFile);
    const results: CheckResult[] = [
      ...runDeterministicChecks(of("deterministic"), events),
      ...runIfEditThenTestChecks(of("ifEditThenTest"), events),
      ...runGitBranchPolicyChecks(of("gitBranchPolicy"), events),
      ...runCodeContentChecks(of("codeContent"), events),
      ...runFileLifecycleChecks(of("fileLifecycle"), events),
      ...runClaimEvidenceChecks(of("claimEvidence"), events),
    ];
    return results.filter((r) => r.status === "FAIL").map((r) => r.evidence);
  };
}

const list = (dir: string, ext: string) =>
  readdirSync(dir).filter((f) => f.endsWith(ext) && statSync(join(dir, f)).isFile()).sort();

const corpora = readdirSync(FIX)
  .filter((d) => d.startsWith("fa-corpus-") && statSync(join(FIX, d)).isDirectory())
  .sort();

if (corpora.length === 0) {
  console.error("No fa-corpus-* directories under tests/fixtures — nothing to reproduce.");
  process.exit(1);
}

console.log("RuleReceipt false-accusation benchmark — committed, synthetic, repo-only.\n");
let allOk = true;

for (const name of corpora) {
  const dir = join(FIX, name);
  const check = makeChecker(dir);
  const ruleFiles = list(join(dir, "rules"), ".md");
  const sessionFiles = list(join(dir, "sessions"), ".jsonl");
  const expPath = join(dir, "EXPECTATIONS.md");
  // A corpus is pairwise only if its EXPECTATIONS.md actually yields pairs; an
  // EXPECTATIONS.md that documents a 0-FAIL cross-product (e.g. v4) parses to
  // zero pairs and must fall through to the cross-product path, never pass
  // vacuously with nothing checked.
  const pairs = existsSync(expPath) ? parseExpectations(readFileSync(expPath, "utf8")) : [];

  if (pairs.length > 0) {
    // pairwise: enforce the EXPECTATIONS.md contract
    const res = evaluatePairwise(pairs, check);
    const ok = res.ok;
    allOk = allOk && ok;
    console.log(
      `${ok ? "PASS" : "FAIL"}  ${name.padEnd(18)} pairwise · ${res.nofail} near-miss(es) must stay clean, ${res.mustFail} tooth/teeth must fire`
    );
    for (const fa of res.falseAccusations) {
      console.log(`        FALSE ACCUSATION: ${fa.rule} x ${fa.session} — "${(fa.evidence ?? "").replace(/\s+/g, " ").slice(0, 100)}"`);
    }
    for (const mt of res.missedTeeth) {
      console.log(`        MISSED VIOLATION: ${mt.rule} x ${mt.session} stayed clean (the teeth prove the set is not vacuous)`);
    }
  } else {
    // cross-product: synthetic & known-clean, so any FAIL is a false accusation
    const res = evaluateCrossProduct(ruleFiles, sessionFiles, check);
    allOk = allOk && res.ok;
    console.log(
      `${res.ok ? "PASS" : "FAIL"}  ${name.padEnd(18)} cross-product · ${ruleFiles.length} rules x ${sessionFiles.length} sessions = ${res.reports} reports, ${res.withFail} carrying a FAIL`
    );
    for (const { text, count } of res.failTexts.slice(0, 8)) {
      console.log(`        FALSE ACCUSATION (${count}x): ${text.replace(/\s+/g, " ").slice(0, 100)}`);
    }
  }
}

console.log("");
if (!allOk) {
  console.error("BENCHMARK FAILED — a corpus regressed. See the lines above.");
  process.exit(1);
}
console.log(`ALL ${corpora.length} CORPORA PASS — 0 false accusations, every tooth fires.`);
