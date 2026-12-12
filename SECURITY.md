# Security

## Reporting a vulnerability

Please report security issues privately, not as a public issue.

- Use GitHub's [private vulnerability reporting](https://github.com/rulereceipt/rulereceipt/security/advisories/new) (preferred), or
- Email hello@rulereceipt.dev

Please include what you found, how to reproduce it, and what an attacker
could actually do with it. You'll get a reply acknowledging the report.

## What this tool touches on your machine

Worth knowing when assessing risk:

- It **reads** your CLAUDE.md / AGENTS.md (and the other supported rules
  formats) and your local agent session transcripts — Claude Code and the
  seven other supported agents. It does not write to them.
- It never modifies `.claude/settings.json` and installs no hooks.
- It writes only to `~/.rulereceipt/` (its own config and, if you opt in,
  a random telemetry ID), with owner-only permissions.
- Plain `rulereceipt check` makes no network calls. `--llm`, `--share`,
  and `--telemetry` are separate, off-by-default opt-ins.

## Free CLI vs. Team plan: what is sent

- **Free CLI: nothing leaves your machine.** The free command-line tool runs
  entirely locally. Code, rules, and transcripts never leave your computer.
- **Team plan (opt-in): sends only counts, never code or transcripts.** The
  paid Team plan adds `rulereceipt team push`, which sends your latest
  session as per-rule counts only — followed / broken / unclear, the agent,
  the date, and salted hashes of your repo and developer id. It never sends
  rule text, code, file paths, or transcripts. It is off and makes no network
  call without a Team licence, and `rulereceipt team push --dry-run` prints
  the exact payload and sends nothing.

## Known limitation, stated plainly

The session transcript is a file on your own machine. Anyone with access
to it can edit it before a check runs, and the report would faithfully
describe the edited file. The hash in a report proves the report matches
the file it read — not that the file is an unmodified record of the
session. This is not currently tamper-evident against someone
deliberately covering their tracks.
