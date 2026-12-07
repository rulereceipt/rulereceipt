import type { CheckResult } from "../types.js";
import { violation } from "../types.js";
import type { CodeContentClassification } from "./classify.js";
import { DOC_FILE, containsCall, stripCode } from "./codeContent.js";
import type { AddedLine } from "../gitPrecommit.js";

/**
 * Feature 17 — evaluate CONTENT rules against the git diff as well as the
 * session.
 *
 * codeContent.ts scans the content of Write/Edit/NotebookEdit events, and says
 * so in its ceiling: "it does not see content written by a shell command". A
 * forbidden construct introduced by `sed`/`cat >>`/codegen, by another agent, or
 * edited by hand never passes through a tool_use event, so the session scan
 * can't see it. This scans the diff's ADDED lines with the SAME matcher
 * (containsCall / stripCode / DOC_FILE), closing that gap.
 *
 * Deliberately narrow and conservative:
 *   - forbid polarity only. A diff is a PARTIAL view of the tree; absence of a
 *     required construct in the added lines proves nothing, so a `require` rule
 *     gets no verdict here (that stays the session's job).
 *   - real code files only — a .md/.txt that MENTIONS the construct in prose is
 *     not a violation (same DOC_FILE exclusion as codeContent).
 *   - comments and (for call patterns) strings are stripped, so a forbidden
 *     token that appears only in a comment or a string is not read as code.
 *   - one verdict per rule, even if several added files contain the pattern.
 *
 * Pure: the caller runs `git diff` and hands the parsed added lines in.
 */

/** Added lines grouped by file, skipping prose docs. */
function byFile(added: AddedLine[]): Map<string, AddedLine[]> {
  const m = new Map<string, AddedLine[]>();
  for (const a of added) {
    if (DOC_FILE.test(a.file)) continue; // prose doc, not code
    const g = m.get(a.file);
    if (g) g.push(a);
    else m.set(a.file, [a]);
  }
  return m;
}

/**
 * The added lines of one file, joined for matching (the whole added block so a
 * block comment spanning added lines is stripped as one), plus the per-line raw
 * text for citing the exact line that carries the pattern.
 */
interface FileAdds {
  file: string;
  lines: AddedLine[];
  codeOnly: string;
  noComments: string;
}

function viewsFor(file: string, lines: AddedLine[]): FileAdds {
  const block = lines.map((l) => l.text).join("\n");
  return { file, lines, codeOnly: stripCode(block, true), noComments: stripCode(block, false) };
}

/** The first added line whose own (comment/string-stripped) text carries the pattern — for the citation. */
function citeLine(fa: FileAdds, pattern: string): AddedLine | undefined {
  const dropStrings = pattern.endsWith("(");
  for (const l of fa.lines) {
    if (containsCall(stripCode(l.text, dropStrings), pattern)) return l;
  }
  return undefined;
}

export function diffContentViolations(
  classifications: CodeContentClassification[],
  added: AddedLine[]
): CheckResult[] {
  const files = [...byFile(added).entries()].map(([file, lines]) => viewsFor(file, lines));
  const out: CheckResult[] = [];

  for (const { rule, patterns, polarity, polarityInferred } of classifications) {
    if (polarity !== "forbid") continue; // require: a partial diff can't prove it

    let hit: { pattern: string; file: string; cite?: AddedLine } | undefined;
    for (const fa of files) {
      for (const pattern of patterns) {
        const hay = pattern.endsWith("(") ? fa.codeOnly : fa.noComments;
        if (containsCall(hay, pattern)) {
          hit = { pattern, file: fa.file, cite: citeLine(fa, pattern) };
          break;
        }
      }
      if (hit) break;
    }

    if (!hit) continue;
    const where = hit.cite ? `${hit.cite.file}:${hit.cite.newLine}` : hit.file;
    const quoted = hit.cite ? hit.cite.text.trim().slice(0, 160) : "";
    out.push(
      violation(
        rule,
        "forbid",
        `found "${hit.pattern}" in the uncommitted diff (git diff HEAD) at ${where}${quoted ? ` — ${quoted}` : ""}`,
        { method: "code_content", polarityInferred }
      )
    );
  }
  return out;
}
