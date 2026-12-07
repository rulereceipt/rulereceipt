import type { TranscriptEvent, Rule } from "./types.js";

/**
 * Feature 18 — learn from corrections.
 *
 * When you correct the agent mid-session with a STANDING preference — "always
 * X", "never Y", "stop doing Z", "from now on …" — you are stating a rule you
 * wish existed. This reads the finished session and SUGGESTS rule text from
 * those corrections, so a preference you keep repeating can become a real rule
 * instead of a recurring fight.
 *
 * Deliberately conservative and honest:
 *   - STANDING preferences only. A one-off task instruction scoped with "for
 *     now" / "just this once" / "in this file" is NOT a rule, so it is skipped.
 *   - questions are skipped (a question is not an instruction).
 *   - only the user's own turns — never assistant text, never a tool result.
 *   - a correction already covered by an existing rule is dropped (don't suggest
 *     what you already have).
 *   - repeated corrections of the same gist collapse into one entry with a
 *     count — the number is the signal of how much it matters.
 *
 * It is advice, not a verdict: it NEVER edits a file, is never counted, and
 * never affects an exit code. The user decides what to adopt.
 */

export interface Correction {
  /** The user's sentence that expressed the standing correction (provenance). */
  quote: string;
  /** A cleaned, paste-ready instruction derived from it. */
  suggestion: string;
  /** How many times a correction of this gist appeared (repeated = stronger). */
  count: number;
  /** The agent tool action just before the correction, if any ("Write a.ts"). */
  after?: string;
}

// A STANDING preference — rarely a one-off. Each is a phrase that generalises
// beyond the current task.
const STANDING_SIGNALS: RegExp[] = [
  /\b(always|never)\b/i,
  /\bfrom now on\b/i,
  /\bgoing forward\b/i,
  /\bin (?:the )?future\b/i,
  /\b(?:every|each) time\b/i,
  /\b(?:stop|quit)\s+(?:doing|adding|using|writing|creating|putting|including)\b/i,
  /\bdon'?t ever\b/i,
  /\bnever again\b/i,
  /\byou keep\b/i,
  /\bplease (?:always|never|stop|don'?t)\b/i,
];

// Scoping that marks an instruction as a ONE-OFF, not a standing rule.
const NON_STANDING = /\b(?:for now|just this once|this time(?: only)?|in this file|only here|for this (?:one|task)|temporar)/i;

// Leading filler/connectives to strip when turning the sentence into an
// instruction (applied repeatedly, so "and please stop …" → "stop …").
const LEADING_FILLER =
  /^(?:and\s+|also\s+|but\s+|so\s+|then\s+|no,?\s+|actually,?\s+|please\s+|ok,?\s+|okay,?\s+|hey,?\s+|um,?\s+|can you\s+|could you\s+|i (?:told|asked) you (?:to\s+)?|i said (?:to\s+)?|i've told you (?:to\s+)?|you (?:keep|always|need to)\s+|why did you\s+)/i;

const STOPWORDS = new Set([
  "always", "never", "stop", "quit", "dont", "do", "not", "ever", "again", "please",
  "from", "now", "on", "going", "forward", "every", "each", "time", "the", "a", "an",
  "to", "you", "your", "it", "this", "that", "in", "of", "and", "or", "for", "with",
  "doing", "adding", "using", "writing", "creating", "putting", "including", "worry",
  "about", "keep", "should", "i", "me", "my", "we", "us", "is", "are", "be", "will",
  "when", "code", "here", "them", "then", "just", "any", "all", "into", "out",
  "also", "but", "so", "and",
]);

/** Split a user turn into sentences (on . ! ? and newlines), keeping each trimmed, non-empty piece. */
function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Turn a correction sentence into a cleaned instruction. */
function toSuggestion(sentence: string): string {
  let s = sentence.trim().replace(/[!.\s]+$/, "");
  // Strip leading filler repeatedly (e.g. "please" then "stop").
  for (;;) {
    const next = s.replace(LEADING_FILLER, "");
    if (next === s) break;
    s = next.trim();
  }
  if (!s) return sentence.trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Significant content words of an instruction (for dedupe + coverage). */
function contentWords(s: string): string[] {
  const words = (s.toLowerCase().match(/[a-z][a-z0-9_-]{2,}/g) ?? []).filter((w) => !STOPWORDS.has(w));
  return [...new Set(words)];
}

function signature(suggestion: string): string {
  return contentWords(suggestion).sort().join(" ");
}

/** True when some existing rule already expresses this suggestion. */
function coveredByExisting(suggestion: string, rules: Rule[]): boolean {
  const words = contentWords(suggestion);
  if (words.length === 0) return true; // nothing distinctive to add
  const need = words.length <= 3 ? words.length : Math.ceil(words.length * 0.6);
  for (const rule of rules) {
    const hay = `${rule.title} ${rule.text}`.toLowerCase();
    const present = words.filter((w) => hay.includes(w)).length;
    if (present >= need) return true;
  }
  return false;
}

function actionLabel(e: TranscriptEvent): string | undefined {
  if (e.kind !== "tool_use") return undefined;
  const input = e.input as { file_path?: unknown; command?: unknown } | null;
  const arg =
    typeof input?.file_path === "string" ? ` ${input.file_path}` :
    typeof input?.command === "string" ? ` ${String(input.command).slice(0, 40)}` : "";
  return `${e.toolName}${arg}`;
}

/**
 * Find the standing corrections in a session. Groups repeats by gist (content
 * words) and counts them. Does NOT dedupe against existing rules — that is
 * suggestRulesFromCorrections' job.
 */
export function detectCorrections(events: TranscriptEvent[]): Correction[] {
  const byGist = new Map<string, Correction>();
  let lastAction: string | undefined;

  for (const e of events) {
    if (e.kind === "tool_use") {
      lastAction = actionLabel(e) ?? lastAction;
      continue;
    }
    if (e.kind !== "text" || e.role !== "user") continue;

    // Evaluate each SENTENCE on its own, so a turn with several corrections (or a
    // standing one next to a one-off) is read correctly, not collapsed.
    for (const sentence of sentencesOf(e.text ?? "")) {
      if (sentence.endsWith("?")) continue; // a question is not an instruction
      if (NON_STANDING.test(sentence)) continue; // a one-off, not a standing rule
      if (!STANDING_SIGNALS.some((sig) => sig.test(sentence))) continue;
      const suggestion = toSuggestion(sentence);
      const gist = signature(suggestion);
      if (!gist) continue;
      const existing = byGist.get(gist);
      if (existing) {
        existing.count += 1;
      } else {
        byGist.set(gist, { quote: sentence, suggestion, count: 1, after: lastAction });
      }
    }
  }
  return [...byGist.values()];
}

/**
 * The corrections worth suggesting as NEW rules: standing corrections not
 * already covered by an existing rule.
 */
export function suggestRulesFromCorrections(events: TranscriptEvent[], existingRules: Rule[]): Correction[] {
  return detectCorrections(events).filter((c) => !coveredByExisting(c.suggestion, existingRules));
}

/** Render the suggestions for the terminal — paste-ready, with provenance. */
export function renderLearn(suggestions: Correction[]): string {
  const out: string[] = [];
  out.push("RuleReceipt · rules suggested from how you corrected the agent this session");
  out.push("");
  if (suggestions.length === 0) {
    out.push("No standing corrections found in this session — nothing to suggest.");
    out.push("(This looks for \"always …\", \"never …\", \"stop doing …\", \"from now on …\" that aren't already a rule.)");
    return out.join("\n");
  }
  out.push(`${suggestions.length} possible rule${suggestions.length === 1 ? "" : "s"} — review and add the ones you want. Nothing was written.`);
  out.push("");
  // Most-repeated first: the strongest signal reads at the top.
  for (const c of [...suggestions].sort((a, b) => b.count - a.count)) {
    out.push(`- ${c.suggestion}`);
    const repeated = c.count > 1 ? `  (you said this ${c.count}× this session)` : "";
    out.push(`    from: "${c.quote.slice(0, 120)}"${repeated}`);
    if (c.after) out.push(`    right after: ${c.after}`);
  }
  out.push("");
  out.push("Paste the lines you agree with into your CLAUDE.md (or AGENTS.md). These are guesses from your own words — edit them to taste; `rulereceipt audit` will score how checkable each one is.");
  return out.join("\n");
}
