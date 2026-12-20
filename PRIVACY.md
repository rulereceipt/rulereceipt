# Privacy — exactly what leaves your machine, and when

RuleReceipt is local-first. By default it makes **no network calls**: it reads
your session logs and rules files on disk and prints a report. Everything that
can send data is an explicit, off-by-default opt-in, listed below.

## The one rule
`rulereceipt`, `rulereceipt check`, `audit`, `rules`, `health`, `lint`,
`report`, `card`, `selftest`, `why`, `demo`, `protect`, `team preview`, and
`team status` make **zero network calls**. You can confirm with `lsof`/`tcpdump`,
or read the `tests/zeroNetwork.test.ts` guard that fails the build if the free
path ever opens a socket.

## Prove it: `--offline`
Pass `--offline` (or set `RULERECEIPT_OFFLINE=1`) to turn the promise into a
guarantee. It arms a process-wide guard so that **any** attempt to reach the
network — a DNS lookup, a TCP/TLS socket, an `http`/`https` request, or a
`fetch` — throws and the command fails loudly, instead of silently connecting.
The free check path never needs the network, so `rulereceipt check --offline`
behaves exactly the same; the flag just makes it impossible for a future change,
or a dependency, to phone home without you noticing. It overrides any opt-in
network flag (`--llm`, `--share`, `--telemetry`, `--check-updates`, `team`).

## Every network call, what it sends, and where

| Trigger | Endpoint | What is sent | What is NOT sent |
|---|---|---|---|
| (default) | — | nothing | — |
| `check --llm` | `api.anthropic.com` (your own `ANTHROPIC_API_KEY`) | a **redacted** session summary (secrets, emails and absolute home paths masked) + the rule text, for rules that need judgment | your raw code, raw transcript, file paths, or anything for deterministic rules |
| `check --share` | `https://rulereceipt.dev/api/share` | aggregate counts only — followed / broken / unclear totals | rule text, code, paths, transcript, machine id |
| `check --telemetry` (or `--share` with telemetry on) | `https://rulereceipt.dev/api/telemetry` | one random per-machine UUID (for distinct-install counts) | anything else. Forced off by `DO_NOT_TRACK=1` or `RULERECEIPT_NO_TELEMETRY=1` |
| `check --email` | your own SMTP server (Gmail / Outlook, your app password) | the report, to the manager address **you** configured | nothing to any RuleReceipt server — this is your mail account, not ours |
| `--check-updates` | `https://registry.npmjs.org/rulereceipt/latest` | a normal npm version lookup (no payload) | nothing about your sessions or rules |
| `team push` (Team licence) | `RULERECEIPT_TEAM_ENDPOINT` (your Team service, https only) | per-rule **counts** + agent + UTC date + *salted hashes* of repo and developer; bearer = your signed licence | rule text, code, file paths, transcripts. Off (no call) without a licence; `--dry-run` prints the exact payload and sends nothing |
| `team pull <pack>` (Team licence) | `RULERECEIPT_TEAM_URL` (your Team service, https only) | a GET for your org's own shared rule pack; bearer = your signed licence | it only *receives* your org's rules text. Off (no call) without a licence; `--dry-run` prints the exact URL |

## `--llm` specifics
- It uses **your** Anthropic key, never a RuleReceipt proxy.
- The transcript is **redacted before it is built** (same masking as the shared
  export): API keys, tokens, private keys, `KEY=VALUE` secrets, emails, and your
  home path are replaced with placeholders. The model — and the evidence quote it
  returns — only ever sees the masked text.
- An `--llm` result is always labelled an **opinion**, never a verdict, and never
  changes an exit code or blocks CI.

## Stored locally (never uploaded)
- `~/.rulereceipt/config.json` — your `--email` SMTP settings (owner-only, `0600`).
- `~/.rulereceipt/license.json` — your Team licence, if activated (owner-only).
- `.rulereceipt/overrides.json` — your rule include/exclude corrections.
- `.rulereceipt/*.json|html` — reports you ask it to write.
None of these are sent anywhere by RuleReceipt.

## Hooks / settings
RuleReceipt installs no hooks and writes nothing automatically. The sole
exception is `rulereceipt protect`: only when you run it, and only after you
confirm, it adds a PreToolUse guard + Stop hook to `.claude/settings.json`;
`rulereceipt protect --undo` restores the file byte-for-byte.

Questions: hello@rulereceipt.dev.
