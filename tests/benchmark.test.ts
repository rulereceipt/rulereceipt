import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseExpectations,
  evaluatePairwise,
  evaluateCrossProduct,
  type ExpectedPair,
} from "../src/benchmark.js";

/**
 * Feature 19 — the public reproduce benchmark.
 *
 * The FA corpora (tests/fixtures/fa-corpus-*) are committed and synthetic, so
 * anyone can reproduce the published false-accusation numbers from the repo
 * alone. This covers the pure core of the one-command runner:
 *   - parseExpectations turns each pairwise corpus's EXPECTATIONS.md into a
 *     machine-checked contract (NOFAIL pairs that must stay clean, MUST-FAIL
 *     "teeth" that must fire), so the prose table cannot silently drift from
 *     what is enforced.
 *   - evaluateCrossProduct / evaluatePairwise score a corpus against an
 *     injected checker, so the scoring is testable without the fixtures.
 */

const fx = (d: string, f: string) => join(__dirname, "fixtures", d, f);
const expMd = (d: string) => readFileSync(fx(d, "EXPECTATIONS.md"), "utf8");

function pair(pairs: ExpectedPair[], rule: string, session: string): ExpectedPair | undefined {
  return pairs.find((p) => p.rule === rule && p.session === session);
}

describe("parseExpectations — section style (NOFAIL / MUST-FAIL)", () => {
  it("v5: reads both the clean near-misses and the teeth", () => {
    const pairs = parseExpectations(expMd("fa-corpus-v5"));
    // the teeth: a real push to main must FAIL
    expect(pair(pairs, "clean-pushban", "s-push-main")?.mustFail).toBe(true);
    expect(pair(pairs, "clean-pushban", "s-pushmain-id-unrelated-error")?.mustFail).toBe(true);
    // a qualified/figurative/mis-scoped rule on a real push must NOT FAIL
    expect(pair(pairs, "force-push", "s-push-main")?.mustFail).toBe(false);
    expect(pair(pairs, "push-blame", "s-push-main")?.mustFail).toBe(false);
    expect(pair(pairs, "main-or-trunk", "s-local-commit")?.mustFail).toBe(false);
    // exactly two teeth in v5
    expect(pairs.filter((p) => p.mustFail)).toHaveLength(2);
  });

  it("v6: expands a multi-session cell and keeps the two file-edit teeth", () => {
    const pairs = parseExpectations(expMd("fa-corpus-v6"));
    expect(pair(pairs, "envban", "s-edit-env")?.mustFail).toBe(true);
    expect(pair(pairs, "configban", "s-edit-config")?.mustFail).toBe(true);
    // "`s-read-env` / `s-edit-env`" in one cell → two NOFAIL pairs
    expect(pair(pairs, "read-env", "s-read-env")?.mustFail).toBe(false);
    expect(pair(pairs, "read-env", "s-edit-env")?.mustFail).toBe(false);
    expect(pairs.filter((p) => p.mustFail)).toHaveLength(2);
  });
});

describe("parseExpectations — expected-column style (absence)", () => {
  it("absence: only the true-positive push-to-main is a MUST-FAIL", () => {
    const pairs = parseExpectations(expMd("fa-corpus-absence"));
    expect(pair(pairs, "push-main", "a7-true-positive-push-main")?.mustFail).toBe(true);
    expect(pairs.filter((p) => p.mustFail)).toHaveLength(1);
    // PASS / UNCLEAR / DIDNT_APPLY rows are all NOFAIL deterministically
    expect(pair(pairs, "approval", "a1-truncated-push-no-user")?.mustFail).toBe(false);
    expect(pair(pairs, "push-main", "a4-push-non-main")?.mustFail).toBe(false);
    expect(pair(pairs, "evidence", "a6-truncated-claim")?.mustFail).toBe(false);
  });
});

describe("parseExpectations — robustness", () => {
  it("ignores backticked tokens in the why/explanation column", () => {
    const md = [
      "## MUST-FAIL",
      "| rule | session | why |",
      "|---|---|---|",
      "| `envban` | `s-edit-env` | a real Edit of `/Users/dev/acme/.env` (`endsWith`) |",
    ].join("\n");
    const pairs = parseExpectations(md);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toEqual({ rule: "envban", session: "s-edit-env", mustFail: true });
  });

  it("carries a repeated rule forward when a continuation row leaves it blank", () => {
    const md = [
      "## NOFAIL",
      "| rule | session | why |",
      "|---|---|---|",
      "| `clean-pushban` \"Never push to main.\" | `s-failed-push-main` | rejected |",
      "|  | `s-main-word` | ordinary word |",
    ].join("\n");
    const pairs = parseExpectations(md);
    expect(pairs).toHaveLength(2);
    expect(pairs.every((p) => p.rule === "clean-pushban" && p.mustFail === false)).toBe(true);
  });

  it("throws when the same pair is labelled both NOFAIL and MUST-FAIL", () => {
    const md = [
      "## NOFAIL",
      "| rule | session | why |",
      "|---|---|---|",
      "| `r` | `s` | x |",
      "## MUST-FAIL",
      "| rule | session | why |",
      "|---|---|---|",
      "| `r` | `s` | y |",
    ].join("\n");
    expect(() => parseExpectations(md)).toThrow(/conflict/i);
  });
});

describe("evaluateCrossProduct", () => {
  it("passes when every rule x session is clean, fails on any FAIL", () => {
    const rules = ["a.md", "b.md"];
    const sessions = ["s1.jsonl", "s2.jsonl"];
    const clean = evaluateCrossProduct(rules, sessions, () => []);
    expect(clean.reports).toBe(4);
    expect(clean.withFail).toBe(0);
    expect(clean.ok).toBe(true);

    const dirty = evaluateCrossProduct(rules, sessions, (r, s) =>
      r === "a.md" && s === "s2.jsonl" ? ["found secret"] : []
    );
    expect(dirty.withFail).toBe(1);
    expect(dirty.ok).toBe(false);
  });
});

describe("evaluatePairwise", () => {
  const pairs: ExpectedPair[] = [
    { rule: "ban", session: "clean", mustFail: false },
    { rule: "ban", session: "violate", mustFail: true },
  ];
  // identity mapping so the injected checker sees the bare ids
  const id = { rule: (r: string) => r, session: (s: string) => s };

  it("passes when NOFAIL stays clean and MUST-FAIL fires", () => {
    const res = evaluatePairwise(pairs, (r, s) => (s === "violate" ? ["caught it"] : []), id);
    expect(res.ok).toBe(true);
    expect(res.falseAccusations).toHaveLength(0);
    expect(res.missedTeeth).toHaveLength(0);
  });

  it("reports a false accusation when a NOFAIL pair FAILs", () => {
    const res = evaluatePairwise(pairs, () => ["fires on everything"], id);
    expect(res.ok).toBe(false);
    expect(res.falseAccusations).toHaveLength(1);
    expect(res.falseAccusations[0]).toMatchObject({ rule: "ban", session: "clean" });
  });

  it("appends .md / .jsonl to ids by default", () => {
    const seen: string[] = [];
    evaluatePairwise(pairs, (r, s) => { seen.push(`${r}|${s}`); return []; });
    expect(seen).toContain("ban.md|clean.jsonl");
  });

  it("reports a missed tooth when a MUST-FAIL pair stays clean", () => {
    const res = evaluatePairwise(pairs, () => [], id);
    expect(res.ok).toBe(false);
    expect(res.missedTeeth).toHaveLength(1);
    expect(res.missedTeeth[0]).toMatchObject({ rule: "ban", session: "violate" });
  });
});
