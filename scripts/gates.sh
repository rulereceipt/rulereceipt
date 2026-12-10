#!/usr/bin/env bash
# The release gate. Every check passes or fails by its EXIT CODE — nothing here
# greps a tool's output to decide pass/fail. A masked failure (e.g. a suite that
# fails to LOAD while the summary still prints "N passed") cannot slip through,
# because we trust the exit code, not the text.
#
#   npm run gates
#
# Added 2026-10-07, after a hand-grep of `vitest run` output masked a failed
# suite. Gate 0 is the self-test that proves this gate can still go red.
set -uo pipefail
cd "$(dirname "$0")/.."

FAILED=()
run() { # run "<name>" <cmd...>
  local name="$1"; shift
  echo "── $name"
  if "$@"; then
    echo "   ok   · $name"
  else
    local rc=$?
    echo "   FAIL · $name (exit $rc)"
    FAILED+=("$name")
  fi
}

run "gate self-test (planted failures go red)" bash scripts/gate-selftest.sh
run "build"                     npm run build
run "typecheck"                 npm run typecheck
run "lint"                      npm run lint
run "unit + integration suite"  npm test
run "secretlint"                npm run secretlint
run "licence gate"              npm run license:check
run "false-accusation v1"       npx tsx scripts/false-accusation-rate.ts --frozen
run "false-accusation v2"       npx tsx scripts/false-accusation-rate.ts --frozen --v2
run "false-accusation v3"       npx tsx scripts/false-accusation-rate.ts --frozen --v3
run "false-accusation v4"       npx tsx scripts/false-accusation-rate.ts --frozen --v4
# NOTE: fa-corpus-v5 and -v6 are PAIRWISE EXPECTATION corpora (see their
# EXPECTATIONS.md) — each carries intentional MUST-FAIL "teeth", so they are NOT
# 0-FAIL cross-products and must NOT be run through this 0-FAIL FA-rate gate.
# They are enforced with their correct expectation semantics (NOFAIL pairs stay
# clean AND MUST-FAIL pairs fire) by tests/faFrozen.test.ts in the suite above.
# The public reproduce benchmark runs ALL corpora (cross-product + pairwise) in
# one command with one verdict — the same numbers anyone can reproduce from the
# repo alone (benchmark/README.md).
run "public reproduce benchmark" npm run --silent benchmark
# Environment-isolated frozen-44 verdict signature, pinned in git. Skips cleanly
# when the private snapshots are absent (CI / fresh clone). See scripts/frozen-sig.mjs.
run "frozen-44 signature (isolated, pinned)" node scripts/frozen-sig.mjs
run "surface count parity"      node scripts/surface-parity.mjs
run "plugin manifest validate"  bash scripts/validate-plugin.sh
run "release tarball install"   bash scripts/validate-release.sh

echo ""
if [ "${#FAILED[@]}" -gt 0 ]; then
  printf 'GATES RED — %d failed:\n' "${#FAILED[@]}"
  printf '  - %s\n' "${FAILED[@]}"
  exit 1
fi
echo "ALL GATES GREEN"
