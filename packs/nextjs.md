---
name: Next.js
slug: nextjs
description: App Router, server/client boundaries, env, and build conventions for Next.js — concrete rules a session can be checked against.
---

# Next.js rules

- Always run `npm run build` and fix any error before opening a pull request.
- Never put a secret in a `NEXT_PUBLIC_` environment variable; those ship to the browser.
- Never add `"use client"` to a component that does not use state, effects, or browser APIs.
- Never call a Node-only API (`fs`, `process.env` secrets) inside a client component.
- Always read server-only secrets in a Server Component or route handler, never in client code.
- Never commit the `.next/` build directory.
- Always use the `next/image` component for images rather than a raw `<img>` tag.
- Never fetch from your own route handler inside a Server Component; call the function directly.
- Always run `npm run lint` and fix errors before committing.
- Never disable TypeScript or ESLint errors in `next.config.js` to force a build through.
