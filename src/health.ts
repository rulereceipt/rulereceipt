import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, parse, resolve } from "node:path";
import { classifyRule, type DeterministicPolarity } from "./checks/classify.js";
import { ruleFingerprint } from "./overrides.js";
import { importTargetsDetailed } from "./parsers/imports.js";
import { loadAllRuleFiles } from "./rules.js";
import type { Rule } from "./types.js";

/**
 * Rules-file health: a deterministic, pre-flight lint of the rules THEMSELVES,
 * separate from any session verdict. `audit` answers "will these rules load and
 * how much is mechanically checkable"; `rules --advise` answers "how do I make
 * one checkable"; this answers "is the set internally consistent" — the one
 * question neither of the others asks.
 *
 * The trust bar here is the same as everywhere else, and tighter: a health
 * finding is the tool criticising the user's rules file, so a false positive is
 * a false accusation with no session to blame it on. Every lint below fires only
 * on something it is CERTAIN about:
 *   - contradiction: the same distinctive literal is REQUIRED by one rule and
 *     FORBIDDEN by another, both with explicit directive language. No session can
 *     satisfy both — a genuine, unambiguous conflict.
 *   - duplicate: two rules whose normalised content is byte-identical (same
 *     fingerprint), e.g. the same rule pasted twice or copied from global into
 *     project. Noise, not a conflict — reported as a warning, never fails a gate.
 *
 * Deliberately NOT shipped yet, because neither clears the false-alarm bar
 * deterministically (see DECISIONS 2026-10-03):
 *   - "prohibition with no alternative": a forbid that names no substitute. Many
 *     legitimate prohibitions need none ("never delete the database"), and
 *     telling those apart from substitutable-tool bans ("never use `yarn`")
 *     requires an enumeration this project has been bitten by before.
 *   - "no definition of done": a quality bar with no measurable criterion. That
 *     is exactly a judgment rule, which `rules --advise` already names honestly;
 *     flagging it as a defect would nag on every valid judgment call.
 */

export type HealthFindingKind = "contradiction" | "duplicate" | "broken-import" | "missing-command" | "dead-path";

export interface HealthRuleRef {
  title: string;
  source: "global" | "project";
  sourcePath?: string;
  sourceLine?: number;
}

export interface HealthFinding {
  kind: HealthFindingKind;
  /** warn = worth fixing; contradictions are the only thing `--strict` fails on. */
  severity: "warn";
  /** The literal / content at the heart of the finding, when there is one. */
  subject?: string;
  message: string;
  rules: HealthRuleRef[];
}

export interface HealthReport {
  findings: HealthFinding[];
  contradictions: number;
  duplicates: number;
  brokenImports: number;
  missingCommands: number;
  deadPaths: number;
  /** How many rules were examined. */
  rulesExamined: number;
}

interface Directive {
  space: "literal" | "path" | "branch";
  token: string;
  polarity: DeterministicPolarity;
  inferred: boolean;
}

/**
 * The checkable directives a rule resolves to, as (space, token, polarity).
 * Only the structured, polarity-bearing classifications contribute — judgment,
 * notARule, approvalGate, emoji, attribution and claimEvidence carry no literal
 * whose require/forbid direction could conflict with another rule's, so they are
 * never compared.
 */
function directivesOf(rule: Rule): Directive[] {
  const c = classifyRule(rule);
  switch (c.kind) {
    case "deterministic":
    case "codeContent":
      return c.patterns.map((token) => ({
        space: "literal",
        token,
        polarity: c.polarity,
        inferred: Boolean(c.polarityInferred),
      }));
    case "fileLifecycle":
      return [{ space: "path", token: c.filePath, polarity: c.polarity, inferred: Boolean(c.polarityInferred) }];
    case "gitBranchPolicy":
      return [{ space: "branch", token: c.branchName, polarity: c.polarity, inferred: Boolean(c.polarityInferred) }];
    default:
      return [];
  }
}

/**
 * Is this token distinctive enough that require-vs-forbid on it is a real
 * conflict rather than a coincidence of a common word?
 *
 * A branch name is always eligible — gitBranchPolicy has already established it
 * is a git ref, so "never push to `main`" vs "always push to `main`" is a true
 * contradiction even though "main" is a bare word. For a literal or path the
 * token must carry code punctuation (a flag, a path, a scope, a call) or be a
 * multi-token command, so a bare common word like `test` or `npm` — where the
 * opposing polarities usually describe different actions on the same noun, not a
 * conflict — is never compared.
 */
function isDistinctive(space: Directive["space"], token: string): boolean {
  if (space === "branch") return true;
  if (/\s/.test(token)) return true;
  return /[.\-/@#:()]/.test(token);
}

function refOf(rule: Rule): HealthRuleRef {
  return { title: rule.title, source: rule.source, sourcePath: rule.sourcePath, sourceLine: rule.sourceLine };
}

/** A stable per-occurrence key, so the same physical rule is never compared to itself. */
function occurrenceKey(rule: Rule): string {
  return `${rule.source}\u0000${rule.sourcePath ?? ""}\u0000${rule.sourceLine ?? ""}\u0000${rule.id}`;
}

function dedupeRefs(rules: Rule[]): HealthRuleRef[] {
  const seen = new Set<string>();
  const out: HealthRuleRef[] = [];
  for (const r of rules) {
    const k = occurrenceKey(r);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(refOf(r));
  }
  return out;
}

/**
 * Same distinctive literal required by one rule and forbidden by another.
 *
 * Only EXPLICIT polarities are compared (a bare imperative like "Use `npm`"
 * whose direction was inferred is excluded), so an inferred requirement never
 * manufactures a conflict with a real prohibition. Conditionally-scoped forbids
 * ("never run `terraform apply` on main") are already routed to judgment by the
 * classifier and so never reach here.
 */
export function findContradictions(rules: Rule[]): HealthFinding[] {
  const buckets = new Map<string, { require: Rule[]; forbid: Rule[] }>();
  for (const rule of rules) {
    for (const d of directivesOf(rule)) {
      if (d.inferred) continue;
      if (!isDistinctive(d.space, d.token)) continue;
      const key = `${d.space}\u0000${d.token.trim().toLowerCase()}`;
      let b = buckets.get(key);
      if (!b) {
        b = { require: [], forbid: [] };
        buckets.set(key, b);
      }
      b[d.polarity].push(rule);
    }
  }

  const findings: HealthFinding[] = [];
  for (const [key, b] of buckets) {
    if (b.require.length === 0 || b.forbid.length === 0) continue;
    // A single rule carries one polarity, so require/forbid lists are disjoint;
    // still, require at least one occurrence on each side to be a distinct rule.
    const requireRefs = dedupeRefs(b.require);
    const forbidRefs = dedupeRefs(b.forbid);
    if (requireRefs.length === 0 || forbidRefs.length === 0) continue;
    const token = key.slice(key.indexOf("\u0000") + 1);
    findings.push({
      kind: "contradiction",
      severity: "warn",
      subject: token,
      message: `\`${token}\` is required by one rule and forbidden by another — no session can satisfy both. Decide which wins and drop or scope the other.`,
      rules: [...forbidRefs, ...requireRefs],
    });
  }
  return findings;
}

/**
 * Deterministic contradictions ACROSS every rule-file format a repo carries.
 * Loads the union of CLAUDE.md / AGENTS.md / .cursorrules / .cursor/rules /
 * copilot-instructions.md / GEMINI.md (each rule tagged with its own file) and
 * runs the same require-vs-forbid finder used within a single file. This is the
 * engine behind `lint`: it needs no API key, fires only on a distinctive literal
 * required by one rule and forbidden by another, and — being deterministic — is
 * allowed to gate CI. Only CONTRADICTIONS are reported: duplicate rules across
 * formats are usually intentional mirroring (so each agent gets them), not a
 * defect, so they are left to `health`.
 */
export interface CrossFileReport {
  findings: HealthFinding[];
  filesExamined: number;
}
export function crossFileContradictions(cwd: string): CrossFileReport {
  const rules = loadAllRuleFiles(cwd);
  const files = new Set<string>();
  for (const r of rules) if (r.sourcePath) files.add(r.sourcePath);
  return { findings: findContradictions(rules), filesExamined: files.size };
}

/** Two or more rules with byte-identical normalised content. */
export function findDuplicates(rules: Rule[]): HealthFinding[] {
  const groups = new Map<string, Rule[]>();
  for (const rule of rules) {
    const fp = ruleFingerprint(rule);
    const g = groups.get(fp);
    if (g) g.push(rule);
    else groups.set(fp, [rule]);
  }

  const findings: HealthFinding[] = [];
  for (const group of groups.values()) {
    const refs = dedupeRefs(group);
    if (refs.length < 2) continue;
    const title = group[0].title.replace(/\s+/g, " ").trim().slice(0, 60);
    findings.push({
      kind: "duplicate",
      severity: "warn",
      subject: title,
      message: `"${title}" appears ${refs.length} times with identical wording — keep one copy so a verdict is not reported twice for the same rule.`,
      rules: refs,
    });
  }
  return findings;
}

// ---------------------------------------------------------------------------
// Reference health: does the rules file point at things that actually exist?
//
// Three CERTAIN defects, same paranoid false-alarm bar as above — each would be
// a false accusation against the user's own file if wrong:
//   - broken-import   : an `@path` import that resolves to no real file. Claude
//                       Code would try to import it and get nothing. Unambiguous.
//   - missing-command : a rule saying `npm/pnpm/yarn/bun run <script>` where no
//                       reachable package.json defines <script>. Only fired when
//                       a package.json EXISTS to be sure against.
//   - dead-path       : a backtick repo path the rule POINTS AT (has a slash and a
//                       file extension) that does not exist — but never one the
//                       rule FORBIDS ("never commit `config/secrets.env`"), never
//                       a glob/URL, and never a build-output path.
// ---------------------------------------------------------------------------

/** Build-output / dependency dirs whose absence is normal — a rule referencing one is not a defect. */
const GENERATED_DIR = /(^|\/)(node_modules|dist|build|coverage|\.next|out|target|\.turbo|vendor)(\/|$)/;

/** The nearest git root at or above dir, else dir itself (bounds the package.json search). */
function repoRootOf(dir: string): string {
  const { root } = parse(dir);
  let d = dir;
  for (;;) {
    if (existsSync(join(d, ".git"))) return d;
    if (d === root) return dir;
    const p = dirname(d);
    if (p === d) return dir;
    d = p;
  }
}

/** Every `scripts` key from every package.json at/under the search dirs' chain up to the repo root. */
function collectPackageScripts(cwd: string, ruleDirs: string[]): { found: boolean; scripts: Set<string> } {
  const scripts = new Set<string>();
  let found = false;
  const root = repoRootOf(cwd);
  const seen = new Set<string>();
  const dirsToWalk = [cwd, ...ruleDirs];
  for (const start of dirsToWalk) {
    let d = start;
    for (;;) {
      const pkg = join(d, "package.json");
      if (!seen.has(pkg)) {
        seen.add(pkg);
        try {
          const parsed = JSON.parse(readFileSync(pkg, "utf-8")) as { scripts?: Record<string, unknown> };
          found = true;
          for (const k of Object.keys(parsed.scripts ?? {})) scripts.add(k);
        } catch {
          /* no/invalid package.json here */
        }
      }
      if (d === root || d === parse(d).root) break;
      const parent = dirname(d);
      if (parent === d) break;
      d = parent;
    }
  }
  return { found, scripts };
}

const FORBID_WORD = /\b(never|don'?t|do not|avoid|must not|no longer|stop)\b/i;

/** `yarn <x>` built-in subcommands — not user scripts, so a missing package.json entry is expected. */
const YARN_BUILTINS = new Set(["install", "add", "remove", "upgrade", "up", "why", "init", "dlx", "run", "test", "start", "build", "info", "link", "unlink", "pack", "publish", "workspace", "workspaces", "config", "exec", "node", "set", "plugin", "cache"]);

/** Backtick-quoted tokens in a rule's text, with the ~40 chars of lead-in before each (for forbid-context). */
function backtickTokens(text: string): { token: string; lead: string }[] {
  const out: { token: string; lead: string }[] = [];
  const re = /`([^`]+)`/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    out.push({ token: m[1].trim(), lead: text.slice(Math.max(0, m.index - 48), m.index) });
  }
  return out;
}

function looksLikeRepoFilePath(token: string): boolean {
  if (!token.includes("/")) return false; // bare filename (.env, main) — too ambiguous to flag
  if (/\s/.test(token)) return false;
  if (token.includes("://")) return false; // URL
  if (token.includes("…") || token.includes("...")) return false; // a truncated example, not a real path
  if (/[*?{}$<>]/.test(token)) return false; // glob / template / placeholder
  if (token.startsWith("-")) return false; // a flag, not a path
  // A domain-like first segment (dots, not a dotfile) means a host/URL fragment
  // (hooks.slack.com/services, example.com/x), not a repo path. `.github/…` (a
  // dotfile dir) is allowed because it starts with a dot.
  const first = token.split("/")[0];
  if (first.includes(".") && !first.startsWith(".")) return false;
  if (!/\.[A-Za-z0-9]{1,8}(?:$|\/)/.test(token)) return false; // must carry a file extension
  if (GENERATED_DIR.test(token)) return false; // build output: absence is normal
  return true;
}

function refToFile(path: string, kind: string): HealthRuleRef {
  const base = path.split(/[/\\]/).pop() ?? path;
  return { title: `${kind} in ${base}`, source: "project", sourcePath: path };
}

/**
 * Reference defects across the loaded rules. Needs the filesystem, so it takes
 * cwd and the loaded rules (each carrying its sourcePath + text). Read-only.
 */
export function findReferenceIssues(cwd: string, rules: Rule[]): HealthFinding[] {
  const findings: HealthFinding[] = [];

  // Reference checks are about THIS project's rules files only. A global rule's
  // paths/commands/imports describe the user's other projects or their machine
  // setup (e.g. a global CLAUDE.md naming `data/ledger.db`); resolving those
  // against this repo's cwd would be a false accusation in every project. So we
  // scope to source === "project" throughout. Memory rules (id "memory:…") are
  // also excluded: they are historical notes (dated filenames, example tokens),
  // not a rules FILE whose links the user maintains — checking them is noise.
  const projectRules = rules.filter((r) => r.source === "project" && !r.id.startsWith("memory:"));

  // --- broken @imports: scanned per unique rules FILE (imports are a file feature) ---
  const files = new Set<string>();
  for (const r of projectRules) {
    if (r.sourcePath) files.add(r.sourcePath);
    for (const a of r.alsoSources ?? []) if (a.sourcePath) files.add(a.sourcePath);
  }
  const ruleDirs = [...files].map((f) => dirname(f));
  for (const file of files) {
    let content: string;
    try {
      content = readFileSync(file, "utf-8");
    } catch {
      continue;
    }
    for (const { raw, resolved } of importTargetsDetailed(file, content)) {
      // Only treat a token that looks like a file reference as an import — an
      // @mention or name@host is not. The resolver already required a path shape;
      // here we fail ONLY on a path-shaped token whose target is absent.
      if (existsSync(resolved)) continue;
      // Ignore bare @words with no path separator and no extension (e.g. @team) —
      // those are not import paths, so a missing target is not a broken import.
      if (!raw.includes("/") && !/\.[A-Za-z0-9]{1,8}$/.test(raw)) continue;
      findings.push({
        kind: "broken-import",
        severity: "warn",
        subject: raw,
        message: `\`@${raw}\` is imported but no file exists at that path — the agent imports nothing, so those rules never load. Fix the path or drop the @import.`,
        rules: [refToFile(file, "@import")],
      });
    }
  }

  // --- missing commands + dead paths: scanned per rule (needs the rule's text) ---
  const { found: anyPkg, scripts } = collectPackageScripts(cwd, ruleDirs);
  const seenCmd = new Set<string>();
  const seenPath = new Set<string>();
  const brokenImportPaths = new Set(findings.map((f) => f.subject));

  for (const rule of projectRules) {
    const text = `${rule.title}\n${rule.text}`;

    // missing npm/pnpm/yarn/bun scripts
    if (anyPkg) {
      const re = /\b(?:npm|pnpm|bun)\s+run\s+([\w:-]+)|\byarn\s+(?:run\s+)?([\w:-]+)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        const script = m[1] ?? m[2];
        if (!script) continue;
        // `yarn <x>` without `run` may be a built-in subcommand, not a user script —
        // don't flag those. (Only applies to the bare-yarn branch, m[2].)
        if (m[2] && YARN_BUILTINS.has(m[2])) continue;
        if (scripts.has(script)) continue;
        const key = `${rule.id}\u0000${script}`;
        if (seenCmd.has(key)) continue;
        seenCmd.add(key);
        findings.push({
          kind: "missing-command",
          severity: "warn",
          subject: script,
          message: `This rule says to run \`${script}\`, but no package.json in scope defines that script — the command can't be run as written. Add the script or fix the name.`,
          rules: [refOf(rule)],
        });
      }
    }

    // dead repo paths the rule points at
    for (const { token, lead } of backtickTokens(text)) {
      if (!looksLikeRepoFilePath(token)) continue;
      if (FORBID_WORD.test(lead)) continue; // "never commit `x`" — a forbid, not a dangling pointer
      if (brokenImportPaths.has(token)) continue; // already reported as a broken import
      // Resolve against the rule's own file dir first, then cwd.
      const baseDir = rule.sourcePath ? dirname(rule.sourcePath) : cwd;
      const candidates = isAbsolute(token) ? [token] : [resolve(baseDir, token), resolve(cwd, token)];
      if (candidates.some((c) => existsSync(c))) continue;
      const key = `${rule.id}\u0000${token}`;
      if (seenPath.has(key)) continue;
      seenPath.add(key);
      findings.push({
        kind: "dead-path",
        severity: "warn",
        subject: token,
        message: `This rule points at \`${token}\`, but no such file exists here — a reader following the rule hits a dead link. Update the path or remove the reference.`,
        rules: [refOf(rule)],
      });
    }
  }

  return findings;
}

export function runHealth(rules: Rule[], opts?: { cwd?: string }): HealthReport {
  const contradictions = findContradictions(rules);
  const duplicates = findDuplicates(rules);
  const refs = opts?.cwd ? findReferenceIssues(opts.cwd, rules) : [];
  const brokenImports = refs.filter((f) => f.kind === "broken-import");
  const missingCommands = refs.filter((f) => f.kind === "missing-command");
  const deadPaths = refs.filter((f) => f.kind === "dead-path");
  return {
    findings: [...contradictions, ...brokenImports, ...missingCommands, ...deadPaths, ...duplicates],
    contradictions: contradictions.length,
    duplicates: duplicates.length,
    brokenImports: brokenImports.length,
    missingCommands: missingCommands.length,
    deadPaths: deadPaths.length,
    rulesExamined: rules.length,
  };
}

/** Where a rule lives, for the render — `file:line` when known, else the title. */
function whereRef(r: HealthRuleRef): string {
  const scope = r.source === "global" ? " (global)" : "";
  if (r.sourcePath) return `${r.sourcePath}${r.sourceLine ? `:${r.sourceLine}` : ""}${scope}`;
  return `"${r.title.replace(/\s+/g, " ").trim().slice(0, 60)}"${scope}`;
}

/**
 * A short, readable health report. Advisory by design (the caller exits 0
 * unless asked to be strict): it comments on the rules file, so it leads with
 * "nothing wrong" when clean and never overstates.
 */
export function renderHealth(report: HealthReport, md = false): string {
  const H = (s: string) => (md ? `## ${s}` : s);
  const out: string[] = [];
  out.push(md ? "# RuleReceipt — rules health" : "RuleReceipt · rules health  (no session needed)");
  out.push("");
  if (report.findings.length === 0) {
    out.push(`No contradictions, broken references or duplicate rules found across ${report.rulesExamined} rule${report.rulesExamined === 1 ? "" : "s"}.`);
    out.push("");
    out.push("This checks the rules against each other (conflicts, duplicates) and against your");
    out.push("repo (broken @imports, missing npm scripts, dead file paths).");
    out.push("For load/precedence/checkability, run:  rulereceipt audit");
    return out.join("\n");
  }

  const section = (heading: string, kind: HealthFindingKind) => {
    const group = report.findings.filter((x) => x.kind === kind);
    if (group.length === 0) return;
    out.push(H(`${heading} (${group.length})`));
    for (const f of group) {
      out.push(`  !  ${f.message}`);
      for (const r of f.rules) out.push(`       - ${whereRef(r)}`);
    }
    out.push("");
  };

  section("Contradictions", "contradiction");
  section("Broken @imports", "broken-import");
  section("Missing commands", "missing-command");
  section("Dead file paths", "dead-path");
  section("Duplicate rules", "duplicate");

  out.push("These are advisory. For load/precedence/checkability, run:  rulereceipt audit");
  return out.join("\n");
}
