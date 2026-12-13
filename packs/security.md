---
name: Security
slug: security
description: Secrets, unsafe calls, and dependency pinning — concrete prohibitions a session can be checked against, not "write secure code".
---

# Security rules

- Never commit a file named `.env`, `.env.local`, `.env.production`, or any file matching `*.pem`, `*.key`, or `id_rsa`.
- Never set `rejectUnauthorized: false` or pass `verify=False` to disable TLS verification.
- Never call `eval(` or `exec(` on a string built from request input.
- Never pass `shell=True` to `subprocess` with interpolated input.
- Never log `process.env`, a token, a password, or an `Authorization` header.
- Never put `"latest"` as a dependency version in `package.json`; pin an exact version.
- Never use `git commit --no-verify` to bypass a security pre-commit hook.
- Never hardcode an API key, token, or password as a string literal in source; read it from an environment variable.
- Never build a SQL query by concatenating request input; use parameterized queries.
- Always validate and bound external input before using it in a file path or a query.
