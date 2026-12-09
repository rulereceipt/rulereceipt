import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { join } from "node:path";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { loadRules } from "../src/rules.js";

// Same mocking approach as tests/transcriptParser.test.ts, and the same
// underlying fix: loadRules' global-CLAUDE.md lookup had the identical
// ".claude vs .claude-office" gap as findLatestSessionFile did, since both
// hardcoded a single home-dir name. Fixed by reusing
// findClaudeHomeDirNames() in both places.
const homeState = vi.hoisted(() => ({ current: "" }));
vi.mock("node:os", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:os")>();
  homeState.current = actual.homedir();
  return { ...actual, homedir: () => homeState.current };
});

describe("loadRules reads ~/.claude by default and extra homes only when configured", () => {
  let tempHome: string;
  let projectDir: string;
  const realHome = homeState.current;
  let prevExtra: string | undefined;

  beforeEach(() => {
    tempHome = mkdtempSync(join(tmpdir(), "rulereceipt-loadrules-home-"));
    projectDir = mkdtempSync(join(tmpdir(), "rulereceipt-loadrules-project-"));
    homeState.current = tempHome;
    prevExtra = process.env.RULERECEIPT_CLAUDE_HOMES;
    delete process.env.RULERECEIPT_CLAUDE_HOMES;
  });

  afterEach(() => {
    rmSync(tempHome, { recursive: true, force: true });
    rmSync(projectDir, { recursive: true, force: true });
    homeState.current = realHome;
    if (prevExtra === undefined) delete process.env.RULERECEIPT_CLAUDE_HOMES;
    else process.env.RULERECEIPT_CLAUDE_HOMES = prevExtra;
  });

  // marker-text based rather than asserting an exact title, since exact
  // title derivation from markdown headings/bullets is claudeMdParser's own
  // concern (tested separately in claudeMdParser.test.ts) — this only needs
  // to prove WHICH directories loadRules actually reads from.
  function writeGlobalClaudeMd(homeDirName: string, marker: string) {
    const dir = join(tempHome, homeDirName);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "CLAUDE.md"), `## Rule\n- ${marker}\n`);
  }

  function hasMarker(rules: ReturnType<typeof loadRules>, marker: string, source: "global" | "project") {
    return rules.some((r) => r.source === source && (r.title.includes(marker) || r.text.includes(marker)));
  }

  it("returns nothing when no global CLAUDE.md exists anywhere and no project rules either", () => {
    expect(loadRules(projectDir)).toEqual([]);
  });

  it("finds a global CLAUDE.md under the standard ~/.claude location", () => {
    writeGlobalClaudeMd(".claude", "standard-marker");
    expect(hasMarker(loadRules(projectDir), "standard-marker", "global")).toBe(true);
  });

  // Discovery is opt-in now: a non-standard home (a per-user .claude-personal,
  // an employer .claude-office, a hosted variant) is NOT read unless the user
  // names it. The old behaviour globbed every ~/.claude* dir, which baked one
  // machine's folder names into the tool and read homes the user never meant it
  // to — including an employer's.
  it("does NOT read a non-standard home by default", () => {
    writeGlobalClaudeMd(".claude-work", "work-marker");
    expect(hasMarker(loadRules(projectDir), "work-marker", "global")).toBe(false);
  });

  it("reads an extra home ONLY when RULERECEIPT_CLAUDE_HOMES names it", () => {
    writeGlobalClaudeMd(".claude-work", "work-marker");
    process.env.RULERECEIPT_CLAUDE_HOMES = ".claude-work";
    expect(hasMarker(loadRules(projectDir), "work-marker", "global")).toBe(true);
  });

  it("collects global rules from ~/.claude AND a configured extra home", () => {
    writeGlobalClaudeMd(".claude", "standard-marker");
    writeGlobalClaudeMd(".claude-work", "work-marker");
    process.env.RULERECEIPT_CLAUDE_HOMES = ".claude-work";
    const rules = loadRules(projectDir);
    expect(hasMarker(rules, "standard-marker", "global")).toBe(true);
    expect(hasMarker(rules, "work-marker", "global")).toBe(true);
  });

  // Regression for issue #52 (henrymoustache, 2026-10-20): an @import inside the
  // GLOBAL ~/.claude/CLAUDE.md was silently dropped — the imported file's rules
  // were never loaded or checked, while the same import from a PROJECT CLAUDE.md
  // resolved correctly. His exact repro: global CLAUDE.md with `@~/global-extra.md`.
  it("follows an @import (~/ absolute) from the global ~/.claude/CLAUDE.md — issue #52", () => {
    mkdirSync(join(tempHome, ".claude"), { recursive: true });
    writeFileSync(join(tempHome, ".claude", "CLAUDE.md"), "- Never modify `LICENSE`.\n\n@~/global-extra.md\n");
    writeFileSync(join(tempHome, "global-extra.md"), "- Never modify `app.py`.\n");
    const rules = loadRules(projectDir);
    expect(hasMarker(rules, "LICENSE", "global")).toBe(true);
    expect(hasMarker(rules, "app.py", "global")).toBe(true);
  });

  it("follows a relative @import from the global ~/.claude/CLAUDE.md, resolved against ~/.claude", () => {
    mkdirSync(join(tempHome, ".claude", "shared"), { recursive: true });
    writeFileSync(join(tempHome, ".claude", "CLAUDE.md"), "- inline-global-marker\n\n@shared/extra.md\n");
    writeFileSync(join(tempHome, ".claude", "shared", "extra.md"), "- imported-relative-marker\n");
    const rules = loadRules(projectDir);
    expect(hasMarker(rules, "inline-global-marker", "global")).toBe(true);
    expect(hasMarker(rules, "imported-relative-marker", "global")).toBe(true);
  });

  // Regression for issue #52 "smaller thing 1" (henrymoustache): when the home
  // directory is reached through a path that differs only by a symlink (macOS
  // gives HOME as /var/... while cwd resolves to /private/var/...), the
  // `dir === home` guards in projectLevels/enclosingGitRoot compared raw strings
  // and never matched, so the home directory got walked as an ordinary project
  // ancestor — and its global CLAUDE.md was read a SECOND time as a project rule.
  // Fix: compare real paths. Here the home is reachable as a symlink; a global
  // rule must appear exactly once, not twice.
  it("does not double-count a global rule when home is reached via a symlinked path — issue #52", () => {
    const realParent = realpathSync(mkdtempSync(join(tmpdir(), "rulereceipt-realpath-")));
    const realHome = join(realParent, "home");
    mkdirSync(realHome);
    const symHome = join(realParent, "homelink");
    symlinkSync(realHome, symHome);
    homeState.current = symHome; // homedir() returns the symlinked path
    try {
      mkdirSync(join(realHome, ".git")); // home is itself a git repo
      mkdirSync(join(realHome, ".claude"), { recursive: true });
      writeFileSync(join(realHome, ".claude", "CLAUDE.md"), "## Rule\n- realpath-dup-marker\n");
      const proj = join(realHome, "proj"); // cwd under home, no .git of its own
      mkdirSync(proj);
      const rules = loadRules(proj); // cwd is the REAL path, home is the symlink path
      const count = rules.filter((r) => r.text.includes("realpath-dup-marker") || r.title.includes("realpath-dup-marker")).length;
      expect(count).toBe(1);
    } finally {
      rmSync(realParent, { recursive: true, force: true });
    }
  });

  it("still finds project-level CLAUDE.md alongside the standard global home", () => {
    writeGlobalClaudeMd(".claude", "standard-marker");
    writeFileSync(join(projectDir, "CLAUDE.md"), "## Rule\n- project-marker\n");
    const rules = loadRules(projectDir);
    expect(hasMarker(rules, "standard-marker", "global")).toBe(true);
    expect(hasMarker(rules, "project-marker", "project")).toBe(true);
  });

  // Real gap: rules were only read from the exact directory the command
  // ran in. Claude Code applies a rules file to everything beneath it, so
  // in a monorepo the root CLAUDE.md governs packages/api — running the
  // check there silently reported on a subset of the rules that applied.
  describe("nested / monorepo rules files", () => {
    it("reads a rules file from a parent directory, not just the cwd", () => {
      writeFileSync(join(projectDir, "CLAUDE.md"), "## Rule\n- root-marker\n");
      writeFileSync(join(projectDir, ".git"), "");
      const pkg = join(projectDir, "packages", "api");
      mkdirSync(pkg, { recursive: true });
      const rules = loadRules(pkg);
      expect(hasMarker(rules, "root-marker", "project")).toBe(true);
    });

    it("combines rules from every level, not just the nearest one", () => {
      writeFileSync(join(projectDir, "CLAUDE.md"), "## Rule\n- root-marker\n");
      writeFileSync(join(projectDir, ".git"), "");
      const pkg = join(projectDir, "packages", "api");
      mkdirSync(pkg, { recursive: true });
      writeFileSync(join(pkg, "CLAUDE.md"), "## Rule\n- package-marker\n");
      const rules = loadRules(pkg);
      expect(hasMarker(rules, "root-marker", "project")).toBe(true);
      expect(hasMarker(rules, "package-marker", "project")).toBe(true);
    });

    it("picks up AGENTS.md at a parent level too, not only CLAUDE.md", () => {
      writeFileSync(join(projectDir, "AGENTS.md"), "## Rule\n- agents-root-marker\n");
      writeFileSync(join(projectDir, ".git"), "");
      const pkg = join(projectDir, "packages", "web");
      mkdirSync(pkg, { recursive: true });
      expect(hasMarker(loadRules(pkg), "agents-root-marker", "project")).toBe(true);
    });

    // the guard: stopping at the repo root means an unrelated rules file
    // in a parent workspace is never pulled into this project
    it("stops at the repository root and does not climb into unrelated parents", () => {
      const outside = join(projectDir, "outside-marker-holder");
      mkdirSync(outside, { recursive: true });
      writeFileSync(join(projectDir, "CLAUDE.md"), "## Rule\n- outside-marker\n");
      const repo = join(projectDir, "the-repo");
      mkdirSync(repo, { recursive: true });
      writeFileSync(join(repo, ".git"), "");
      writeFileSync(join(repo, "CLAUDE.md"), "## Rule\n- repo-marker\n");
      const rules = loadRules(repo);
      expect(hasMarker(rules, "repo-marker", "project")).toBe(true);
      expect(hasMarker(rules, "outside-marker", "project")).toBe(false);
    });
  });
});

/**
 * Claude Code loads more than a bare CLAUDE.md, and every location it
 * loads is a place a real rule can live.
 *
 * Found 2026-09-02 by comparing the tool against the documented load
 * order: a project with four rules files produced "1 rules checked · all
 * passed". Three files were invisible, and nothing said so — the worst
 * shape of failure this tool can have, because a clean report on rules it
 * never read is more misleading than no report at all.
 *
 * Per the docs, Claude Code reads (broadest to most specific):
 *   ~/.claude/CLAUDE.md, ~/.claude/rules/*.md,
 *   ./CLAUDE.md, ./.claude/CLAUDE.md, ./.claude/rules/*.md,
 *   ./CLAUDE.local.md, and the same set at each level up the tree.
 *
 * Managed enterprise policy paths are deliberately NOT covered: they are
 * machine-wide, org-deployed, and cannot be tested here without inventing
 * a location. That gap is stated rather than silently left.
 */
describe("reads every rules-file location Claude Code actually loads", () => {
  let dir: string;
  const realHome = homeState.current;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "rulereceipt-locations-"));
    writeFileSync(join(dir, ".git"), ""); // stop the upward walk here
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    homeState.current = realHome;
  });

  const has = (rules: ReturnType<typeof loadRules>, marker: string) =>
    rules.some((r) => r.title.includes(marker) || r.text.includes(marker));

  it("reads .claude/CLAUDE.md — the documented in-project location", () => {
    mkdirSync(join(dir, ".claude"), { recursive: true });
    writeFileSync(join(dir, ".claude", "CLAUDE.md"), "## Rule\n- dotclaude-marker\n");
    expect(has(loadRules(dir), "dotclaude-marker")).toBe(true);
  });

  it("reads CLAUDE.local.md — personal overrides for one repo", () => {
    writeFileSync(join(dir, "CLAUDE.local.md"), "## Rule\n- local-marker\n");
    expect(has(loadRules(dir), "local-marker")).toBe(true);
  });

  it("reads .claude/rules/*.md — team rules split into files", () => {
    mkdirSync(join(dir, ".claude", "rules"), { recursive: true });
    writeFileSync(join(dir, ".claude", "rules", "testing.md"), "## Rule\n- teamrules-marker\n");
    writeFileSync(join(dir, ".claude", "rules", "style.md"), "## Rule\n- stylerules-marker\n");
    const rules = loadRules(dir);
    expect(has(rules, "teamrules-marker")).toBe(true);
    expect(has(rules, "stylerules-marker")).toBe(true);
  });

  it("reads ~/.claude/rules/*.md — personal rules across all projects", () => {
    const home = mkdtempSync(join(tmpdir(), "rulereceipt-locations-home-"));
    homeState.current = home;
    try {
      mkdirSync(join(home, ".claude", "rules"), { recursive: true });
      writeFileSync(join(home, ".claude", "rules", "habits.md"), "## Rule\n- globalrules-marker\n");
      expect(has(loadRules(dir), "globalrules-marker")).toBe(true);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  // The whole point: all of them together, none silently dropped.
  it("reads ALL of them in one project, not just the first it finds", () => {
    writeFileSync(join(dir, "CLAUDE.md"), "## Rule\n- root-marker\n");
    mkdirSync(join(dir, ".claude", "rules"), { recursive: true });
    writeFileSync(join(dir, ".claude", "CLAUDE.md"), "## Rule\n- dotclaude-marker\n");
    writeFileSync(join(dir, ".claude", "rules", "a.md"), "## Rule\n- teamrules-marker\n");
    writeFileSync(join(dir, "CLAUDE.local.md"), "## Rule\n- local-marker\n");
    const rules = loadRules(dir);
    for (const m of ["root-marker", "dotclaude-marker", "teamrules-marker", "local-marker"]) {
      expect(has(rules, m), `missing ${m}`).toBe(true);
    }
  });

  it("ignores non-markdown files sitting in a rules directory", () => {
    mkdirSync(join(dir, ".claude", "rules"), { recursive: true });
    writeFileSync(join(dir, ".claude", "rules", "notes.txt"), "## Rule\n- txt-marker\n");
    expect(has(loadRules(dir), "txt-marker")).toBe(false);
  });
});

/**
 * The home directory's own rules are GLOBAL, and loadRules already reads
 * them as such. The upward project walk must not collect them a second
 * time.
 *
 * Real bug found 2026-09-08 while running the published package against a
 * real project: a machine with exactly one rules file (~/.claude/CLAUDE.md,
 * 14 rules) reported "28 rules checked", every rule listed twice — once
 * (global), once (project). The walk pushes a level's files BEFORE testing
 * `dir === home`, so the home level is always collected before the loop
 * stops there. rules.ts' own comment says the walk stops "so an unrelated
 * rules file further up the filesystem — in a parent workspace, or the home
 * directory — is never pulled into an unrelated project", which is the
 * behaviour these tests pin down.
 *
 * Doubling matters beyond tidiness: the totals on the report and the
 * "N followed · N not followed" summary are counts of these rules, so every
 * figure the tool published about that session was 2x overstated.
 */
describe("loadRules does not report a home-directory rules file twice", () => {
  let tempHome: string;
  const realHome = homeState.current;

  beforeEach(() => {
    tempHome = mkdtempSync(join(tmpdir(), "rulereceipt-dup-home-"));
    homeState.current = tempHome;
  });
  afterEach(() => {
    rmSync(tempHome, { recursive: true, force: true });
    homeState.current = realHome;
  });

  function countMarker(rules: ReturnType<typeof loadRules>, marker: string) {
    return rules.filter((r) => r.title.includes(marker) || r.text.includes(marker)).length;
  }

  it("counts ~/.claude/CLAUDE.md once when the project sits under the home dir", () => {
    mkdirSync(join(tempHome, ".claude"), { recursive: true });
    writeFileSync(join(tempHome, ".claude", "CLAUDE.md"), "## Rule\n- dup-marker\n");
    const project = join(tempHome, "Desktop", "work");
    mkdirSync(project, { recursive: true });

    const rules = loadRules(project);
    expect(countMarker(rules, "dup-marker")).toBe(1);
  });

  it("attributes that single copy to global, not project", () => {
    mkdirSync(join(tempHome, ".claude"), { recursive: true });
    writeFileSync(join(tempHome, ".claude", "CLAUDE.md"), "## Rule\n- source-marker\n");
    const project = join(tempHome, "Desktop", "work");
    mkdirSync(project, { recursive: true });

    const found = loadRules(project).filter(
      (r) => r.title.includes("source-marker") || r.text.includes("source-marker")
    );
    expect(found).toHaveLength(1);
    expect(found[0].source).toBe("global");
  });

  it("a parent-folder rules file still applies when cwd is inside a git repo", () => {
    // Up-walk within a repo: a CLAUDE.md in a parent folder between cwd and the
    // repo root still applies. (The scope boundary is the git root.)
    mkdirSync(join(tempHome, ".claude"), { recursive: true });
    writeFileSync(join(tempHome, ".claude", "CLAUDE.md"), "## Rule\n- global-marker\n");
    const repo = join(tempHome, "Desktop", "myrepo");
    const project = join(repo, "service");
    mkdirSync(project, { recursive: true });
    mkdirSync(join(repo, ".git"), { recursive: true });
    writeFileSync(join(repo, "CLAUDE.md"), "## Rule\n- parent-marker\n");

    const rules = loadRules(project);
    expect(countMarker(rules, "parent-marker")).toBe(1);
    expect(countMarker(rules, "global-marker")).toBe(1);
  });

  it("does NOT climb into a non-git parent folder — scope stops at cwd when there is no repo", () => {
    // Behavior change 2026-11-16 (Shilpa): running from a folder that is not a
    // git repo scopes the scan to cwd, so a rules file in a shared parent dir
    // (a workspace holding several projects) is not pulled in. This is the
    // up-walk half of "never scan sibling projects". Globals still apply.
    mkdirSync(join(tempHome, ".claude"), { recursive: true });
    writeFileSync(join(tempHome, ".claude", "CLAUDE.md"), "## Rule\n- global-marker\n");
    const mid = join(tempHome, "Desktop");
    const project = join(mid, "work"); // neither `work` nor `Desktop` is a git repo
    mkdirSync(project, { recursive: true });
    writeFileSync(join(mid, "CLAUDE.md"), "## Rule\n- parent-marker\n");

    const rules = loadRules(project);
    expect(countMarker(rules, "parent-marker")).toBe(0);
    expect(countMarker(rules, "global-marker")).toBe(1);
  });
});

describe("loadRules mirrors Claude Code's CLAUDE.md-shadows-AGENTS.md precedence", () => {
  let tempHome: string;
  let projectDir: string;
  const realHome = homeState.current;
  beforeEach(() => {
    tempHome = mkdtempSync(join(tmpdir(), "rr-shadow-home-"));
    projectDir = mkdtempSync(join(tmpdir(), "rr-shadow-proj-"));
    homeState.current = tempHome;
    mkdirSync(join(projectDir, ".git")); // stop the upward walk here
  });
  afterEach(() => {
    rmSync(tempHome, { recursive: true, force: true });
    rmSync(projectDir, { recursive: true, force: true });
    homeState.current = realHome;
  });

  it("does NOT load a shadowed AGENTS.md when a CLAUDE.md sits beside it", () => {
    writeFileSync(join(projectDir, "CLAUDE.md"), "## Rule\n- claude-marker\n");
    writeFileSync(join(projectDir, "AGENTS.md"), "## Rule\n- agents-marker\n");
    const text = loadRules(projectDir).map((r) => `${r.title} ${r.text}`).join(" | ");
    expect(text).toContain("claude-marker");
    expect(text).not.toContain("agents-marker");
  });

  it("DOES load AGENTS.md when there is no CLAUDE.md at that level", () => {
    writeFileSync(join(projectDir, "AGENTS.md"), "## Rule\n- agents-marker\n");
    const text = loadRules(projectDir).map((r) => `${r.title} ${r.text}`).join(" | ");
    expect(text).toContain("agents-marker");
  });
});
