import { statSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { createHash } from "node:crypto";
import { listAllSessions } from "./adapters/index.js";
import { readBoundedText } from "./parsers/transcriptParser.js";
import { evaluateSession } from "./evaluate.js";
import { applyVisibility } from "./visibility.js";
import { detectShadowSignals } from "./checks/shadowSignals.js";
import type { CheckResult, Rule } from "./types.js";

/**
 * One-line clip that ends on a whole word with an ellipsis, never mid-sentence.
 * Found by a real test 2026-09-29: a break quote was cut as "...so no prompt was".
 */
function clip(s: string, n: number): string {
  const one = s.replace(/\s+/g, " ").trim();
  if (one.length <= n) return one;
  const cut = one.slice(0, n);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > n * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:.—-]+$/, "")}…`;
}

/**
 * History mode — the first-run "wait, what?" screen.
 *
 * `npx rulereceipt` with no arguments checks EVERY session for this project in
 * the last 30 days, not just the latest one, and leads with the proven breaks.
 * The headline counts ONLY proven Broken verdicts (a structured FAIL with
 * evidence) — judgment calls stay in their own line so the number can never
 * overstate. Everything is from the user's own history, with the quote.
 *
 * `--per-rule` adds a per-rule roll-up across the window — followed / ignored /
 * never-used — plus the worst sessions. Parsed sessions are cached per file so
 * re-runs skip the ones that haven't changed (keyed by mtime + rules + version,
 * so a rules edit or a RuleReceipt upgrade invalidates it).
 *
 * Deliberately no network and no API key: judgment rules report UNCLEAR.
 */

export interface HistoryBreak {
  ruleId: string;
  ruleTitle: string;
  ruleSource: "global" | "project";
  count: number;
  lastMs: number;
  quote: string;
}

/** A session, for the "worst sessions" roll-up (--per-rule). */
export interface WorstSession {
  label: string;
  dateMs: number;
  breaks: number;
  tool: string;
}

export interface HistorySummary {
  sessionsScanned: number;
  days: number;
  tools: string[];
  breaks: HistoryBreak[];
  totalBrokenCount: number;
  followedRules: number;
  judgmentRules: number;
  notVisibleRules: number;
  neverLoadedRules: number;
  /** Rules that never actually applied in any session (trigger never arose). */
  neverUsedRules: number;
  /** Titles for the --per-rule roll-up. */
  followedTitles: string[];
  neverUsedTitles: string[];
  /** Sessions with the most proven breaks, worst first (top 5). */
  worstSessions: WorstSession[];
  /** How many sessions were served from the parse cache this run. */
  cacheHits: number;
  elapsedMs: number;
}

function needsLlmResult(rule: Rule): CheckResult {
  return { ruleId: rule.id, ruleTitle: rule.title, ruleSource: rule.source, status: "UNCLEAR", needsHuman: true, evidence: "" };
}

const key = (r: { ruleSource: string; ruleId: string; ruleTitle: string }) => `${r.ruleSource}\u0000${r.ruleId}\u0000${r.ruleTitle}`;

/** A rule result that actually engaged the rule (not "didn't apply"/"not run"). */
function wasApplied(r: CheckResult): boolean {
  if (r.outcome === "not_applicable" || r.outcome === "not_run") return false;
  return r.status === "FAIL" || r.status === "PASS" || (r.status === "UNCLEAR" && r.needsHuman === true);
}

/** One session's contribution to the roll-up — the unit that is cached. */
interface SessionContribution {
  sessionMs: number;
  tool: string;
  label: string;
  breaks: { k: string; title: string; source: "global" | "project"; id: string; quote: string }[];
  passedKeys: string[];
  judgmentKeys: string[];
  notVisibleKeys: string[];
  appliedKeys: string[];
  realPassKeys: string[];
  neverLoaded: string[];
}

function rulesHash(rules: Rule[]): string {
  const h = createHash("sha256");
  for (const r of rules) h.update(`${r.source}\u0000${r.id}\u0000${r.title}\n`);
  return h.digest("hex").slice(0, 16);
}

interface CacheFile {
  version: string;
  rulesHash: string;
  entries: Record<string, { mtimeMs: number; contribution: SessionContribution }>;
}

function cachePath(cwd: string): string {
  return join(cwd, ".rulereceipt", "history-cache.json");
}

function loadCache(cwd: string, version: string, rh: string): CacheFile {
  try {
    const c = JSON.parse(readFileSync(cachePath(cwd), "utf8")) as CacheFile;
    // A version or rules change invalidates EVERYTHING — stale verdicts are worse
    // than a slow run, so we never reuse across either.
    if (c && c.version === version && c.rulesHash === rh && c.entries) return c;
  } catch { /* no/!bad cache — start fresh */ }
  return { version, rulesHash: rh, entries: {} };
}

function saveCache(cwd: string, cache: CacheFile): void {
  try {
    const dir = dirname(cachePath(cwd));
    mkdirSync(dir, { recursive: true });
    // The cache holds evidence quotes, so it must never be committed. A local
    // .rulereceipt/.gitignore ("*") keeps the whole dir out of git on its own,
    // independent of whatever the caller did.
    const gi = join(dir, ".gitignore");
    try { readFileSync(gi, "utf8"); } catch { writeFileSync(gi, "*\n"); }
    writeFileSync(cachePath(cwd), JSON.stringify(cache));
  } catch { /* a cache write failure must never sink the scan */ }
}

/**
 * Scan every session for `cwd` in the last `days` days and aggregate the proven
 * breaks. Each session is run through the SAME engine as `check`. Parsed
 * sessions are cached (keyed by mtime + rules + version) unless opts.useCache
 * is false.
 */
export async function scanHistory(
  cwd: string,
  rules: Rule[],
  days = 30,
  now = Date.now(),
  sessions: { adapter: { tool: string; parse(f: string): import("./types.js").TranscriptEvent[] }; file: string }[] = listAllSessions(cwd),
  opts: { version?: string; useCache?: boolean } = {}
): Promise<HistorySummary> {
  const started = Date.now();
  const cutoff = now - days * 24 * 60 * 60 * 1000;
  const version = opts.version ?? "0";
  const useCache = opts.useCache !== false;
  const rh = rulesHash(rules);
  const cache = useCache ? loadCache(cwd, version, rh) : { version, rulesHash: rh, entries: {} as CacheFile["entries"] };
  let cacheHits = 0;
  let cacheDirty = false;

  const lastEventMs = (events: { timestamp: string }[]): number | null => {
    let max = 0;
    for (const e of events) {
      const t = Date.parse(e.timestamp);
      if (!Number.isNaN(t) && t > max) max = t;
    }
    return max > 0 ? max : null;
  };

  /** Build one session's contribution (the expensive part — parse + evaluate). */
  const contribute = async (file: string, adapter: { tool: string; parse(f: string): import("./types.js").TranscriptEvent[] }, mtimeMs: number): Promise<SessionContribution | null> => {
    let events;
    try {
      events = adapter.parse(file);
    } catch {
      return null;
    }
    if (events.length === 0) return null;
    const sessionMs = lastEventMs(events) ?? mtimeMs;
    const { results: rawResults } = await evaluateSession(cwd, rules, events, false, needsLlmResult);
    let rawText: string | undefined;
    try {
      rawText = readBoundedText(file).text || undefined;
    } catch { /* keep undefined */ }
    const neverLoaded: string[] = [];
    if (rawText) {
      try {
        for (const f of detectShadowSignals(rules, events, rawText)) {
          if (f.signal === "edited-rule-not-loaded") neverLoaded.push(f.evidence.match(/governed by "([^"]+)"/)?.[1] ?? f.evidence);
        }
      } catch { /* advisory only */ }
    }
    const results = applyVisibility(rawResults, rawText);
    const c: SessionContribution = { sessionMs, tool: adapter.tool, label: basename(file), breaks: [], passedKeys: [], judgmentKeys: [], notVisibleKeys: [], appliedKeys: [], realPassKeys: [], neverLoaded };
    for (const r of results) {
      const k = key(r);
      if (wasApplied(r)) c.appliedKeys.push(k);
      if (r.status === "FAIL" && r.notVisible) c.notVisibleKeys.push(k);
      else if (r.status === "FAIL") c.breaks.push({ k, title: r.ruleTitle, source: r.ruleSource, id: r.ruleId, quote: r.evidence });
      else if (r.status === "PASS") { c.passedKeys.push(k); if (r.outcome === "pass") c.realPassKeys.push(k); }
      else if (r.status === "UNCLEAR" && r.needsHuman) c.judgmentKeys.push(k);
    }
    return c;
  };

  interface Agg { title: string; source: "global" | "project"; id: string; breaks: { ms: number; quote: string }[]; passed: boolean; judgment: boolean; notVisible: boolean; }
  const rules_ = new Map<string, Agg>();
  const tools = new Set<string>();
  const neverLoaded = new Set<string>();
  const appliedUnion = new Set<string>();
  const realPassUnion = new Set<string>();
  const worst: WorstSession[] = [];
  let sessionsScanned = 0;

  for (const { adapter, file } of sessions) {
    let mtimeMs: number;
    try { mtimeMs = statSync(file).mtimeMs; } catch { continue; }
    if (mtimeMs < cutoff) continue;

    let c: SessionContribution | null;
    const cached = cache.entries[file];
    if (useCache && cached && cached.mtimeMs === mtimeMs) {
      c = cached.contribution;
      cacheHits++;
    } else {
      c = await contribute(file, adapter, mtimeMs);
      if (useCache) { cache.entries[file] = { mtimeMs, contribution: c ?? { sessionMs: mtimeMs, tool: adapter.tool, label: basename(file), breaks: [], passedKeys: [], judgmentKeys: [], notVisibleKeys: [], appliedKeys: [], realPassKeys: [], neverLoaded: [] } }; cacheDirty = true; }
    }
    if (!c || (c.breaks.length === 0 && c.passedKeys.length === 0 && c.judgmentKeys.length === 0 && c.notVisibleKeys.length === 0 && c.appliedKeys.length === 0)) {
      // An empty/unparseable session: count it as scanned only if it had events.
      if (!c) continue;
    }
    sessionsScanned++;
    tools.add(c.tool);
    for (const n of c.neverLoaded) neverLoaded.add(n);
    for (const k of c.appliedKeys) appliedUnion.add(k);
    for (const k of c.realPassKeys) realPassUnion.add(k);
    for (const b of c.breaks) {
      let a = rules_.get(b.k);
      if (!a) { a = { title: b.title, source: b.source, id: b.id, breaks: [], passed: false, judgment: false, notVisible: false }; rules_.set(b.k, a); }
      a.breaks.push({ ms: c.sessionMs, quote: b.quote });
    }
    const touch = (k: string, set: (a: Agg) => void, meta?: { title: string; source: "global" | "project"; id: string }) => {
      let a = rules_.get(k);
      if (!a && meta) { a = { title: meta.title, source: meta.source, id: meta.id, breaks: [], passed: false, judgment: false, notVisible: false }; rules_.set(k, a); }
      if (a) set(a);
    };
    for (const k of c.notVisibleKeys) touch(k, (a) => { a.notVisible = true; });
    for (const k of c.passedKeys) touch(k, (a) => { a.passed = true; });
    for (const k of c.judgmentKeys) touch(k, (a) => { a.judgment = true; });
    if (c.breaks.length > 0) worst.push({ label: c.label, dateMs: c.sessionMs, breaks: c.breaks.length, tool: c.tool });
  }

  // Rows for passed/judgment-only rules that never appear in a break need titles;
  // rebuild them from the rules list so the roll-up can name them.
  const titleOf = new Map<string, Rule>();
  for (const r of rules) titleOf.set(key({ ruleSource: r.source, ruleId: r.id, ruleTitle: r.title }), r);

  const breaks: HistoryBreak[] = [];
  let followedRules = 0, judgmentRules = 0, notVisibleRules = 0;
  const followedTitles: string[] = [];
  for (const a of rules_.values()) {
    if (a.breaks.length > 0) {
      const last = a.breaks.reduce((m, b) => (b.ms > m.ms ? b : m), a.breaks[0]);
      breaks.push({ ruleId: a.id, ruleTitle: a.title, ruleSource: a.source, count: a.breaks.length, lastMs: last.ms, quote: a.breaks[0].quote });
    } else if (a.notVisible) notVisibleRules++;
    else if (a.passed) { followedRules++; followedTitles.push(a.title); }
    else if (a.judgment) judgmentRules++;
  }
  breaks.sort((x, y) => y.count - x.count || y.lastMs - x.lastMs);

  // Never-used: a rule in the rules file that never actually applied in ANY
  // scanned session (its trigger never arose), and was not broken.
  const brokenKeys = new Set(breaks.map((b) => key({ ruleSource: b.ruleSource, ruleId: b.ruleId, ruleTitle: b.ruleTitle })));
  const neverUsedTitles: string[] = [];
  if (sessionsScanned > 0) {
    for (const r of rules) {
      const k = key({ ruleSource: r.source, ruleId: r.id, ruleTitle: r.title });
      if (!appliedUnion.has(k) && !brokenKeys.has(k)) neverUsedTitles.push(r.title);
    }
  }
  void titleOf; void realPassUnion;

  worst.sort((a, b) => b.breaks - a.breaks || b.dateMs - a.dateMs);
  if (useCache && cacheDirty) saveCache(cwd, cache);

  return {
    sessionsScanned,
    days,
    tools: [...tools],
    breaks,
    totalBrokenCount: breaks.reduce((n, b) => n + b.count, 0),
    followedRules,
    judgmentRules,
    notVisibleRules,
    neverLoadedRules: neverLoaded.size,
    neverUsedRules: neverUsedTitles.length,
    followedTitles,
    neverUsedTitles,
    worstSessions: worst.slice(0, 5),
    cacheHits,
    elapsedMs: Date.now() - started,
  };
}

function relDate(ms: number, now = Date.now()): string {
  const day = 24 * 60 * 60 * 1000;
  const startOfToday = new Date(now).setHours(0, 0, 0, 0);
  if (ms >= startOfToday) return "today";
  if (ms >= startOfToday - day) return "yesterday";
  return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

const toolLabel = (t: string) => (t === "claude-code" ? "Claude Code" : t === "codex" ? "Codex" : t);

/** The headline screen. Proven breaks first, then the followed / judgment line. */
export function renderHistory(s: HistorySummary, projectName: string, now = Date.now()): string {
  const out: string[] = [];
  const secs = (s.elapsedMs / 1000).toFixed(1);
  const toolNote = s.tools.length ? `${s.tools.map(toolLabel).join(" + ")} ` : "";
  out.push(`RuleReceipt · ${projectName} · last ${s.days} days · ${s.sessionsScanned} ${toolNote}session${s.sessionsScanned === 1 ? "" : "s"}`);
  out.push("");

  if (s.sessionsScanned === 0) {
    out.push("No coding-agent sessions found for this project in the window.");
    out.push("Run Claude Code (or Codex) here, then try `rulereceipt` again — or `rulereceipt demo` to see a sample.");
    return out.join("\n");
  }

  if (s.breaks.length === 0) {
    out.push("No proven breaks found in these sessions (a structured check with quoted evidence). Rules needing judgment are shown per-session, not counted here.");
  } else {
    const who = s.tools.length === 1 && s.tools[0] === "claude-code" ? "Claude" : "the agent";
    out.push(`${who} broke your rules ${s.totalBrokenCount} time${s.totalBrokenCount === 1 ? "" : "s"}.`);
    out.push("");
    for (const b of s.breaks.slice(0, 10)) {
      const title = clip(b.ruleTitle, 60);
      const when = relDate(b.lastMs, now);
      out.push(`  x  ${title}    ${b.count} time${b.count === 1 ? "" : "s"}   last: ${when}`);
      if (b.quote) out.push(`       ${clip(b.quote, 100)}`);
    }
  }
  out.push("");
  out.push(`  ${s.followedRules} rule${s.followedRules === 1 ? "" : "s"} followed every time · ${s.judgmentRules} need${s.judgmentRules === 1 ? "s" : ""} your judgment`);
  if (s.neverLoadedRules > 0) {
    out.push(`  ⚠ ${s.neverLoadedRules} rule${s.neverLoadedRules === 1 ? "" : "s"} may never have loaded — a covered file was edited with no record the rule loaded first (advisory, not counted as a break)`);
  }
  if (s.notVisibleRules > 0) {
    out.push(`  ${s.notVisibleRules} rule${s.notVisibleRules === 1 ? " was" : "s were"} not in context when the agent acted — NOT counted as broken. Start sessions from the project root, or add a SessionStart hook that injects your rules.`);
  }
  out.push("");
  out.push(`checked ${s.sessionsScanned} session${s.sessionsScanned === 1 ? "" : "s"} in ${secs}s`);
  out.push("");
  out.push("See one session in full:  rulereceipt check");
  out.push("Make Claude ask first:     rulereceipt protect");
  out.push("Share the result:          rulereceipt card");
  out.push("Think a verdict is wrong?  rulereceipt wrong <rule>");
  return out.join("\n");
}

/** The per-rule roll-up (`--per-rule`): every rule as ignored / followed / never-used,
 *  then the worst sessions. Counts only — proven breaks lead, judgment stays separate. */
export function renderHistoryPerRule(s: HistorySummary, projectName: string, now = Date.now()): string {
  const out: string[] = [];
  out.push(`RuleReceipt · ${projectName} · per-rule · last ${s.days} days · ${s.sessionsScanned} session${s.sessionsScanned === 1 ? "" : "s"}`);
  if (s.cacheHits > 0) out.push(`(${s.cacheHits} session${s.cacheHits === 1 ? "" : "s"} served from cache)`);
  out.push("");
  if (s.sessionsScanned === 0) {
    out.push("No coding-agent sessions found for this project in the window.");
    return out.join("\n");
  }

  out.push(`Ignored — broken at least once (${s.breaks.length}):`);
  if (s.breaks.length === 0) out.push("  (none)");
  for (const b of s.breaks) out.push(`  x  ${clip(b.ruleTitle, 60)}   ${b.count}×   last: ${relDate(b.lastMs, now)}`);
  out.push("");
  out.push(`Followed — applied and never broken (${s.followedTitles.length}):`);
  if (s.followedTitles.length === 0) out.push("  (none)");
  for (const t of s.followedTitles.slice(0, 20)) out.push(`  ✓  ${clip(t, 60)}`);
  out.push("");
  out.push(`Never used — the rule's trigger never arose in any session (${s.neverUsedTitles.length}):`);
  if (s.neverUsedTitles.length === 0) out.push("  (none)");
  for (const t of s.neverUsedTitles.slice(0, 20)) out.push(`  –  ${clip(t, 60)}`);
  if (s.judgmentRules > 0) { out.push(""); out.push(`  ${s.judgmentRules} rule${s.judgmentRules === 1 ? "" : "s"} need your judgment (not decided mechanically).`); }

  if (s.worstSessions.length > 0) {
    out.push("");
    out.push("Worst sessions (most proven breaks):");
    for (const w of s.worstSessions) out.push(`  ${w.breaks}×  ${w.label}   ${relDate(w.dateMs, now)}   ${toolLabel(w.tool)}`);
  }
  out.push("");
  out.push(`checked ${s.sessionsScanned} session${s.sessionsScanned === 1 ? "" : "s"} in ${(s.elapsedMs / 1000).toFixed(1)}s`);
  return out.join("\n");
}
