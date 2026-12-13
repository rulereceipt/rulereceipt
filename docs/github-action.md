# RuleReceipt GitHub Action

Run RuleReceipt on every pull request: catch rule-file contradictions, verify a
committed receipt, and post one clear PR comment showing which rules were
followed, broken, skipped or unclear — with the quoted evidence line.

The action is free-tier only. It runs the public CLI (`audit`, `lint`,
`verify-receipt`, `pr-comment`). It never uploads a transcript and needs no
account. The Team dashboard (cross-repo trends, per-developer views, exports)
is a separate hosted service and is **not** part of this action.

## Why it verifies a receipt instead of "running check in CI"

`check` reads the agent's **session** — the transcript of what your coding
agent actually did. That session lives on the machine where the agent ran
(your laptop, your agentic runner). In an ordinary CI job there is no agent
session, so there is nothing for `check` to read. Pretending otherwise would
produce a green report on a session that was never examined — the most
misleading result this tool can give.

So the flow splits in two, honestly:

1. **Where the session is** (your machine, or an agentic CI step): run `check`
   and commit the **receipt** it prints.
2. **Where the session isn't** (normal CI): this action **verifies** that
   committed receipt — it is real, current, and passing — and posts the verdict
   on the PR.

If the session *is* available in CI (agentic runners, or you upload the
transcript), pass it with `--session` and CI re-derives the verdict instead of
trusting the receipt (see "No-trust mode" below).

## Copy-paste workflow

Save as `.github/workflows/rulereceipt.yml`:

```yaml
name: RuleReceipt
on:
  pull_request:

permissions:
  contents: read
  pull-requests: write   # only needed for the PR comment

jobs:
  rules:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: rulereceipt/rulereceipt@v1
        with:
          # Deterministic, no key, no session — runs on every PR:
          #   • audit-rules: how much of your CLAUDE.md is actually checkable
          #   • lint-rules:  contradictions ACROSS CLAUDE.md / AGENTS.md /
          #                  .cursorrules / .cursor/rules / copilot-instructions.md
          #                  (fails the build on a real contradiction)
          audit-rules: "true"
          lint-rules: "true"

          # The gate: verify a receipt produced locally with
          # `rulereceipt check --json > .rulereceipt/receipt.json` and committed.
          receipt: .rulereceipt/receipt.json
          max-age-days: "7"          # reject a stale receipt (optional)

          # Post one sticky PR comment: followed / broken / skipped / unclear,
          # with the quoted evidence line. Posting never fails the build.
          pr-comment: "true"
          github-token: ${{ github.token }}

          # Optional, ADVISORY only: the semantic CLAUDE.md↔AGENTS.md split-brain
          # read. An --llm opinion never fails CI.
          # anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
```

To produce the receipt locally before you open the PR:

```bash
rulereceipt check --json > .rulereceipt/receipt.json
git add .rulereceipt/receipt.json && git commit -m "rules: update receipt"
```

### Minimal variant (no receipt, no comment)

Even with nothing committed, the action is useful on day one — `lint-rules`
and `audit-rules` need no session and no key:

```yaml
      - uses: actions/checkout@v4
      - uses: rulereceipt/rulereceipt@v1
        # audit + deterministic cross-format contradiction lint only
```

## Inputs

| Input | Default | What it does | Can fail the build? |
|---|---|---|---|
| `version` | `latest` | npm dist-tag or exact version of the CLI to run | — |
| `working-directory` | `.` | where CLAUDE.md / the receipt live | — |
| `audit-rules` | `true` | session-independent checkability audit | No (informational) |
| `lint-rules` | `true` | deterministic cross-format contradiction lint | **Yes** (deterministic) |
| `receipt` | `""` | path to a committed receipt to verify; empty skips | **Yes** (deterministic) |
| `max-age-days` | `""` | reject a receipt older than N days | **Yes**, with `receipt` |
| `pr-comment` | `false` | post one sticky PR comment (followed/broken/skipped/unclear) | No (comment only) |
| `github-token` | `""` | token with `pull-requests: write`, for `pr-comment` | — |
| `anthropic-api-key` | `""` | opt-in CLAUDE.md↔AGENTS.md semantic read | **No** (advisory, `--llm` opinion) |

Rule that never bends: only **deterministic** checks (`lint`, `verify-receipt`)
fail a build. An `--llm` opinion is surfaced as a warning or a labelled comment
line and never changes the exit code.

## The PR comment

When `pr-comment: true` and a receipt is present on a `pull_request` run, the
action renders the receipt with `rulereceipt pr-comment` and posts it as **one
sticky comment** (edited on each push, not re-added). It shows:

- **Broken** rules first, each with one redacted, quoted evidence line.
- **Followed** rules (folded).
- **Skipped** — rules not loaded into the session's context, or not checkable
  from a session at all (about intent/style).
- **Unclear** — the tool looked but the evidence was ambiguous, or the rule
  needs a human's judgment.
- Any **judged-by-Claude** opinions, clearly labelled and never counted.

Evidence is redacted the same way a shared export is, so a quoted line can't
leak a secret, a home path or an email into a public PR. Untrusted fields
(rule titles, version, a fork-controlled receipt) are neutralised so a crafted
receipt can't inject HTML or an @mention.

## No-trust mode (when the session exists in CI)

```yaml
      - uses: rulereceipt/rulereceipt@v1
        with:
          receipt: .rulereceipt/receipt.json
          # re-hash the session and REJECT a receipt that doesn't match it:
          # (pass the session path your agentic step produced)
```

Run directly: `rulereceipt verify-receipt .rulereceipt/receipt.json --session path/to/session.jsonl`.
This rejects a forged, tampered or wrong-session receipt — no trust required.

## Versioning / the `v1` tag

Pin by major tag (`@v1`) for the usual "latest v1" behavior, or by commit SHA
for maximum supply-chain strictness.

Maintainer steps to cut / move `v1` (run by a maintainer, not automated here):

```bash
# from a clean, released commit on main:
git tag -a v1.0.0 -m "RuleReceipt Action v1.0.0"
git tag -f v1 v1.0.0            # move the rolling major tag to this release
git push origin v1.0.0
git push -f origin v1           # consumers pinned to @v1 get this
```

Thereafter, `uses: rulereceipt/rulereceipt@v1` resolves to the newest v1.x.

## Not on the Marketplace (and how to use it anyway)

This action is **not published to the GitHub Marketplace**. It does not need to
be: `uses: rulereceipt/rulereceipt@v1` works directly against this public repo.

If a maintainer later chooses to list it, the steps are: GitHub repo → the
`action.yml` is detected → "Draft a release" → tick "Publish this Action to the
Marketplace" → pick a category (e.g. *Code quality*) → publish the release that
carries the `v1.0.0` tag. Listing changes discovery only, not how the action
runs.
