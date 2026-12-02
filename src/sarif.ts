import { isAbsolute, relative } from "node:path";
import type { CheckResult } from "./types.js";
import type { ScanReport } from "./securityScan.js";

/**
 * SARIF 2.1.0 output for `check` and `scan`.
 *
 * SARIF (Static Analysis Results Interchange Format) is the format GitHub code
 * scanning ingests via `upload-sarif`, and most other scanners and IDEs read it
 * too. `--json` is RuleReceipt's own contract; `--sarif` is the standard one, so
 * a finding shows up in the GitHub Security tab / PR "Files changed" annotations
 * with no glue code.
 *
 * Two producers, one builder:
 *   - `check` → a result per DETERMINISTIC FAIL only. A blocking FAIL is `error`,
 *     a warn-mode FAIL is `warning` (honouring the project config exactly as the
 *     exit code does). PASS, UNCLEAR, needs-judgment, not-run, rule-not-visible
 *     and every Claude OPINION are NEVER emitted — an opinion cannot fail a build
 *     (permanent product rule), so it cannot ride into CI as a SARIF error.
 *   - `scan`  → a result per security finding, levels and masked messages taken
 *     verbatim from the scan (a secret is already prefix+length only — the raw
 *     value never reaches here).
 *
 * Pure: it maps already-computed results/findings to the SARIF object. The CLI
 * does the classification (blocking vs warn) and the JSON.stringify.
 */

// The published 2.1.0 schema. GitHub validates loosely; this is the canonical URL.
export const SARIF_SCHEMA = "https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json";
export const SARIF_VERSION = "2.1.0";
export const DRIVER_NAME = "RuleReceipt";
export const INFORMATION_URI = "https://rulereceipt.dev";

interface SarifMessage {
  text: string;
}
interface SarifArtifactLocation {
  uri: string;
}
interface SarifRegion {
  startLine: number;
  startColumn?: number;
}
interface SarifPhysicalLocation {
  artifactLocation: SarifArtifactLocation;
  region?: SarifRegion;
}
interface SarifLocation {
  physicalLocation: SarifPhysicalLocation;
}
export interface SarifResult {
  ruleId: string;
  level: "error" | "warning" | "note" | "none";
  message: SarifMessage;
  locations?: SarifLocation[];
  properties?: Record<string, unknown>;
}
interface SarifReportingDescriptor {
  id: string;
  name: string;
  shortDescription: SarifMessage;
  fullDescription?: SarifMessage;
  helpUri?: string;
  defaultConfiguration?: { level: "error" | "warning" | "note" };
}
interface SarifRun {
  tool: { driver: { name: string; informationUri: string; version: string; rules: SarifReportingDescriptor[] } };
  results: SarifResult[];
}
export interface SarifLog {
  $schema: string;
  version: string;
  runs: SarifRun[];
}

/** All reporting descriptors the two producers can reference, by id. */
const DESCRIPTORS: Record<string, SarifReportingDescriptor> = {
  "rule-not-followed": {
    id: "rule-not-followed",
    name: "RuleNotFollowed",
    shortDescription: { text: "A project rule was not followed in this session." },
    fullDescription: {
      text: "RuleReceipt found a deterministic violation of a rule in your CLAUDE.md / AGENTS.md during this coding session. Only deterministic FAILs are reported here; judgment calls and Claude opinions are never emitted, so an opinion can never fail a build.",
    },
    helpUri: INFORMATION_URI,
    defaultConfiguration: { level: "error" },
  },
  "secret-in-rules": {
    id: "secret-in-rules",
    name: "SecretInRulesFile",
    shortDescription: { text: "A secret (API key, token, or webhook) is committed in a rules file." },
    fullDescription: {
      text: "A rules file is read into the agent's context every session and is often shared or imported. A committed credential leaks widely. Reported by prefix + length only — never the value. Move it out and reference it from the environment.",
    },
    helpUri: INFORMATION_URI,
    defaultConfiguration: { level: "error" },
  },
  "prompt-injection": {
    id: "prompt-injection",
    name: "PromptInjectionInRulesFile",
    shortDescription: { text: "A line in a rules file looks like a prompt-injection instruction." },
    fullDescription: {
      text: "A line in a rules file matches an instruction shape that is rarely something you would write for your own agent (override earlier instructions, exfiltrate, pipe a download into a shell, hide things from the user, import from a remote URL). Heuristic and advisory; if it came from a template or an @import, treat it as an injection attempt.",
    },
    helpUri: INFORMATION_URI,
    defaultConfiguration: { level: "warning" },
  },
  "hidden-unicode": {
    id: "hidden-unicode",
    name: "HiddenUnicodeInRulesFile",
    shortDescription: { text: "A rules file contains hidden or bidirectional Unicode characters." },
    fullDescription: {
      text: "Invisible or bidirectional-override characters (Trojan Source: zero-width joiners, RTL overrides, Unicode Tag characters) are invisible to you but read by the model, and can smuggle an instruction. If you did not put them there, remove them.",
    },
    helpUri: INFORMATION_URI,
    defaultConfiguration: { level: "warning" },
  },
};

/** Make a repo-relative URI when the file is under baseDir, else the path as-is; always forward-slashed. */
function toUri(file: string, baseDir?: string): string {
  let p = file;
  if (baseDir && isAbsolute(file)) {
    const rel = relative(baseDir, file);
    if (rel && !rel.startsWith("..") && !isAbsolute(rel)) p = rel;
  }
  return p.replace(/\\/g, "/");
}

/** Assemble a one-run log, listing only the descriptors the results actually reference. */
function buildLog(results: SarifResult[], version: string): SarifLog {
  const used = new Set(results.map((r) => r.ruleId));
  const rules = Object.keys(DESCRIPTORS)
    .filter((id) => used.has(id))
    .map((id) => DESCRIPTORS[id]);
  return {
    $schema: SARIF_SCHEMA,
    version: SARIF_VERSION,
    runs: [
      {
        tool: { driver: { name: DRIVER_NAME, informationUri: INFORMATION_URI, version, rules } },
        results,
      },
    ],
  };
}

export interface CheckSarifOptions {
  /** Deterministic blocking FAILs (project config `error` mode) → SARIF `error`. */
  errorResults: CheckResult[];
  /** Deterministic warn-mode FAILs (project config `warn` mode) → SARIF `warning`. */
  warningResults: CheckResult[];
  version: string;
  /** The session transcript path, used as a fallback location when a rule has no source line. */
  sessionPath?: string | null;
  /** Repo root; file locations under it are emitted relative (what GitHub wants). */
  baseDir?: string;
}

function checkLocation(r: CheckResult, opts: CheckSarifOptions): SarifLocation | undefined {
  // Prefer the rule's own file:line — a reviewer jumps straight to the rule it broke.
  if (r.sourcePath) {
    return {
      physicalLocation: {
        artifactLocation: { uri: toUri(r.sourcePath, opts.baseDir) },
        ...(r.sourceLine ? { region: { startLine: r.sourceLine } } : {}),
      },
    };
  }
  // Fall back to the session file (no region — the finding is the whole session).
  if (opts.sessionPath) {
    return { physicalLocation: { artifactLocation: { uri: toUri(opts.sessionPath, opts.baseDir) } } };
  }
  return undefined;
}

export function checkResultsToSarif(opts: CheckSarifOptions): SarifLog {
  const mk = (r: CheckResult, level: "error" | "warning"): SarifResult => {
    const loc = checkLocation(r, opts);
    return {
      ruleId: "rule-not-followed",
      level,
      message: { text: r.evidence ? `${r.ruleTitle} — ${r.evidence}` : r.ruleTitle },
      ...(loc ? { locations: [loc] } : {}),
      properties: {
        ruleTitle: r.ruleTitle,
        ruleSource: r.ruleSource,
        method: r.method ?? null,
        outcome: r.outcome ?? null,
      },
    };
  };
  const results = [
    ...opts.errorResults.map((r) => mk(r, "error")),
    ...opts.warningResults.map((r) => mk(r, "warning")),
  ];
  return buildLog(results, opts.version);
}

export interface ScanSarifOptions {
  version: string;
  /** Repo root; file locations under it are emitted relative. */
  baseDir?: string;
}

export function scanReportToSarif(report: ScanReport, opts: ScanSarifOptions): SarifLog {
  const results: SarifResult[] = report.findings.map((f) => ({
    ruleId: f.ruleId,
    level: f.level,
    message: { text: f.message }, // already masked (secrets are prefix + length only)
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri: toUri(f.file, opts.baseDir) },
          region: { startLine: f.line, ...(f.column ? { startColumn: f.column } : {}) },
        },
      },
    ],
    properties: { category: f.category },
  }));
  return buildLog(results, opts.version);
}
