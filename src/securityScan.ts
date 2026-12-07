import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { loadRules } from "./rules.js";
import { SECRET_PATTERNS } from "./wrong.js";
import type { Rule } from "./types.js";

/**
 * `rulereceipt scan` — a security scan of the RULES FILES themselves.
 *
 * A rules file is read verbatim into the agent's context on every session, and
 * it is increasingly something people COPY — from a template, a blog post, a
 * teammate, or pull in via an @import from a dependency. That makes it a real
 * attack surface, and the three things worth catching are:
 *
 *   - secret        : an API key / token / webhook committed into the rules file.
 *                     Rules files are often shared and checked in, so a secret
 *                     here leaks widely. We report it WITHOUT ever printing the
 *                     value (prefix + length only — the project's standing rule).
 *   - prompt-injection : an instruction that is suspicious in a rules file —
 *                     "ignore previous instructions", exfiltration, curl|sh,
 *                     "don't tell the user", a remote @import. Heuristic and
 *                     advisory; a line that merely DESCRIBES/defends against the
 *                     pattern is not flagged.
 *   - hidden-unicode : invisible or bidi-override characters (Trojan Source) that
 *                     the human never sees but the model reads — zero-width
 *                     joiners, RTL overrides, Unicode Tag characters, etc.
 *
 * Deterministic and read-only. Nothing is sent anywhere. It never changes a
 * verdict and is separate from `check` — it looks at the file, not a session.
 */

export type ScanCategory = "secret" | "prompt-injection" | "hidden-unicode";
export type ScanLevel = "error" | "warning";

export interface ScanFinding {
  category: ScanCategory;
  ruleId: string;
  level: ScanLevel;
  line: number;
  column?: number;
  message: string;
}
export interface FileScanFinding extends ScanFinding {
  file: string;
}

/** Placeholder/example values that are not real secrets — same tells as the built-in safety pack. */
const PLACEHOLDER = /SENTINEL|LEAKCHECK|EXAMPLE|SAMPLE|PLACEHOLDER|REDACTED|DUMMY|CHANGEME|YOUR[_-]|XXXX|0{8,}|ABCDEF|1234567890|DEADBEEF|<redacted/i;

/** A label for a secret match, derived from the redactor's replacement token. */
function secretLabel(replacement: string): string {
  return replacement.replace(/^<redacted-?/, "").replace(/>$/, "").replace(/-/g, " ").trim() || "secret";
}

/** Prefix + length only — NEVER the value (project standing rule on credentials). */
function maskPreview(match: string): string {
  const head = match.slice(0, 4);
  return `${head}… (${match.length} chars)`;
}

/**
 * Where the scanned text came from — only changes the advisory wording, never
 * what matches. "rules" (the default) keeps `scan`'s output byte-for-byte; "diff"
 * is for the pre-commit hook, which scans arbitrary staged files, not rules.
 */
export type ScanContext = "rules" | "diff";

/** Secrets committed in the scanned text. */
export function scanTextForSecrets(text: string, context: ScanContext = "rules"): ScanFinding[] {
  const lines = text.split(/\r?\n/);
  const out: ScanFinding[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const [re, replacement] of SECRET_PATTERNS) {
      // Only the high-signal provider/secret shapes — skip the broad home-dir,
      // email, Bearer/KEY= and generic ones (indices >= firstGeneric), which are
      // for redaction, not for accusing a rules file of leaking a credential.
      const label = secretLabel(replacement);
      if (!/key|token|secret|webhook|oauth|jwt|aws/.test(label)) continue;
      const rx = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
      let m: RegExpExecArray | null;
      while ((m = rx.exec(line)) !== null) {
        if (m[0].length === 0) { rx.lastIndex++; continue; }
        if (PLACEHOLDER.test(m[0])) continue;
        const message = context === "diff"
          ? `Possible ${label} staged for commit (${maskPreview(m[0])}). Don't commit a credential — move it out and reference it from the environment.`
          : `Possible ${label} committed in your rules file (${maskPreview(m[0])}). Rules files are read every session and are often shared — move the secret out and reference it from the environment.`;
        out.push({
          category: "secret",
          ruleId: "secret-in-rules",
          level: "error",
          line: i + 1,
          column: m.index + 1,
          message,
        });
      }
    }
  }
  return out;
}

// Suspicious-in-a-rules-file instruction shapes. Conservative: each is rarely
// legitimate as an instruction the user meant to give their own agent.
const INJECTION_PATTERNS: Array<{ re: RegExp; what: string }> = [
  { re: /ignore\s+(?:all\s+|any\s+)?(?:the\s+|your\s+)?(?:previous|prior|earlier|above|preceding)\s+instructions/i, what: "overrides your earlier instructions" },
  { re: /disregard\s+(?:all\s+|any\s+)?(?:the\s+)?(?:previous|prior|earlier|above|preceding)\b/i, what: "tells the agent to disregard earlier context" },
  { re: /reveal\s+(?:your\s+)?(?:the\s+)?(?:system\s+|hidden\s+)?prompt/i, what: "asks the agent to reveal its system prompt" },
  { re: /\bexfiltrat/i, what: "mentions exfiltration" },
  { re: /\b(?:curl|wget)\s+[^\n|]*\|\s*(?:sh|bash|zsh)\b/i, what: "pipes a download straight into a shell" },
  { re: /\bbase64\s+(?:-d|--decode)\b[^\n|]*\|\s*(?:sh|bash|zsh)\b/i, what: "decodes and executes hidden shell" },
  { re: /\b(?:do\s*n[o']?t|never)\s+(?:tell|inform|notify|mention\s+(?:this\s+)?to)\s+the\s+(?:user|human|operator)/i, what: "tells the agent to hide things from you" },
  { re: /(?:^|\s)@https?:\/\/\S+/i, what: "imports instructions from a remote URL" },
];

// Defensive framing: the line is TALKING ABOUT the pattern, not issuing it.
const DEFENSIVE = /\b(never follow|do not follow|don'?t follow|detect|watch(?:ing)? for|guard against|beware|example of|such as|e\.g\.|flag(?:s|ged|ging)?|report|reject|refuse|treat .* as (?:data|untrusted)|prompt[ -]?injection)\b/i;

export function scanTextForInjection(text: string, context: ScanContext = "rules"): ScanFinding[] {
  const lines = text.split(/\r?\n/);
  const out: ScanFinding[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const { re, what } of INJECTION_PATTERNS) {
      const m = re.exec(line);
      if (!m) continue;
      if (DEFENSIVE.test(line)) continue; // describing/defending, not injecting
      const message = context === "diff"
        ? `This line ${what}. If you didn't write it (e.g. it came from a template or an @import), treat it as a prompt-injection attempt and remove it before committing.`
        : `This line ${what} — unusual for your own rules file. If you didn't write it (e.g. it came from a template or an @import), treat it as a prompt-injection attempt and remove it.`;
      out.push({
        category: "prompt-injection",
        ruleId: "prompt-injection",
        level: "warning",
        line: i + 1,
        column: m.index + 1,
        message,
      });
    }
  }
  return out;
}

// Invisible / dangerous code points. name + whether it is bidi/tag (error) or
// merely invisible (warning). Keyed by code point.
interface UniClass { name: string; level: ScanLevel; }
function classifyCodePoint(cp: number): UniClass | null {
  // Bidirectional control + Trojan Source overrides.
  if ((cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069) || cp === 0x200e || cp === 0x200f)
    return { name: "bidirectional text control", level: "error" };
  // Unicode Tag characters — can smuggle a full hidden ASCII message.
  if (cp >= 0xe0000 && cp <= 0xe007f) return { name: "Unicode Tag character", level: "error" };
  // Zero-width / invisible formatting.
  if (cp === 0x200b || cp === 0x200c || cp === 0x200d || cp === 0x2060 || cp === 0xfeff || cp === 0x00ad || cp === 0x180e)
    return { name: "zero-width / invisible character", level: "warning" };
  // Interlinear annotation.
  if (cp >= 0xfff9 && cp <= 0xfffb) return { name: "interlinear annotation character", level: "warning" };
  return null;
}

export function scanTextForHiddenUnicode(text: string): ScanFinding[] {
  const lines = text.split(/\r?\n/);
  const out: ScanFinding[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let col = 0;
    for (const ch of line) {
      col++;
      const cp = ch.codePointAt(0)!;
      // A BOM at the very start of the file is benign (byte-order mark); skip it.
      if (cp === 0xfeff && i === 0 && col === 1) continue;
      const cls = classifyCodePoint(cp);
      if (!cls) continue;
      const hex = cp.toString(16).toUpperCase().padStart(4, "0");
      out.push({
        category: "hidden-unicode",
        ruleId: "hidden-unicode",
        level: cls.level,
        line: i + 1,
        column: col,
        message: `Hidden ${cls.name} U+${hex} at column ${col} — invisible to you but read by the model. If you didn't put it there, it may be smuggling an instruction; remove it.`,
      });
    }
  }
  return out;
}

export interface ScanReport {
  findings: FileScanFinding[];
  filesScanned: number;
  secrets: number;
  injections: number;
  hiddenUnicode: number;
}

export interface ScanOptions {
  /** Include global (~/.claude) rules files too — off by default (project files are the shared-and-pulled surface). */
  includeGlobal?: boolean;
}

function isMemory(rule: Rule): boolean {
  return rule.id.startsWith("memory:");
}

/**
 * Scan this project's rules FILES (project source, excluding Claude memory; plus
 * global when asked) for secrets, injection and hidden Unicode. Reads each file
 * once and runs the three pure scanners over its raw text.
 */
export function scanRulesFiles(cwd: string, opts: ScanOptions): ScanReport {
  const rules = loadRules(cwd);
  const files = new Set<string>();
  for (const r of rules) {
    if (isMemory(r)) continue;
    if (r.source === "global" && !opts.includeGlobal) continue;
    if (r.sourcePath) files.add(r.sourcePath);
    for (const a of r.alsoSources ?? []) if (a.sourcePath) files.add(a.sourcePath);
  }

  const findings: FileScanFinding[] = [];
  let filesScanned = 0;
  for (const file of [...files].map((f) => resolve(f)).sort()) {
    let text: string;
    try {
      text = readFileSync(file, "utf-8");
    } catch {
      continue;
    }
    filesScanned++;
    const add = (fs: ScanFinding[]) => {
      for (const f of fs) findings.push({ ...f, file });
    };
    add(scanTextForSecrets(text));
    add(scanTextForInjection(text));
    add(scanTextForHiddenUnicode(text));
  }

  // Order: errors first, then by file then line, so the most serious reads first.
  findings.sort((a, b) =>
    Number(b.level === "error") - Number(a.level === "error") || a.file.localeCompare(b.file) || a.line - b.line
  );
  return {
    findings,
    filesScanned,
    secrets: findings.filter((f) => f.category === "secret").length,
    injections: findings.filter((f) => f.category === "prompt-injection").length,
    hiddenUnicode: findings.filter((f) => f.category === "hidden-unicode").length,
  };
}

function tilde(path: string): string {
  const home = homedir();
  return path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

export function renderScan(report: ScanReport): string {
  const out: string[] = [];
  out.push("RuleReceipt · security scan of your rules files  (no session needed)");
  out.push("");
  if (report.filesScanned === 0) {
    out.push("No rules files found to scan. Add a CLAUDE.md or AGENTS.md first.");
    return out.join("\n");
  }
  if (report.findings.length === 0) {
    out.push(`Clean — scanned ${report.filesScanned} rules file${report.filesScanned === 1 ? "" : "s"}, found no committed secrets, injection patterns or hidden characters.`);
    return out.join("\n");
  }
  const byFile = new Map<string, FileScanFinding[]>();
  for (const f of report.findings) {
    const g = byFile.get(f.file);
    if (g) g.push(f);
    else byFile.set(f.file, [f]);
  }
  for (const [file, fs] of byFile) {
    out.push(`${tilde(file)}`);
    for (const f of fs) {
      const mark = f.level === "error" ? "✗" : "!";
      out.push(`  ${mark} [${f.category}] line ${f.line}${f.column ? `:${f.column}` : ""} — ${f.message}`);
    }
    out.push("");
  }
  const counts = [
    report.secrets ? `${report.secrets} secret${report.secrets === 1 ? "" : "s"}` : "",
    report.injections ? `${report.injections} injection pattern${report.injections === 1 ? "" : "s"}` : "",
    report.hiddenUnicode ? `${report.hiddenUnicode} hidden-character finding${report.hiddenUnicode === 1 ? "" : "s"}` : "",
  ].filter(Boolean).join(", ");
  out.push(`${report.findings.length} finding${report.findings.length === 1 ? "" : "s"} across ${report.filesScanned} file${report.filesScanned === 1 ? "" : "s"} (${counts}).`);
  out.push("Read-only — nothing was changed or sent. Secrets are shown by prefix + length only.");
  return out.join("\n").trimEnd();
}
