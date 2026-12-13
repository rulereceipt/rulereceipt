# RuleReceipt rule packs

Free, source-available starter rules for common stacks. Each pack is a plain
`CLAUDE.md` / `AGENTS.md` you can drop into a project — written as **concrete,
checkable actions** (a specific command, branch, path, or file action), so
RuleReceipt can actually tell you whether your agent followed them.

Most rules files in the wild are mostly un-checkable prose. These are written
the other way on purpose: the library averages over half its rule-like lines
mechanically checkable (enforced in CI by `tests/rulePacks.test.ts`).

| Pack | File | What it covers |
|---|---|---|
| Next.js | [`nextjs.md`](nextjs.md) | App Router, server/client boundaries, env, build |
| React | [`react.md`](react.md) | Hooks, keys, state, effects, lint |
| Python | [`python.md`](python.md) | Formatting, imports, venv, typing, tests |
| FastAPI | [`fastapi.md`](fastapi.md) | Routers, Pydantic, async, config/secrets |
| Security | [`security.md`](security.md) | Secrets, unsafe calls, dependency pinning |
| Testing | [`testing.md`](testing.md) | Tests run, evidence shown, nothing skipped |
| Git hygiene | [`git-hygiene.md`](git-hygiene.md) | Branch policy, clean history, no secrets |

## Use a pack

```bash
# add a pack to your project's rules file
curl -sL https://github.com/rulereceipt/rulereceipt/raw/main/packs/nextjs.md >> CLAUDE.md

npx rulereceipt@latest audit    # how much of it is checkable
npx rulereceipt@latest          # after a session: what the agent followed
```

Each pack has a page on the site: <https://rulereceipt.dev/packs/>.

Edit freely — they're a starting point, not a standard. RuleReceipt reports
after the session, locally; it does not enforce.
