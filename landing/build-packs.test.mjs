import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKS_SRC = join(HERE, "..", "packs");
const OUT = join(HERE, "packs");

/**
 * The pack site pages are generated from ../packs/*.md. This guards that the
 * generator stays in sync: every pack source has a page, the index lists them
 * all, and the shared chrome (the CSP-allowlisted analytics script, canonical)
 * is present — so a new pack can never ship a rules file with no page, or a
 * page whose inline script the site CSP would block.
 */
describe("rule-pack site generator", () => {
  // Regenerate so the test reflects the current pack sources, not a stale build.
  execFileSync("node", [join(HERE, "build-packs.mjs")], { stdio: "ignore" });

  const slugs = readdirSync(PACKS_SRC).filter((f) => f.endsWith(".md") && f !== "README.md").map((f) => f.replace(/\.md$/, ""));

  it("emits an index that links every pack", () => {
    const idx = readFileSync(join(OUT, "index.html"), "utf8");
    for (const s of slugs) expect(idx).toContain(`/packs/${s}`);
    expect(idx).toContain("<title>Rule packs");
  });

  for (const slug of slugs) {
    it(`generates ${slug}.html with chrome, canonical and rules`, () => {
      const html = readFileSync(join(OUT, `${slug}.html`), "utf8");
      expect(html).toContain(`https://rulereceipt.dev/packs/${slug}`); // canonical
      expect(html).toContain("/analytics.js"); // shared analytics chrome
      expect(html).toContain("npx rulereceipt@latest"); // the call to action
      expect((html.match(/<li>/g) ?? []).length).toBeGreaterThanOrEqual(8); // rules rendered
      expect(html.trimEnd().endsWith("</html>")).toBe(true);
    });
  }
});
