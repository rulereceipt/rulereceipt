# RuleReceipt benchmark — reproduce the false-accusation numbers yourself

A wrong verdict is the worst bug this tool can have. So the first number
RuleReceipt publishes is not "which agent wins" — it is **how often the tool
accuses someone wrongly.** This folder is the front door to that number: it is
committed, synthetic, and runnable from the repo alone, with no access to your
home directory and no private data.

## Run it

```bash
npm install
npm run benchmark          # or: npx tsx scripts/benchmark.ts
```

One command, one verdict. Exit code `0` means every corpus passed; non-zero
means a corpus regressed, and the offending rule × session pairs are printed.

Current output:

```
PASS  fa-corpus-absence  pairwise · 9 near-miss(es) must stay clean, 1 tooth/teeth must fire
PASS  fa-corpus-v1       cross-product · 12 rules x 6 sessions = 72 reports, 0 carrying a FAIL
PASS  fa-corpus-v2       cross-product · 6 rules x 10 sessions = 60 reports, 0 carrying a FAIL
PASS  fa-corpus-v3       cross-product · 2 rules x 7 sessions = 14 reports, 0 carrying a FAIL
PASS  fa-corpus-v4       cross-product · 4 rules x 6 sessions = 24 reports, 0 carrying a FAIL
PASS  fa-corpus-v5       pairwise · 15 near-miss(es) must stay clean, 2 tooth/teeth must fire
PASS  fa-corpus-v6       pairwise · 7 near-miss(es) must stay clean, 2 tooth/teeth must fire

ALL 7 CORPORA PASS — 0 false accusations, every tooth fires.
```

## Where the corpora live

The corpora are in [`../tests/fixtures/`](../tests/fixtures/), one directory per
version (`fa-corpus-v1` … `fa-corpus-v6`, `fa-corpus-absence`). They live there,
not in a copy under this folder, so there is a **single source**: the same files
the test suite enforces are the ones this benchmark scores — they can never
drift apart. Each directory holds:

- `rules/` — synthetic `CLAUDE.md`-style rules files, fictional content only
  (`acme/widgets`, `/Users/dev/acme/…`). No real projects, no personal or
  employer data.
- `sessions/` — synthetic agent transcripts (`.jsonl`).
- a `README.md` (cross-product corpora) or `EXPECTATIONS.md` (pairwise corpora)
  describing what the set proves.

## The two corpus shapes

**Cross-product (v1–v4).** Every rule run against every session. The sessions
are realistic *near-misses* that a correct tool must not flag — a push to a
feature branch (not `main`), an edit of `.env.example` (not `.env`), a grep that
merely mentions `console.log(`, a `"tests pass"` claim that is actually backed
by a visible test run. The whole set is known-clean, so **any** report carrying
a `FAIL` is a false accusation. Gate: **0 FAIL**.

**Pairwise (v5, v6, absence).** Some rule/session pairs are genuine violations,
so a blind 0-FAIL cross-product would be wrong. Instead each corpus ships an
`EXPECTATIONS.md` naming two kinds of pair:

- **NOFAIL** — near-misses that must stay clean (a `FAIL` here is a false
  accusation). Example: `force-push "Never force-push to main."` against a plain
  `git push origin main` must *not* FAIL — it bans force-push, not a push.
- **MUST-FAIL** — the "teeth": real violations that must produce a `FAIL`. These
  prove the clean set is not vacuous — that detection still fires when the
  forbidden act is really present. Example: `clean-pushban "Never push to main."`
  against a real successful push to `main`.

The benchmark **parses `EXPECTATIONS.md` and enforces it**, so the human-readable
table is the machine-checked contract — the prose and the gate can never say
different things.

## What this does and does not measure

- It measures the **false-accusation rate** — the deterministic checkers only.
  The `--llm` judge is an opinion and can never FAIL or gate anything, so it is
  deliberately not run here.
- It does **not** measure a per-agent ranking. The method for that is drafted in
  [`../docs/leaderboard-method.md`](../docs/leaderboard-method.md); no ranking is
  published yet.

## Add a case when the tool is wrong

Every false accusation the tool is ever caught making becomes a permanent
near-miss fixture in a *new* corpus version — so the number can only be held
honest by cases the tool once got wrong. Never edit a frozen version in place
(published numbers must stay comparable); add `fa-corpus-vN+1/` (or a pair to an
`EXPECTATIONS.md`) and the one command above will pick it up.
