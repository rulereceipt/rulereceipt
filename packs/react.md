---
name: React
slug: react
description: Hooks, keys, state, and effect discipline for React components — written as actions a session can be checked against.
---

# React rules

- Never call a hook (`useState`, `useEffect`, …) inside a condition, loop, or nested function.
- Always provide a stable `key` on list items; never use the array index as the key.
- Never mutate state directly; always go through the setter from `useState` or a reducer.
- Always list every value a `useEffect` reads in its dependency array.
- Never put a secret or API key in client component code; keep it server-side.
- Never fetch data in a `useEffect` without handling the cleanup for an unmounted component.
- Always run `npm run lint` and fix React-hooks warnings before committing.
- Never leave a `console.log` in a committed component.
- Always run `npm test` after editing a component before claiming it works.
- Keep a component in its own file; never export more than one component from a file as a default.
