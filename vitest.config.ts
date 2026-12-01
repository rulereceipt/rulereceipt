import { defineConfig, configDefaults } from "vitest/config";

/**
 * Keep vitest's default include/exclude, but also ignore full-copy sandboxes of
 * the repo that would otherwise be scanned as if they were the real tree:
 *   - `.claude/` — an isolated agent worktree at `.claude/worktrees/<id>/`.
 *   - `.stryker-tmp/` — Stryker's mutation-testing sandbox (local/.stryker-tmp/
 *     sandbox-<id>/), a complete copy of tests/; an interrupted run leaves it
 *     behind, and scanning it doubles the count AND races the real tests on
 *     shared `.rulereceipt` state (seen 2026-12-01).
 * Without these, a sandbox present during a local run doubles the test count and
 * reports its (un-built / stale) copies as failures. CI is unaffected (it checks
 * out clean), but local release gating must see only the real tree.
 */
export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, "**/.claude/**", "**/.stryker-tmp/**"],
  },
});
