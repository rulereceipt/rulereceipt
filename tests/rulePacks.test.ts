import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseClaudeMd } from "../src/parsers/readClaudeMd.js";
import { classifyRule } from "../src/checks/classify.js";
import { runHealth } from "../src/health.js";

/**
 * The public rule-pack library (packs/*.md). Each pack ships as a ready-to-use
 * rules file, so each must clear the same bar we tell users to aim for: it
 * parses to real rules, carries no contradiction, and is mostly made of rules a
 * session can actually be CHECKED against (not vague advice). This is "tested
 * with check" enforced in CI — a pack that drifts into un-checkable prose fails
 * here before it ships.
 */

const PACKS_DIR = join(__dirname, "..", "packs");
const CHECKABLE = new Set([
  "deterministic", "codeContent", "fileLifecycle", "gitBranchPolicy",
  "claimEvidence", "ifEditThenTest", "attribution", "approvalGate", "emojiOutput",
]);

function measure(filePath: string) {
  const rules = parseClaudeMd(filePath, "project");
  let checkable = 0, notRule = 0;
  for (const r of rules) {
    const k = classifyRule(r).kind ?? "unknown";
    if (k === "notARule") notRule++;
    else if (CHECKABLE.has(k)) checkable++;
  }
  const ruleLike = rules.length - notRule;
  const contradictions = runHealth(rules, { cwd: PACKS_DIR }).findings.filter((f) => f.kind === "contradiction").length;
  return { rules: rules.length, ruleLike, checkable, contradictions };
}

function frontmatter(raw: string): Record<string, string> {
  const m = raw.match(/^---\n([\s\S]*?)\n---/);
  const out: Record<string, string> = {};
  if (!m) return out;
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^(\w+):\s*(.+)$/);
    if (kv) out[kv[1]] = kv[2].trim();
  }
  return out;
}

const packFiles = readdirSync(PACKS_DIR).filter((f) => f.endsWith(".md") && f !== "README.md");

describe("rule-pack library", () => {
  it("ships the seven advertised packs", () => {
    const slugs = packFiles.map((f) => f.replace(/\.md$/, "")).sort();
    expect(slugs).toEqual(["fastapi", "git-hygiene", "nextjs", "python", "react", "security", "testing"]);
  });

  for (const f of packFiles) {
    describe(f, () => {
      const fm = frontmatter(readFileSync(join(PACKS_DIR, f), "utf8"));
      const m = measure(join(PACKS_DIR, f));

      it("has name / slug / description frontmatter", () => {
        expect(fm.name?.length).toBeGreaterThan(0);
        expect(fm.slug).toBe(f.replace(/\.md$/, ""));
        expect(fm.description?.length).toBeGreaterThan(0);
      });
      it("parses to at least 8 rules", () => expect(m.rules).toBeGreaterThanOrEqual(8));
      it("contains no contradictions", () => expect(m.contradictions).toBe(0));
      it("has at least 3 mechanically checkable rules", () => expect(m.checkable).toBeGreaterThanOrEqual(3));
    });
  }

  it("the library averages over half its rule-like lines mechanically checkable", () => {
    let checkable = 0, ruleLike = 0;
    for (const f of packFiles) {
      const m = measure(join(PACKS_DIR, f));
      checkable += m.checkable;
      ruleLike += m.ruleLike;
    }
    expect(checkable / ruleLike).toBeGreaterThanOrEqual(0.5);
  });

  // Rule 7 — the assertions above must be ABLE to fail. A deliberately bad pack
  // (self-contradictory + all vague advice) must trip the contradiction and
  // checkability checks, proving they are not decoration.
  it("the quality gate actually catches a bad pack", () => {
    const dir = mkdtempSync(join(tmpdir(), "rr-badpack-"));
    try {
      const bad = join(dir, "bad.md");
      writeFileSync(
        bad,
        "# Bad pack\n\n- Always push to the `release` branch.\n- Never push to the `release` branch.\n- Write clean, maintainable code.\n- Be thoughtful and careful.\n",
      );
      const m = measure(bad);
      expect(m.contradictions).toBeGreaterThanOrEqual(1); // the contradiction check CAN fire
      expect(m.checkable).toBeLessThan(3); // the checkability floor CAN fail
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
