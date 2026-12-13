// Generate the rule-pack library site pages from ../packs/*.md.
// One index page + one page per pack, sharing the site chrome. Run:
//   node build-packs.mjs            (from landing/)
// Idempotent: regenerates landing/packs/*.html from the pack source of truth.
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKS_SRC = join(HERE, "..", "packs");
const OUT_DIR = join(HERE, "packs");
const REPO = "https://github.com/rulereceipt/rulereceipt/blob/main/packs";

const FONTS = `<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,400;6..72,500;6..72,600&display=swap" />`;

const FAVICON = `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%23FAFAF7'/%3E%3Cpath d='M9 8h14v17l-3-2-3 2-3-2-3 2-2-2z' fill='none' stroke='%2317191C' stroke-width='1.6'/%3E%3Cpath d='M12 14h8M12 18h6' stroke='%2317805F' stroke-width='1.6' stroke-linecap='round'/%3E%3C/svg%3E" />`;

const STYLE = readFileSync(join(HERE, "guides", "did-my-ai-agent-run-the-tests.html"), "utf8").match(/<style>[\s\S]*?<\/style>/)[0];

// Reuse the exact PostHog + analytics head from an existing page so pack pages
// are tracked identically; fall back to just analytics.js if not found.
function analyticsHead() {
  try {
    const ref = readFileSync(join(HERE, "guides", "did-my-ai-agent-run-the-tests.html"), "utf8");
    const m = ref.match(/<script>[\s\S]*?<\/script>\s*<script src="\/analytics\.js"[^>]*><\/script>/);
    if (m) return m[0];
  } catch { /* fall through */ }
  return `<script src="/analytics.js" defer></script>`;
}
const ANALYTICS = analyticsHead();

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Inline markdown: `code` spans only (rules are plain text otherwise).
const inline = (s) => esc(s).replace(/`([^`]+)`/g, (_, c) => `<code>${c}</code>`);

function parsePack(file) {
  const raw = readFileSync(join(PACKS_SRC, file), "utf8");
  const fm = {};
  const mf = raw.match(/^---\n([\s\S]*?)\n---/);
  if (mf) for (const line of mf[1].split("\n")) {
    const kv = line.match(/^(\w+):\s*(.+)$/);
    if (kv) fm[kv[1]] = kv[2].trim();
  }
  const body = raw.replace(/^---\n[\s\S]*?\n---\n?/, "");
  const rules = body.split("\n").filter((l) => l.trim().startsWith("- ")).map((l) => l.trim().slice(2).trim());
  return { slug: fm.slug || file.replace(/\.md$/, ""), name: fm.name || file, description: fm.description || "", rules, file };
}

function head(title, description, canonical) {
  return `<!doctype html>
<html lang="en">
<head>
${ANALYTICS}
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
<link rel="canonical" href="${canonical}" />
${FAVICON}
<meta property="og:type" content="website" />
<meta property="og:url" content="${canonical}" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:image" content="https://rulereceipt.dev/og-image.png" />
${FONTS}
${STYLE}
</head>`;
}

const FOOTER = `  <footer class="page">
    <div class="wrap">
      <a href="/">RuleReceipt</a> &nbsp;&middot;&nbsp; <a href="/packs/">Rule packs</a> &nbsp;&middot;&nbsp; <a href="/why">Why</a> &nbsp;&middot;&nbsp; <a href="/accuracy">Accuracy</a>
    </div>
  </footer>
</body>
</html>`;

function packPage(p, others) {
  const rulesHtml = p.rules.map((r) => `        <li>${inline(r)}</li>`).join("\n");
  const related = others.filter((o) => o.slug !== p.slug).slice(0, 4)
    .map((o) => `      <a href="/packs/${o.slug}">${esc(o.name)} rules &rarr;</a>`).join("\n");
  return `${head(`${p.name} rules — RuleReceipt rule pack`, p.description, `https://rulereceipt.dev/packs/${p.slug}`)}
<body>
  <div class="wrap">
    <header class="page">
      <a class="back" href="/packs/">&larr; Rule packs</a>
      <div class="eyebrow">rule pack</div>
      <h1>${esc(p.name)} rules</h1>
      <p class="deck">${esc(p.description)}</p>
    </header>

    <section>
      <h2>Use this pack</h2>
      <p class="sec-sub">Drop it in, then check that your agent actually followed it.</p>
      <ol class="steps">
        <li>Copy these rules into your project&rsquo;s <code>CLAUDE.md</code> or <code>AGENTS.md</code> (or append them to what you have).</li>
        <li>Work with your agent as usual.</li>
        <li>Run <code>npx rulereceipt@latest</code> to see which rules it followed, broke (with the quoted line), or left unclear.</li>
      </ol>
      <pre class="term"><span class="d">$</span> curl -sL ${REPO}/${p.slug}.md <span class="d">&gt;&gt;</span> CLAUDE.md
<span class="d">$</span> npx rulereceipt@latest audit   <span class="d"># how much of it is checkable</span>
<span class="d">$</span> npx rulereceipt@latest          <span class="d"># after a session: what was followed</span></pre>
      <p class="cap">Every rule below is written as a concrete action, so a session can be checked against it &mdash; not vague advice. <a href="${REPO}/${p.slug}.md">View the raw file &rarr;</a></p>
    </section>

    <section>
      <h2>The rules (${p.rules.length})</h2>
      <p class="sec-sub">Free and source-available. Edit to fit your project.</p>
      <ol class="steps">
${rulesHtml}
      </ol>
    </section>

    <p class="footnote">RuleReceipt is a free, source-available CLI that checks whether your AI coding agent followed your rules. It reports after the session, locally &mdash; it does not enforce. Run <code>npx rulereceipt@latest</code>.</p>

    <div class="eyebrow">more packs</div>
    <div class="related">
${related}
    </div>
  </div>
${FOOTER}`;
}

function indexPage(packs) {
  const cards = packs.map((p) => `      <div class="card">
        <h3><a href="/packs/${p.slug}">${esc(p.name)} rules</a></h3>
        <p>${esc(p.description)}</p>
        <p class="cap">${p.rules.length} rules &middot; <a href="/packs/${p.slug}">Open &rarr;</a></p>
      </div>`).join("\n");
  return `${head("Rule packs — RuleReceipt", "Free, source-available rule packs for Next.js, React, Python, FastAPI, security, testing and git hygiene — written as concrete rules a tool can check from an AI coding session.", "https://rulereceipt.dev/packs/")}
<body>
  <div class="wrap">
    <header class="page">
      <a class="back" href="/">&larr; RuleReceipt</a>
      <div class="eyebrow">rule packs</div>
      <h1>Rule packs you can actually check</h1>
      <p class="deck">Starter <code>CLAUDE.md</code> / <code>AGENTS.md</code> rules for common stacks &mdash; written as concrete actions, so RuleReceipt can tell you whether your agent followed them. Free and source-available.</p>
    </header>

    <section>
${cards}
    </section>

    <p class="footnote">Copy a pack into your repo, then run <code>npx rulereceipt@latest</code> to see what your agent followed. Most rules files are mostly un-checkable prose &mdash; these are written the other way on purpose.</p>
  </div>
${FOOTER}`;
}

const packs = readdirSync(PACKS_SRC).filter((f) => f.endsWith(".md") && f !== "README.md").map(parsePack)
  .sort((a, b) => a.name.localeCompare(b.name));

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, "index.html"), indexPage(packs));
for (const p of packs) writeFileSync(join(OUT_DIR, `${p.slug}.html`), packPage(p, packs));
console.log(`Generated ${packs.length + 1} pages: packs/index.html + ${packs.map((p) => p.slug + ".html").join(", ")}`);
