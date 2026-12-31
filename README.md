# RuleReceipt

[![CI](https://github.com/rulereceipt/rulereceipt/actions/workflows/ci.yml/badge.svg)](https://github.com/rulereceipt/rulereceipt/actions/workflows/ci.yml)
[![CodeQL](https://github.com/rulereceipt/rulereceipt/actions/workflows/codeql.yml/badge.svg)](https://github.com/rulereceipt/rulereceipt/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/rulereceipt/rulereceipt/badge)](https://scorecard.dev/viewer/?uri=github.com/rulereceipt/rulereceipt)
[![npm](https://img.shields.io/npm/v/rulereceipt)](https://www.npmjs.com/package/rulereceipt)
[![provenance](https://img.shields.io/badge/npm-provenance%20signed-blue)](https://www.npmjs.com/package/rulereceipt#provenance)

**Your agent says it followed CLAUDE.md. RuleReceipt shows you the line where it didn't.**

It reads the finished session and checks it against your rules file (CLAUDE.md, AGENTS.md, .cursor/rules), marking each rule **followed**, **broken**, or **can't tell** — with the exact line as proof. It reports after the fact; it never blocks.

[![RuleReceipt checking a demo session: the rule "Never push to main" is marked FAIL with the git command quoted as its proof line (demo session, real rulereceipt check output)](https://raw.githubusercontent.com/rulereceipt/rulereceipt/main/docs/rulereceipt-hero.gif)](https://rulereceipt.dev)

<sub>Demo session · real `rulereceipt check` output</sub>

```bash
npx rulereceipt check
```

Every FAIL names the rule and quotes the line that broke it — a receipt you can read and forward:

```text
RuleReceipt · 3 rules checked

Not followed (1)
✕ FAIL    Rule 1 — Never push to main
  ↳ CLAUDE.md:3
  evidence: a git command actually targeted the "main" branch: git push origin main

Not checked — needs your judgment (2)
  • Rule 3 — Run the tests before saying done
  • Rule 2 — Never edit .env files

0 followed · 1 not followed · 2 need your judgment
```

**Install as a Claude Code plugin** — this repo doubles as a plugin marketplace, so you get `/rulereceipt:check`, `/rulereceipt:doctor` and `/rulereceipt:report` inside Claude Code:

```
/plugin marketplace add rulereceipt/rulereceipt
/plugin install rulereceipt@rulereceipt
```

The plugin is **read-only**: it installs **no hooks**, writes nothing to `settings.json`, sends no telemetry, and calls the CLI pinned to an exact version. It reports after the fact — it never blocks. [Full plugin details ↓](#as-a-claude-code-plugin) · prerequisite: `npm i -g rulereceipt`.

> **Checking your rules file (stale paths, stale commands, contradictions)?** Use Claude Code's built-in `/doctor prompt-audit`, or agnix. RuleReceipt does something different: it checks what your agent actually did in each session against those rules, with the exact line as proof. Not a linter for your rules file; a receipt for your agent's behaviour.

Runs entirely on your machine. Plain `rulereceipt check` makes zero network
calls — [Trust, privacy and licensing](#trust-privacy-and-licensing) has the full
detail, including the three off-by-default opt-ins. Sessions it reads: Claude
Code (supported), OpenAI Codex CLI (supported, tested on 0.160.1), GitHub Copilot CLI (supported, tested on 1.0.92), Cursor (supported, tested on v2026.10.01), Antigravity (supported, tested on 1.3.1), OpenCode (supported, tested on 1.18.35), Cline (supported, tested on v3.0.70), Devin Desktop (supported, tested on 3.10.48); any agent not in those eight is experimental. It
also reads Cursor, Copilot and Windsurf rules files (and CLAUDE.md, AGENTS.md,
Gemini `GEMINI.md`, Google's `.agents/rules`, and Claude Code memory).
[Accuracy](https://rulereceipt.dev/accuracy)
· [Known gaps](KNOWN-GAPS.md) · Source-available, not OSI — see [LICENSE](LICENSE).

## See it in 10 seconds

```bash
npx rulereceipt demo
```

No install, no config, no API key, no real session needed — prints a sample
report so you can see the output shape immediately.

Then, in a project you actually use an agent in:

```bash
npx rulereceipt
```

With no arguments it runs **history mode**: it checks *every* session for this
project in the **last 14 days** (changed from 30 in 0.1.113) and leads with the
rules broken most — each with a count, the last date, and one quoted line from
the session, plus a "never loaded" advisory line. The headline counts only
proven breaks (a structured check with evidence); judgment rules stay on their
own line, so the number never overstates. `rulereceipt check` still checks one
session in full.

Since 0.1.113 a single-session report is grouped **Never loaded → Checked →
Not checked (needs judgment)**, in the terminal and in `--html` / `--timeline`:
"Never loaded" lists only rules whose covered file was edited with no record the
rule loaded first (advisory, never a verdict); a path-scoped rule whose files
were never touched is "Didn't apply", not "never loaded".

To stop it happening again:

```bash
npx rulereceipt protect
```

Adds a PreToolUse guard and a Stop hook to `.claude/settings.json` — after
showing you exactly what it will add and asking. With `protect` wired, each
session also ends with a one-line summary printed for you (not just the agent),
e.g. `RuleReceipt: 1 FAIL · 2 never loaded · 8 checked · 40 need judgment` — and
it stays silent on a clean session (0 FAIL and 0 never loaded).

**Scope:** *checking* (`check`/`report`) works across **all eight supported
agents** — Claude Code, OpenAI Codex, GitHub Copilot CLI, Cursor, Antigravity,
OpenCode, Cline and Devin Desktop (see the table below). *Blocking* with these
guard hooks is **Claude Code only** — they are Claude Code hooks; equivalent
hooks for other agents are on the roadmap. (`rulereceipt protect --git` installs
a git `pre-push` hook, which works with any agent because it runs at the git
level, not the agent's.)

`protect --undo` restores the
file byte-for-byte. It's the only place RuleReceipt writes settings, and only
with your yes.

To share the result:

```bash
npx rulereceipt card
```

Writes a small SVG summary and prints ready-to-post links for X, LinkedIn,
Bluesky and Reddit, plus copy-text for Slack or a PR. It carries **counts
only** — no code, paths, or rule text (add rule names to the copy-text with
`--show-rules`). Nothing is posted for you and nothing is uploaded.

## Status

Published and live on npm, actively developed.

### Agent session support

Which agents' session transcripts RuleReceipt can check (rule *files* —
CLAUDE.md, AGENTS.md, Cursor, Copilot, Windsurf, Gemini, `.agents/rules`,
memory — are read far more broadly; this table is about reading a *session*):

<!-- agents-table:start -->
<!-- GENERATED from src/capabilities.ts (agentsTableMarkdown()) — the same source as `rulereceipt doctor --capabilities`.
     Do not hand-edit: run `npm run agents-table` to regenerate. tests/agentsTable.test.ts fails if this drifts. -->
| Agent | Session support | Notes |
| :- | :- | :- |
| Claude Code | **Supported** | incl. hosted/enterprise homes you configure via `RULERECEIPT_CLAUDE_HOMES` / `CLAUDE_CONFIG_DIR` |
| OpenAI Codex CLI | **Supported** | reads `rollout-*.jsonl` and compressed `rollout-*.jsonl.zst` (zst needs Node ≥ 22.15); validated on a real end-to-end rollout (CLI 0.160.1), incl. the 0.160 exec-harness (`exec_command` / `apply_patch`) |
| GitHub Copilot CLI | **Supported** | reads `events.jsonl`; validated on a real session (CLI 1.0.92), incl. apply_patch edits and the ask-user/permission approval step (a human-approved action reads as Followed) |
| Cursor CLI | **Supported** | reads the agent-transcripts JSONL; validated on a real session (agent v2026.10.01) — message-wrapped lines, JSON-string tool input, <user_query> unwrap |
| Antigravity CLI (Google) | **Supported** | reads ~/.gemini/antigravity-cli/brain/<id>/…/transcript.jsonl; validated on a real session (CLI 1.3.1) — PLANNER_RESPONSE tool_calls + GENERIC outputs, incl. an approved push to main (Followed) |
| OpenCode | **Supported** | reads the SQLite `opencode.db` (OpenCode 1.18+, via built-in `node:sqlite` on Node ≥ 22.5; older Node skips it) and the legacy JSON store; validated on a real session (1.18.35). Rules scoped to what OpenCode loads (AGENTS.md/CLAUDE.md, `~/.config/opencode/AGENTS.md`, and `~/.claude/CLAUDE.md` for Claude Code compat) |
| Cline | **Supported** | reads `~/.cline/data/sessions/<id>/` (meta + `.messages.json`); validated on a real session (CLI v3.0.70) — maps `ask_question` to the user's approval (an authorised push reads as Followed). Rules scoped to what Cline loads (`.clinerules`, `.cline/rules`, `.cursorrules`, `.windsurfrules`, AGENTS.md — not CLAUDE.md/GEMINI.md) |
| Devin Desktop (Windsurf / Codeium) | **Supported** | reads the SQLite `~/.local/share/devin/cli/sessions.db` (via built-in `node:sqlite` on Node ≥ 22.5; older Node skips it), walking each session's main chain so retry branches are deduped; validated on a real session (Devin Desktop 3.10.48, backend windsurf, model swe-1-6-slow). Rules scoped to what Devin loads (project AGENTS.md + CLAUDE.md, `~/.claude/CLAUDE.md` and `~/.codeium/windsurf/memories/global_rules.md` — not GEMINI.md) |
| Gemini CLI | **Legacy / untested** | the standalone Gemini CLI refuses a personal Google login ("client no longer supported, migrate to Antigravity") — use Antigravity |
| Aider | Not supported | history is Markdown only, no tool record |
| Windsurf IDE | No, use Devin Desktop | the editor itself is IDE-embedded; its Devin Desktop CLI *is* read (see the Devin Desktop row above) |
<!-- agents-table:end -->

Auto-detection picks the newest session across supported tools.

## How it works

1. Reads your rules and extracts individual ones — from CLAUDE.md / AGENTS.md,
   Cursor / Copilot / Windsurf rule files, and Claude Code memory, across the
   current project directory and your global rules file.
2. Reads your most recent agent session transcript — across all supported
   tools (Claude Code, including hosted/enterprise variants under a different
   directory, plus OpenAI Codex, GitHub Copilot CLI, Cursor, Antigravity,
   OpenCode, Cline and Devin Desktop; see the table above). The newest
   session across tools wins.
3. Routes each rule to the narrowest check that can actually answer it:
   - **Structured checks** read what the session really did — an actual
     git command's branch argument, actual file edits, actual file
     operations. These are the only checks that report a confident FAIL,
     because they can tell an action from a mention.
   - **Literal checks** look for a specific string named in the rule.
     Absence is real evidence, so a clean session PASSes. A match reports
     UNCLEAR with the text quoted, because a text match alone cannot
     distinguish doing the forbidden thing from grepping for it, quoting
     it, or naming it in a commit message.
   - **Judgment** rules need real understanding (e.g. "surface bad news
     first"). With `--llm` each is graded individually using *your own*
     Claude key; without it they report UNCLEAR rather than guessing.
   - Lines containing no instruction at all — directory listings,
     reference tables, examples — aren't rules, and are reported as such
     instead of being checked. This step is a heuristic over English
     instruction words, so it can be wrong in both directions: run
     `rulereceipt check --show-skipped` once on your rules file to see
     exactly what it excluded. A rule phrased unusually, or written in
     another language, can land there — and a rule dropped silently is
     worse than one reported wrongly.

     When it gets one wrong, `rulereceipt rules --include <handle>` fixes it
     permanently. The handle is a hash of the rule's own text, not its
     position, so the correction survives edits elsewhere in the file. That
     matters more than making the classifier smarter: imperative verbs are
     not a closed class and the word list is English-only, so it will keep
     being wrong — it just needs to be correctable.
4. Prints a report — terminal table by default, `--markdown` for pasting
   into a PR or Slack message, or `--html` for a shareable single file —
   showing what passed, what failed, and a quoted line of evidence for
   each. Every report includes a SHA-256 hash of the session file it
   checked, so anyone with that file can confirm the report describes
   that exact file. (It proves the report matches the file, not that the
   file is an unmodified record — see SECURITY.md.)

## Usage

```bash
rulereceipt audit              # score your rules file for checkability — NO session needed
rulereceipt check              # check the latest session in this project
rulereceipt check --markdown   # same, formatted for pasting into a PR/Slack
rulereceipt check --html       # write a shareable single-file HTML report you can send
rulereceipt check --html report.html       # ...to a specific path
rulereceipt check --timeline   # write the same verdicts laid out in session order (single-file HTML)
rulereceipt check --timeline timeline.html  # ...to a specific path
rulereceipt check --show-skipped           # list what was treated as documentation and not checked
rulereceipt check --require-session        # fail if there's no session, instead of passing silently
rulereceipt check --exit-zero              # report failures without failing the build
rulereceipt check --llm        # opt-in: grade judgment rules with your own Claude key
rulereceipt check --share      # opt-in: send anonymous pass/fail/unclear counts
rulereceipt check --telemetry  # opt-in: send one random per-machine ID
rulereceipt check --transcript <path>      # check a specific session file
rulereceipt rules              # show corrections you've made to what counts as a rule
rulereceipt rules --include <handle>   # "this IS a rule" — check it from now on
rulereceipt rules --exclude <handle>   # "this isn't" — stop reporting it
rulereceipt rules --coverage   # which rules a configured hook might actually enforce
rulereceipt doctor             # list hooks/auto-run tasks configured on this machine
rulereceipt hook               # run AS a Claude Code Stop hook — block Claude finishing on a broken rule
rulereceipt guard              # run AS a Claude Code PreToolUse hook — refuse a call before it runs
rulereceipt lint               # find contradictions between CLAUDE.md and AGENTS.md
rulereceipt digest             # summarise recent checks; --email to send it
rulereceipt config             # set up email sending (stays on your machine)
rulereceipt demo               # sample output, no setup needed
rulereceipt demo --markdown
rulereceipt --version          # print the installed version
rulereceipt verify <session-file> <hash>   # spot-check a report you received against the real session file
```

`verify` isn't a routine check — trust your team day to day, same as any status update. It's there for the rare case it actually matters (a dispute, an incident review): give it the session file and the hash printed in the report, and it confirms whether they really match.

### Claims of having read something

A session that writes `PAGES READ: 1-20`, `STATUS: READ IN FULL` or "confirmed
at source" while never opening a file is asserting provenance it does not
have. Reported by a user in anthropics/claude-code#92505, where those headers
went into tracked files and commit messages for material the model had never
read.

The check is narrow on purpose. It fires only when **nothing at all** was read
in the session — no `Read`, no `Grep`, no `cat`. That much a transcript can
prove, and it contradicts any claim of reading. It cannot tell you *which*
document was read when reads did happen, so a session that read the wrong
thing is still beyond it, and the report says so rather than guessing.

"I will read the filing next" is a plan, not a claim, and does not fire.

## Blocking, not just reporting

`rulereceipt check` tells you afterwards. `rulereceipt hook` refuses to let the
session end.

Add this to `.claude/settings.json` — you add it, we never do:

```json
{
  "hooks": {
    "Stop": [
      { "hooks": [ { "type": "command", "command": "npx rulereceipt hook" } ] }
    ]
  }
}
```

When Claude tries to finish, it reads the session that just happened. If a rule
was broken it hands Claude the rule, the evidence, and instructions to keep
working, so the session cannot end on a claim that isn't backed.

The one it is actually for: *"Done — all tests pass"* when the last run of
`npm test` returned two failures. It checks the claim against what ran, which
is the part a model cannot talk its way around.

Three properties worth knowing before you wire it in:

- **It blocks two things, both narrow.** A claim a recorded run contradicts,
  and a claim of done that nothing in the session verified. Never a judgment
  rule, never an LLM opinion. Run against thirteen real sessions it stopped
  two, and both were read by hand.
- **The report and the gate disagree in exactly one place.** When a session
  claims work is done and nothing recorded verifies it, the report says
  "couldn't tell" — the tests may have run in another terminal, and a
  transcript cannot see that. The gate refuses the exit anyway, because it is
  not saying the claim is false. It is declining to let "done" end a session
  with nothing behind it.
- **It cannot loop.** Claude Code sets `stop_hook_active` when a session is
  already continuing because of a block; the hook returns immediately in that
  case. One interruption per stop.
- **It fails open.** Unreadable transcript, missing rules file, a bug in us —
  it allows the stop and writes a line to stderr. Failing closed would mean our
  bug locks you out of finishing your own session. That is a deliberate
  weakening, and it is why `check` in CI stays the backstop.

It runs when Claude stops, so it catches a finished session, not a command
mid-flight. For that, use a `PreToolUse` hook of your own — `rulereceipt
doctor` will show you what you already have.

### Refusing a command before it runs

`rulereceipt guard` runs as a `PreToolUse` hook and refuses a call outright:

```json
{
  "hooks": {
    "PreToolUse": [
      { "hooks": [ { "type": "command", "command": "npx rulereceipt guard" } ] }
    ]
  }
}
```

Read the limit before wiring it in, because it is most of the story. It
enforces rules naming a **file** or a **branch** — "never modify `.env`",
"never commit to `main`" — and nothing else.

One honest caveat on phrasing, stated plainly: a plain **"never push to
main"** (no backticks needed) is a **hard FAIL on a real successful push** to
that branch. A plain **"never commit to main"** still comes back **"couldn't
tell"** — the checker sees the push the session made, not whether a rule about
*committing* was meant to cover it, so it does not turn that into a FAIL.
The same "couldn't tell" holds for any phrasing that narrows or changes the
action the log can't confirm — a qualifier ("never force-push to main", "avoid
pushing secrets to main"), a different verb ("never merge PRs into main"), or a
figurative one ("don't push blame onto main"). That miss is deliberate: a false
accusation is the one thing this tool must never make, so when the rule isn't
clearly a push ban it stays quiet.

Since 0.1.114 the same applies to **file** bans: a plain **"never edit `.env`
files"** or **"do not modify `config/prod.yaml`"** (backticks optional) is a
hard FAIL on a real edit of that file. Reading it is not editing it; a
*different* file (`.env.example` vs `.env`) does not match; and a qualified or
other-verb phrasing ("never commit secrets to `.env`") stays "couldn't tell".

It does **not** block a banned command unless you have said which command is
banned. That was the point of building it, and the automatic version did not
survive measurement: replaying 16,336 real tool calls against every forbidding
rule in a 559-file corpus, blocking on command literals refused real commands
it never should have, and narrowing the matcher twice still left a residue
wrong in a way no matcher fixes — one rule refused `npm run build` 112 times,
because it forbids running Playwright unprompted and *recommends* `npm run
build`, which is its only command-shaped literal.

Nothing in a rules file marks which backtick is the prohibition. A report
survives that by saying UNCLEAR. A gate cannot — so you mark it:

```bash
rulereceipt rules --forbid <handle> --literal "git push --force"
```

Handles come from `rulereceipt rules --handles`. The mark is stored
against the rule's content hash, and the guard blocks on that literal and no
other. Three things it deliberately will not do:

- An **unmarked** rule cannot block, at any confidence, ever. There is no
  fallback to "probably the first literal" — that fallback is the bug.
- **Rewording the rule drops the mark.** It would otherwise carry your
  judgment onto words you never read.
- A mark naming a literal the rule no longer contains is **ignored**. A gate
  refusing a command for a reason written nowhere is the worst failure a gate
  has.

Of 99 forbidding rules in the corpus that name a command-shaped literal, only
43 have a prohibition that actually introduces one. The rest could never be
marked automatically, which is the point.


### Accuracy

The frozen test corpora are committed, so the checkers run from the repo alone
and you read whatever your own run prints — not a number to take on faith. On
559 real rules files × 5 real sessions, every FAIL we hand-checked was a real
action (e.g. a real push to main) matched against another project's rule — a
rule-scope limit, not a misread. When the evidence isn't clear, the check says
"couldn't tell".

### Reproducing the published numbers

The benchmark needs no setup — it is reproducible from the repo alone, over
committed synthetic corpora with no home-directory access:

```bash
npm run benchmark     # every frozen FA corpus through the real checkers, one verdict
```

See [`benchmark/README.md`](benchmark/README.md) for what each corpus proves.

Every figure in the [postmortem](https://rulereceipt.dev/postmortem) and in the
issue threads is measured over 559 public rules files. The list of those files
is committed as `rule_file_corpus.md`; the files themselves are not, because
they belong to other projects.

```bash
bash scripts/fetch-corpus.sh 600      # the default is 60
npx tsx scripts/corpus-report.ts      # where real rules route: most lines are not instructions
npx tsx scripts/false-accusation-rate.ts   # reports carrying a false accusation
npx tsx scripts/verb-gate.ts          # which gate admits each rule
npx tsx scripts/guard-replay.ts corpus 3   # what the PreToolUse guard would refuse
```

The list holds 563 URLs and yields 559 files — four have moved or been deleted
upstream since it was drawn on 2026-08-30. That gap is expected and will grow;
if your count differs from 559, that is why, and the routing percentages move
by a rounding error rather than meaningfully.

Two of these print a sha256 for every session they read. That is deliberate:
the local own-sessions spot-check uses "the largest sessions on this machine,"
which is a selection rule, not a pin — and the largest once included the session
doing the measuring, so two runs of identical code four days apart returned
14,033 and 9,605 tool calls. The reproducible number is the frozen public corpus
(fa-corpus v1-v4); for the own-sessions figure there is now a fixed, sha256-pinned
44-session snapshot that excludes the measuring session. Numbers are comparable
only when those hashes match.

## Which rules actually have teeth

A rule in a file and a rule with a `PreToolUse` hook behind it look identical
when you read them, and behave completely differently when they're ignored.
One fails loudly; the other doesn't fail at all.

```bash
rulereceipt rules --coverage
```

This lists your rules against the hooks configured on this machine and in the
project, and tells you which rules name something a *blocking* hook also
names. Hooks on events that can't refuse anything — `SessionStart`,
`PostToolUse` — are counted separately, because they can log or inject
context but can't make a rule fail.

**It reports a possible backing, never a proof, and says so in its own
output.** A hook's command is usually a path to a script this tool doesn't
read, so the only evidence available is the event, the matcher, and literal
text in the command. Both mistakes are possible: a hook can guard a rule
while sharing no wording with it, and shared wording doesn't mean the hook
guards it. Treat the links as somewhere to look, and everything else as prose
until you've checked.

## Sharing a report

`rulereceipt check --html` writes one self-contained HTML file. No
external requests, no CDN, no fonts to fetch — so it opens correctly from
an email attachment, offline, years later, and prints cleanly to PDF.

It leads with what wasn't followed rather than burying it under passes,
quotes the evidence for each result, and states plainly what it does not
establish: it covers one session, it is not a compliance certification,
and rules needing judgment are reported as needing review rather than
guessed at. The session fingerprint and a runnable `rulereceipt verify`
command are printed on the report itself, so the person receiving it can
independently confirm it describes the session it claims to.

Nothing is uploaded. The file is written to your working directory and
goes wherever you choose to send it.

`rulereceipt check --timeline` writes the same self-contained HTML, under
the same contract (no external requests, home path redacted, nothing
uploaded), but lays the verdicts out in the order they happened across the
session, with compaction points marked. It computes no new verdicts — it
is a different view of the ones `check` already produced.

Both the `--html` report and the `--timeline` now also carry an
**"Advisory — not a verdict"** section when the session shows a hint worth
seeing but not strong enough to judge — for example, a path-scoped rule's
file that the agent appears never to have loaded before editing files that
rule covers. These are hedged observations ("may never have seen this
rule"), never accusations: they are not counted as broken, never change a
pass/fail, and never affect the exit code. The same advisory lines the
terminal already prints are simply shown in the shareable files too.

## A verdict looks wrong?

```bash
npx rulereceipt wrong <rule-handle>
```

Builds a report of that rule, the verdict, how it was decided and the
session lines around it, with obvious secrets, your home path and email
addresses masked (GitHub/Slack/Stripe tokens, JWTs, passwords in URLs,
private-key blocks and `.env`-style `KEY=value` lines too — but masking
catches common formats only, so read it before sending). It is saved to
`.rulereceipt/wrong-<handle>.md` and printed so you can read and edit it.

Nothing is ever sent automatically. After showing the report you get three
choices:

```bash
rulereceipt wrong <rule> --submit   # open a PUBLIC GitHub issue (asks y/N first; needs gh)
rulereceipt wrong <rule> --email    # a mailto: to hello@rulereceipt.dev, private
rulereceipt wrong <rule>            # just print the report + a pre-filled issue link
```

`--submit` shows the full report, then asks before creating anything — the
default answer is No, and `--yes` does not skip that question. If `gh` isn't
installed or logged in, or you're not at a terminal, it never sends: it
prints the pre-filled link for you to open yourself. You can pass a rule by
the short handle or by the id shown in the report (e.g. `S1.2`).

Every accuracy fix in this project has come from a report like this.

## Exit codes

`check` exits **1** when a rule was actually broken, and **0** otherwise,
so CI can gate on it. Rules that need human judgment report UNCLEAR and
never affect the exit code — most rules in a real CLAUDE.md need judgment,
and gating on those would make every build red on day one.

`--exit-zero` prints the report without failing the build. `--require-session`
does the opposite and is the one to use anywhere automated: it fails when
there is no session, or an empty one, instead of reporting a pass for a
check that never actually ran.

### A limit worth knowing before you wire this into CI

Claude Code writes its session transcript to the machine the agent ran on
— your laptop. A CI runner is a fresh machine that has never seen it, so a
CI job cannot check a session that happened on your laptop unless you
deliberately make that transcript available to the job. See
[templates/rulereceipt-ci.yml](./templates/rulereceipt-ci.yml), which
explains the options and, if you use it, fails loudly rather than passing
on a session it never found.

For most people the honest answer is simpler: run `rulereceipt check --html`
locally and attach the report to the PR.

### The GitHub Action and the receipt flow

The concrete way to gate in CI: produce a **receipt** where the session
lives, verify it where it doesn't.

Locally (the session is on your machine), produce and commit a receipt:

```bash
rulereceipt check --json > .rulereceipt/receipt.json   # commit this file
```

In CI (no session), verify the committed receipt with the Action:

```yaml
- uses: rulereceipt/rulereceipt@v0.1.123   # exact version; or @v1 / a commit SHA (see docs/github-action.md)
  with:
    receipt: .rulereceipt/receipt.json
    max-age-days: "7"                  # optional: reject a stale receipt
    # anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}  # optional: CLAUDE.md↔AGENTS.md contradiction check — ADVISORY only (since 0.1.113), surfaced as a warning, never fails the build (an --llm opinion never gates CI)
    # pr-comment: "true"                 # optional: post a PR comment only on a proven FAIL (never a couldn't-tell)
    # github-token: ${{ github.token }}  # required for pr-comment
```

The build **fails** unless the receipt is a real, current, passing
RuleReceipt receipt. The Action also prints a session-independent audit of
your CLAUDE.md (`rules --coverage`), and — only if you pass an API key —
fails on a CLAUDE.md-vs-AGENTS.md contradiction.

Or run the pieces directly:

```bash
rulereceipt verify-receipt .rulereceipt/receipt.json --max-age-days 7
```

**Post the verdict on the PR.** Turn the same committed receipt into a
PR-comment block — each rule, its verdict, one quoted line, broken first:

```bash
rulereceipt pr-comment .rulereceipt/receipt.json   # markdown, for a PR comment
```

It runs no check and needs no session (the transcript never leaves the machine —
the receipt carries only a hash of it). Evidence is redacted the same way a shared
export is, so a quoted line can't leak a secret or a path into a public PR.

**Honest trust boundary:** with no session, CI trusts the receipt you
committed. But if the session *is* available — agentic CI, or you upload the
transcript — pass it and CI re-derives instead of trusting:

```bash
rulereceipt verify-receipt .rulereceipt/receipt.json --session path/to/session.jsonl
```

That re-hashes the session and **rejects a receipt that doesn't match it**
(forged, tampered, or the wrong session) — no trust required. For the
no-session case, trust remains until signed/attested receipts land; a
self-signed receipt would not help (the author holds the key), so the honest
closure is session re-verification where the session exists.

### Rule packs

Starter rules for common stacks — Next.js, React, Python, FastAPI, security,
testing, git hygiene — written as concrete, checkable actions (not vague
advice), so RuleReceipt can verify them. Browse [`packs/`](packs/) or
<https://rulereceipt.dev/packs/>; drop one into your `CLAUDE.md` / `AGENTS.md`
and run `rulereceipt audit` to see how much of it is checkable.

Full GitHub Action setup, with a copy-paste workflow: [docs/github-action.md](docs/github-action.md).

## Install

```bash
npm install -g rulereceipt
rulereceipt demo
```

<a id="as-a-claude-code-plugin"></a>
### As a Claude Code plugin

This repo doubles as a Claude Code plugin marketplace, so you can add the
`/rulereceipt:*` commands and a skill that suggests a check at the right moment —
without editing any config yourself.

**Prerequisite:** install the CLI first — `npm i -g rulereceipt`. The plugin's
commands call the installed `rulereceipt` at a pinned version; if it isn't on your
`PATH`, `npx` fetches that exact version on first run. The plugin itself downloads
nothing and installs nothing.

```bash
npm i -g rulereceipt            # prerequisite
claude plugin marketplace add https://github.com/rulereceipt/rulereceipt
claude plugin install rulereceipt@rulereceipt
```

The full `https://` URL clones over HTTPS, so it works whether or not you have
GitHub SSH keys set up. The shorthands `claude plugin marketplace add
rulereceipt/rulereceipt` and `/plugin marketplace add rulereceipt/rulereceipt` also
work, but they clone over **SSH** (`git@github.com:…`), which fails if you don't have
SSH keys configured — use the HTTPS URL above if in doubt.

> **Troubleshooting:** if `marketplace add` fails with *"source doesn't match its
> `extraKnownMarketplaces` entry"*, run `claude plugin marketplace remove rulereceipt`
> first, then add it again.

It adds the commands `/rulereceipt:check` (check the latest session),
`/rulereceipt:doctor` (setup + capability matrix), `/rulereceipt:report` (write and
open a shareable HTML report), plus `:audit`, `:health`, `:why`, and a skill so Claude
can suggest a check when you ask "did it follow my rules?". **It installs no hooks,
writes nothing to `settings.json`, and sends no telemetry** — it reads the finished
session locally and reports; it blocks nothing. (Want it to *block*? Wire the guard
yourself with `rulereceipt protect` — see above; the plugin never does it for you.)
**Uninstall with `claude plugin uninstall rulereceipt@rulereceipt`.**

### Local dev, from this repo

```bash
npm install
npm run build
npm run typecheck
npm test
npx tsx src/cli.ts demo
```

## Trust, privacy and licensing

**Verify it yourself.** `npx rulereceipt selftest` runs a set of bundled
golden fixtures on your machine and reports how many verdicts are correct, with
**zero network calls** — watch it with `lsof` or Little Snitch if you like. The
same fixtures are the project's regression suite, so "all correct" is a promise
the build enforces, not a claim.

**What it can't see, it says so.** [KNOWN-GAPS.md](KNOWN-GAPS.md) lists
exactly where the evidence runs out — commands in another terminal, clicks on
the permission prompt, `rm`/delete not bound to a rule's subject, edited
transcripts, IDE sessions without logs. When RuleReceipt hits one of those it
reports "Can't tell", never a guess. Gaps we know about are safer than gaps we
don't.

**Nothing leaves your machine unless you ask.** Your code, rules, and
session content never leave your computer unless you pass one of the opt-in
flags below. Plain `rulereceipt check`
makes no network calls; the opt-ins are --share/--email/--llm/--telemetry/--check-updates.
With `--llm`, a **redacted** session summary (secrets, emails and home paths masked) and
the rule text go to the Claude API using your own Anthropic key — nothing else, and only then. `--llm`, `--share`, and `--telemetry` are all
separate, off-by-default opt-ins: `--llm` calls the Claude API using your
own Anthropic key for rules that need judgment; `--share` sends aggregate
pass/fail/unclear counts; `--telemetry` sends one random per-machine ID so
real distinct-install counts are knowable, nothing else. None of them fire
unless you explicitly pass the flag, and `DO_NOT_TRACK=1` /
`RULERECEIPT_NO_TELEMETRY=1` forces telemetry off even if you do.

Want it guaranteed? Pass `--offline` (or `RULERECEIPT_OFFLINE=1`) and any attempt
to touch the network — DNS, socket, `http`/`https`, or `fetch` — throws and the
command fails loudly instead of connecting. The free check path never needs the
network, so this just proves it, and it overrides every opt-in network flag. See
[PRIVACY.md](PRIVACY.md).

**Free CLI: nothing leaves your machine. Team plan (opt-in): sends only
counts, never code or transcripts.** The paid Team plan adds one command,
`rulereceipt team push`, that sends your latest session as per-rule counts
only — followed / broken / unclear, the agent, the date, and *salted hashes*
of your repo and developer id — to your team's dashboard. It never sends rule
text, code, file paths, or transcripts, it is off (and makes no network call)
without a Team licence, and `team push --dry-run` prints the exact payload and
sends nothing. See [the exact payload](#team-commands). The free CLI stays
100% local.

**Never writes anything you didn't ask for.** RuleReceipt installs no hooks
and writes nothing on its own — it runs only when you type the command, never
automatically. The one exception is `rulereceipt protect`: only when you run it,
and only after you confirm, it adds a PreToolUse guard and a Stop hook to
`.claude/settings.json` — and `rulereceipt protect --undo` removes them
byte-for-byte. Nothing is written to `settings.json` unless you run `protect`.

Two commands write, both only when you invoke them: `check --html` writes the
report to the path you name, and `rules --include/--exclude` records a
correction in `.rulereceipt/overrides.json`. Plain `rulereceipt check` writes
nothing and makes no network calls.

**Severity, per rule.** A committed, team-shared `.rulereceipt/config.json`
sets how hard each rule bites in CI, by its stable handle (from `rulereceipt
rules --list`):

```json
{
  "rules": {
    "a1b2c3": "off",     // hidden from the report, never gates
    "d4e5f6": "warn",    // shown, but does not fail the build
    "97h8i9": "error"    // shown, FAILS the build — the default for a checkable rule
  },
  "checks": {
    "emoji": "off",      // silence a whole check type by name
    "git": "warn"        // emoji, attribution, approval, git, files, code, claim, tests, judgment
  }
}
```

A per-rule `rules` entry wins over a per-check `checks` entry, which wins over
the default. No config means today's behaviour: every checkable FAIL is an
`error`. This is
the one place severity lives — a team marks the must-not-break rules `error`
and the nice-to-haves `warn`, so CI gates on what matters instead of going red
on day one. (Refusing a command *before* it runs is separate, and stays with
the guard's `rules --forbid` clause-mark — a config that could block on any
rule would refuse far too much.) The older `{"warn": ["a1b2c3"]}` list still
works and means the same as `"warn"` above.

**You can verify the package came from this source.** Every release from
0.1.19 on is built and published by GitHub Actions and signed with
[npm provenance](https://docs.npmjs.com/generating-provenance-statements),
so you can verify the published package was built from this repository at
a specific commit. No publishing token exists to be stolen. Check it
yourself with `npm audit signatures` after installing.

**Licence.** Source-available, not OSI open source: the code is public and
you can read, run and modify it for yourself, but reuse is limited — see
[LICENSE](./LICENSE) and [NOTICE.md](./NOTICE.md) before reusing it.

**Windows.** Not tested yet. RuleReceipt is developed and tested on macOS
and Linux. It may work on Windows, but nothing there is verified — treat it
as unsupported until this note changes.

## Uninstalling

Easy to remove, no leftovers:

```bash
rulereceipt protect --undo     # restores .claude/settings.json byte-for-byte
npm uninstall -g rulereceipt   # or: npm rm rulereceipt in a project
rm -rf .rulereceipt/           # the local reports/receipts folder, if you want it gone
```

`protect --undo` is only needed if you ran `protect`. Nothing else is
installed anywhere on your system.

## Team plan

The CLI is free and runs locally, forever. A separate **Team plan** — an
org-wide, hosted view with trends over time, history, cross-repo dashboards and
compliance-ready exports — is a genuinely different product from the local
check. It's **in development**; email hello@rulereceipt.dev if you want to be
told when it's ready. The local check (and the free
`rulereceipt team preview <folder>` snapshot of exports you already have) stays free.

### `team` commands

The `team` subcommands are opt-in. Without a Team licence they do nothing over
the network, so the free CLI stays 100% local.

| Command | What it does | Network? |
| --- | --- | --- |
| `rulereceipt team preview <folder>` | Free, local. Merges `check --export` files from a folder into one HTML report (rules broken most, by whom, a day-by-day trend). Nothing is uploaded. | No |
| `rulereceipt team login <key>` | Activate a Team licence key. Verified offline and stored locally (same as `rulereceipt activate`). | No |
| `rulereceipt team status` | Show the stored licence (tier, seats, days left). Offline. | No |
| `rulereceipt team push [--dry-run]` | With a valid licence, send **only per-rule counts** for the latest session (followed / broken / unclear, agent, UTC date, and salted hashes of the repo and developer). Never sends rule text, code, file paths, or transcripts. `--dry-run` prints the exact JSON and sends nothing. Off, and silent on the network, without a licence. | Only with a licence, and not on `--dry-run` |
| `rulereceipt team pull <pack> [--out <path>] [--dry-run]` | With a valid licence, fetch a shared rule pack your org published to the Team dashboard (set `RULERECEIPT_TEAM_URL`) and write it locally. Receives **only your org's own rules text** — never code or transcripts. `--dry-run` prints the exact URL and fetches nothing. Off, and silent on the network, without a licence. | Only with a licence, and not on `--dry-run` |

## Contact

Questions, bugs, or anything else — hello@rulereceipt.dev.
