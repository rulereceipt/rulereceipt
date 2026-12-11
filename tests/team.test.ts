import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildTeamPayload, saltedHash, utcDate } from "../src/team/payload.js";
import { runTeamPush, type Transport } from "../src/team/push.js";
import type { ActiveEntitlement } from "../src/license/entitlement.js";

describe("team push payload — COUNTS ONLY, no leakage", () => {
  const results = [
    { ruleId: "S1.2", ruleTitle: "never push to main", status: "FAIL", evidence: "pushed origin main at 12:04", sourcePath: "/Users/shilpa/secret/CLAUDE.md" },
    { ruleId: "S1.2", ruleTitle: "x", status: "PASS", evidence: "secret evidence" },
    { ruleId: "A3", ruleTitle: "run tests", status: "UNCLEAR", evidence: "/private/path.ts" },
  ];
  const args = {
    licenseId: "ord_abc", agent: "claude-code", repoIdentity: "git@github.com:acme/secret-repo.git",
    developerEmail: "Dev@Acme.COM", cliVersion: "0.1.122", results, date: new Date("2026-12-11T09:30:00Z"),
  };

  it("emits only the allowlisted top-level fields", () => {
    expect(Object.keys(buildTeamPayload(args)).sort()).toEqual(
      ["agent", "cli_version", "date", "developer", "license_id", "repo_hash", "rules", "v"]
    );
  });

  it("each rule row has only rule_id + counts — no title/evidence/path", () => {
    for (const row of buildTeamPayload(args).rules) {
      expect(Object.keys(row).sort()).toEqual(["broken", "followed", "rule_id", "unclear"]);
    }
  });

  it("never serializes rule text, paths, evidence, or raw identity", () => {
    const json = JSON.stringify(buildTeamPayload(args));
    for (const leak of ["never push to main", "pushed origin main", "secret-repo", "Dev@Acme", "acme.com", "/Users/shilpa", "/private/path", "run tests", "evidence"]) {
      expect(json.includes(leak)).toBe(false);
    }
  });

  it("maps PASS/FAIL/UNCLEAR to followed/broken/unclear and aggregates per rule", () => {
    const p = buildTeamPayload(args);
    expect(p.rules.find((r) => r.rule_id === "S1.2")).toMatchObject({ followed: 1, broken: 1, unclear: 0 });
    expect(p.rules.find((r) => r.rule_id === "A3")).toMatchObject({ followed: 0, broken: 0, unclear: 1 });
  });

  it("date is UTC day only; hashes are salted + stable", () => {
    const p = buildTeamPayload(args);
    expect(p.date).toBe("2026-12-11");
    expect(p.repo_hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(p.developer).toBe(saltedHash("ord_abc", "dev@acme.com"));
    expect(buildTeamPayload({ ...args, licenseId: "ord_other" }).repo_hash).not.toBe(p.repo_hash);
  });

  it("is byte-identical across repeated builds of the same session", () => {
    expect(JSON.stringify(buildTeamPayload(args))).toBe(JSON.stringify(buildTeamPayload(args)));
  });

  it("utcDate returns YYYY-MM-DD", () => {
    expect(utcDate(new Date("2026-01-02T23:59:59Z"))).toBe("2026-01-02");
  });
});

describe("team push gating — off without a licence, never touches the network", () => {
  const neverCalled: Transport = async () => {
    throw new Error("transport must NOT be called");
  };

  it("is OFF with no entitlement and makes no network call", async () => {
    const out = await runTeamPush({ cwd: process.cwd(), dryRun: false, cliVersion: "0.1.122", entitlement: null, transport: neverCalled });
    expect(out.off).toBe(true);
    expect(out.sent).toBeUndefined();
    expect(out.payload).toBeUndefined();
    expect(out.reason).toMatch(/team features are off/i);
  });

  it("with a licence but no session: reports no session, still no network", async () => {
    const ent: ActiveEntitlement = {
      tier: "team-10", seats: 10, email: "buyer@example.com", orderId: "ord_1",
      expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(), daysLeft: 7, mode: "sandbox",
    };
    const emptyRepo = mkdtempSync(join(tmpdir(), "rr-team-nosession-")); // no sessions anywhere for this cwd
    const out = await runTeamPush({ cwd: emptyRepo, dryRun: false, cliVersion: "0.1.122", entitlement: ent, transport: neverCalled });
    expect(out.off).toBe(false);
    expect(out.sent).toBeUndefined();
    expect(out.reason).toMatch(/no coding session/i);
  });
});
