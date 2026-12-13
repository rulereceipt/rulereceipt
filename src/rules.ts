import { homedir } from "node:os";
import { dirname, join, parse, relative, resolve } from "node:path";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { parseClaudeMd } from "./parsers/readClaudeMd.js";
import { claudeHomes } from "./parsers/transcriptParser.js";
import { loadMemoryRules, memoryGraphEntry } from "./parsers/readMemory.js";
import { resolveImports } from "./parsers/imports.js";
import type { Rule } from "./types.js";

/**
 * Every place Claude Code actually reads a rule from, at one directory
 * level. Order mirrors the documented load order, broadest first.
 *
 * Real gap found 2026-09-02: only the two bare filenames were read. A
 * project with four rules files reported "1 rules checked · all passed" —
 * three files invisible, with nothing saying so. A clean report on rules
 * the tool never opened is the most misleading result this can produce,
 * worse than no report, because it looks like evidence.
 */
const RULE_DIRS = [join(".claude", "rules")];

/**
 * Lists the rule-doc files in a directory, if it exists.
 *
 * Sorted so the same project always produces the same rule order — rule
 * ids are positional, and an unstable order would renumber rules between
 * runs on different machines, making two reports of the same session
 * impossible to compare. Only the given extensions count: a rules
 * directory legitimately holds README fragments and notes. `.mdc` is
 * Cursor's rule-file extension (Markdown + a YAML frontmatter block, which
 * the reader strips).
 */
function markdownFilesIn(dir: string, exts: string[] = [".md"]): string[] {
  if (!existsSync(dir)) return [];
  try {
    if (!statSync(dir).isDirectory()) return [];
    return readdirSync(dir)
      .filter((f) => exts.some((e) => f.toLowerCase().endsWith(e)))
      .sort()
      .map((f) => join(dir, f));
  } catch {
    return [];
  }
}

/**
 * One candidate rules file, and whether the agent would actually load it.
 *
 * `loaded` files are what the tool checks a session against. `shadowed` files
 * exist on disk but the agent ignores them (a CLAUDE.md at the same level wins
 * over AGENTS.md; the modern .cursor/rules directory supersedes .cursorrules; a
 * manual/model_decision .agents/rules file is not auto-loaded). Checking a
 * session against a shadowed file would be a false accusation, so they are
 * discovered but never fed to the checker — the load graph reports them so the
 * "why isn't my rule firing?" question has an honest answer.
 */
export type RuleSourceStatus = "loaded" | "shadowed";
export interface RuleSource {
  /** Absolute path on disk. */
  path: string;
  status: RuleSourceStatus;
  /** Human label for the format/convention, e.g. "Claude (CLAUDE.md)". */
  format: string;
  /** Why a shadowed file is ignored; undefined for loaded files. */
  note?: string;
  /**
   * The status is not certain: whether this file loads depends on the user's
   * Claude Code version and/or `/config` "Project instructions" setting, which we
   * could not read. Reporting says "may not be loaded", never a flat "not
   * loaded". Only set on an AGENTS(.md) shadowed by a CLAUDE file when the
   * setting is undetermined.
   */
  uncertain?: boolean;
}

/**
 * Claude Code's `/config` → "Project instructions" setting decides whether an
 * AGENTS.md is read when a CLAUDE.md is also present (added in Claude Code
 * 2.1.277; https://devops.com/claude-code-adds-agents-md-fallback-cutting-instruction-file-sprawl/):
 *   - `claude-md-or-agents-md` (default) — CLAUDE.md wins; AGENTS.md only when no CLAUDE.md.
 *   - `claude-md-and-agents-md`          — loads BOTH (CLAUDE.md first).
 *   - `claude-md`                        — ignores AGENTS.md entirely.
 *   - `managed-only`                     — only the org-managed CLAUDE.md + auto memory.
 * We can only make a definite statement about AGENTS.md if we can read this. It
 * is an in-app setting and often not on disk, so the usual answer is "unknown",
 * and we say "may not be loaded" rather than asserting it is shadowed.
 */
export type ProjectInstructions = "both" | "claude-only" | "claude-wins" | "managed-only" | "unknown";
const PI_LITERALS: [string, ProjectInstructions][] = [
  ["claude-md-and-agents-md", "both"],
  ["claude-md-or-agents-md", "claude-wins"],
  ["managed-only", "managed-only"],
  ["claude-md", "claude-only"],
];
export function projectInstructionsSetting(cwd: string): ProjectInstructions {
  const files = [
    join(cwd, ".claude", "settings.json"),
    join(cwd, ".claude", "settings.local.json"),
    join(homedir(), ".claude", "settings.json"),
    join(homedir(), ".claude", "settings.local.json"),
  ];
  for (const f of files) {
    let txt: string;
    try {
      txt = readFileSync(f, "utf-8");
    } catch {
      continue;
    }
    // Match the exact quoted value, robust to the setting's key name (which we
    // do not hardcode). Longest literals first so `claude-md` can't shadow
    // `claude-md-and-agents-md`.
    for (const [literal, mode] of PI_LITERALS) {
      if (txt.includes(`"${literal}"`)) return mode;
    }
  }
  return "unknown";
}

/**
 * Every candidate rules file at one directory level, in documented load order,
 * each tagged loaded or shadowed. This is the single source of truth for both
 * what gets checked (`ruleFilesAtLevel`, the loaded subset) and the load graph
 * (`describeRuleSources`) — so the report can never claim a file was loaded
 * that the checker skipped, or vice versa.
 */
function ruleSourcesAtLevel(dir: string, pi: ProjectInstructions = "unknown", agentTool = "claude-code"): RuleSource[] {
  const out: RuleSource[] = [];
  const has = (rel: string) => existsSync(join(dir, rel));
  const pushAgentsChain = () => {
    if (has("AGENTS.md")) out.push({ path: join(dir, "AGENTS.md"), status: "loaded", format: "AGENTS.md" });
    if (has("AGENT.md")) out.push({ path: join(dir, "AGENT.md"), status: "loaded", format: "AGENT.md" });
    if (has("AGENTS.local.md")) out.push({ path: join(dir, "AGENTS.local.md"), status: "loaded", format: "AGENTS (AGENTS.local.md)" });
  };

  // Codex reads the AGENTS.md family ONLY — never CLAUDE.md, .cursor, Copilot,
  // Windsurf, Gemini or ~/.claude. Checking a Codex session against a file Codex
  // never opens is a false accusation, so for a Codex session we load just the
  // AGENTS chain at this level (verified against a real 0.160.1 rollout).
  if (agentTool === "codex") {
    pushAgentsChain();
    return applyImports(out);
  }

  // Copilot CLI reads AGENTS.md + the repo's .github/copilot-instructions.md —
  // not CLAUDE.md, Cursor, Windsurf, Gemini or ~/.claude (validated on a real
  // 1.0.92 session, which read AGENTS.md and ignored the rest).
  if (agentTool === "copilot-cli") {
    pushAgentsChain();
    if (has(join(".github", "copilot-instructions.md"))) out.push({ path: join(dir, ".github", "copilot-instructions.md"), status: "loaded", format: "Copilot" });
    return applyImports(out);
  }

  // Antigravity (Google; replaced Gemini CLI) reads AGENTS.md + GEMINI.md — not
  // CLAUDE.md, Cursor, Copilot, Windsurf or ~/.claude (validated on a real 1.3.1
  // session, which loaded AGENTS.md).
  if (agentTool === "antigravity") {
    pushAgentsChain();
    if (has("GEMINI.md")) out.push({ path: join(dir, "GEMINI.md"), status: "loaded", format: "Gemini (GEMINI.md)" });
    return applyImports(out);
  }

  // Cursor reads AGENTS.md + .cursor/rules/*.mdc|.md (the modern dir supersedes the
  // legacy .cursorrules) — not CLAUDE.md, Copilot, Windsurf, Gemini or ~/.claude
  // (validated on a real session, which read AGENTS.md).
  if (agentTool === "cursor") {
    pushAgentsChain();
    const cursorRules = markdownFilesIn(join(dir, ".cursor", "rules"), [".mdc", ".md"]);
    if (cursorRules.length > 0) {
      for (const f of cursorRules) out.push({ path: f, status: "loaded", format: "Cursor (.cursor/rules)" });
    } else if (has(".cursorrules")) {
      out.push({ path: join(dir, ".cursorrules"), status: "loaded", format: "Cursor (.cursorrules)" });
    }
    return applyImports(out);
  }

  // OpenCode reads AGENTS.md at each level (primary), falling back to CLAUDE.md
  // ONLY where there is no AGENTS.md — not Cursor/Copilot/Windsurf/Gemini, and
  // not CLAUDE.md beside an AGENTS.md. Its globals (~/.config/opencode/AGENTS.md
  // and, for Claude Code compatibility, ~/.claude/CLAUDE.md) are read in
  // loadRules. Verified against opencode.ai/docs/rules and a real 1.18.35
  // session (2026-10-08).
  if (agentTool === "opencode") {
    if (has("AGENTS.md") || has("AGENT.md") || has("AGENTS.local.md")) {
      pushAgentsChain();
    } else if (has("CLAUDE.md")) {
      out.push({ path: join(dir, "CLAUDE.md"), status: "loaded", format: "Claude (CLAUDE.md)" });
    } else if (has("CLAUDE.local.md")) {
      out.push({ path: join(dir, "CLAUDE.local.md"), status: "loaded", format: "Claude (CLAUDE.local.md)" });
    }
    return applyImports(out);
  }

  // Cline reads .clinerules (a single file OR a .clinerules/ directory), the
  // .cline/rules/ directory, the legacy .cursorrules / .windsurfrules files, and
  // AGENTS.md — NOT CLAUDE.md or GEMINI.md (verified against docs.cline.bot and a
  // real cli v3.0.70 session, which loaded AGENTS.md and only READ CLAUDE.md /
  // GEMINI.md as files, never as rules). Its global rules dirs are read in loadRules.
  if (agentTool === "cline") {
    const clinerules = join(dir, ".clinerules");
    if (has(".clinerules")) {
      let isDir = false;
      try { isDir = statSync(clinerules).isDirectory(); } catch { /* treat as file */ }
      if (isDir) { for (const f of markdownFilesIn(clinerules)) out.push({ path: f, status: "loaded", format: "Cline (.clinerules)" }); }
      else out.push({ path: clinerules, status: "loaded", format: "Cline (.clinerules)" });
    }
    for (const f of markdownFilesIn(join(dir, ".cline", "rules"))) out.push({ path: f, status: "loaded", format: "Cline (.cline/rules)" });
    if (has(".cursorrules")) out.push({ path: join(dir, ".cursorrules"), status: "loaded", format: "Cline (.cursorrules)" });
    if (has(".windsurfrules")) out.push({ path: join(dir, ".windsurfrules"), status: "loaded", format: "Cline (.windsurfrules)" });
    pushAgentsChain();
    return applyImports(out);
  }
  // Devin Desktop (Windsurf/Codeium stack) loads BOTH AGENTS.md and CLAUDE.md at
  // each project level — NOT GEMINI.md. Confirmed from a real session's own
  // always-on <rules> block, which listed the project's AGENTS.md and CLAUDE.md
  // (and the two globals, read in loadRules) but no GEMINI.md. Its globals are
  // ~/.claude/CLAUDE.md and ~/.codeium/windsurf/memories/global_rules.md.
  if (agentTool === "devin") {
    if (has("CLAUDE.md")) out.push({ path: join(dir, "CLAUDE.md"), status: "loaded", format: "Claude (CLAUDE.md)" });
    if (has("CLAUDE.local.md")) out.push({ path: join(dir, "CLAUDE.local.md"), status: "loaded", format: "Claude (CLAUDE.local.md)" });
    if (has("AGENTS.md")) out.push({ path: join(dir, "AGENTS.md"), status: "loaded", format: "AGENTS.md" });
    if (has("AGENTS.local.md")) out.push({ path: join(dir, "AGENTS.local.md"), status: "loaded", format: "AGENTS (AGENTS.local.md)" });
    return applyImports(out);
  }
  const loaded = (rel: string, format: string, note?: string) => {
    if (has(rel)) out.push({ path: join(dir, rel), status: "loaded", format, note });
  };
  const shadowed = (rel: string, format: string, note: string) => {
    if (has(rel)) out.push({ path: join(dir, rel), status: "shadowed", format, note });
  };
  // An AGENTS(.md) sitting beside a CLAUDE file: whether it loads depends on the
  // /config "Project instructions" setting (see projectInstructionsSetting).
  // Setting-aware, and honest when undetermined — "may not be loaded", never a
  // flat "not loaded".
  const agentsBesideClaude = (rel: string, format: string, winner: string) => {
    if (!has(rel)) return;
    const path = join(dir, rel);
    if (pi === "both") {
      out.push({ path, status: "loaded", format, note: `loaded alongside ${winner}: /config "Project instructions" = claude-md-and-agents-md` });
    } else if (pi === "claude-only") {
      out.push({ path, status: "shadowed", format, note: `/config "Project instructions" = claude-md ignores AGENTS.md` });
    } else if (pi === "managed-only") {
      out.push({ path, status: "shadowed", format, note: `/config "Project instructions" = managed-only loads only the org CLAUDE.md` });
    } else if (pi === "claude-wins") {
      out.push({ path, status: "shadowed", format, note: `${winner} at the same level wins (/config "Project instructions" = claude-md-or-agents-md)` });
    } else {
      // unknown: do not assert. It loads iff /config is claude-md-and-agents-md,
      // which needs Claude Code 2.1.277+. We can't read the version or setting.
      out.push({ path, status: "shadowed", format, uncertain: true, note: `may not be loaded — depends on your Claude Code version (AGENTS.md needs 2.1.277+) and /config "Project instructions" (set claude-md-and-agents-md to load it beside ${winner})` });
    }
  };

  // CLAUDE.md beside AGENTS.md in .claude/: same setting-driven rule.
  if (has(join(".claude", "CLAUDE.md"))) {
    loaded(join(".claude", "CLAUDE.md"), "Claude (.claude/CLAUDE.md)");
    agentsBesideClaude(join(".claude", "AGENTS.md"), "AGENTS (.claude/AGENTS.md)", ".claude/CLAUDE.md");
  } else {
    loaded(join(".claude", "AGENTS.md"), "AGENTS (.claude/AGENTS.md)");
  }

  for (const rel of RULE_DIRS) {
    for (const f of markdownFilesIn(join(dir, rel))) out.push({ path: f, status: "loaded", format: ".claude/rules" });
  }

  // AGENTS.md / AGENT.md load ONLY when this level has no Claude file at all.
  // As of Claude Code 2.1.277 (default "Project instructions" = claude-md-or-
  // agents-md), AGENTS.md is read only when none of CLAUDE.md / CLAUDE.local.md
  // (nor .claude/CLAUDE.md, handled above) exists — so CLAUDE.local.md ALSO
  // shadows AGENTS.md, not just CLAUDE.md. Checking a shadowed AGENTS.md would be
  // a false accusation (it never reaches the agent).
  // KNOWN LIMIT: the 2.1.277 rule is "no Claude file in cwd OR ABOVE"; this
  // shadows at the SAME level only. A parent CLAUDE.md shadowing a child
  // AGENTS.md across levels is not yet modelled (see KNOWN-GAPS).
  const hasClaudeMd = has("CLAUDE.md");
  const hasClaudeLocal = has("CLAUDE.local.md");
  if (hasClaudeMd) loaded("CLAUDE.md", "Claude (CLAUDE.md)");
  // .local always loads alongside the base CLAUDE.md when present.
  if (hasClaudeLocal) loaded("CLAUDE.local.md", "Claude (CLAUDE.local.md)");
  if (hasClaudeMd || hasClaudeLocal) {
    const winner = hasClaudeMd ? "CLAUDE.md" : "CLAUDE.local.md";
    agentsBesideClaude("AGENTS.md", "AGENTS.md", winner);
    agentsBesideClaude("AGENT.md", "AGENT.md", winner);
  } else {
    loaded("AGENTS.md", "AGENTS.md");
    loaded("AGENT.md", "AGENT.md");
  }
  loaded("AGENTS.local.md", "AGENTS (AGENTS.local.md)");

  // Non-Claude rule-file conventions (added 2026-09-26 for multi-tool
  // support), read IN ADDITION to Claude's files when present. The engine
  // (classify.ts) is agent-neutral. Precedence is FIXED so rule ids stay
  // deterministic: Claude family (above), then Cursor, Copilot, Windsurf.
  //
  // Cursor: the modern `.cursor/rules/*.mdc|.md` directory SHADOWS the legacy
  // single `.cursorrules` file — Cursor deprecated `.cursorrules` in favour of
  // the directory, so reading both would double-count.
  const cursorRules = markdownFilesIn(join(dir, ".cursor", "rules"), [".mdc", ".md"]);
  if (cursorRules.length > 0) {
    for (const f of cursorRules) out.push({ path: f, status: "loaded", format: "Cursor (.cursor/rules)" });
    shadowed(".cursorrules", "Cursor (.cursorrules)", "the .cursor/rules/ directory supersedes the legacy file");
  } else {
    loaded(".cursorrules", "Cursor (.cursorrules)");
  }

  // GitHub Copilot: repo-level custom instructions.
  loaded(join(".github", "copilot-instructions.md"), "Copilot");

  // Windsurf (Codeium): single rules file.
  loaded(".windsurfrules", "Windsurf");

  // Google's newer agent convention / "agents rules": .agents/rules/*.md, each
  // with a `trigger:` frontmatter block. The trigger decides whether the agent
  // auto-loads the file, so it decides whether we may check against it:
  //   - always_on / glob (or no trigger)  → loaded, checked
  //   - manual / model_decision           → not auto-loaded → shadowed
  // README fragments in the directory are notes, not rules, so they are skipped
  // entirely (not even reported — they were never a candidate rule).
  for (const file of markdownFilesIn(join(dir, ".agents", "rules"), [".md"])) {
    if (/(^|[/\\])readme\.md$/i.test(file)) continue;
    let head = "";
    try {
      head = readFileSync(file, "utf-8").slice(0, 600);
    } catch {
      continue;
    }
    if (/^---[\s\S]*?^\s*trigger:\s*(?:manual|model_decision)\b/m.test(head)) {
      out.push({ path: file, status: "shadowed", format: ".agents/rules", note: "trigger is manual/model_decision — the agent does not auto-load it" });
      continue;
    }
    out.push({ path: file, status: "loaded", format: ".agents/rules" });
  }

  // Gemini CLI: single rules file (its AGENTS.md equivalent).
  loaded("GEMINI.md", "Gemini");

  return applyImports(out);
}

/**
 * Claude Code follows @imports: a loaded rules file that says `@AGENTS.md` (or
 * `@docs/rules.md`) makes that file part of what the agent reads. So an imported
 * file is NOT shadowed, and its rules ARE checked. This reconciles `out` with
 * that: any file imported by a loaded file is promoted to loaded (a shadowed
 * AGENTS.md a CLAUDE.md imports flips to loaded), and any imported file not
 * already listed is added as a loaded source. Without imports, `out` is
 * unchanged, so existing projects keep their exact rule order and ids.
 */
function applyImports(out: RuleSource[]): RuleSource[] {
  const imported = new Set<string>();
  for (const src of out) {
    if (src.status !== "loaded") continue;
    for (const target of resolveImports(src.path)) imported.add(resolve(target));
  }
  if (imported.size === 0) return out;

  const present = new Set(out.map((s) => resolve(s.path)));
  for (const src of out) {
    if (src.status === "shadowed" && imported.has(resolve(src.path))) {
      src.status = "loaded";
      src.note = "imported by a loaded CLAUDE.md (@import), so the agent does read it";
    }
  }
  // Imported files that were not otherwise candidates at this level (e.g. a
  // @docs/rules.md), in a stable order so rule ids stay deterministic.
  for (const path of [...imported].sort()) {
    if (present.has(path)) continue;
    present.add(path);
    out.push({ path, status: "loaded", format: "imported (@import)" });
  }
  return out;
}

/** Every rules file at one directory level that the agent actually loads. */
function ruleFilesAtLevel(dir: string, pi: ProjectInstructions, agentTool = "claude-code"): string[] {
  return ruleSourcesAtLevel(dir, pi, agentTool).filter((s) => s.status === "loaded").map((s) => s.path);
}

/**
 * Walks from the working directory up toward the repository root,
 * collecting rules files at every level.
 *
 * Real gap: rules were only read from the exact directory the command ran
 * in. Claude Code itself applies a rules file to everything beneath it, so
 * in a monorepo the root CLAUDE.md governs `packages/api/` — but running
 * the check inside that package silently missed it, reporting on a subset
 * of the rules that actually applied and never saying so.
 *
 * Stops at the repository root (a directory containing `.git`) so an
 * unrelated rules file further up the filesystem — in a parent workspace,
 * or the home directory — is never pulled into an unrelated project.
 * Global rules are handled separately, deliberately, below.
 */
function projectLevels(cwd: string): string[] {
  // No enclosing git repo (a workspace/parent dir): the scan stops at cwd and
  // never climbs into a shared parent that holds unrelated projects. "Stop at
  // the git root, or cwd when there is no repo."
  if (enclosingGitRoot(cwd) === null) return [cwd];

  const levels: string[] = [];
  const { root } = parse(cwd);
  const home = homedir();
  let dir = cwd;

  for (;;) {
    // The home directory's rules are GLOBAL, and loadRules reads them as
    // such. Guard BEFORE collecting: the original break sat below the push,
    // so the home level was always collected first and every global rule was
    // reported a second time as a project rule. Found 2026-09-08 — a machine
    // with one 14-rule file reported "28 rules checked", doubling every
    // figure on the report. Running from inside the home dir still collects
    // it; loadRules dedupes that against the global pass.
    if (sameDir(dir, home) && !sameDir(dir, cwd)) break;
    levels.push(dir);
    // stop AT the repo root (inclusive) — its rules do apply
    if (existsSync(join(dir, ".git"))) break;
    if (dir === root) break;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return levels;
}

function findProjectRuleFiles(cwd: string, pi: ProjectInstructions, agentTool = "claude-code"): string[] {
  return projectLevels(cwd).flatMap((dir) => ruleFilesAtLevel(dir, pi, agentTool));
}

/**
 * Directories we never descend into when looking for subfolder rules files:
 * build output, dependencies, VCS internals, RuleReceipt's own state.
 */
const SKIP_DESCEND = new Set([
  "node_modules", ".git", "dist", "build", ".next", "out", "coverage",
  ".rulereceipt", ".vercel", ".turbo", "vendor", ".cache", "tmp", ".venv",
  "__pycache__", "target",
]);
// Bounded so scanning a large workspace root can never run away.
const MAX_DESCEND_DEPTH = 8;
const MAX_DESCEND_DIRS = 3000;
// A wall-clock ceiling on top of the dir-count cap: on a slow or networked
// filesystem even 3000 readdir+stat calls can take many seconds, so the walk also
// stops after this long. (2026-10-09: a giant repo made the descendant walk the
// slow part of a rules scan.)
const MAX_DESCEND_MS = 2000;

/**
 * Whether the LAST descendant walk stopped early (hit the dir-count or time cap),
 * and how many directories it scanned. loadRules records this; the CLI surfaces it
 * so a short scan is reported ("rules scan stopped at N dirs"), never silent —
 * subfolder rules below the cut are then reported as possibly-missed, not absent.
 */
let lastScanStoppedEarly = false;
let lastScanDirs = 0;
// The scope the LAST descendant walk used: the boundary it treated as "this
// project" and, when cwd is not itself in a repo, how many sibling projects
// (child git repos) it deliberately skipped rather than scanning. Surfaced by
// the CLI as one honest line so a user running `check` from a workspace parent
// sees exactly what was and was not included.
let lastScanScopeRoot = "";
let lastScanScopeIsRepo = false;
let lastScanSiblingsSkipped = 0;
export function lastRuleScanInfo(): {
  stoppedEarly: boolean;
  dirsScanned: number;
  capDirs: number;
  capMs: number;
  scopeRoot: string;
  scopeIsRepo: boolean;
  siblingsSkipped: number;
} {
  return {
    stoppedEarly: lastScanStoppedEarly,
    dirsScanned: lastScanDirs,
    capDirs: MAX_DESCEND_DIRS,
    capMs: MAX_DESCEND_MS,
    scopeRoot: lastScanScopeRoot,
    scopeIsRepo: lastScanScopeIsRepo,
    siblingsSkipped: lastScanSiblingsSkipped,
  };
}

/**
 * The nearest directory at or above `cwd` that is a git repository root
 * (contains a `.git`), or null if there is no enclosing repo before the
 * filesystem/home boundary. This defines the scan boundary: a session's rules
 * belong to its own project, never to sibling projects in a shared parent dir.
 */
/**
 * Two directory paths that point at the same place on disk. A plain `===`
 * misses the common macOS case where the home dir comes back as `/var/...`
 * (homedir()) while the working dir resolves to `/private/var/...` (cwd), since
 * `/var` is a symlink to `/private/var`. That mismatch let the home directory be
 * walked as an ordinary project ancestor and every global rule be counted twice
 * (issue #52, henrymoustache). Compare real paths, falling back to the raw
 * string when a path can't be resolved (doesn't exist, permission).
 */
function sameDir(a: string, b: string): boolean {
  if (a === b) return true;
  const real = (p: string) => {
    try {
      return realpathSync(p);
    } catch {
      return p;
    }
  };
  return real(a) === real(b);
}

function enclosingGitRoot(cwd: string): string | null {
  const { root } = parse(cwd);
  const home = homedir();
  let dir = cwd;
  for (;;) {
    if (existsSync(join(dir, ".git"))) return dir;
    // Do not treat the home directory (or above) as a project root: its rules
    // are global and handled separately.
    if (sameDir(dir, home) || dir === root) return null;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Every directory strictly BELOW cwd, bounded. The up-walk (`projectLevels`)
 * covers cwd and its ancestors; this covers its descendants.
 *
 * Why descend at all: Claude Code loads a subfolder CLAUDE.md/AGENTS.md on
 * demand the moment the session touches a file in that subtree (surfaced in the
 * transcript as a `nested_memory` attachment). The up-only walk never saw
 * these, so running `check` from a parent dir silently missed every subfolder
 * rules file — proven 2026-10-03 against real `nested_memory` ground truth
 * (e.g. `costrr/CLAUDE.md`, `Daily _crypto/CLAUDE.md` loaded while cwd was the
 * parent workspace). Nested git repos are NOT a stop condition here: Claude's
 * nested_memory loads a nested-repo CLAUDE.md too, so we must find it.
 */
function descendantLevels(cwd: string): string[] {
  const out: string[] = [];
  // Breadth-first on purpose: a shallow subfolder rules file is the common case
  // and the one most likely to have been loaded, so when the dir budget runs
  // out on a large workspace root it is the DEEP dirs that are dropped, never
  // the shallow siblings. (A depth-first walk with the same budget could dive
  // into one big subtree and starve a sibling's depth-1 CLAUDE.md — the bug this
  // replaces, caught 2026-10-03 when costrr/ and rulereceipt/ were missed from a
  // workspace root.)
  // Env overrides exist ONLY so the caps are testable without building a 3000-dir
  // tree or waiting 2s; production uses the constants.
  const capDirs = Number(process.env.RR_MAX_DESCEND_DIRS) || MAX_DESCEND_DIRS;
  const capMs = Number(process.env.RR_MAX_DESCEND_MS) || MAX_DESCEND_MS;
  // Scope boundary. When cwd is inside a git repo, that repo is the project and
  // we descend freely within it — including nested repos, which Claude's
  // nested_memory does load (the 2026-10-03 fix, preserved). When cwd is NOT in
  // a repo (a workspace/parent dir), a child directory that is its own git repo
  // is a SEPARATE project: skip it, so `check` from a parent folder can't pull
  // in sibling projects' rules (the 4931-rule bug, 2026-11-16). Loose subfolders
  // that are not their own repo still count.
  const repoRoot = enclosingGitRoot(cwd);
  const inRepo = repoRoot !== null;
  lastScanScopeRoot = repoRoot ?? cwd;
  lastScanScopeIsRepo = inRepo;
  lastScanSiblingsSkipped = 0;
  let queue: { dir: string; depth: number }[] = [{ dir: cwd, depth: 0 }];
  let budget = capDirs;
  const deadline = Date.now() + capMs;
  let stoppedEarly = false;
  while (queue.length > 0 && budget > 0) {
    const next: { dir: string; depth: number }[] = [];
    for (const { dir, depth } of queue) {
      if (budget <= 0) break;
      if (Date.now() > deadline) { stoppedEarly = true; break; }
      let entries: import("node:fs").Dirent[];
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        if (budget <= 0) break;
        if (!e.isDirectory()) continue;
        if (SKIP_DESCEND.has(e.name) || e.name.startsWith(".")) continue; // dotdirs hold tooling, not project subtrees
        const full = join(dir, e.name);
        // Outside an enclosing repo, a child that is its own git repo is a
        // sibling project: do not enter it; record that it was skipped.
        if (!inRepo && existsSync(join(full, ".git"))) {
          lastScanSiblingsSkipped++;
          continue;
        }
        budget--;
        out.push(full);
        if (depth + 1 < MAX_DESCEND_DEPTH) next.push({ dir: full, depth: depth + 1 });
      }
    }
    if (stoppedEarly) break;
    queue = next;
  }
  // If the dir budget ran out with directories still queued, that is also an early stop.
  if (budget <= 0 && queue.length > 0) stoppedEarly = true;
  lastScanStoppedEarly = stoppedEarly;
  lastScanDirs = out.length;
  return out;
}

/** The glob that scopes a subfolder rules file to its own subtree, relative to cwd. */
function subtreeGlob(cwd: string, dir: string): string {
  const rel = relative(cwd, dir).replace(/\\/g, "/");
  return `${rel}/**`;
}

/**
 * Subfolder rules files below cwd, each paired with the subtree glob that
 * scopes it. A subfolder rule is only applied to a session that actually
 * touched its subtree (the same path-scope machinery as `paths:` frontmatter),
 * so discovering them can never manufacture a false accusation against a
 * session that never worked there.
 */
function scopedRuleFilesBelow(cwd: string, pi: ProjectInstructions, agentTool = "claude-code"): { path: string; scopeGlob: string }[] {
  const out: { path: string; scopeGlob: string }[] = [];
  for (const dir of descendantLevels(cwd)) {
    const glob = subtreeGlob(cwd, dir);
    for (const path of ruleFilesAtLevel(dir, pi, agentTool)) out.push({ path, scopeGlob: glob });
  }
  return out;
}

/**
 * Global rules come from every configured Claude home (see claudeHomes): the
 * standard ~/.claude, plus any the user names via CLAUDE_CONFIG_DIR or
 * RULERECEIPT_CLAUDE_HOMES — so a hosted/enterprise variant with its own global
 * CLAUDE.md is supported when the user points at it, rather than by scanning
 * whatever ~/.claude* dirs happen to exist on the machine.
 *
 * Also reads ~/.claude/rules/*.md, the documented location for personal
 * rules that apply across every project.
 *
 * NOT covered, and stated rather than left silent: machine-wide managed
 * enterprise policy files (/Library/Application Support/ClaudeCode,
 * /etc/claude-code, C:\Program Files\ClaudeCode). Those are deployed by
 * IT, exist on no development machine this can be tested against, and
 * guessing at their location would be the kind of unverified assumption
 * this project has already been bitten by twice.
 */
export function loadRules(
  cwd: string,
  agentTool = "claude-code",
  opts?: { claudeHomes?: string[] }
): Rule[] {
  const rules: Rule[] = [];
  const isCodex = agentTool === "codex";
  const isClaude = agentTool === "claude-code";
  const isOpenCode = agentTool === "opencode";
  const isCline = agentTool === "cline";
  const isDevin = agentTool === "devin";

  // One file, one set of rules. Globals are read first, so a file reachable
  // both ways keeps its "global" label. Without this, running the check from
  // inside the home directory reported every global rule twice.
  const seen = new Set<string>();
  const read = (path: string, source: "global" | "project", scopeGlob?: string) => {
    const key = resolve(path);
    if (seen.has(key)) return;
    seen.add(key);
    let parsed = parseClaudeMd(path, source);
    // A subfolder rules file is loaded by the agent only when the session works
    // in its subtree, so it is scoped to that subtree unless the file's own
    // frontmatter already carries a (narrower) `paths:`.
    if (scopeGlob) {
      parsed = parsed.map((r) => (r.paths && r.paths.length > 0 ? r : { ...r, paths: [scopeGlob] }));
    }
    rules.push(...parsed);
  };

  // A global file and every file it @imports. Claude Code follows an @path
  // import in a global ~/.claude/CLAUDE.md exactly as it does in a project one,
  // so the imported file's rules ARE loaded and must be checked. Reading the
  // global file alone dropped them silently — the file was listed with only its
  // inline rules and `audit` still claimed 100% checkable (issue #52,
  // henrymoustache, 2026-10-20). The project path already resolves imports via
  // applyImports; this gives the global path the same treatment.
  const readGlobal = (path: string) => {
    read(path, "global");
    for (const target of resolveImports(path)) read(target, "global");
  };

  // Global rules. Codex reads ~/.codex/AGENTS.md (its global AGENTS.md). Claude
  // Code reads every configured Claude home. Copilot CLI has no global rules
  // file we load — neither reads ~/.claude.
  if (isCodex) {
    readGlobal(join(homedir(), ".codex", "AGENTS.md"));
  } else if (isClaude) {
    // When the session's own home is known (opts.claudeHomes), read globals ONLY
    // from it — never from another configured ~/.claude* home the session does
    // not belong to. Absent that, fall back to every configured home (unchanged).
    for (const base of opts?.claudeHomes ?? claudeHomes()) {
      readGlobal(join(base, "CLAUDE.md"));
      for (const file of markdownFilesIn(join(base, "rules"))) readGlobal(file);
    }
  } else if (isOpenCode) {
    // OpenCode globals: ~/.config/opencode/AGENTS.md (primary), plus — for Claude
    // Code compatibility, ON by default — ~/.claude/CLAUDE.md, unless the user
    // set OPENCODE_DISABLE_CLAUDE_CODE. This is why a real OpenCode session obeys
    // a global ~/.claude/CLAUDE.md (opencode.ai/docs/rules, verified 2026-10-08).
    // Scoped to exactly these two files — NOT ~/.claude/rules/*, not other homes.
    const cfg = process.env.XDG_CONFIG_HOME?.trim();
    const cfgBase = cfg && cfg.length > 0 ? join(cfg, "opencode") : join(homedir(), ".config", "opencode");
    readGlobal(join(cfgBase, "AGENTS.md"));
    if (!/^(1|true|yes)$/i.test(process.env.OPENCODE_DISABLE_CLAUDE_CODE ?? "")) {
      readGlobal(join(homedir(), ".claude", "CLAUDE.md"));
    }
  } else if (isCline) {
    // Cline globals (docs.cline.bot): the user Rules directories ~/Documents/Cline/
    // Rules, ~/.cline/rules, ~/Cline/Rules, plus ~/.agents/AGENTS.md for cross-tool
    // compatibility. NOT ~/.claude — Cline does not read Claude Code's global rules.
    for (const base of [join(homedir(), "Documents", "Cline", "Rules"), join(homedir(), ".cline", "rules"), join(homedir(), "Cline", "Rules")]) {
      for (const file of markdownFilesIn(base)) readGlobal(file);
    }
    readGlobal(join(homedir(), ".agents", "AGENTS.md"));
  } else if (isDevin) {
    // Devin Desktop globals, confirmed from a real session's always-on <rules>
    // block: ~/.claude/CLAUDE.md (Claude Code compatibility) and the Codeium
    // global memory ~/.codeium/windsurf/memories/global_rules.md. NOT ~/.claude/
    // rules/* or other homes.
    readGlobal(join(homedir(), ".claude", "CLAUDE.md"));
    readGlobal(join(homedir(), ".codeium", "windsurf", "memories", "global_rules.md"));
  }

  // /config "Project instructions" is a Claude Code setting; it does not apply to
  // Codex or Copilot (which only read the AGENTS.md family / their own file).
  const pi = isClaude ? projectInstructionsSetting(cwd) : "unknown";
  for (const path of findProjectRuleFiles(cwd, pi, agentTool)) read(path, "project");
  // Subfolder rules files (below cwd), each scoped to its own subtree.
  for (const { path, scopeGlob } of scopedRuleFilesBelow(cwd, pi, agentTool)) read(path, "project", scopeGlob);

  // Claude Code memory (feedback/project memories) as a rule source, so a
  // standing correction the user moved into memory is still checked and the
  // tool does not go stale against it. Non-office homes only; ids are
  // "memory:<name>", distinct from file-rule ids, so no dedup collision.
  // Only Claude Code reads Claude memory.
  if (isClaude) rules.push(...loadMemoryRules(cwd, opts?.claudeHomes));
  return dedupeRuleText(rules);
}

/**
 * Every project rule file present in `cwd`, across EVERY format and agent
 * convention (CLAUDE.md, the AGENTS.md family, .cursor/rules + .cursorrules,
 * .github/copilot-instructions.md, GEMINI.md, @imports, .agents/rules), read
 * exactly once and tagged with its own sourcePath. Unlike loadRules — which
 * returns ONE agent's load graph — this is the UNION, so `lint` can catch a
 * literal required in one file and forbidden in another even when the two files
 * are read by different agents (a repo that tells Claude one thing in CLAUDE.md
 * and Cursor the opposite in .cursorrules is handing two agents conflicting
 * instructions on the same code). Rules are deliberately NOT text-deduped:
 * keeping each file's own copy is exactly what lets a cross-file contradiction
 * surface. Project-level only — globals are a per-machine concern, not a defect
 * in the repo's own rule set.
 */
export function loadAllRuleFiles(cwd: string): Rule[] {
  const pi = projectInstructionsSetting(cwd);
  // One representative tool per distinct convention; their union covers every
  // format. claude-code → CLAUDE.md + AGENTS.md + .agents/rules + @imports;
  // copilot-cli → .github/copilot-instructions.md; cursor → .cursor/rules and
  // .cursorrules; antigravity → GEMINI.md.
  const tools = ["claude-code", "copilot-cli", "cursor", "antigravity"];
  const seen = new Set<string>();
  const out: Rule[] = [];
  const take = (path: string, scopeGlob?: string) => {
    const key = resolve(path);
    if (seen.has(key)) return;
    seen.add(key);
    let parsed = parseClaudeMd(path, "project");
    if (scopeGlob) parsed = parsed.map((r) => (r.paths && r.paths.length > 0 ? r : { ...r, paths: [scopeGlob] }));
    out.push(...parsed);
  };
  for (const tool of tools) {
    for (const path of findProjectRuleFiles(cwd, pi, tool)) take(path);
    for (const { path, scopeGlob } of scopedRuleFilesBelow(cwd, pi, tool)) take(path, scopeGlob);
  }
  return out;
}

/**
 * Identical rule text in more than one file (e.g. a project with both AGENTS.md
 * and CLAUDE.md carrying the same rules) is ONE rule, not several — counting it
 * twice inflates the report and shows the same verdict twice. Dedupe by
 * (scope, normalised title+text, path-scope), keep the first occurrence, and
 * record every other file it appeared in on `alsoSources` so the report still
 * names them all.
 */
function dedupeRuleText(rules: Rule[]): Rule[] {
  const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const out: Rule[] = [];
  const byKey = new Map<string, Rule>();
  for (const r of rules) {
    const scope = (r.paths ?? []).slice().sort().join(",");
    const key = `${r.source}\u0000${norm(r.title)}\u0000${norm(r.text)}\u0000${scope}`;
    const first = byKey.get(key);
    if (!first) {
      byKey.set(key, r);
      out.push(r);
    } else if (r.sourcePath && r.sourcePath !== first.sourcePath && !(first.alsoSources ?? []).some((s) => s.sourcePath === r.sourcePath)) {
      (first.alsoSources ??= []).push({ sourcePath: r.sourcePath, sourceLine: r.sourceLine });
    }
  }
  return out;
}

/** One row of the load graph: a rules file and whether the agent loads it. */
export interface LoadGraphEntry {
  /** Absolute path on disk. */
  path: string;
  scope: "global" | "project";
  status: RuleSourceStatus;
  format: string;
  /** Why a shadowed file is ignored; undefined for loaded files. */
  note?: string;
  /** The status is not certain (depends on Claude Code version / config). See RuleSource.uncertain. */
  uncertain?: boolean;
  /**
   * How many rules the file parses to. For a loaded file this is what the
   * checker uses; for a shadowed file it is how many rules are being IGNORED,
   * which is the number worth showing ("AGENTS.md — 5 rules not applied").
   */
  ruleCount: number;
}

/**
 * The load graph: every candidate rules file the discovery walk sees, in the
 * same order and with the same dedup as `loadRules`, tagged loaded or shadowed
 * and counted. This is what `audit` prints so "why isn't my rule firing?" has
 * an honest, file-level answer — built on the SAME `ruleSourcesAtLevel` the
 * checker's own discovery uses, so the graph can never claim a file was loaded
 * that the checker skipped.
 *
 * Memory rules are deliberately NOT listed here: this graph is about files on
 * disk a user can point at, and memory is summarised separately by the caller.
 */
export function describeRuleSources(cwd: string): LoadGraphEntry[] {
  const entries: LoadGraphEntry[] = [];
  const seen = new Set<string>();
  const add = (src: RuleSource, scope: "global" | "project") => {
    const key = resolve(src.path);
    if (seen.has(key)) return;
    seen.add(key);
    let ruleCount = 0;
    try {
      ruleCount = parseClaudeMd(src.path, scope).length;
    } catch {
      /* unreadable: reported with count 0 rather than dropped */
    }
    entries.push({ path: src.path, scope, status: src.status, format: src.format, note: src.note, uncertain: src.uncertain, ruleCount });
  };
  const pi = projectInstructionsSetting(cwd);

  // Globals first, so a file reachable both ways keeps its "global" label —
  // mirrors loadRules' dedup order exactly.
  // An imported file is promoted to a loaded global source, same as loadRules
  // reads it — so `audit` lists it and never claims 100% checkable while an
  // imported rulebook is silently dropped (issue #52).
  const addGlobalWithImports = (path: string, format: string) => {
    add({ path, status: "loaded", format }, "global");
    for (const target of resolveImports(path)) add({ path: target, status: "loaded", format: "imported (@import)" }, "global");
  };
  for (const base of claudeHomes()) {
    if (existsSync(join(base, "CLAUDE.md"))) addGlobalWithImports(join(base, "CLAUDE.md"), "Claude (global CLAUDE.md)");
    for (const file of markdownFilesIn(join(base, "rules"))) addGlobalWithImports(file, "Claude (global rules)");
  }

  for (const dir of projectLevels(cwd)) {
    for (const src of ruleSourcesAtLevel(dir, pi)) add(src, "project");
  }

  // Subfolder rules files below cwd: loaded on demand when the session works in
  // their subtree. Tagged so the graph says WHY they are conditional, matching
  // the subtree scope `loadRules` applies.
  for (const dir of descendantLevels(cwd)) {
    const rel = relative(cwd, dir).replace(/\\/g, "/");
    for (const src of ruleSourcesAtLevel(dir, pi)) {
      if (src.status !== "loaded") {
        add(src, "project");
        continue;
      }
      add(
        { ...src, note: `subfolder rules — loaded when the agent works in ${rel}/` },
        "project"
      );
    }
  }

  // Claude Code memory, as its own load-graph row. loadRules already CHECKS
  // memory rules; listing them here closes the reporting gap where the graph
  // undercounted what the checker uses (found 2026-10-03). Office homes are
  // excluded inside the memory loader.
  const mem = memoryGraphEntry(cwd);
  if (mem && !seen.has(resolve(mem.path))) {
    seen.add(resolve(mem.path));
    entries.push({ path: mem.path, scope: "project", status: "loaded", format: "Claude memory", ruleCount: mem.ruleCount });
  }

  return entries;
}
