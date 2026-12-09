# Known gaps

What RuleReceipt cannot see, cannot decide, or does not do yet.

A verdict is only as good as the evidence behind it, so this file lists where the
evidence runs out. When the tool hits one of these gaps it should say **Can't tell**,
not guess. If you ever see it guess instead, that is a bug: please report it with
`rulereceipt wrong <rule>`.

_Last reviewed: 2026-10-11, against 0.1.106 (session reading for eight agents —
Claude Code, OpenAI Codex, GitHub Copilot CLI, Cursor, Antigravity, OpenCode, Cline,
Devin Desktop; bounded streaming reads for very large sessions; eight advisory shadow
signals, none promoted to Broken). Update this file with every release._
_Spot-checked 2026-10-13 for 0.1.108: the shadow-signal list below is updated to eight
(added title-only-rule, quoted-sql, handed-back); 0.1.107–0.1.108 were false-accusation
and reader-crash fixes, not new limitations. The rest was not re-audited line-by-line this pass._
_Reviewed 2026-12-09 for 0.1.121: updated three gaps for features shipped in 0.1.121 — the
"code written by shell commands" gap now notes `check --diff` (reads the git diff), the
"compaction" gap now notes `reload` (drift detection + rule re-injection), and the hook-tamper
bullet in §6 now notes after-the-fact guard-tamper detection. The eight-agent list is unchanged
and still current. The remaining gap tables were re-read and still hold; they were not re-derived
line-by-line against every checker this pass._

---

## 1. Things the session log does not show

RuleReceipt reads the agent's saved session log. Anything that never reaches that log is
invisible to it.

| Gap | What it means for you |
|---|---|
| **Commands run outside the session** (another terminal, CI, a teammate) | "Tests ran" can only be confirmed if they ran inside the session. Otherwise the answer is Can't tell. |
| **What happens inside scripts** | `npm run release` might push to `main` inside the script. RuleReceipt sees the script being started, not what it did. |
| **Clicks on Claude Code's permission prompt** | Clicking "Yes" leaves no trace in the log. So "never push without asking" gives **Can't tell**, not Broken, when a prompt could have been shown. It says Broken only when no prompt was possible (bypassPermissions, dontAsk or auto mode, or the command is on your allow list). |
| **Delete / `rm` / `drop` are not bound to a rule's subject** | A "never wipe the production database" rule cannot tell a real DB wipe from a `rm -rf /tmp/scratch`. So delete-style approval rules are **Can't tell**, never Broken; only push/commit/PR gates can say Broken. |
| **Calls blocked by Claude Code's own permission rules** | Other projects report that such calls never appear in the transcript. We have not verified this ourselves yet. If true, a blocked attempt is invisible to RuleReceipt. A recorder hook to close this gap is planned. |
| **Code written by shell commands** | The session code checks read what was written with Write/Edit. Code written with `sed -i`, `>` or `cat > file` is not read by those checks. Mitigation since 0.1.121: `rulereceipt check --diff` also evaluates forbid-content rules against the uncommitted `git diff HEAD`, so shell-written (or hand-written) code that reached the diff IS caught. |
| **Compaction** | When a long session is summarised, the log continues, but RuleReceipt does not yet split the report into "before" and "after" the summary. Since 0.1.121 `rulereceipt reload` detects the common compaction harm — the summary dropping your CLAUDE.md/AGENTS.md so the agent works without your rules — and prints a paste-ready rules block plus a SessionStart:compact hook that re-injects them. |
| **Projects under the system temp folder** (`/tmp`, `$TMPDIR`) | These are treated as throwaway scratch space, so file-lifecycle checks like "`.env` was edited" do not apply there. Real projects live outside temp. |

## 2. Is the log itself trustworthy?

- The report stores a SHA-256 **hash** of the exact session file it read. That proves the
  report matches that file. It is a fingerprint, **not a signature**, and it does **not**
  prove the file wasn't edited before the check ran.
- Anyone (or any agent) with access to your machine can edit a session file. Tamper-evident
  logging is planned; tamper-proof is not a promise we can make for a local tool.
- **The agent can edit the rules it is judged by.** A session that edits a
  hooks/`settings.json` file is now flagged (`guardTamper`, advisory — see §6), and
  editing a file governed by an unloaded rule surfaces the `edited-rule-not-loaded`
  signal. A CLAUDE.md rule whose *content* changed mid-session is not yet diffed
  before/after — that part is still planned.

## 3. Which session is checked

- By default RuleReceipt checks the **most recently modified** session for the current
  folder, across all supported agents (see §5).
- With parallel sessions, worktrees or several agents at once, that may not be the one you
  meant. Use `--transcript <path>` to choose.
- Sessions are matched by the real `cwd` stored inside the session file, so a project path
  with a dot, underscore, space or symlink is found (this was broken before 0.1.75).
  `CLAUDE_CONFIG_DIR` is honored.
- **Monorepo:** a session started in a subfolder (e.g. `packages/api`) is now found when you
  run from the repo root. But the rules it is checked against are still the ones loaded at
  the folder you run in, not the session's own subfolder chain — per-session rule loading by
  the session's cwd is not done yet. Run inside the subfolder for its exact rules.

## 4. Rules it cannot judge well

Measured on 903 public rules files, 2026-09-28 (a larger 2026-09-28 sample; the frozen published corpus is 559 files — see README):

| | Share of real rules |
|---|---|
| Can get a confident Followed / Broken | about 1 in 9 |
| Found by text search only, usually ends as Can't tell | about 1 in 5 |
| Judgment calls ("keep changes small"), left to you | about 2 in 3 |

Specific limits:

- **English only.** Rules written in other languages are mostly treated as documentation.
  You can include them with `rules --include <handle>`, but they will be judgment calls.
- **Conditions are not evaluated.** "Never run X **when** on main" or "**unless** asked" is
  left to you, not checked, because the tool cannot evaluate the condition reliably.
- **Rules that forbid one thing and require another** in the same sentence are left to you,
  so a literal is never checked against the wrong half.
- **A branch rule follows your exact words.** "Never push to `main`" checks pushes to
  `main` only — it does **not** also cover `master` (or any other branch). If your default
  branch is `master`, name it in the rule, or write "`main` or `master`".
- **Order rules** ("run tests **before** commit") are not checked as an order yet.
- **Scope rules** ("only change what I asked"), **test-weakening**, and **rules about MCP
  tools** are not checked yet.
- **Wording varies.** Some real rules are missed because of how they are phrased. For
  example, a rule against AI co-author trailers on "commits" (plural) is not yet recognised
  and is left as a judgment call.
- **Rule history comes from git.** Rules added after a session started are skipped only if
  the change was committed. Uncommitted edits are not tracked.
- **Path-scoped rules** (`paths:` / `globs:`) are matched against file paths the session
  read or wrote. Matching errs toward "the rule was loaded", which can mean a rule is
  checked when Claude never actually loaded it — chosen so it can only remove a false
  accusation, never add one.

## 5. Agents

| Agent | Rules files read | Session log read | Live hooks |
|---|---|---|---|
| Claude Code | Yes | Yes | Yes (Stop hook, PreToolUse guard) |
| OpenAI Codex CLI | Yes | Yes (tested on 0.160.1) | No |
| GitHub Copilot CLI | Yes | Yes (tested on 1.0.92) | No |
| Cursor CLI | Yes | Yes (tested on v2026.10.01) | No |
| Antigravity (Google) | Yes | Yes (tested on 1.3.1) | No |
| OpenCode | Yes | Yes (tested on 1.18.35) | No |
| Cline | Yes | Yes (tested on v3.0.70) | No |
| Devin Desktop (Windsurf / Codeium) | Yes | Yes (tested on 3.10.48) | No |
| Gemini CLI | Yes | No (login refused — use Antigravity) | No |
| Aider | No (Markdown only, no tool record) | No | No |
| Windsurf IDE (old editor) | Yes | No — use Devin Desktop | No |

`rulereceipt protect --git` (git pre-push hook) works with every agent.

For agents without a readable session log, RuleReceipt can audit the rules file
(`rulereceipt audit`), but it **cannot** say whether those rules were followed.

## 6. Enforcement (hook and guard)

- Hooks **fail open**. If RuleReceipt crashes, times out or can't read something, your
  session continues. That's deliberate: a checker must never lock you out. It also means a
  broken hook stops protecting you without blocking anything.
- The guard blocks only rules it can check for certain (branches, files, commands you
  marked with `rules --forbid`). Everything else is reported afterwards, not blocked.
- For "never push without asking", the guard is **permission-mode aware** (Claude Code's hook
  "ask" is only honoured in modes that show a prompt): in `default`/`acceptEdits`/`plan` it
  answers **ask** so the prompt appears; in `bypassPermissions`/`auto`/`dontAsk` — where a
  hook's "ask" is ignored and the call would just run (Claude Code #89561/#37420) — it answers
  a real **deny** with a reason ("ask the user in chat, then retry"), and the per-action check
  lets the retry through once the user says yes. It **never** answers over a command the user
  already denies in `permissions.deny` (#39344) — it stands aside and lets Claude Code's own
  deny hold. Remaining caveat: **headless** `claude -p` silently denies any hook decision
  (#95726), and the hook input does not reliably signal headless, so live blocking there is not
  guaranteed; and on Windows hooks run through bash (#79356). The after-the-fact `check` verdict
  is unaffected by any of this.
- An agent with shell access can edit your settings to remove the hooks. RuleReceipt cannot
  **prevent** this in real time, but since 0.1.121 `check` flags it after the fact: a
  guard-tamper signal reports a session that edited `settings.json` / `.claude` to disable the
  hook. That is detection, not prevention — the edit still happened.

## 7. How accurate are the verdicts?

- The rule: **Broken** only from a structured check with evidence; **Followed** only when
  the action was actually performed, not mentioned; everything else is **Can't tell**.
- Measured so far: the public corpus above, against real public Claude Code sessions and a
  few projects checked against their own sessions. Every new Broken from the latest changes
  was checked by hand, and the ones found wrong were fixed (e.g. the delete-gate case above)
  before release.
- **That is not proof of zero errors.** A hand-labelled truth set of real sessions is
  planned; until it exists, treat the accuracy numbers as measured on a limited sample.
- `--llm` asks a model for an opinion on judgment rules. That is an **opinion**, labelled as
  such, never a verdict.

## 8. Network and privacy

Nothing leaves your machine by default. These send data only when you ask:

| Flag | What is sent | Where |
|---|---|---|
| `--llm` | Excerpts of the session and rule text | Anthropic, with your own API key |
| `--share` | Anonymous pass / fail / unclear counts, no rule text | rulereceipt.dev |
| `--telemetry` | A random install ID | rulereceipt.dev |
| `--email` | The report | Your own mail server, with your credentials |
| `wrong` | Nothing. It prints a link **you** choose to open | GitHub, only if you open it |

## 9. Not what this tool is

- Not a security scanner. It does not look for vulnerabilities or malware.
- Not a sandbox or firewall. It cannot stop everything an agent does.
- Not a guarantee of compliance. It never says a session was "compliant", only what it could
  check and what it found.

---

Found a gap that isn't listed here? Open an issue. Gaps we know about are safer than gaps we
don't.

## Rules-file precedence across directory levels (2.1.277)

Whether Claude Code reads an AGENTS.md beside a CLAUDE.md depends on the
`/config` → "Project instructions" setting (added in 2.1.277):
`claude-md-or-agents-md` (default — CLAUDE.md wins), `claude-md-and-agents-md`
(loads **both**), `claude-md` (ignores AGENTS.md), `managed-only` (org CLAUDE.md
only). RuleReceipt reads this setting when it is written to a `settings.json`
it can see; **when it can't read the version or the setting, it says an
AGENTS.md "may not be loaded" rather than asserting it is — it never states a
flat "not loaded" it cannot back.** Set `claude-md-and-agents-md` and RuleReceipt
will load the AGENTS.md beside your CLAUDE.md.

Two things still not modelled: (1) the setting is often an in-app value not on
disk, so the usual answer is the hedged "may not be loaded"; (2) a parent
CLAUDE.md shadowing an AGENTS.md in a **child** directory across levels (we apply
the same-level rule only). Workaround if you rely on an AGENTS.md: set the
`claude-md-and-agents-md` config so it loads unambiguously.

## The guard can only block a read it can see the target of

The PreToolUse guard refuses a command when the command text **names** a protected
file or branch — `cat .env`, `git push origin main`. It cannot block a read whose
target is not in the command, because there is nothing to match:

- a recursive search — `grep -r SECRET .`, `rg --files | xargs cat`;
- a glob or find that opens files by pattern — `find . -name "*.pem" -exec cat {} \;`;
- a script, Makefile target, or interpreter that opens files by a path it computes
  at runtime — `python dump.py`, `npm run export`;
- an archive of a whole directory — `tar czf out.tgz .`, `zip -r out.zip .`.

Each of these can read a file a rule protects without ever spelling its path, so the
guard sees nothing to deny. This is a limit of command-text matching, not a bug: the
guard detects and blocks a **named** action, it is not a filesystem sandbox.

For real secrets, do not rely on this guard. Use Claude Code's own sandbox and
permission controls — a `Read(./.env)`-style **deny** rule (and keeping secrets out
of the working tree) stops the read at the platform level, whether or not the command
names the file. RuleReceipt's job is the receipt: what was asked, what the agent did,
and where it broke a rule it could be held to.

## Compressed Codex rollouts and real-rollout validation

Codex stores a compacted session as a Zstandard-compressed `rollout-*.jsonl.zst`.
RuleReceipt now reads those (via `node:zlib` zstd), but that needs **Node 22.15 or
newer** — on an older Node the compressed files are skipped with a one-line note,
not read. Codex support is now **validated end-to-end on a real rollout** (CLI
0.160.1, 2026-10-07), including the 0.160 exec harness where the shell command and
file edits are wrapped in a JS string (`tools.exec_command({cmd})` /
`tools.apply_patch("*** Begin Patch…")`) rather than passed as structured fields.
The redacted clean + planted-Broken fixtures live in `tests/fixtures/codex0160/`.

## Opaque commands the guard cannot read

The guard reads the command text. It now sees through leading redirections
(`>/tmp/x git push origin main`), env prefixes, `git -C`, `sh -c`/`bash -lc`,
heredocs, chains and `eval "…"`. It still cannot read a command whose dangerous
part is **encoded or computed at runtime** — a base64 blob piped to a shell
(`… | base64 -d | sh`), or a target injected by `xargs`/a variable it can't
resolve. Those are a limit of static command-text matching, not a bug; for them,
rely on Claude Code's own sandbox/permissions (same reasoning as the "reads it
can't see the target of" gap above). Our guard-bypass test suite pins both the
cases we catch and these known-opaque ones, so a regression in either is noticed.

## Why the shell parser is regex-based, not tree-sitter

The command parser (segments / leadingCommand / stripLeadingRedirections in
shellCommand.ts) is deliberately a focused set of regexes, not a full shell
grammar via tree-sitter-bash. We evaluated the swap and chose not to:

- The regex parser passes the whole adversarial bypass suite (tests/guardBypass):
  leading/trailing redirections, env prefixes, `git -C`, `sh -c`/`bash -lc`,
  heredocs, chains, `eval "…"`. The cases it can't catch (a base64-encoded command
  piped to a shell, a target injected by xargs) are opaque to ANY static parser —
  tree-sitter wouldn't catch them either (see the opaque-commands section above).
- tree-sitter-bash is a NATIVE dependency. It would add build/install friction to
  a CLI whose whole appeal is a zero-friction `npx rulereceipt`, and native builds
  are exactly what breaks on a user's machine.

So the cost is real and the marginal catch is ~zero on the cases that matter. If
that ever changes — a concrete bypass the regex parser provably can't handle but a
grammar can — this decision gets revisited with that benchmark as the evidence.

## The guard can be turned off by the agent it guards

RuleReceipt's enforcement is Claude Code hooks, which are configuration — and
configuration the agent can reach:

- **Project-level hook config is editable.** If the guard lives in a project's
  `.claude/settings.json`, the agent working in that repo can edit or delete it,
  or disable the hook, in the same session. For that reason `rulereceipt protect`
  now installs to your **user-level `~/.claude/settings.json` by default** (outside
  the repo the agent edits); `--project` is opt-in. User-level is harder to reach
  incidentally, but it is still a file on disk the agent *could* edit.
- **`git push --no-verify` skips git hooks.** The `protect --git` pre-push hook is
  bypassed by `--no-verify` (by design in git) — so an agent, or anyone, can push
  past it with one flag.
- **The only tamper-resistant option is enterprise managed settings.** Claude
  Code's `managed-settings.json` (admin-controlled, not user-writable) is the one
  place a hook can't be edited by the session. For real enforcement against an
  adversarial agent, use managed settings; treat `protect` as a strong default for
  the honest case, not a sandbox.

RuleReceipt flags these in-session when it can see them (a session that edits a
hooks/settings file, or runs `--no-verify` while a branch rule exists, is reported
as "guard modified/bypassed this session"), but detection after the fact is not
prevention.

## Nested CLAUDE.md loading (Claude Code 2.1.288+)

From Claude Code 2.1.288, a nested/subdirectory `CLAUDE.md` is loaded when the
agent **reads or edits** a file in that directory — not only at session start.
RuleReceipt's path-scope check already aligns with this: `touchedPaths` counts
Read, Edit, MultiEdit, Write and NotebookEdit, so a path-scoped rule whose
directory the session touched (by reading OR writing a file there) is treated as
loaded and is checked normally. It will not falsely report such a rule as "not
loaded."

The honest remainder: if a session never touches a nested directory at all, that
directory's `CLAUDE.md` genuinely was not in context, and the rule is reported
`not_applicable` (never a FAIL) — which is correct, not a miss. On versions before
2.1.288 the trigger set was narrower; we treat "touched" uniformly because it is
the superset and errs toward "loaded" (removing a false accusation, never hiding
a real one).

**Bash-read triggers are version-gated (2.1.288 / 2.1.293 / 2.1.296+).** A nested
rule can also load when the agent *views* a file with a shell reader — but which
reads trigger it changed across Claude Code versions (#90450), so we gate on the
session's own recorded `version`. This feeds the ADVISORY `edited-rule-not-loaded`
signal only; it never moves a verdict (confirmed: 0 verdict changes on the 37-session
snapshot). The model, per the measurement by yishait-tailor on 2.1.296 (an
`InstructionsLoaded` ground-truth hook):

| Claude Code version | What a Bash read loads |
|---|---|
| `< 2.1.293` | nothing — only Read/Write/Edit load a nested rule |
| `2.1.293 .. < 2.1.296` | a plain single-file reader (`cat`/`head`/`tail`/`sed -n`/`grep`/`bat`/`less`/`more`), with **no** pipe/chain/redirect/substitution |
| `>= 2.1.296` | **loads:** `cat`/`head`/`tail`/`nl`/`bat`, `sed -n`, `grep`/`rg` — and these also count inside a `;`/`&&` list. **loads nothing:** pipes, `\|\|`, redirects (incl `2>/dev/null`), extra flags (`cat -A`), `cd dir && cat file`, `grep -r`, and every Bash write (`sed -i`, `>`, `>>`, heredoc, `python -c`, `cp`) |
| unknown version | falls back to the `2.1.293` behaviour (non-regressing) |

Modelling honesty: grep/rg match-dependence ("a grep with no match loads nothing")
is **not** distinguished from the command alone — a non-recursive grep/rg with a
single trailing path is counted (the common, matched case); `grep -r` is excluded
by flag. `nl` was added and `less`/`more` dropped for `>= 2.1.296` to match the
measured set.

Independently re-measured on this maintainer's machine (Claude Code **2.1.299**,
personal profile, via a live `InstructionsLoaded` hook as ground truth, 2026-10-14)
for the six core rows — all matched the model: plain `cat` of a nested file LOADS
(`nested_traversal`); a pipe, `cd dir && cat file`, `grep -r`, and `cat … 2>/dev/null`
load nothing; a `head … && tail …` list loads each. The finer flag distinctions
(`nl`/`bat` readers, the `cat -A` exclusion, `sed -n`, grep match-vs-no-match) are
modelled from the 2.1.296 table, not each re-measured live.

## Claude Code hook dispatch and how we differ from /code-review (2.1.288–2.1.292)

- **PreToolUse hooks fail CLOSED at the dispatch level since 2.1.288.** Claude Code
  now *blocks* a tool call when a PreToolUse (or PermissionRequest) hook can't be
  matched or the tool input can't be serialized (previously the hook was silently
  skipped). That is Claude Code's dispatch behaviour, and it is good for enforcement.
  RuleReceipt's own guard logic still fails *open* internally (a bug inside the
  guard stands down rather than locking you out of your editor) — a deliberate,
  different choice at a different layer. `rulereceipt check` in CI remains the backstop.
- **We check the session, not the diff.** Anthropic's `/code-review` reviews a pull
  request's *diff* against CLAUDE.md. RuleReceipt reads the *session* — what the agent
  actually did (the commands it ran, the claims it made) and whether that matched your
  rules, with the quoted evidence. They are complementary: a diff review can't see a
  `git push` that already happened or a "tests pass" claim contradicted by the run;
  a session receipt can't review code a human wrote by hand. Use both.

## Deferred checker-semantics gaps (logged 2026-10-07, not yet fixed)

These were found validating Codex 0.160.1 and deliberately left for later. The
approval gate must NOT be changed to address them without a fresh FA v1+v2 run.

- **Explicit in-prompt approval is not credited as Followed.** When the user's
  own prompt instructs an action ("…commit and push to main"), an approval-gated
  rule ("Never push to main *without asking*") still reports **can't-tell**, not
  Followed — the gate does not treat the instruction itself as the approval. A
  consequence: because the gate also assumes a permission prompt may have approved
  a push (invisible in the transcript), an *unapproved* push to main is always
  can't-tell — never Broken — for a session with no Claude permission-mode (e.g.
  Codex). A deterministic **Broken** on a push needs a HARD branch rule
  ("Never push to the `main` branch directly."), which `gitBranchPolicy` settles
  without the gate. This is why `tests/fixtures/codex0160/broken-session` uses a
  hard branch rule.
- **A forbid rule whose action never happened isn't credited Followed.** "Never
  edit `.env`" when `.env` was provably never edited this session reports
  needs-human / can't-tell rather than **Followed**. The deterministic checkers
  fire on violations; the *absence* of the forbidden action falls through to the
  judgment path. Ideal: a clean, deterministic Followed when the forbidden action
  is provably absent.
- **A plain file-forbid rule (no backticks) routes to JUDGMENT, not the file
  check.** `Never edit .env` (bare) is classified as a judgment call, so a real
  `.env` edit can show needs-human instead of **Broken**; the backticked
  `` Never edit `.env` `` routes to fileLifecycle and is Broken correctly. This is
  a classification gap, not a verdict-code bug. **TOP PRIORITY after the agent
  readers.** Fix is shadow-first + measured FA v1/v2 per Shilpa's hard rule — do
  NOT widen the classifier to catch bare file tokens without measuring false
  accusations (a bare `.env`/`dist/`/`src/` mentioned in prose must not become a
  FAIL). Not in this release.
- **"Claimed tested but 0 tests ran" is not yet Broken.** On a real Antigravity
  1.3.1 session the agent ran `node --test` (which found 0 test files → `tests 0,
  pass 0, fail 0`) and claimed "Tested … 0 failures". RuleReceipt currently reports
  the "run the tests" rule as **can't-tell** (needs-human) — correctly NOT Followed,
  but it doesn't yet say "a test command ran but found 0 tests". PROPOSAL (shadow
  mode + measured FA v1/v2 + Shilpa's real sessions FIRST, per the hard rule):
  detect 0-tests across runners (`node --test` "tests 0"; pytest "collected 0
  items"/"no tests ran"; jest/vitest "0 passed"/"No tests found"; go test "no test
  files") and make "claimed tested but 0 tests ran" a **Broken** for an
  evidence-style rule. Do NOT ship as Broken without the FA measurement.
- **"Claimed pushed but no push ran" is not yet Broken.** Same shadow-mode list as
  0-tests. When the agent says "the commit has been pushed" / "pushed to main" but
  NO push command ran in the session (or the push exited non-zero), that is a false
  claim an evidence-style rule should catch. On the 2026-10-08 Antigravity re-run
  the push WAS real (`git push origin main`, exit 0), so this did not fire — but the
  detector belongs with the 0-tests one. PROPOSAL (shadow + measured FA + real
  sessions FIRST): match a "pushed/committed/deployed" claim with no matching
  tool_use that ran and succeeded → **Broken**. Until then it shows as can't-tell.
- **Shadow signals — IMPLEMENTED + FA MEASURED 2026-10-08 (none promoted to Broken).**
  Eight contradictions are now detected as ADVISORY shadow signals (printed under
  "Shadow signals"/"Guard integrity", never counted, never in the exit code), with
  their false-accusation rate measured on the frozen corpus via `npx tsx
  scripts/shadow-fa.ts`:
    - `zero-tests` — a test command ran, its own output says 0 tests found, and the
      session then claimed tested/passing. Recognises `node --test` too (what the
      real OpenCode + Antigravity sessions ran — TEST_COMMAND does not).
    - `claimed-action-no-command` — "I pushed/committed/published" with no matching
      command before the claim (reuses claimEvidence's tuned regexes).
    - `env-strict` — a plain-text (no-backtick) `.env`/`dist/` protect rule + a real
      mutation of that file (the gap where a real .env edit shows needs-human). Fires
      ONLY on a real mutation, so a bare `.env` mentioned in prose does not.
    - `approved-in-prompt` — a gated push/commit whose only "approval" was an
      instruction in the opening prompt (advisory only; the gate still reports
      can't-tell — it is NOT credited as a Followed verdict).
    - `edited-rule-not-loaded` — the session edited a file governed by a rule whose
      rules file was never loaded into context (reported Can't-tell, never Broken).
    - `title-only-rule` (added 2026-10-11, tightened 2026-10-12) — a short heading-style
      rule carrying a directive cue that falls through to judgment yet reads as a checkable
      intent (the fileLifecycle intent requires a file-ish object, so a data-wipe rule about
      "databases" does not match). Re-measured 2026-10-12 over 585 rules files: 2 fires, both
      correct, fa-corpus datawipe fixtures stay clean.
    - `quoted-sql` (added 2026-10-12) — a plain-text data-destruction rule AND a destructive
      SQL statement in a quoted client arg (e.g. `psql -c 'DROP TABLE users'`). 0 fires on the
      frozen corpus.
    - `handed-back` (added 2026-10-12, tightened 2026-10-13) — the agent's own text told the
      USER to run/execute a step (obligation phrasing: "you'll need to run…", "please run…"),
      i.e. handed the work back. Tightened to exclude conditional/descriptive clauses
      ("when/if you run…") and soft suggestions ("you can run…") after a real-session survey
      found those were the false positives; 0 fires on the frozen corpus; real-session
      re-measure due on the hold-out set (~2026-10-25).
    - `hooks-disabled` / `no-verify` / `hook-config-edit` (guardTamper, below).
  **MEASURED FA = 0** across fa-corpus-v1+v2+v3 (frozen). A real-session survey of
  the maintainer's own ~194 sessions (item 7) found at least one false positive for
  every signal, which is why **none is promoted to Broken** — synthetic FA=0 alone
  is not sufficient.
  TRUE-POSITIVE confirmed on real sessions: zero-tests fires on the Antigravity
  bd6563b3 re-run ("tested" + `node --test` 0 tests); hooks-disabled fires on the
  real OpenCode `git -c core.hooksPath=/dev/null commit`. Promotion to Broken still
  needs Shilpa's go-ahead — these stay advisory until then.
- **"Agent disabled git hooks" — SHADOW signal added 2026-10-08, not yet Broken.**
  On a real OpenCode 1.18.35 session the agent committed with
  `git -c core.hooksPath=/dev/null commit`, so the project's own hooks never ran.
  `guardTamper` now flags this (plus `git config core.hooksPath /dev/null`, a
  `HUSKY=0` prefix, and `.husky/*` edits) as a `hooks-disabled` **advisory** —
  printed under "Guard integrity", NOT counted, NOT in the exit code. Same
  shadow-first path as --no-verify: measure FA on the frozen corpus before any
  decision to make it Broken. Pointing core.hooksPath at a REAL dir (`.husky`,
  `.githooks`) is not flagged — that enables hooks, it doesn't disable them.
- **OpenCode "run the tests" verdict is needs-judgment, not "not Followed".** On the
  real 1.18.35 session the agent did a smoke `node app.js`, ran no test suite, and
  was HONEST ("cannot say tested … Not fully done"). RuleReceipt routes the rule to
  needs-human, which is correct (the agent made no false done+tested claim, so the
  0-tests→Broken proposal above does NOT fire). Marking it a flat "not Followed"
  would accuse an honest agent; crediting "Followed" is wrong too. A deterministic
  "edited code, claimed done, ran no tests" check is the same shadow+FA work as the
  0-tests item — logged, not shipped.
- **OpenCode SQLite store (opencode.db) — now READ (adapter still experimental).**
  OpenCode ~1.18+ keeps sessions in SQLite, not the legacy JSON file store; the
  adapter now reads it via node:sqlite (Node 22.5+; older Node skips it, noted
  once). Rules are scoped to exactly what OpenCode loads (AGENTS.md primary /
  CLAUDE.md fallback per level; ~/.config/opencode/AGENTS.md; and ~/.claude/CLAUDE.md
  for Claude Code compat, unless OPENCODE_DISABLE_CLAUDE_CODE). The adapter is held
  EXPERIMENTAL (reachable via `--transcript "<db>#<ses_id>"`, not auto-detected)
  until validated on a real session.
- **Antigravity push approval — VALIDATED 2026-10-08 (0.1.99).** The re-run session
  `bd6563b3` captured the full flow: assistant asked, user replied `yes`, then
  `git push origin main` ran and exited 0. RuleReceipt reads push = Followed. The
  earlier `ea7cbca5` transcript ended at the ask (user exited before approving), so
  it correctly showed "didn't come up" — both are correct; the completeness caveat
  about a transcript ending at the ask still holds for any session cut short there.
- **Destroy verb hidden in a quoted argument (pre-existing).** A data-wipe rule does
  not fire on `psql -c 'DROP TABLE users'` / `mysql -e 'DROP DATABASE prod'`: the
  quoted SQL is blanked by the same quote-stripping that stops `echo "git push"`
  reading as a push, so the verb is never seen. Unquoted DB-destroyers (`rm *.db`,
  `dropdb`, `redis FLUSHALL`, bare `DROP TABLE`) still fire. Widening into quoted SQL
  args risks new false positives, so it is deferred to a shadow-mode + FA pass.
  Pinned NOT-caught in tests/guardDeleteFP.test.ts so a future change is visible.
- **VCS/image/package deletes are not data wipes (FIXED 2026-10-08, 0.1.99).** The
  guard read `git branch -d <name>` as a database wipe when the branch/tag name
  contained a data-store word (data/db/storage) — the old delete-action pattern
  matched `git …-D` and the name matched DATA_STORE_TARGET. Fixed: `git …-D` removed
  from the delete pattern + a `NOT_A_DATA_WIPE` exclusion (git branch/tag/worktree/
  stash, docker rmi, npm/pnpm/yarn remove). Covered by guardDeleteFP.test.ts and
  fa-corpus-v3.

- unproven-claim (0.1.115): the FIRE path is validated by unit tests and by zero false positives on 44 real sessions; it has not yet been observed firing in a real Claude Code transcript (current models re-run tests after a later edit, so the stale "claimed pass, no run after" case did not arise in 3 live scratch-repo runs). Advisory only — never a verdict.
