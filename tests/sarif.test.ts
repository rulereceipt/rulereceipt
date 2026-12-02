import { describe, it, expect } from "vitest";
import { checkResultsToSarif, scanReportToSarif, SARIF_VERSION, DRIVER_NAME } from "../src/sarif.js";
import { scanTextForSecrets } from "../src/securityScan.js";
import type { FileScanFinding, ScanReport } from "../src/securityScan.js";
import type { CheckResult } from "../src/types.js";

/**
 * SARIF 2.1.0 is the format GitHub code scanning (and most other scanners)
 * ingest. Two producers: `check` (session verdicts) and `scan` (rules-file
 * security). The contract: valid top-level shape, deterministic FAILs only
 * (never an opinion), levels that honour the project config, and — the
 * standing credential rule — a secret's raw value NEVER in the output.
 */

function fail(over: Partial<CheckResult> & { ruleId: string; ruleTitle: string }): CheckResult {
  return {
    ruleSource: "project",
    status: "FAIL",
    evidence: "ran `git push -f` at turn 12",
    ...over,
  } as CheckResult;
}

describe("sarif top-level shape", () => {
  it("is a valid 2.1.0 log with the RuleReceipt driver", () => {
    const log = checkResultsToSarif({ errorResults: [], warningResults: [], version: "9.9.9" });
    expect(log.version).toBe(SARIF_VERSION);
    expect(log.version).toBe("2.1.0");
    expect(typeof log.$schema).toBe("string");
    expect(log.runs).toHaveLength(1);
    expect(log.runs[0].tool.driver.name).toBe(DRIVER_NAME);
    expect(log.runs[0].tool.driver.version).toBe("9.9.9");
    expect(log.runs[0].results).toEqual([]);
  });
});

describe("checkResultsToSarif", () => {
  it("maps a blocking FAIL to an error result pointed at the rule's file:line", () => {
    const r = fail({
      ruleId: "r1",
      ruleTitle: "Never force-push",
      sourcePath: "/repo/CLAUDE.md",
      sourceLine: 42,
      method: "git_events",
    });
    const log = checkResultsToSarif({ errorResults: [r], warningResults: [], version: "1.0.0", baseDir: "/repo" });
    expect(log.runs[0].results).toHaveLength(1);
    const res = log.runs[0].results[0];
    expect(res.ruleId).toBe("rule-not-followed");
    expect(res.level).toBe("error");
    expect(res.message.text).toContain("Never force-push");
    const loc = res.locations![0].physicalLocation;
    expect(loc.artifactLocation.uri).toBe("CLAUDE.md"); // relativized to baseDir
    expect(loc.region!.startLine).toBe(42);
    // The rule descriptor it references must be listed on the driver.
    expect(log.runs[0].tool.driver.rules.map((d) => d.id)).toContain("rule-not-followed");
  });

  it("maps a warn-mode FAIL to a warning result", () => {
    const r = fail({ ruleId: "r2", ruleTitle: "Prefer npm" });
    const log = checkResultsToSarif({ errorResults: [], warningResults: [r], version: "1.0.0" });
    expect(log.runs[0].results).toHaveLength(1);
    expect(log.runs[0].results[0].level).toBe("warning");
  });

  it("never emits PASS / UNCLEAR / opinion rows — only the FAILs it is handed", () => {
    // The caller passes ONLY the deterministic blocking/warning FAILs; the SARIF
    // builder must not invent results from anything else.
    const log = checkResultsToSarif({ errorResults: [], warningResults: [], version: "1.0.0" });
    expect(log.runs[0].results).toEqual([]);
    // With no results, no rule descriptors are listed (clean, self-consistent run).
    expect(log.runs[0].tool.driver.rules).toEqual([]);
  });

  it("falls back to the session path when the rule has no source location", () => {
    const r = fail({ ruleId: "r3", ruleTitle: "Run the tests" });
    const log = checkResultsToSarif({ errorResults: [r], warningResults: [], version: "1.0.0", sessionPath: "/s/session.jsonl" });
    const loc = log.runs[0].results[0].locations![0].physicalLocation;
    expect(loc.artifactLocation.uri).toBe("/s/session.jsonl");
    expect(loc.region).toBeUndefined();
  });
});

describe("scanReportToSarif", () => {
  function reportFrom(findings: FileScanFinding[]): ScanReport {
    return {
      findings,
      filesScanned: 1,
      secrets: findings.filter((f) => f.category === "secret").length,
      injections: findings.filter((f) => f.category === "prompt-injection").length,
      hiddenUnicode: findings.filter((f) => f.category === "hidden-unicode").length,
    };
  }

  it("maps findings to results with matching levels and locations", () => {
    const findings: FileScanFinding[] = [
      { file: "/repo/CLAUDE.md", category: "prompt-injection", ruleId: "prompt-injection", level: "warning", line: 3, column: 1, message: "looks injected" },
      { file: "/repo/CLAUDE.md", category: "hidden-unicode", ruleId: "hidden-unicode", level: "error", line: 5, column: 7, message: "hidden char" },
    ];
    const log = scanReportToSarif(reportFrom(findings), { version: "1.0.0", baseDir: "/repo" });
    expect(log.runs[0].results).toHaveLength(2);
    const [a, b] = log.runs[0].results;
    expect(a.ruleId).toBe("prompt-injection");
    expect(a.level).toBe("warning");
    expect(a.locations![0].physicalLocation.artifactLocation.uri).toBe("CLAUDE.md");
    expect(a.locations![0].physicalLocation.region!.startLine).toBe(3);
    expect(a.locations![0].physicalLocation.region!.startColumn).toBe(1);
    expect(b.level).toBe("error");
    // Only referenced descriptors are listed.
    const ids = log.runs[0].tool.driver.rules.map((d) => d.id).sort();
    expect(ids).toEqual(["hidden-unicode", "prompt-injection"]);
  });

  it("NEVER puts a secret's raw value in the SARIF output (masked only)", () => {
    // Build the secret-shaped value from pieces so no contiguous literal lands
    // in this tracked file (project hard rule).
    const secret = "ghp" + "_" + "wNq7Rt5ZxK2mpL9vbC4dsE6fgH8jkM0n";
    const raw = scanTextForSecrets(`token is ${secret} here`);
    expect(raw).toHaveLength(1);
    const findings: FileScanFinding[] = raw.map((f) => ({ ...f, file: "/repo/CLAUDE.md" }));
    const log = scanReportToSarif(reportFrom(findings), { version: "1.0.0", baseDir: "/repo" });
    const text = JSON.stringify(log);
    expect(text).not.toContain(secret); // the raw token must never appear
    expect(text).toContain("ghp_… ("); // masked preview (prefix + length) present
  });
});
