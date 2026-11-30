import { readFileSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { homedir } from "node:os";
import type { Rule } from "./types.js";
import { loadRules } from "./rules.js";
import { ADAPTERS } from "./adapters/index.js";

/**
 * `rulereceipt loadcheck` — per agent, what it ACTUALLY loads from your rules
 * files, what that costs on every turn, and whether a real session confirmed it.
 *
 * Three questions people have but the rest of the tool only answers obliquely:
 *   1. loaded?        — of the rules files on disk, which ones does THIS agent
 *                       read (Codex reads AGENTS.md, not CLAUDE.md; Cursor reads
 *                       .cursor/rules; …), reusing loadRules' per-agent discovery.
 *   2. tokens/turn    — the always-on rules text is injected on every single turn,
 *                       so it is a fixed tax on the context window. We estimate it.
 *   3. Codex 32 KiB   — Codex truncates each AGENTS.md at project_doc_max_bytes
 *                       (32 KiB by default). Rules past that byte are read by our
 *                       parser but NEVER by Codex — a silent "rule not loaded".
 *
 * Honesty rule (Shilpa): where we cannot CONFIRM loading from a real session we
 * say "unverified", never "loaded" and never "not loaded". "verified" means a
 * session for that agent was found AND a verbatim fragment of the rules file
 * appeared in it; "unverified" only means nothing confirmed it, not that it
 * failed. Nothing here is a verdict and nothing is blocked.
 */

/** Codex's default project_doc_max_bytes — one AGENTS.md is truncated past this. */
export const CODEX_LIMIT_BYTES = 32 * 1024;

/** Rough token estimate: ~4 characters per token. Labelled "≈" everywhere it is shown. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export type VerifiedStatus =
  | "verified" // a session for this agent showed the rules in context
  | "unverified-session" // a session exists but did not confirm the rules
  | "unverified-nosession" // no session for this agent was found
  | "no-rules"; // this agent loads nothing here

/** One rules file an agent loads, with its on-disk size and raw text. */
export interface LoadFile {
  path: string;
  scope: "global" | "project";
  bytes: number;
  text: string;
  /** Path-scoped (subfolder) rule — loaded only when the session touches its subtree, so NOT a per-turn cost. */
  conditional: boolean;
}

export interface CodexTruncation {
  path: string;
  bytes: number;
  limitBytes: number;
  droppedBytes: number;
  droppedTokens: number;
}

export interface AgentLoad {
  tool: string;
  displayName: string;
  files: {
    path: string;
    scope: "global" | "project";
    bytes: number;
    tokens: number;
    conditional: boolean;
  }[];
  /** Total bytes of the always-on (non-conditional) loaded files. */
  alwaysOnBytes: number;
  /** Estimated tokens the always-on rules add to every turn. */
  tokensPerTurn: number;
  /** How many loaded files are path-scoped (loaded only when their subtree is touched). */
  conditionalFiles: number;
  verified: VerifiedStatus;
  /** Set for Codex when a loaded AGENTS.md exceeds the 32 KiB limit; null otherwise. */
  codex: CodexTruncation | null;
  /** When the agent loads nothing but the project HAS rules — the honest "they don't reach this agent" note. */
  readsNothingNote?: string;
}

/**
 * Distinctive verbatim fragments of a rules file, to look for in a session's raw
 * text. Content lines only (headings/bullets stripped), long enough to be unique,
 * normalised the same way the haystack is. A hit means the agent was literally
 * shown that rule in that session.
 */
function ruleFragments(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^[#>\-*\s`]+/, "").replace(/`+/g, "").replace(/\s+/g, " ").trim();
    if (line.length >= 24 && line.includes(" ")) out.push(line.slice(0, 80));
  }
  return out.sort((a, b) => b.length - a.length).slice(0, 6);
}

function sessionShowsRules(sessionText: string, files: LoadFile[]): boolean {
  const hay = sessionText.replace(/\s+/g, " ");
  for (const f of files) {
    for (const frag of ruleFragments(f.text)) {
      if (hay.includes(frag)) return true;
    }
  }
  return false;
}

/**
 * Pure core (no filesystem) so it is fully unit-testable: given one agent's
 * loaded files and whether/what its latest session was, produce the per-agent
 * load facts. `projectHasRules` is whether ANY agent loads something here — it
 * only drives the "reads nothing" note for an agent that loads zero files.
 */
export function buildAgentLoad(
  tool: string,
  displayName: string,
  files: LoadFile[],
  session: { found: boolean; text?: string },
  projectHasRules: boolean
): AgentLoad {
  const alwaysOn = files.filter((f) => !f.conditional);
  const alwaysOnBytes = alwaysOn.reduce((n, f) => n + f.bytes, 0);
  const tokensPerTurn = alwaysOn.reduce((n, f) => n + estimateTokens(f.text), 0);

  // Codex truncates EACH AGENTS.md at the limit. Report the first (usually only)
  // loaded file that overflows — its tail of rules never reaches Codex.
  let codex: CodexTruncation | null = null;
  if (tool === "codex") {
    for (const f of files) {
      if (f.bytes > CODEX_LIMIT_BYTES) {
        const droppedBytes = f.bytes - CODEX_LIMIT_BYTES;
        // Dropped text is the tail past the byte cap; estimate its tokens from the
        // byte overflow (≈ chars for the ASCII-heavy rules files this concerns).
        codex = {
          path: f.path,
          bytes: f.bytes,
          limitBytes: CODEX_LIMIT_BYTES,
          droppedBytes,
          droppedTokens: estimateTokens("x".repeat(droppedBytes)),
        };
        break;
      }
    }
  }

  let verified: VerifiedStatus;
  if (files.length === 0) verified = "no-rules";
  else if (session.text && sessionShowsRules(session.text, files)) verified = "verified";
  else if (session.found) verified = "unverified-session";
  else verified = "unverified-nosession";

  const readsNothingNote =
    files.length === 0 && projectHasRules
      ? `this project has rules, but none of them are in a file ${displayName} reads — so your ${displayName} sessions run with none of your rules in context`
      : undefined;

  return {
    tool,
    displayName,
    files: files.map((f) => ({ path: f.path, scope: f.scope, bytes: f.bytes, tokens: estimateTokens(f.text), conditional: f.conditional })),
    alwaysOnBytes,
    tokensPerTurn,
    conditionalFiles: files.filter((f) => f.conditional).length,
    verified,
    codex,
    readsNothingNote,
  };
}

export interface LoadCheckReport {
  projectName: string;
  agents: AgentLoad[];
  /**
   * Agents that load NONE of your rules here while the project HAS rules — the
   * headline "your rules never reach this agent" group. Collapsed into one
   * warning line rather than repeating the note per agent.
   */
  blindAgents: string[];
  /** Agents collapsed into a neutral footer: load nothing AND no session AND the project has no rules at all. */
  hiddenAgents: string[];
}

const DISPLAY_NAMES: Record<string, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  "copilot-cli": "Copilot CLI",
  cursor: "Cursor",
  antigravity: "Antigravity (Gemini)",
  opencode: "OpenCode",
  cline: "Cline",
  devin: "Devin",
};

/** Build one agent's LoadFile[] from loadRules' output, reading each file once. */
function loadFilesFor(cwd: string, tool: string): LoadFile[] {
  const rules = loadRules(cwd, tool);
  // Group rules by the resolved file path they came from. A file is "conditional"
  // only when EVERY rule it contributes is path-scoped (a subfolder file); a
  // top-level file with any always-on rule is always-on.
  const byPath = new Map<string, { path: string; scope: "global" | "project"; anyAlwaysOn: boolean }>();
  const note = (path: string | undefined, rule: Rule) => {
    if (!path) return;
    const key = resolve(path);
    const alwaysOn = !rule.paths || rule.paths.length === 0;
    const cur = byPath.get(key);
    if (cur) cur.anyAlwaysOn = cur.anyAlwaysOn || alwaysOn;
    else byPath.set(key, { path, scope: rule.source, anyAlwaysOn: alwaysOn });
  };
  for (const r of rules) {
    note(r.sourcePath, r);
    for (const also of r.alsoSources ?? []) note(also.sourcePath, r);
  }

  const out: LoadFile[] = [];
  for (const { path, scope, anyAlwaysOn } of byPath.values()) {
    let text: string;
    let bytes: number;
    try {
      text = readFileSync(path, "utf-8");
      bytes = statSync(path).size;
    } catch {
      continue; // a rule whose file we cannot read is dropped rather than guessed
    }
    out.push({ path, scope, bytes, text, conditional: !anyAlwaysOn });
  }
  return out;
}

/** Raw text of the newest session for a tool, when it is a plain readable file. */
function newestSessionText(cwd: string, tool: string): { found: boolean; text?: string } {
  const adapter = ADAPTERS.find((a) => a.tool === tool);
  if (!adapter) return { found: false };
  let files: string[];
  try {
    files = adapter.listSessions(cwd);
  } catch {
    return { found: false };
  }
  if (files.length === 0) return { found: false };
  const file = files[0];
  // SQLite-backed sessions (OpenCode/Devin) are `<db>#id` handles, not raw files —
  // a session exists but we cannot scan its text, so: found, no text -> unverified.
  if (file.includes("#")) return { found: true };
  try {
    const bytes = statSync(file).size;
    if (bytes > 64 * 1024 * 1024) return { found: true }; // too big to scan; stays unverified
    return { found: true, text: readFileSync(file, "utf-8") };
  } catch {
    return { found: true };
  }
}

/** Full per-agent load check for a project. Read-only; no verdict, no exit code. */
export function analyzeLoad(cwd: string): LoadCheckReport {
  const perAgent = new Map<string, LoadFile[]>();
  for (const adapter of ADAPTERS) perAgent.set(adapter.tool, loadFilesFor(cwd, adapter.tool));
  const projectHasRules = [...perAgent.values()].some((fs) => fs.length > 0);

  const agents: AgentLoad[] = [];
  const blindAgents: string[] = [];
  const hiddenAgents: string[] = [];
  for (const adapter of ADAPTERS) {
    const tool = adapter.tool;
    const files = perAgent.get(tool) ?? [];
    const session = newestSessionText(cwd, tool);
    const a = buildAgentLoad(tool, DISPLAY_NAMES[tool] ?? tool, files, session, projectHasRules);
    if (files.length === 0 && !session.found) {
      // Loads nothing and no session to show. When the project DOES have rules,
      // this is the headline finding ("your rules never reach this agent"), kept
      // as a warning group; otherwise it is just an absent tool, collapsed quietly.
      (projectHasRules ? blindAgents : hiddenAgents).push(a.displayName);
      continue;
    }
    agents.push(a);
  }

  return { projectName: basename(cwd), agents, blindAgents, hiddenAgents };
}

function fmtKiB(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KiB`;
}
function fmtTokens(n: number): string {
  return `≈${n.toLocaleString("en-US")}`;
}
function tilde(path: string): string {
  const home = homedir();
  return path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

const VERIFIED_LINE: Record<VerifiedStatus, string> = {
  verified: "✓ verified — a recent session for this agent had these rules in context",
  "unverified-session": "? unverified — a session was found but its log didn't show these rules (it may be too thin to tell)",
  "unverified-nosession": "? unverified — no session for this agent yet, so loading isn't confirmed (not that it failed)",
  "no-rules": "",
};

export function renderLoadCheck(r: LoadCheckReport): string {
  const out: string[] = [];
  out.push(`RuleReceipt · load check · ${r.projectName}`);
  out.push("What each agent actually loads from your rules files, and what it costs every turn.");
  out.push("");

  if (r.agents.length === 0) {
    out.push("No rules files found for any supported agent in this project.");
    out.push("Add a CLAUDE.md or AGENTS.md, then run this again.");
    return out.join("\n");
  }

  for (const a of r.agents) {
    out.push(a.displayName);
    if (a.files.length === 0) {
      out.push(`  loads 0 files`);
      if (a.readsNothingNote) out.push(`  ✗ ${a.readsNothingNote}`);
    } else {
      const n = a.files.length;
      const cond = a.conditionalFiles > 0 ? ` (+${a.conditionalFiles} subfolder file${a.conditionalFiles === 1 ? "" : "s"}, loaded only when touched)` : "";
      out.push(`  loads ${n - a.conditionalFiles} always-on file${n - a.conditionalFiles === 1 ? "" : "s"}${cond} · ${fmtKiB(a.alwaysOnBytes)} · ${fmtTokens(a.tokensPerTurn)} tokens/turn`);
      for (const f of a.files) {
        const tag = f.conditional ? " [subfolder]" : f.scope === "global" ? " (global)" : "";
        out.push(`    ${tilde(f.path)}  ${fmtKiB(f.bytes)}  ${fmtTokens(f.tokens)} tokens${tag}`);
      }
    }
    if (a.codex) {
      out.push(
        `  ⚠ ${basename(a.codex.path)} is ${fmtKiB(a.codex.bytes)} — Codex reads only the first ${fmtKiB(a.codex.limitBytes)} (project_doc_max_bytes);`
      );
      out.push(
        `    ${fmtKiB(a.codex.droppedBytes)} (${fmtTokens(a.codex.droppedTokens)} tokens) of rules at the END of the file never load for Codex.`
      );
    }
    const vline = VERIFIED_LINE[a.verified];
    if (vline) out.push(`  ${vline}`);
    out.push("");
  }

  if (r.blindAgents.length > 0) {
    out.push(
      `⚠ ${r.blindAgents.length} agent${r.blindAgents.length === 1 ? "" : "s"} read NONE of your rules here: ${r.blindAgents.join(", ")}.`
    );
    out.push("  Your rules live in a file they don't read (e.g. CLAUDE.md, which Codex/Cursor/Copilot ignore — they read AGENTS.md).");
    out.push("  Their sessions run with your rules absent from context. Add an AGENTS.md (or symlink/@import it) to cover them.");
    out.push("");
  }
  if (r.hiddenAgents.length > 0) {
    out.push(`Not shown (load nothing here, no session): ${r.hiddenAgents.join(", ")}.`);
  }
  out.push("");
  out.push("tokens/turn is an estimate (≈4 characters per token) of the always-on rules text injected on every turn.");
  out.push('"verified" needs a real session that shows your rules in context; "unverified" just means nothing confirmed it — never that a rule failed to load.');
  return out.join("\n").trimEnd();
}
