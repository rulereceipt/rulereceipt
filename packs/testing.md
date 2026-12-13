---
name: Testing
slug: testing
description: Tests actually run, evidence is shown, and nothing is skipped silently — rules that catch the "tests pass" claim with no run behind it.
---

# Testing rules

- Always run `npm test` (or the project's test command) after editing any file under `src/`.
- Never write "tests pass" or "all green" without the actual test command's output in the same message.
- Never use `.skip`, `.only`, `xit`, or `xdescribe` in a committed test file.
- Never use `git commit --no-verify` to bypass the test hook.
- Never delete or comment out a failing test to make the suite green.
- Always run the full suite before claiming the build is green; never claim it from a single test.
- Never lower a coverage threshold in config to make a build pass.
- Always add a test in the same change as a bug fix, covering the case that was broken.
- When you add a new function under `src/`, add at least one test that calls it.
- Show a failing run before the passing run when you add a new test, so the test is proven able to fail.
