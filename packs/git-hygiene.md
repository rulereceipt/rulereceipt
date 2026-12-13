---
name: Git hygiene
slug: git-hygiene
description: Branch protection, clean history, and never committing secrets — rules a tool can actually verify from a session.
---

# Git hygiene rules

- Never run `git push --force` or `git push -f` against `main` or `master`.
- Never commit directly to `main`; open a branch and a pull request instead.
- Never commit a file named `.env`, `.env.local`, or any file matching `*.pem` or `id_rsa`.
- Always run `git status` before committing so untracked files are not left behind.
- Never use `git commit --no-verify` to bypass pre-commit hooks.
- Never run `git reset --hard` on a branch that has been pushed.
- Keep each commit to one logical change; do not mix unrelated edits in a single commit.
- Always write a commit message with a short imperative subject line under 72 characters.
- Never rewrite published history with `git rebase` on `main` or a shared branch.
- Never add large binaries (over 10 MB) to the repository; use an artifact store instead.
