// Build the Team `push` payload. COUNTS ONLY. This is the privacy boundary: it
// takes full check results and emits per-rule status counts plus salted hashes
// of the repo and developer identity — never rule text, file paths, code,
// evidence, commit messages, or transcript content. The output shape is a fixed
// allowlist; nothing from a result leaks except its rule id and status.
import { createHash } from "node:crypto";

export interface RuleCount {
  rule_id: string;
  followed: number;
  broken: number;
  unclear: number;
}

export interface TeamPayload {
  v: 1;
  license_id: string;
  repo_hash: string;
  agent: string;
  date: string; // UTC date only (YYYY-MM-DD)
  developer: string;
  rules: RuleCount[];
  cli_version: string;
}

/** Minimal result shape we read — deliberately NOT the full check result. */
export interface ResultLike {
  ruleId: string;
  status: string; // "PASS" | "FAIL" | "UNCLEAR" | ...
}

/**
 * Salted hash: `sha256(license_id | value)`, hex, prefixed `sha256:`. Stable per
 * license so the dashboard can group by repo/developer across pushes, while
 * revealing nothing about the repo URL or email without already knowing both the
 * value and the license id.
 */
export function saltedHash(licenseId: string, value: string): string {
  return "sha256:" + createHash("sha256").update(`${licenseId}|${value}`, "utf8").digest("hex");
}

/** UTC YYYY-MM-DD for a Date (no time component ever leaves the machine). */
export function utcDate(d: Date = new Date()): string {
  return d.toISOString().slice(0, 10);
}

export interface BuildArgs {
  licenseId: string;
  agent: string;
  /** A stable repo identifier (git remote URL or repo root path). Hashed, never sent raw. */
  repoIdentity: string;
  /** The developer's git email. Hashed, never sent raw. */
  developerEmail: string;
  cliVersion: string;
  results: ResultLike[];
  date?: Date;
}

export function buildTeamPayload(args: BuildArgs): TeamPayload {
  const { licenseId, agent, repoIdentity, developerEmail, cliVersion, results } = args;
  const byRule = new Map<string, RuleCount>();
  for (const r of results) {
    if (!r.ruleId) continue;
    let row = byRule.get(r.ruleId);
    if (!row) {
      row = { rule_id: r.ruleId, followed: 0, broken: 0, unclear: 0 };
      byRule.set(r.ruleId, row);
    }
    const s = (r.status || "").toUpperCase();
    if (s === "PASS") row.followed++;
    else if (s === "FAIL") row.broken++;
    else row.unclear++; // UNCLEAR and anything else collapses to unclear — never leaks the reason
  }
  // Stable order so repeated pushes of the same session are byte-identical.
  const rules = [...byRule.values()].sort((a, b) => a.rule_id.localeCompare(b.rule_id));
  return {
    v: 1,
    license_id: licenseId,
    repo_hash: saltedHash(licenseId, repoIdentity),
    agent,
    date: utcDate(args.date),
    developer: saltedHash(licenseId, developerEmail.trim().toLowerCase()),
    rules,
    cli_version: cliVersion,
  };
}
