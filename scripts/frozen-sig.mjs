#!/usr/bin/env node
// Environment-isolated frozen-44 verdict signature — a pinned code invariant.
//
// Runs the committed checker over the 44 pinned snapshots (local/fa-private/
// snapshot, gitignored) under an ISOLATED empty HOME so no live global
// ~/.claude rules and no Claude memory leak into the verdicts, and strips the
// `version` and `generatedAt` metadata from each --json result so a version
// bump or a timestamp can never move the signature. The result is compared to
// the committed expected value (scripts/frozen-sig.expected.txt); the release
// gate fails on any mismatch.
//
// Why this exists: the old ad-hoc signature read the machine's LIVE global
// rules + memory and hashed the tool version, so its absolute value drifted
// between sessions with no code change (proven 2026-12-09: empty HOME gave a
// different hash). That made "did my change move verdicts?" impossible to read
// from the number alone. This isolates those inputs so the signature moves
// ONLY when a verdict actually changes.
//
// Honest scope: the snapshots AND the repo's own CLAUDE.md are private/
// gitignored, so this is a MAINTAINER-LOCAL gate. It skips cleanly when the
// snapshots are absent (CI, a fresh clone), exactly like surface-parity. It
// removes the environment drift (global rules, memory, version string); it
// still reflects the repo's current project rules, so an intentional CLAUDE.md
// / rules change also moves it and must be re-pinned on purpose.
//
//   node scripts/frozen-sig.mjs            # verify against the pinned value
//   node scripts/frozen-sig.mjs --update   # re-pin (only after reviewing the verdict diff)
import { readdirSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

const REPO = process.cwd();
const SNAP = join(REPO, "local/fa-private/snapshot");
const CLI = join(REPO, "dist/cli.js");
const EXPECTED = join(REPO, "scripts/frozen-sig.expected.txt");
const UPDATE = process.argv.includes("--update");

if (!existsSync(SNAP)) {
  console.log("frozen-sig: snapshot dir not present (local/fa-private/snapshot) — skipping (CI / non-maintainer clone).");
  process.exit(0);
}
if (!existsSync(CLI)) {
  console.error("frozen-sig: dist/cli.js not built — run `npm run build` first.");
  process.exit(2);
}

// Isolated environment: an empty HOME (no global ~/.claude, no memory), no
// configured extra homes, and no API key (the --llm path must never run here).
const ISOLATED_HOME = mkdtempSync(join(tmpdir(), "rr-frozensig-home-"));
const env = { ...process.env, HOME: ISOLATED_HOME, ANTHROPIC_API_KEY: "", RULERECEIPT_CLAUDE_HOMES: "" };

const files = readdirSync(SNAP).filter((f) => f.endsWith(".jsonl")).sort();
if (files.length === 0) {
  console.log("frozen-sig: no snapshots in the dir — skipping.");
  process.exit(0);
}

const h = createHash("sha256");
for (const f of files) {
  const r = spawnSync("node", ["--max-old-space-size=8192", CLI, "check", "--transcript", join(SNAP, f), "--json"], {
    cwd: REPO,
    env,
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
  });
  let j;
  try {
    j = JSON.parse(r.stdout || "");
  } catch {
    console.error("frozen-sig: PARSE FAIL on", f, "\n", (r.stderr || r.stdout || "").slice(0, 200));
    process.exit(2);
  }
  delete j.generatedAt; // a timestamp, not a verdict
  delete j.version; // metadata — a version bump must not move the signature
  h.update(f + "\u0000" + JSON.stringify(j) + "\u0001");
}
const sig = `${files.length}:${h.digest("hex")}`;

if (UPDATE) {
  writeFileSync(EXPECTED, sig + "\n");
  console.log("frozen-sig: pinned", sig);
  process.exit(0);
}
if (!existsSync(EXPECTED)) {
  console.error("frozen-sig: no pinned signature at scripts/frozen-sig.expected.txt — run `npm run frozen-sig:update`.");
  process.exit(2);
}
const expected = readFileSync(EXPECTED, "utf8").trim();
if (sig === expected) {
  console.log("frozen-sig OK —", sig, "(isolated HOME, version/generatedAt stripped)");
  process.exit(0);
}
console.error(
  "frozen-sig MISMATCH\n  expected: " + expected + "\n  actual:   " + sig +
    "\nA verdict changed under an isolated environment. If a checker change is intended\n" +
    "and you have reviewed the verdict diff, re-pin with `npm run frozen-sig:update`.\n" +
    "If you only edited CLAUDE.md / rules, that also moves it — re-pin after reviewing."
);
process.exit(1);
