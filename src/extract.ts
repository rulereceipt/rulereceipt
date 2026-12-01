import { homedir } from "node:os";
import { classifyRule } from "./checks/classify.js";
import type { Rule } from "./types.js";

/**
 * `rulereceipt extract` — one editable snapshot of EVERY rule RuleReceipt
 * currently loads for this project, pulled from wherever they actually live
 * (global ~/.claude, the project CLAUDE.md/AGENTS.md, subfolder files, @imports,
 * and Claude memory) into a single Markdown file you can read and edit in one
 * place. The pain it answers: your real rules are scattered across half a dozen
 * files plus memory, so "what is the complete set the agent is held to?" has no
 * single answer — until now.
 *
 * It is a SNAPSHOT, not a rewrite: RuleReceipt never edits your actual rules
 * files (same promise as `recommend`). You edit the snapshot, then copy what you
 * want back into CLAUDE.md / AGENTS.md yourself. Each rule is annotated with
 * where it came from and whether it is mechanically checkable, so you can curate
 * with the same facts `audit`/`why` show — but as an editable document.
 */

const CHECKABLE_KINDS = new Set([
  "gitBranchPolicy", "fileLifecycle", "codeContent", "approvalGate",
  "claimEvidence", "deterministic", "attribution", "emojiOutput", "ifEditThenTest",
]);

export interface ExtractMeta {
  projectName: string;
  version: string;
  now: Date;
}

function isMemory(rule: Rule): boolean {
  return rule.id.startsWith("memory:");
}

/** A short checkability label for the annotation. */
function checkabilityLabel(rule: Rule): string {
  const kind = classifyRule(rule).kind;
  if (kind === "notARule") return "documentation — not a checkable instruction";
  if (CHECKABLE_KINDS.has(kind)) return `checkable (${kind})`;
  return "needs human judgment";
}

function tilde(path: string | undefined): string {
  if (!path) return "unknown";
  const home = homedir();
  return path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

function location(rule: Rule): string {
  const p = tilde(rule.sourcePath);
  return rule.sourceLine ? `${p}:${rule.sourceLine}` : p;
}

/** One rule as an editable Markdown block: a provenance comment, the heading, the body. */
function renderRule(rule: Rule): string {
  const bits = [location(rule), checkabilityLabel(rule)];
  if (rule.paths && rule.paths.length > 0) bits.push(`path-scoped: ${rule.paths.join(", ")}`);
  for (const also of rule.alsoSources ?? []) {
    bits.push(`also in ${tilde(also.sourcePath)}${also.sourceLine ? `:${also.sourceLine}` : ""}`);
  }
  const title = rule.title.replace(/\s+/g, " ").trim();
  const body = rule.text.trim();
  // The annotation is an HTML comment: it is editable, removable, and ignored if
  // this file is ever adopted wholesale as a rules file (headings + body parse
  // back to exactly these rules).
  const out = [`<!-- ${bits.join(" · ")} -->`, `## ${title}`];
  if (body && body !== title) out.push(body);
  return out.join("\n");
}

function section(heading: string, rules: Rule[]): string[] {
  if (rules.length === 0) return [];
  const out = [`<!-- ═══════════════ ${heading} (${rules.length}) ═══════════════ -->`, ""];
  for (const r of rules) {
    out.push(renderRule(r), "");
  }
  return out;
}

/**
 * The full editable snapshot as Markdown text. Pure — takes the already-loaded
 * rules so it is trivially testable and the CLI owns all filesystem I/O.
 */
export function extractRulesFile(rules: Rule[], meta: ExtractMeta): string {
  const global = rules.filter((r) => r.source === "global" && !isMemory(r));
  const project = rules.filter((r) => r.source === "project" && !isMemory(r));
  const memory = rules.filter(isMemory);

  const date = meta.now.toISOString().slice(0, 10);
  const out: string[] = [];
  out.push(`# ${meta.projectName} — extracted rules (editable snapshot)`);
  out.push("");
  out.push("<!--");
  out.push(`  Every rule RuleReceipt loads for this project, gathered from where they`);
  out.push(`  actually live (global ~/.claude, this project's CLAUDE.md / AGENTS.md,`);
  out.push(`  subfolder files, @imports, and Claude memory) into one place you can edit.`);
  out.push("");
  out.push(`  This is a SNAPSHOT. RuleReceipt did NOT change any of your rules files to`);
  out.push(`  make it. Edit here, then copy what you want back into your CLAUDE.md or`);
  out.push(`  AGENTS.md yourself — nothing is enforced from this file.`);
  out.push("");
  out.push(`  ${rules.length} rule${rules.length === 1 ? "" : "s"} · generated ${date} · RuleReceipt ${meta.version}`);
  out.push("-->");
  out.push("");

  if (rules.length === 0) {
    out.push("_No rules were found for this project — 0 rules loaded._");
    out.push("");
    out.push("Add a CLAUDE.md or AGENTS.md with your rules, then run this again.");
    return out.join("\n");
  }

  out.push(...section("Project rules", project));
  out.push(...section("Global rules", global));
  out.push(...section("From Claude memory", memory));

  out.push("<!-- End of snapshot. Edit freely; this file governs nothing until you move rules into CLAUDE.md/AGENTS.md. -->");
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}
