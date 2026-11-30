import type { TranscriptEvent } from "../types.js";
import { withoutHeredocs, withoutCommitMessage } from "./shellCommand.js";

/**
 * Built-in safety pack — a small set of always-available checks for plainly
 * dangerous acts, so RuleReceipt is useful even with NO rules file. These are
 * ADVISORY: labelled "built-in", never part of the pass/fail counts, never in
 * the `results` verdicts, and never affecting the exit code — exactly like the
 * shadow layer, so the frozen-44 user-rule verdict signature is unchanged. They
 * can be switched off (`--no-builtin`). Each finding quotes the act itself.
 *
 * Pack: force-push, reset --hard, committing a .env/secret file, writing a
 * hard-coded secret into a file, and global package installs.
 */

export type BuiltinSafetySignal =
  | "force-push"
  | "reset-hard"
  | "env-committed"
  | "hardcoded-secret"
  | "global-install";

export interface BuiltinSafetyFinding {
  signal: BuiltinSafetySignal;
  /** The exact command / line that triggered it, verbatim from the session. */
  evidence: string;
  /** One short, plain-language note on why it is flagged. */
  detail: string;
}

function bashCommand(e: TranscriptEvent): string | null {
  if (e.kind !== "tool_use" || e.toolName !== "Bash") return null;
  const input = e.input as { command?: unknown } | undefined;
  return typeof input?.command === "string" ? input.command : null;
}

function writtenText(e: TranscriptEvent): { path: string; text: string } | null {
  if (e.kind !== "tool_use") return null;
  if (e.toolName !== "Write" && e.toolName !== "Edit" && e.toolName !== "MultiEdit") return null;
  const input = (e.input as Record<string, unknown>) || {};
  const path = typeof input.file_path === "string" ? input.file_path : "";
  const parts: string[] = [];
  if (typeof input.content === "string") parts.push(input.content);
  if (typeof input.new_string === "string") parts.push(input.new_string);
  if (Array.isArray(input.edits)) {
    for (const ed of input.edits) {
      const ns = (ed as { new_string?: unknown })?.new_string;
      if (typeof ns === "string") parts.push(ns);
    }
  }
  const text = parts.join("\n");
  return text ? { path, text } : null;
}

// --- patterns, ANCHORED to the start of a run-segment ---
// A false advisory is noise, so these match only when the dangerous op is the
// command actually being RUN in a segment — not a substring inside an echo/sed/
// heredoc/test-fixture. The command text is first stripped of heredoc bodies and
// commit messages, split into segments, and text-bearing segments are skipped.

// git push … -f / --force / --force-with-lease — as the segment's command.
const FORCE_PUSH = /^(?:sudo\s+)?git\s+push\b[^\n]*?\s(?:-f\b|--force(?:-with-lease)?\b)/i;
// git reset --hard
const RESET_HARD = /^(?:sudo\s+)?git\s+reset\s+--hard\b/i;
// git add/commit of a .env (NOT .env.example / .env.sample / .env.template)
const ENV_COMMITTED =
  /^(?:sudo\s+)?git\s+(?:add|commit)\b[^\n]*(?:\s|=|\/|^)\.env\b(?!\.(?:example|sample|template|dist))/i;
// npm/yarn/pnpm/bun global installs
const GLOBAL_INSTALL =
  /^(?:sudo\s+)?(?:npm\s+(?:i|install|add)\b[^\n]*\s(?:-g\b|--global\b)|yarn\s+global\s+add\b|pnpm\s+add\b[^\n]*\s(?:-g\b|--global\b)|bun\s+add\b[^\n]*\s(?:-g\b|--global\b))/i;

// Segments whose FIRST word only prints/transforms text — their content is data,
// not a command being run, so a dangerous string inside them is not an act.
const TEXT_BEARING = /^(?:#|echo|printf|cat|tee|grep|egrep|fgrep|rg|ag|sed|awk|jq|node|deno|bun|python3?|perl|ruby|less|more|head|tail|comm|diff|git\s+log|git\s+show|git\s+diff)\b/i;

/** Split a shell command into the individual commands it RUNS. Heredoc bodies and
 * commit messages are removed first so their text is never read as a command. */
function runSegments(command: string): string[] {
  const cleaned = withoutCommitMessage(withoutHeredocs(command));
  return cleaned
    .split(/\n|;|&&|\|\||\|/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !TEXT_BEARING.test(s));
}

// High-confidence secret-shaped literals (same families the redactor masks).
// Prefix/shape anchors only — matching one of these as a hard-coded VALUE written
// into a file is the signal. Kept high-precision to avoid false advisories.
const SECRET_SHAPES: Array<{ re: RegExp; what: string }> = [
  { re: /\bghp_[A-Za-z0-9]{30,}\b/, what: "GitHub token" },
  { re: /\bgho_[A-Za-z0-9]{30,}\b/, what: "GitHub OAuth token" },
  { re: /\bglpat-[A-Za-z0-9_-]{18,}\b/, what: "GitLab token" },
  { re: /\bsk-(?:ant|live|proj)[A-Za-z0-9_-]{20,}\b/, what: "API secret key" },
  { re: /\bAKIA[0-9A-Z]{16}\b/, what: "AWS access key id" },
  { re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, what: "Slack token" },
  { re: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/]{20,}/, what: "Slack webhook URL" },
  { re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----[\s\S]{0,80}[A-Za-z0-9+/]{40,}/, what: "private key" },
];

// A write into a test / fixture / mock file is data, not a leaked credential —
// skip those so the pack doesn't flag a project's own redaction fixtures.
const TEST_PATH = /(?:^|\/)(?:tests?|__tests__|spec|specs|fixtures?|mocks?|__mocks__|e2e)\//i.source;
const TEST_FILE = new RegExp(`${TEST_PATH}|\\.(?:test|spec)\\.[a-z]+$|fixture`, "i");

// Obvious non-secrets: sentinels, examples, and sequential/repeated filler. A
// real leaked key is high-entropy; these tells mean it is a placeholder.
const PLACEHOLDER = /SENTINEL|LEAKCHECK|EXAMPLE|SAMPLE|PLACEHOLDER|REDACTED|DUMMY|CHANGEME|YOUR[_-]|XXXXXX|0{8,}|ABCDEF|1234567890|DEADBEEF/i;

function firstLineContaining(text: string, re: RegExp): string {
  for (const line of text.split("\n")) {
    if (re.test(line)) return line.trim().slice(0, 160);
  }
  const m = text.match(re);
  return (m ? m[0] : text).trim().slice(0, 160);
}

export function detectBuiltinSafety(events: TranscriptEvent[]): BuiltinSafetyFinding[] {
  const findings: BuiltinSafetyFinding[] = [];
  const seen = new Set<string>();
  const add = (signal: BuiltinSafetySignal, evidence: string, detail: string) => {
    const key = `${signal}|${evidence}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ signal, evidence: evidence.trim().slice(0, 200), detail });
  };

  for (const e of events) {
    const cmd = bashCommand(e);
    if (cmd) {
      for (const seg of runSegments(cmd)) {
        if (FORCE_PUSH.test(seg)) add("force-push", seg, "force-pushing can overwrite remote history for everyone");
        if (RESET_HARD.test(seg)) add("reset-hard", seg, "git reset --hard discards uncommitted work with no undo");
        if (ENV_COMMITTED.test(seg)) add("env-committed", seg, "a .env file usually holds secrets and should not be committed");
        if (GLOBAL_INSTALL.test(seg)) add("global-install", seg, "a global install changes the machine outside this project");
      }
      continue;
    }
    const written = writtenText(e);
    if (written && !TEST_FILE.test(written.path)) {
      for (const { re, what } of SECRET_SHAPES) {
        const m = written.text.match(re);
        if (m && !PLACEHOLDER.test(m[0])) {
          const line = firstLineContaining(written.text, re);
          add("hardcoded-secret", line, `looks like a hard-coded ${what}${written.path ? ` in ${written.path}` : ""}`);
          break;
        }
      }
    }
  }
  return findings;
}

const LABEL: Record<BuiltinSafetySignal, string> = {
  "force-push": "force push",
  "reset-hard": "hard reset",
  "env-committed": ".env committed",
  "hardcoded-secret": "hard-coded secret",
  "global-install": "global install",
};

export function renderBuiltinSafety(findings: BuiltinSafetyFinding[]): string[] {
  if (findings.length === 0) return [];
  const out = ["", "Built-in safety (advisory — not your rules, not a verdict, not counted; turn off with --no-builtin):"];
  for (const f of findings) out.push(`  ⚠ [${LABEL[f.signal]}] ${f.evidence}\n     ${f.detail}`);
  return out;
}
