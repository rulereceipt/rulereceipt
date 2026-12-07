import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, rmSync, chmodSync } from "node:fs";
import { join, dirname } from "node:path";
import {
  scanTextForSecrets,
  scanTextForInjection,
  scanTextForHiddenUnicode,
  type ScanFinding,
  type FileScanFinding,
} from "./securityScan.js";
import { gitHooksDir } from "./gitProtect.js";

/**
 * `rulereceipt protect --precommit` + `rulereceipt git-precommit` — the
 * commit-time counterpart to the pre-push guard.
 *
 * It runs the SAME deterministic content scanners `scan` uses — secret,
 * prompt-injection, hidden-unicode — but over the STAGED DIFF (the lines this
 * commit adds), not the whole rules files. The point is to catch a secret or a
 * Trojan-Source character the moment it is about to be committed, in ANY staged
 * file, before it reaches history (the project's own 2026-10-05 incident: a
 * secret-shaped literal that reached `git push`).
 *
 * Honest about what blocks: only ERROR-level findings refuse the commit — a
 * committed secret, or a bidi/Tag character (Trojan Source). Injection phrases
 * and zero-width characters are advisory WARNINGS and never block, the same
 * deterministic-vs-opinion split the rest of the product keeps. The escape hatch
 * is the native one: `git commit --no-verify`.
 *
 * Nothing is sent anywhere; secrets are shown by prefix + length only.
 */

/** One added line from a unified diff, with its line number on the NEW side. */
export interface AddedLine {
  file: string;
  newLine: number;
  text: string;
}

/**
 * Parse `git diff --cached --unified=0` output into the lines it ADDS, each with
 * its new-side line number. Deletions and context lines are skipped (they are
 * not new content). The `+++ b/<path>` header is recognised only when it follows
 * a `--- ` line, so added content that happens to start with `+` (e.g. "++ x",
 * which renders as "+++ x") is never mistaken for a file header.
 */
export function parseAddedLines(diff: string): AddedLine[] {
  const out: AddedLine[] = [];
  let file: string | null = null;
  let newLine = 0;
  let inHunk = false;
  let prev = "";
  for (const raw of diff.split(/\r?\n/)) {
    if (raw.startsWith("diff --git")) {
      file = null;
      inHunk = false;
      prev = raw;
      continue;
    }
    if (raw.startsWith("+++ ") && prev.startsWith("--- ")) {
      const p = raw.slice(4).trim().replace(/\t.*$/, ""); // strip a trailing tab-timestamp
      file = p === "/dev/null" ? null : p.replace(/^b\//, "");
      inHunk = false;
      prev = raw;
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      newLine = parseInt(hunk[1], 10);
      inHunk = true;
      prev = raw;
      continue;
    }
    if (!inHunk || file === null) {
      prev = raw;
      continue;
    }
    if (raw.startsWith("\\")) {
      // "\ No newline at end of file" — not a content line.
      prev = raw;
      continue;
    }
    const marker = raw[0];
    if (marker === "+") {
      out.push({ file, newLine, text: raw.slice(1) });
      newLine++;
    } else if (marker === "-") {
      // deletion — the new side is unchanged, so newLine does not advance.
    } else {
      // context line (" " prefix) or a blank line in the diff body.
      newLine++;
    }
    prev = raw;
  }
  return out;
}

/**
 * Run the three deterministic scanners over the added lines and remap each
 * finding to its real file and new-side line. The scanners are line-local, so
 * each added line is scanned on its own; a leading newline is prepended for
 * lines after the first so the scanners' "benign BOM at the very start of the
 * file" exemption applies only to a genuine line 1.
 */
export function scanAddedLines(added: AddedLine[]): FileScanFinding[] {
  const out: FileScanFinding[] = [];
  for (const { file, newLine, text } of added) {
    const input = newLine <= 1 ? text : `\n${text}`;
    const add = (fs: ScanFinding[]) => {
      for (const f of fs) out.push({ ...f, line: newLine, file });
    };
    add(scanTextForSecrets(input, "diff"));
    add(scanTextForInjection(input, "diff"));
    add(scanTextForHiddenUnicode(input));
  }
  out.sort(
    (a, b) =>
      Number(b.level === "error") - Number(a.level === "error") ||
      a.file.localeCompare(b.file) ||
      a.line - b.line
  );
  return out;
}

export interface PrecommitResult {
  /** True when at least one error-level finding is staged — the commit is refused. */
  block: boolean;
  findings: FileScanFinding[];
  /** Human-readable lines for the hook to print to stderr. */
  messages: string[];
}

/** Evaluate a staged unified diff. Pure — the CLI wrapper runs `git diff`. */
export function evaluatePrecommitDiff(diff: string): PrecommitResult {
  const findings = scanAddedLines(parseAddedLines(diff));
  const errors = findings.filter((f) => f.level === "error");
  const block = errors.length > 0;
  const messages: string[] = [];
  for (const f of findings) {
    const mark = f.level === "error" ? "✗ BLOCK" : "! warn";
    messages.push(`${mark} [${f.category}] ${f.file}:${f.line}${f.column ? `:${f.column}` : ""} — ${f.message}`);
  }
  if (block) {
    messages.push("");
    messages.push(
      `Commit refused: ${errors.length} error-level finding${errors.length === 1 ? "" : "s"} in the staged changes (above). ` +
        `Fix ${errors.length === 1 ? "the line" : "the lines"}, or override this one commit with:  git commit --no-verify`
    );
  }
  return { block, findings, messages };
}

// ── hook installation (parallels gitProtect's pre-push) ──────────────────────

const MARKER = "RuleReceipt pre-commit guard";
const GUARD_LINE = "rulereceipt git-precommit";

export const PRE_COMMIT_SCRIPT = `#!/bin/sh
# ${MARKER} — refuses a commit that stages a secret or a hidden Unicode character.
# Remove with:  rulereceipt protect --precommit --undo   (or just delete this file)
# Override a single commit with:  git commit --no-verify
if command -v rulereceipt >/dev/null 2>&1; then
  ${GUARD_LINE} || exit 1
else
  echo "RuleReceipt not installed — pre-commit guard inactive. Install: npm i -g rulereceipt" >&2
fi
exit 0
`;

function backupPathFor(cwd: string): string {
  return join(cwd, ".rulereceipt", "git-precommit-backup.json");
}

function atomicWrite(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.rr-tmp`;
  writeFileSync(tmp, content);
  renameSync(tmp, path);
}

export interface GitPrecommitPlan {
  hookPath: string | null;
  existed: boolean;
  original: string | null;
  alreadyProtected: boolean;
  foreignHook: boolean;
  notAGitRepo: boolean;
}

export function planGitPrecommit(cwd: string): GitPrecommitPlan {
  const hooksDir = gitHooksDir(cwd);
  if (!hooksDir)
    return { hookPath: null, existed: false, original: null, alreadyProtected: false, foreignHook: false, notAGitRepo: true };
  const hookPath = join(hooksDir, "pre-commit");
  const existed = existsSync(hookPath);
  let original: string | null = null;
  if (existed) {
    original = readFileSync(hookPath, "utf-8");
    if (original.includes(MARKER) || original.includes(GUARD_LINE)) {
      return { hookPath, existed, original, alreadyProtected: true, foreignHook: false, notAGitRepo: false };
    }
    return { hookPath, existed, original, alreadyProtected: false, foreignHook: true, notAGitRepo: false };
  }
  return { hookPath, existed, original: null, alreadyProtected: false, foreignHook: false, notAGitRepo: false };
}

export function applyGitPrecommit(cwd: string, plan: GitPrecommitPlan): void {
  if (plan.foreignHook) throw new Error("refusing to overwrite an existing pre-commit hook that RuleReceipt did not write");
  if (!plan.hookPath) throw new Error("not a git repository");
  atomicWrite(
    backupPathFor(cwd),
    `${JSON.stringify({ hookPath: plan.hookPath, existed: plan.existed, original: plan.original }, null, 2)}\n`
  );
  atomicWrite(plan.hookPath, PRE_COMMIT_SCRIPT);
  chmodSync(plan.hookPath, 0o755);
}

export interface UndoResult {
  ok: boolean;
  message: string;
}

export function undoGitPrecommit(cwd: string): UndoResult {
  const backupPath = backupPathFor(cwd);
  if (!existsSync(backupPath)) return { ok: false, message: "Nothing to undo — no `protect --precommit` backup found in .rulereceipt/." };
  let backup: { hookPath: string; existed: boolean; original: string | null };
  try {
    backup = JSON.parse(readFileSync(backupPath, "utf-8"));
  } catch {
    return { ok: false, message: "The pre-commit backup is unreadable, so undo was not attempted (your hook was left as it is)." };
  }
  if (backup.existed && typeof backup.original === "string") atomicWrite(backup.hookPath, backup.original);
  else if (existsSync(backup.hookPath)) rmSync(backup.hookPath);
  rmSync(backupPath);
  return { ok: true, message: `Removed the RuleReceipt pre-commit hook from ${backup.hookPath}.` };
}
