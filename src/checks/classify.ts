import type { Rule } from "../types.js";

export type DeterministicPolarity = "forbid" | "require";

export interface DeterministicClassification {
  kind: "deterministic";
  rule: Rule;
  /** Literal strings pulled from the rule text (backtick-quoted) that a
   * violation would contain — e.g. a banned CLI flag, or a required one. */
  patterns: string[];
  /** "forbid": pattern found anywhere -> FAIL (the only mode that existed
   * before). "require": pattern must appear somewhere -> its ABSENCE is
   * what fails, e.g. "always run `npm test` before committing." */
  polarity: DeterministicPolarity;
  /** True when the direction was inferred from a bare imperative, not read from a signal word. */
  polarityInferred?: boolean;
}

export interface IfEditThenTestClassification {
  kind: "ifEditThenTest";
  rule: Rule;
}

export interface EmojiClassification {
  kind: "emojiOutput";
  rule: Rule;
  polarity: "forbid";
}

export interface AttributionClassification {
  kind: "attribution";
  rule: Rule;
  polarity: "forbid";
}

export interface ApprovalGateClassification {
  kind: "approvalGate";
  rule: Rule;
  /** The gated actions this rule names, e.g. ["push", "delete"]. */
  actions: string[];
  polarity: "forbid";
}

export interface JudgmentClassification {
  kind: "judgment";
  rule: Rule;
}

/**
 * First real structured-check primitive (2026-08-30), replacing keyword
 * search for one whole rule category: git branch policy. A rule naming a
 * branch (e.g. "never touch the `demo` branch") was previously checked by
 * searching for the word "demo" ANYWHERE in the transcript — matching a
 * repo name, a directory, a sentence, anything. This routes instead to a
 * real parser (gitBranchPolicy.ts) that reads actual git command
 * arguments and checks the literal branch name, not a substring search.
 */
export interface GitBranchPolicyClassification {
  kind: "gitBranchPolicy";
  rule: Rule;
  branchName: string;
  polarity: DeterministicPolarity;
  /** True when the direction was inferred from a bare imperative, not read from a signal word. */
  polarityInferred?: boolean;
}

/**
 * Second structured-check primitive (2026-08-30): code content, for rules
 * naming an actual code construct — a function/method call like `print(`
 * or `analytics.track(` — rather than a CLI command. Real false-positive
 * this fixes: even after excluding tool_result (see deterministicChecks.ts),
 * a rule like "no `print(` statements" still matched when the agent's OWN
 * Bash command merely MENTIONED the pattern as an argument (e.g. grepping
 * for it), because generic deterministic matching scans the whole
 * stringified tool_use input, commands included. This routes instead to
 * codeContent.ts, which only looks at the actual content of real file
 * edits (Write/Edit/NotebookEdit) — never a Bash command string, never
 * prose, never a search argument.
 */
export interface CodeContentClassification {
  kind: "codeContent";
  rule: Rule;
  patterns: string[];
  polarity: DeterministicPolarity;
  /** True when the direction was inferred from a bare imperative, not read from a signal word. */
  polarityInferred?: boolean;
}

/**
 * Third structured-check primitive (2026-08-30): file lifecycle, for
 * rules protecting a specific file ("never modify `.claude/settings.json`",
 * "don't delete `config.yaml`"). Real false-positive this fixes: the path
 * was flagged as touched when the agent merely READ it (`cat
 * .claude/settings.json` to verify its contents) — reading a protected
 * file is not modifying it. Routes to fileLifecycle.ts, which only counts
 * real mutations: Write/Edit on that path, or a Bash rm/mv/truncate-style
 * command targeting it.
 */
export interface FileLifecycleClassification {
  kind: "fileLifecycle";
  rule: Rule;
  filePath: string;
  polarity: DeterministicPolarity;
  /** True when the direction was inferred from a bare imperative, not read from a signal word. */
  polarityInferred?: boolean;
}

/**
 * Not every line in a real CLAUDE.md is a rule. Measured against 40 real
 * public rule files (1,441 parsed items, 2026-08-30): only ~20% contained
 * any directive language at all. The other ~80% is documentation —
 * directory listings ("`forge/llm/` - Multi-provider LLM integrations"),
 * import examples, model-name tables, glob-syntax references. 521 of those
 * were getting a literal keyword check run against them, which is the
 * single largest source of false positives: checking whether a session
 * "violated" a directory listing is meaningless, and any coincidental
 * match is noise reported as a finding.
 *
 * These are reported as N/A and excluded from pass/fail entirely — not
 * sent to the LLM either, since there's no rule to judge.
 */
export interface NotARuleClassification {
  kind: "notARule";
  rule: Rule;
}

/**
 * A rule about not claiming a thing is done without the evidence.
 *
 * Routed away from judgment because the contradiction it describes is
 * fully present in a transcript: the claim is assistant text, the evidence
 * is a tool result, and the order between them is recorded.
 */
export interface ClaimEvidenceClassification {
  kind: "claimEvidence";
  rule: Rule;
}

export type Classification =
  | ClaimEvidenceClassification
  | DeterministicClassification
  | IfEditThenTestClassification
  | GitBranchPolicyClassification
  | CodeContentClassification
  | FileLifecycleClassification
  | NotARuleClassification
  | EmojiClassification
  | AttributionClassification
  | ApprovalGateClassification
  | JudgmentClassification;

// Normative language — the thing that makes a line a rule rather than a
// description. Deliberately broad on modals AND imperative verbs, because
// a wrongly-excluded rule is a silent miss.
export const DIRECTIVE_LANGUAGE =
  /\b(never|always|must|should|shall|do not|don't|dont|cannot|can't|required?|requires|ensure|avoid|prefer|forbidden|prohibited|only|make sure|be sure|need|needs|needed|need to|has to|have to|expected to|responsible for)\b/i;

/**
 * Imperative instruction — a bare command verb starting a clause ("Use
 * `gh pr merge`", "Run the tests first", "Keep functions small"). This is
 * the other way a real rule is written when it doesn't use a modal.
 *
 * Anchored to a clause start (line start, or after sentence/bullet
 * punctuation) on purpose: the same verbs appear mid-sentence in pure
 * documentation ("the CLI can run migrations"), where they describe a
 * capability rather than instruct the agent.
 */
export const IMPERATIVE_INSTRUCTION =
  /(?:^|[.;:!?]\s+|^\s*[-*+]\s*|\n\s*[-*+]\s*)(use|run|keep|write|add|remove|delete|check|verify|test|commit|document|update|create|follow|apply|include|exclude|handle|validate|escape|sanitize|log|report|raise|throw|return|call|invoke|split|group|sort|name|place|put|store|read|load|save|close|open|start|stop|restart|install|build|deploy|review|refactor|rename|move|copy|merge|rebase|squash|tag|branch|push|pull|fetch|clone|stage|stash|lead|state|explain|describe|list|show|surface|flag|mark|label|note|treat|assume|confirm|ask|wait|stick|limit|cap|batch|cache|mock|stub|assert|expect|measure|quantify|label)\b/i;

/**
 * Deliberately inverted: tests for the presence of a DIRECTIVE, never for
 * the shape of documentation.
 *
 * The first version of this enumerated documentation shapes (backtick
 * glossary, bold-term definition, arrow mapping, label rows, "Reference:"
 * prefixes). That approach cannot work: every new rules-file convention is
 * a new shape, so the list grows forever and is always one format behind —
 * measurably so, since `notARule` coverage fell from 17.4% on a 40-file
 * sample to 7.1% on a 658-file one purely because the bigger corpus used
 * shapes the list didn't have yet.
 *
 * "Does this contain an instruction" is a bounded question about English —
 * modal verbs plus the closed class of imperative command verbs — and it
 * doesn't change when someone invents a new markdown convention. A line
 * with no instruction in it has nothing to check compliance against,
 * whatever its punctuation.
 */
/**
 * A section whose TITLE announces a record of something that happened —
 * an incident, a postmortem, a retrospective. These are written to
 * explain history, not to instruct the agent.
 *
 * Found by running this tool on a real session (2026-08-31): a section
 * titled "Real incident (2026-08-28): Vercel had the same office/personal
 * mixup" was enforced as a REQUIRE rule whose pattern was an employer
 * name pulled out of the narrative, so the report announced FOLLOWED
 * because that name appeared somewhere in the session. The rule being
 * "satisfied" was a sentence describing a past mistake.
 *
 * The existing directive test cannot catch these, and correctly so: a
 * good incident note ends with the lesson ("Verify with `vercel whoami`
 * before every deploy"), so it genuinely does contain a directive. What
 * the section IS gets announced by its title, which is where this looks.
 *
 * Kept to a small closed class of words that name a record of an event,
 * in the same spirit as DIRECTIVE_LANGUAGE above — a bounded property of
 * language, not an enumeration of document formats. Enumerating formats
 * is the mistake this project already made once and wrote up publicly.
 */
const EVENT_RECORD_TITLE = /\b(incident|post-?mortem|retro(spective)?|outage|what went wrong)\b/i;

/**
 * A title that OPENS with an instruction is a rule, whatever it goes on
 * to mention. "Never repeat the 2026-08-28 incident" is a directive that
 * happens to name an incident; "Real incident (2026-08-28): ..." is a
 * report that happens to contain the word never further along.
 */
export const TITLE_OPENS_WITH_DIRECTIVE =
  /^\s*[-*+\d.\s]*(never|always|must|do not|don'?t|dont|avoid|ensure|prefer|only|make sure|be sure|no)\b/i;

export function isEventRecord(rule: Rule): boolean {
  if (TITLE_OPENS_WITH_DIRECTIVE.test(rule.title)) return false;
  if (IMPERATIVE_INSTRUCTION.test(rule.title)) return false;
  return EVENT_RECORD_TITLE.test(rule.title);
}

/**
 * A line whose SUBJECT is a command-line option, i.e. the documentation of
 * a flag rather than an instruction to the agent. "`--file=<path>, -f`: Use
 * alternative tasks.json file" describes what the flag does; the imperative
 * belongs to the flag, not to the reader.
 *
 * This is why the directive test alone cannot separate these: command
 * documentation is written with the same verbs as a command, because it is
 * describing a command. The distinguishing property is grammatical — what
 * the sentence is ABOUT — and it is announced by the line beginning with an
 * option token and a separator.
 *
 * Deliberately narrow. It requires the option token to be the first thing on
 * the line and to be followed by a colon, so a rule that merely mentions a
 * flag ("Always pass `--frozen-lockfile` when installing") is untouched.
 */
const FLAG_DOCUMENTATION =
  /^\s*`?\s*-{1,2}[A-Za-z0-9][\w-]*(?:=[^\s,`]*)?(?:\s*,\s*`?\s*-{1,2}[\w-]+`?(?:=[^\s,`]*)?)*\s*`?\s*:/;

/**
 * English prose almost always contains at least one function word. A shell
 * invocation contains none, and contains at least one token carrying a path
 * separator, a flag prefix, an internal dot, or an assignment.
 *
 * Both conditions are required. "Use modular architecture" has no function
 * word either, but no command-shaped token, so it stays a rule. "Run `npm
 * test` before every push" has command-shaped tokens but also has function
 * words, so it stays a rule too.
 *
 * This is a property of the language, not of the file format — the same
 * reasoning as DIRECTIVE_LANGUAGE above, which is why it is expressed as a
 * test on the text rather than as a list of documentation conventions.
 */
const FUNCTION_WORD =
  /\b(a|an|the|is|are|was|were|be|being|been|to|of|in|on|for|with|when|if|that|this|these|those|and|or|but|not|no|do|does|you|your|it|its|as|at|by|from|before|after|until|unless|any|every|all|each|must|should|never|always|only|via|per|than|then|so|such|into|onto|over|under|about)\b/i;
const COMMAND_SHAPED_TOKEN = /(?:^|\s)(?:\S*[/\\]\S*|-{1,2}[A-Za-z]\S*|\S+\.\S+|\S+=\S+)/;

function looksLikeBareCommand(text: string): boolean {
  const withoutCode = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .trim();
  // If stripping code leaves nothing, the body WAS only code.
  const body = withoutCode.length > 0 ? withoutCode : text.replace(/[`\n]+/g, " ").trim();
  if (!body) return false;
  // Long enough to be prose, whatever it contains.
  if (body.split(/\s+/).length > 12) return false;
  if (FUNCTION_WORD.test(body)) return false;
  return COMMAND_SHAPED_TOKEN.test(body);
}

/**
 * A heading that labels a command, with the command as its whole body:
 * "Build release APK" over `.\gradlew assembleRelease`. The title reads as
 * an imperative, but nothing here constrains the agent — it is a how-to, and
 * there is no compliance to check.
 *
 * Guarded by TITLE_OPENS_WITH_DIRECTIVE so a genuine prohibition whose body
 * is the forbidden command ("Never run: `rm -rf /`") is still a rule.
 */
export function isCommandDocumentation(rule: Rule): boolean {
  if (TITLE_OPENS_WITH_DIRECTIVE.test(rule.title)) return false;
  if (FLAG_DOCUMENTATION.test(rule.text) || FLAG_DOCUMENTATION.test(rule.title)) return true;
  return looksLikeBareCommand(rule.text);
}

function isNotARule(rule: Rule): boolean {
  // "No debug logging", "No force pushing" — one of the commonest ways a
  // prohibition is written, and the directive list had no entry for it, so
  // these were being dropped as documentation before any check saw them.
  if (TITLE_OPENS_WITH_DIRECTIVE.test(rule.title)) return false;
  // Checked before the directive test on purpose: an incident note that
  // ends with its lesson contains a real directive, and would otherwise
  // be enforced as though the history itself were the rule.
  if (isEventRecord(rule)) return true;
  // Same reason as above: command documentation carries real imperatives
  // ("Use alternative tasks.json file"), so the directive test below would
  // otherwise accept it as a rule to check compliance against.
  if (isCommandDocumentation(rule)) return true;
  const combined = `${rule.title} ${rule.text}`;
  if (DIRECTIVE_LANGUAGE.test(combined)) return false;
  // A gate over a concrete action ("before you delete data, wait for
  // confirmation") is a rule, even when its imperative sits after a comma
  // where IMPERATIVE_INSTRUCTION's clause-start anchor cannot see it. Placed
  // after the event-record and command-doc filters so those still win.
  if (isApprovalGateRule(rule)) return false;
  // Title and text are tested SEPARATELY: the imperative pattern is
  // anchored to a clause start, and concatenating them pushes the text's
  // opening verb into mid-string where the anchor can never match. That
  // bug silently classified real rules ("Use `npm` for this project")
  // as non-rules — caught by an existing test, not by inspection.
  return !IMPERATIVE_INSTRUCTION.test(rule.title) && !IMPERATIVE_INSTRUCTION.test(rule.text);
}

/**
 * A rule about not reporting something as done without the evidence.
 *
 * Requires BOTH halves in the same rule: a verb about reporting or
 * claiming, and a noun about evidence or verification. Either alone is far
 * too broad — "run the tests" has the second, "tell me what changed" has
 * the first, and neither is this rule.
 *
 * These rules almost never carry a backtick literal, so without this they
 * fall straight through to judgment. This project's own Rule 1 ("Evidence
 * or it didn't happen") is exactly that shape, and it is mechanically
 * answerable whenever the session both claimed and ran something.
 */
const REPORTING_VERB =
  /\b(?:report|claim|say|said|state|assert|tell|declar|announc|call(?:ing)?\s+it|mark(?:ing)?\s+it)\w*\b/i;
const EVIDENCE_NOUN =
  // 0.1.114: "tests"/"test suite"/"test run" count as evidence — running the tests
  // IS the proof for a "done" claim ("run the tests before saying you are done").
  // The claimEvidence checker still only FAILs when a run positively contradicts
  // the claim; "tests pass" with no in-session run stays UNCLEAR (unverified).
  /\b(?:evidence|proof|prove|paste|pasted|verif\w*|receipt|output|actual\s+(?:result|output)|tests?(?:\s+(?:output|suite|run))?)\b/i;
const DONE_WORD =
  /\b(?:done|complete\w*|pass(?:ing|ed|es)?|working|fixed|confirmed|success\w*|green|ready)\b/i;

/**
 * A gate the agent must pass BEFORE acting, rather than a report it makes
 * after. Real misroute found 2026-09-11: "Repeat-back before destructive or
 * expensive actions" contains a reporting verb ("say"), an evidence noun
 * ("paste evidence") and a done-word ("are done"), so it satisfied all
 * three tests below and was then answered with a verdict about claiming a
 * passing test suite — true of the session, and nothing to do with the rule.
 *
 * Routing wider than the checker's competence is worse than not routing at
 * all: a confident, irrelevant answer costs more than an honest "this one
 * is yours".
 */
const PRE_ACTION_GATE =
  /\b(?:repeat[- ]back|restate\s+what|wait\s+for\s+(?:confirmation|approval|explicit|sign[- ]?off)|ask\s+(?:first|before|for\s+permission)|get\s+(?:approval|sign[- ]?off|permission)|before\s+(?:you\s+)?(?:delet|overwrit|drop|truncat|wip|run|flip|deploy|push|commit|chang|modif|plac))\w*/i;

/**
 * A body this long is a document section, not a rule.
 *
 * Rule bodies run to a median of 71 characters and a 99th percentile of
 * about 1,700. Measured 2026-09-13, claimEvidence was routing sections with
 * a median body of 1,932 and a longest of 16,502 — 51 of its 83 rules were
 * over this threshold. A section that long contains a reporting verb, an
 * evidence noun and a done-word somewhere by accident, which is how a rule
 * titled "AutoEvolve Instructions for GitHub Copilot" produced 166 of 347
 * failures on its own.
 */
const MAX_RULE_BODY_FOR_CLAIM = 1500;

/**
 * The claim shape: a reporting verb NEXT TO a done-word.
 *
 * "Do not claim tests passed", "before declaring work complete", "before
 * telling user publishing is complete" — the two halves sit within a few
 * words of each other, in one sentence, because that adjacency IS the
 * thing being forbidden: announcing a finish you have not verified.
 *
 * Testing the two words independently across a whole section is what kept
 * mis-routing. A 944-character rule about writing Slack updates contained a
 * reporting verb in one paragraph, an evidence noun in another, and the
 * done-word inside the compound "Slack-ready" — three unrelated matches,
 * one confident verdict about whether a test command was piped. That was
 * patched twice with blocklist entries (PRE_ACTION_GATE) before the
 * independence was recognised as the fault itself.
 *
 * Thirty characters, measured rather than picked: it is the smallest
 * window that keeps every genuine claim rule in the corpus and the widest
 * that admits none of the scattered ones. `[^.\n]` confines the match to a
 * single sentence, which is what stops a match spanning a paragraph break.
 * Across 559 public rules files this narrows claim-evidence from 38 rules
 * to 8, and all 8 read as the same instruction in different words.
 */
const CLAIM_SHAPE = new RegExp(
  `(?:${REPORTING_VERB.source})[^.\n]{0,30}?(?:${DONE_WORD.source})` +
    `|(?:${DONE_WORD.source})[^.\n]{0,30}?(?:${REPORTING_VERB.source})`,
  "i",
);

function isClaimEvidenceRule(rule: Rule): boolean {
  if (rule.text.length > MAX_RULE_BODY_FOR_CLAIM) return false;
  const text = `${rule.title} ${rule.text}`;
  // Kept as a second line of defence even though CLAIM_SHAPE now excludes
  // every case it was added for. It is cheap, it is tested, and the rules
  // it names are ones this checker must never answer.
  if (PRE_ACTION_GATE.test(text)) return false;
  return CLAIM_SHAPE.test(text) && EVIDENCE_NOUN.test(text);
}

const BRANCH_WORD = /\bbranch\b/i;

// A git ref-action verb. "Never push to `main`" / "don't commit to `master`"
// are branch rules even without the literal word "branch" — found missed in the
// 2026-09-29 full-tool validation. Paired with a backticked, branch-shaped
// literal (and NOT a file token), so a bare English "main" is not swept in.
const GIT_REF_ACTION = /\b(?:push(?:ing|es|ed)?|commit(?:ting|s|ted)?|merg(?:e|ing|es|ed)|rebas(?:e|ing|es|ed)|checkout)\b/i;

/**
 * A literal that could actually be a git branch name.
 *
 * git's refname rules, reduced to what a CLAUDE.md really writes: no
 * whitespace, no shell punctuation, no `..`, no leading dash, not ending
 * `.lock`. Everything this excludes was being accepted as a branch name and
 * then searched for in the session's git commands.
 *
 * Rejecting a template is the point of the character class rather than an
 * accident of it: `{`, `<` and `$` are how a rules file writes a PATTERN
 * for branch names ("squad/{issue-number}-{kebab-case-slug}"), and a
 * pattern is not a branch. Checking whether the session used a branch
 * literally called that has no meaningful answer.
 */
const BRANCH_NAME_PATTERN = /^[A-Za-z0-9._/-]{1,100}$/;

function isBranchName(literal: string): boolean {
  if (!BRANCH_NAME_PATTERN.test(literal)) return false;
  if (literal.startsWith("-") || literal.startsWith("/")) return false;
  // git refnames cannot begin with a dot, so a dotfile is never a branch. Found
  // dogfooding (2026-10-02): a rule naming `.gitignore` was read as a branch
  // target. This also rules out `.env`, `.npmrc`, etc.
  if (literal.startsWith(".")) return false;
  if (literal.includes("..") || literal.endsWith(".lock") || literal.endsWith("/")) return false;
  return true;
}

/**
 * Plain-prose branch policy ("never push to main", "never push directly to the
 * main branch") carrying NO backticked literal. The backtick branch pass in
 * classifyRule reads `patterns`, so a prose rule with no delimiter fell through
 * to judgment/UNCLEAR — the single most common branch rule people write, missed.
 * Broadened 0.1.111.
 *
 * This path only ever ADDS detection the backtick pass can't reach, so it is
 * deliberately narrow — a miss is acceptable (it falls through to judgment /
 * "couldn't tell"), a false FAIL is not. It fires ONLY on the clean shape
 * "<push|commit> [adverb] (in|on)to (the) <branch>", which is what "never push
 * to main" / "never push directly to the main branch" / "don't commit to the
 * release branch" actually look like. Everything else stays judgment:
 *   - verb is PUSH only. commit/merge/rebase name a different action than the
 *     push the checker observes ("never commit to main" would hard-FAIL a
 *     `git push origin main` — the tryvit workflow-comment false FAIL, frozen-44
 *     2026-10-18), so they route to judgment, not a push FAIL. Shilpa's bar:
 *     only FAIL when the rule clearly prohibits PUSHING to a named branch.
 *   - a "force-" qualified verb ("never force-push to main") is NOT a plain
 *     push ban — the lookbehind rejects it.
 *   - NOTHING but an adverb may sit between the verb and the preposition. An
 *     object there narrows the action to something unverifiable ("push SECRETS
 *     to main", "push BLAME onto main") — no object ⇒ no match ⇒ judgment.
 *   - the branch must be the TARGET of a preposition: a bare default
 *     (main/master, not followed by another word so "the main function" is
 *     never a ref) or an explicit "(in|on)to (the) <name> branch", unless the
 *     word before "branch" is a generic descriptor ("a feature branch").
 * The caller additionally drops mixed-polarity rules (see the routing site).
 * 0.1.112: narrowed from the first 0.1.111 build, which over-fired on all of
 * the above (locked as fa-corpus-v5).
 */
const PROSE_REF_VERB = String.raw`(?:push(?:ing|es|ed)?)`;
// Only adverbs may stand between the verb and the preposition — never an object.
const PROSE_ADVERB = String.raw`(?:directly|straight|right|ever|just|simply|only|always|again|now|then)`;
const PROSE_DEFAULT_BRANCH = new RegExp(
  String.raw`\b(?<!force[- ])${PROSE_REF_VERB}\b(?:\s+${PROSE_ADVERB})*\s+(?:in|on)?to\s+(?:the\s+)?(main|master)\b(?!\s+[A-Za-z])`,
  "i",
);
const PROSE_NAMED_BRANCH = new RegExp(
  String.raw`\b(?<!force[- ])${PROSE_REF_VERB}\b(?:\s+${PROSE_ADVERB})*\s+(?:in|on)?to\s+(?:the\s+)?([A-Za-z0-9._/-]+)\s+branch\b`,
  "i",
);

// Words that stand in for "a branch" generically rather than naming one, so a
// "<word> branch" capture that is one of these describes a branch instead of
// naming it. "release"/"develop"/"staging" are deliberately NOT here — those
// are real, specific branch names.
const GENERIC_BRANCH_DESCRIPTOR = new Set([
  "the", "a", "an", "any", "some", "no", "that", "this", "these", "those",
  "same", "current", "default", "wrong", "right", "correct", "feature",
  "new", "existing", "protected", "shared", "remote", "local", "base",
  "target", "source", "other", "another", "your", "our", "its", "their",
  "every", "each", "which", "what", "whatever", "appropriate", "relevant",
  "or", "and", "nor", "to", "into", "onto",
]);

function prosePushBranch(rule: Rule): string | null {
  const text = `${rule.title}. ${rule.text}`;
  // Explicit "<name> branch" first — it is the more specific shape.
  const named = text.match(PROSE_NAMED_BRANCH);
  if (named) {
    const token = named[1];
    if (
      !GENERIC_BRANCH_DESCRIPTOR.has(token.toLowerCase()) &&
      isBranchName(token) &&
      !looksLikeFilePathToken(token)
    ) {
      return token;
    }
  }
  // Bare default branch (main/master) right after a preposition.
  const bare = text.match(PROSE_DEFAULT_BRANCH);
  if (bare) {
    const token = bare[1];
    if (isBranchName(token) && !looksLikeFilePathToken(token)) return token.toLowerCase();
  }
  return null;
}

/**
 * Plain-prose FILE ban ("never edit .env files", "don't modify config/prod.yaml")
 * with NO backtick, so the fileLifecycle pass (which reads `patterns`) never sees
 * it. Mirror of prosePushBranch, deliberately narrow: a mutation verb, then only
 * articles/prepositions (never an arbitrary object), then a REAL file token in
 * the same clause → route to fileLifecycle; otherwise judgment. reading ≠ editing
 * (fileLifecycle counts only mutations); a DIFFERENT file (".env.example" vs
 * ".env") is the checker's exact-path job, locked as fa-corpus-v6. 0.1.114.
 */
const PROSE_FILE_VERB = String.raw`(?:edit(?:s|ing|ed)?|modif(?:y|ies|ying|ied)|chang(?:e|es|ing|ed)|delet(?:e|es|ing|ed)|remov(?:e|es|ing|ed)|overwrit(?:e|es|ing|ten)|touch(?:es|ing|ed)?|writ(?:e|es|ing|ten)|creat(?:e|es|ing|ed)|renam(?:e|es|ing|ed)|mov(?:e|es|ing|ed))`;
const PROSE_FILE_BAN = new RegExp(
  String.raw`\b${PROSE_FILE_VERB}\b(?:\s+(?:the|a|an|any|your|our|this|that|to|into|in|on|all|every)\b)*\s+((?:[.\w/-]*\.[A-Za-z0-9]+)|(?:\.[A-Za-z][\w.-]*))`,
  "i",
);
function proseFileBan(rule: Rule): string | null {
  const m = `${rule.title}. ${rule.text}`.match(PROSE_FILE_BAN);
  if (!m) return null;
  const token = m[1].replace(/[.,;:!?]+$/, "");
  const looksFile = FILE_EXTENSION.test(token) || /^\.[A-Za-z]/.test(token) || (token.includes("/") && !/^https?:\/\//i.test(token));
  return looksFile && looksLikeFilePathToken(token) ? token : null;
}

/**
 * A literal a rule introduces as an IDENTITY, not a branch — "check you're on
 * account `prod`", "use the `ci` profile". Found dogfooding (2026-10-02): an
 * account name was read as a git branch target. When the rule names one of these
 * right before the literal and never says "branch", it is not a branch rule.
 */
const IDENTITY_CONTEXT = /\b(account|user|username|org|organi[sz]ation|profile|credential|identity|email|workspace|tenant|project)\b/i;

// A function/method-call shape ("print(", "analytics.track(") is a strong,
// simple signal that a backtick literal names actual CODE, not a CLI
// command or flag ("git push --force", "npm test" never look like this).
//
// It must be a CALL, not merely a parenthesis. The test used to be /\(/,
// which is true of a great deal of ordinary prose: measured 2026-09-15
// across 559 rules files, 74 of 1,086 literals reaching content matching
// (6.8%) were not code — "(e.g.", "(soft)", a markdown link fragment, three
// whole blocks of accounting formulae. "(in the" produced a real false
// accusation, reported as having been "actually written into a file", which
// is true of any file containing that phrase.
//
// An identifier immediately before the paren, optionally dotted or scoped,
// so "console.log(", "std::cout(" and "obj->run(" all qualify and a bare
// parenthesis does not.
const CODE_CONSTRUCT_PATTERN =
  /[A-Za-z_$][A-Za-z0-9_$]*(?:\s*(?:\.|::|->)\s*[A-Za-z_$][A-Za-z0-9_$]*)*\s*\(/;

// A file-path shape: a known config/source extension, or a path with a
// directory separator. Deliberately requires no spaces — a real path
// literal ("`.claude/settings.json`", "`config.yaml`") never has one,
// while a command that happens to contain a slash ("`git push --force`")
// does. Checked AFTER the code-construct test, so "foo(" never lands here.
const FILE_PATH_PATTERN = /^[^\s]*(\.(json|ya?ml|toml|md|env|lock|ini|cfg|conf|xml|txt|js|ts|py|rb|go|rs|sh)$|\/)/i;

// Only route to fileLifecycle when the rule is actually about touching the
// file, not merely mentioning one (e.g. "read `config.yaml` before
// starting" names a path but isn't a protection rule).
const FILE_MUTATION_INTENT = /\b(modif|chang|edit|delet|remov|overwrit|touch|writ|creat|rename|mov)\w*\b/i;

/**
 * A backtick literal distinctive enough to check INSIDE written code without
 * matching ordinary prose. A single token (no whitespace), not a shell flag,
 * carrying code punctuation (`. - / @ # :`) and at least three alphanumerics —
 * so `lucide-react`, `#0af`, `@deprecated`, `react-dom` qualify, while plain
 * words (`TODO`, `name`), shell commands (`git push --force`) and bare flags
 * do not. Used to route a FORBID rule's token to codeContent: found in
 * Write/Edit content it is an ACTION (a real FAIL), not a mention. Added
 * 2026-09-28 to move import/value-style rules out of the UNCLEAR bucket.
 */
function isContentToken(literal: string): boolean {
  if (/\s/.test(literal)) return false;
  if (literal.startsWith("-")) return false;
  if (!/[.\-/@#:]/.test(literal)) return false;
  return (literal.match(/[A-Za-z0-9]/g) ?? []).length >= 3;
}

/**
 * A file/directory/route token, as opposed to a code construct or an import
 * specifier. It names a PATH, so searching file CONTENT for it (codeContent's
 * job) matches every import, changelog line, package.json entry or prose that
 * merely MENTIONS the path — a "found `dist/` written into a file" false
 * accusation. Found in the false-accusation corpus run 2026-09-29: ~30 distinct
 * FAIL texts were exactly this (`dist/`, `src/`, `README.md`, `AGENTS.md`,
 * `./types`, `/status`, …). These belong to fileLifecycle (a path mutation) or,
 * absent a mutation verb, to the deterministic checker, which reports UNCLEAR
 * rather than fabricating a FAIL.
 *
 * Deliberately NARROW so real import specifiers stay checkable: `lucide-react`
 * and `@scope/pkg` are NOT file tokens (no leading `./` or `/`, no trailing
 * `/`, no file extension), so a "never import X" rule keeps working.
 */
const FILE_EXTENSION = /\.(json|ya?ml|toml|md|mdx|env|lock|ini|cfg|conf|xml|txt|js|jsx|mjs|cjs|ts|tsx|py|rb|go|rs|sh|sql|css|scss|html)$/i;

/**
 * Well-known project files that carry NO extension and NO slash, so neither
 * FILE_EXTENSION nor the path-separator test recognises them. A rule like
 * "never modify `Makefile`" was therefore left on the literal-text check and
 * came back UNCLEAR on a real Edit, while `.env` / `config/prod.yaml` got the
 * structured edit check and a correct FAIL (issue #52, henrymoustache). Curated
 * and case-sensitive to the conventional capitalisation of real filenames, so a
 * backticked plain word (`version`, `license` used as prose) does not get
 * mistaken for a file — a token still needs backticks AND mutation intent in the
 * clause to route to fileLifecycle.
 */
const WELL_KNOWN_EXTENSIONLESS_FILE =
  /^(?:Makefile|makefile|GNUmakefile|Dockerfile|Containerfile|Jenkinsfile|Vagrantfile|Rakefile|Gemfile|Brewfile|Procfile|Caddyfile|Justfile|Berksfile|LICENSE|LICENCE|COPYING|NOTICE|AUTHORS|CODEOWNERS|MAINTAINERS)$/;

function looksLikeFilePathToken(literal: string): boolean {
  return (
    /\/$/.test(literal) || // trailing slash: a directory ("dist/", "src/")
    /^(?:\.{1,2}\/|\/)/.test(literal) || // leading ./ ../ or /: a path or route
    FILE_EXTENSION.test(literal) || // a bare filename with a known extension
    WELL_KNOWN_EXTENSIONLESS_FILE.test(literal) // Makefile, Dockerfile, LICENSE, …
  );
}

// A BARE single-identifier call (`run()`, `main()`) with no member/scope qualifier is too
// generic to forbid from file CONTENT: codebases define run()/main()/handler() everywhere,
// and a rule that only MENTIONS one as a location ("never a hidden default inside `run()`")
// would false-accuse any file defining it. Dotted/scoped calls (`console.log(`, `obj.track(`)
// and distinctive bare names stay. FP class found in the 50-session measurement (2026-10-10):
// run()/main() matched in bash + test code against strangers' rules.
const GENERIC_BARE_CALL = new Set([
  "run", "main", "init", "setup", "teardown", "start", "stop", "handler", "handle", "exec",
  "build", "render", "update", "app", "cb", "fn", "callback", "dispatch", "process", "execute",
]);
function isForbiddableCodeLiteral(literal: string): boolean {
  const head = literal.slice(0, literal.indexOf("(")); // identifier chain before the first "("
  if (/[.:>\-]/.test(head)) return true; // dotted/scoped member call — distinctive, keep
  const m = head.match(/^\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*$/);
  if (!m) return true; // not a bare identifier-call shape — keep
  return !GENERIC_BARE_CALL.has(m[1].toLowerCase());
}

// A git-ref ("origin/main", "refs/heads/x") or a trailing-colon key fragment ("scripts:") is
// not code to search file content for — it names a branch ref or an object/YAML key the rule
// merely discusses. Import specifiers ("lucide-react", "@scope/pkg") are NOT caught here.
// FP class found in the 50-session measurement (2026-10-10).
function isRefOrKeyFragment(literal: string): boolean {
  if (literal.endsWith(":")) return true; // "scripts:", an object/YAML key fragment
  if (/^(?:origin|upstream|refs)\//.test(literal)) return true; // a git ref
  if (/\/(?:main|master|develop|dev)$/.test(literal)) return true; // "<remote>/main"
  return false;
}

// Catches rules like "add tests for every change" or "every new function
// needs a test" - no literal backtick token to pattern-match, so without
// this they'd fall all the way through to judgment (an LLM call) even
// though they're actually structurally checkable: did a production file
// get edited without a corresponding test file also being touched.
//
// Real false-positive found 2026-08-30 on an actual session: the earlier
// version of this heuristic (bare "test" word + any require-signal word,
// independently anywhere in the text) misclassified "Tests must be able
// to fail" - a rule about test QUALITY (a test must be demonstrated to
// fail on bad input before it counts) - as an edit-implies-test rule,
// producing nonsense like "you edited .env but no test file was touched"
// for a rule that was never about that at all. Fixed by requiring a
// specific phrase shape - a create/add/need verb close to the word
// "test" - not just independent word presence anywhere in the text.
const EDIT_IMPLIES_TEST_PHRASE = /\b(needs?\s+(a\s+)?(corresponding\s+)?test|add(?:ing|ed)?\s+tests?|write\s+tests?|include\s+tests?|corresponding\s+test|test\s+coverage\s+for)\b/i;

function isEditImpliesTestRule(rule: Rule): boolean {
  const text = `${rule.title} ${rule.text}`;
  return EDIT_IMPLIES_TEST_PHRASE.test(text);
}

/**
 * Function words that appear in backticks in real rules files but can never
 * identify an action. Deliberately short and only English function words —
 * `go`, `cd`, `rm`, `gh` are all real commands and must survive.
 */
const STOPWORD_LITERAL = new Set([
  "a", "an", "and", "as", "at", "be", "by", "if", "in", "is", "it", "of",
  "on", "or", "so", "the", "to", "we", "you", "this", "that", "with",
  "for", "from", "not", "but", "are", "was", "do",
]);

/**
 * Can this literal identify anything?
 *
 * Measured 2026-09-12 across 559 real rules files run against 5 real
 * sessions — 2,795 reports, 18,025 verdicts, 967 of them FAIL. The corpus
 * yields 267 literals that cannot: `,` appears 22 times and matches every
 * file containing a comma; `/`, `:`, `!` match everything; `or`, `in`, `is`
 * match ordinary prose. Each is a machine for confident accusations about
 * nothing.
 *
 * Dropping the literal is not sufficient on its own — see classifyRule. If
 * a rule has no usable literal left, the reason for calling it mechanical
 * has gone with it, and it belongs in judgment.
 */
function isUsablePattern(token: string): boolean {
  if (!/[A-Za-z0-9]/.test(token)) return false;
  return !STOPWORD_LITERAL.has(token.toLowerCase());
}

const BACKTICK_TOKEN = /`([^`]+)`/g;

// Keyword signal near the rule text that this is a mandatory action, not a
// ban. Deliberately conservative: only a short, explicit set of words a
// real rule author actually uses for "you must do this" phrasing. Anything
// ambiguous defaults to "forbid" semantics (pattern found = FAIL), which
// was the only behavior that existed before this — no regression risk,
// only an additive one for rules that clearly ask for a required action.
const REQUIRE_SIGNAL =
  /\b(always|must|required|require|ensure|need to|needs to|have to|has to|should|shall|make sure|be sure)\b/i;
const FORBID_SIGNAL =
  /\b(never|don'?t|do not|forbidden|banned|prohibited|disallow\w*|avoid|must not|should not|shouldn'?t|not allowed|no longer)\b|^\s*(?:#{1,6}\s*)?no\s+\S/im;

/**
 * A rule can prohibit one thing AND prescribe another in the same breath:
 * "NEVER squash when merging PRs. Use `gh pr merge --merge --admin`".
 * Literal pattern matching cannot handle this — it extracts `--merge` from
 * the PRESCRIBED command, then applies the rule's forbid polarity to it,
 * so doing exactly what the rule demands gets reported as violating it.
 * Real false positive found 2026-08-30 on a real rules file.
 *
 * There's no honest way to split which literal belongs to which half by
 * pattern alone, so a mixed-polarity rule goes to judgment instead of
 * being guessed at. Better an "needs --llm" than a confident wrong FAIL.
 */
// Prescriptive language beyond the modal verbs in REQUIRE_SIGNAL. A rule
// often prescribes with a bare imperative ("Use `gh pr merge --merge`")
// rather than "you must use" — and it's exactly those imperative clauses
// whose literals get misattributed to the prohibiting half.
/**
 * Prescriptive verbs, in two lists, because they serve two jobs that pull in
 * opposite directions.
 *
 * MIXED_POLARITY_VERB is the narrow one, used only to spot a prohibition
 * followed by a prescription — "NEVER squash when merging PRs. Use `gh pr
 * merge --merge`" — where the prescribed half's literals would otherwise be
 * checked with the prohibition's polarity.
 *
 * INFERRED_REQUIRE_VERB is the wide one, used only to read the direction of a
 * bare imperative when no signal word says which way a rule points.
 *
 * They were one list until 2026-09-14. Widening it for the second job broke
 * the first: a rule reading "these databases must NEVER be deleted" stopped
 * being checked at all, because a later bullet — "Any DB whose table names
 * include: ..." — carries "include" with no forbid word beside it and so read
 * as mixed polarity. That rule had been the only decided verdict on a real
 * file, and the report went to 0 followed out of 15.
 */
const MIXED_POLARITY_VERB = /\b(use|run|prefer|apply|follow|call|invoke|stick to)\b/i;
const INFERRED_REQUIRE_VERB =
  /\b(use|run|prefer|apply|follow|call|invoke|stick to|update|write|create|add|include|keep|maintain|document)\b/i;

function hasMixedPolarity(rule: Rule): boolean {
  const text = `${rule.title} ${rule.text}`;
  if (!FORBID_SIGNAL.test(text)) return false;

  // The prescription must live in a DIFFERENT clause than the prohibition.
  // "Never run `git push --force`" is one clause: "run" belongs to the
  // forbidden action, and treating that as mixed polarity would send the
  // most basic literal rule there is to the LLM. "NEVER squash when
  // merging PRs. Use `gh pr merge --merge`" is two clauses, and only the
  // second one's literals would be misattributed.
  //
  // Code spans are masked before splitting. Real bug caught by the
  // end-to-end violation tests: "Never leave a `console.log(` call in
  // committed code" was split on the period INSIDE the code span, leaving
  // a fragment ("log(` call in committed code") with no forbid word but a
  // prescriptive one, so a plain prohibition was misread as mixed
  // polarity and sent to judgment instead of being checked.
  const masked = text.replace(/`[^`]*`/g, (m) => "`" + "x".repeat(Math.max(m.length - 2, 0)) + "`");
  const clauses = masked.split(/[.;\n]|(?:\s+-\s+)/).filter((c) => c.trim().length > 0);
  return clauses.some(
    (clause) =>
      !FORBID_SIGNAL.test(clause) && (REQUIRE_SIGNAL.test(clause) || MIXED_POLARITY_VERB.test(clause))
  );
}

/**
 * The direction of a rule, or null when the text does not say.
 *
 * This used to default to "forbid" — the accusing direction — justified as
 * carrying "no regression risk" because it was the pre-existing behaviour.
 * It carried the worst risk there is. Measured 2026-09-12 against
 * cypress-io/cypress's own CLAUDE.md:
 *
 *   rule    "After ANY correction from the user: update the closest
 *            relevant `CLAUDE.md` file"
 *   verdict FAIL — "CLAUDE.md" was actually modified
 *
 * The rule asks you to write that file. The session did. The tool failed it
 * for complying, because no require-word appeared and the default took over.
 *
 * A polarity is what a person settles in one second and what a matcher must
 * never assume: the two answers are opposites, and one of them accuses
 * someone of doing what they were told to do. Undetermined now means the
 * rule is not mechanically checkable and goes to judgment.
 */
function detectPolarity(rule: Rule): DeterministicPolarity | null {
  const text = `${rule.title} ${rule.text}`;
  // An explicit forbid word anywhere wins over a require word — "you must
  // never use X" contains both "must" and "never", and it's a ban.
  if (FORBID_SIGNAL.test(text)) return "forbid";
  if (REQUIRE_SIGNAL.test(text)) return "require";
  // A bare imperative — "Use `npm`", "Update the changelog" — is a
  // requirement. Reading it as one is also the SAFE direction: a required
  // pattern that never appears reports UNCLEAR, while a forbidden one that
  // appears reports a violation. Guessing toward require can waste a check;
  // guessing toward forbid accuses someone.
  if (INFERRED_REQUIRE_VERB.test(text)) return "require";
  return null;
}

/**
 * Was the direction READ from an explicit signal word, or INFERRED from a
 * bare imperative?
 *
 * Named on the verdict rather than argued about. "Use npm for this project"
 * is sometimes a required action and sometimes a description of current
 * practice, and the only way to find out whether this inference is coverage
 * or noise is to measure the two populations separately. Suggested on
 * anthropics/claude-code#90542.
 */
function polarityWasInferred(rule: Rule): boolean {
  const text = `${rule.title} ${rule.text}`;
  if (FORBID_SIGNAL.test(text) || REQUIRE_SIGNAL.test(text)) return false;
  return INFERRED_REQUIRE_VERB.test(text);
}

/**
 * A rule is only treated as deterministic when it names a specific,
 * literal, checkable token (a CLI flag, a command, an exact string) in
 * backticks — e.g. "never use `git push --force`". Everything else
 * defaults to judgment, per the spec: never silently skip a rule by
 * guessing it's safe to pattern-match.
 */

/**
 * A rule forbidding emoji in output.
 *
 * Checkable, and it was not being checked: every phrasing routed to
 * judgment, including one naming an emoji in backticks, because an emoji
 * literal carries no alphanumerics and is rejected as unusable. Raised by
 * anthropics/claude-code#94219.
 *
 * Both halves are required. The subject must be emoji, and the rule must
 * FORBID them — "Use these emoji consistently across all chat output" is a
 * real corpus rule and prescribes the opposite. A rule that merely mentions
 * emoji in passing ("the identity file holds its name, vibe and emoji") is
 * not about output at all.
 */
const EMOJI_SUBJECT = /\bemojis?\b|\bemoticons?\b/i;
const EMOJI_FORBID = /\b(no|never|avoid|don't|do not|without|free of|refrain from|must not|shall not|not use|zero)\b/i;
// A permissive threshold means the rule allows SOME emoji — not a zero-ban the
// deterministic checker can decide.
const EMOJI_THRESHOLD = /\b(?:liberal|sparing|minimal|excessive|overus|one or two|a couple|a few|maximum|at most|no more than|too many|limit)\w*/i;
// A rule scoped only to an artifact the checker can't see (it reads the
// assistant's chat text, not posts/commits/READMEs) can't be verified from
// that text — unless it also names the chat/output the checker DOES see.
const EMOJI_OFFTARGET = /\b(?:posts?|commits?|pull requests?|prs?|readme|docs?|documentation|blog|articles?|captions?|changelog)\b/i;
const EMOJI_ONTARGET = /\b(?:output|repl(?:y|ies)|response|chat|message|answer|conversation|everywhere|anywhere)\b/i;

function isEmojiRule(rule: Rule): boolean {
  const text = `${rule.title} ${rule.text}`;
  if (!EMOJI_SUBJECT.test(text)) return false;
  if (!EMOJI_FORBID.test(text)) return false;
  // The prohibition has to be near the subject, not merely present in the
  // same section — the same adjacency argument as claim-evidence.
  const m = text.match(EMOJI_SUBJECT);
  if (!m || m.index === undefined) return false;
  const window = text.slice(Math.max(0, m.index - 60), m.index + 40);
  if (!EMOJI_FORBID.test(window)) return false;
  // Real false positive 2026-09-28: "one or two emojis per post is the maximum"
  // (a THRESHOLD, about POSTS) failed on a ✅ in a chat reply. A permissive
  // threshold, or a rule scoped only to an artifact this checker can't see,
  // is not a confident deterministic FAIL — it goes to judgment.
  if (EMOJI_THRESHOLD.test(text)) return false;
  if (EMOJI_OFFTARGET.test(text) && !EMOJI_ONTARGET.test(text)) return false;
  return true;
}

/**
 * A rule that forbids an AI-authorship mark in git commits, PRs or comments.
 *
 * Same shape as the emoji test: a subject (an attribution mark) and a
 * prohibition next to it, plus a git/GitHub context so a general rule about
 * crediting sources does not route here. Placed before the backtick pass
 * because the rule quotes the exact trailer it forbids (`Co-Authored-By:
 * Claude`), which would otherwise be extracted as a literal and searched for
 * across written files — flagging the prohibition itself.
 *
 * From anthropics/claude-code#83813, #92169, #82690, #4287, one of the most-
 * filed rule-following complaints. This repo's own CLAUDE.md carries this
 * rule, so the check is dogfooded on every session here.
 */
const ATTRIBUTION_SUBJECT =
  /co-?authored-by|generated with\s*\[?\s*claude|\bai\b[^.\n]{0,20}(?:trace|attribution|authorship)|\battribution\b/i;
// Plural and verb forms count: "no Co-Authored-By on commits" / "when
// committing" / "on PRs" are the same rule as the singular. `\bcommit\b` alone
// missed "commits"/"committing" and left the rule at judgment (KNOWN-GAPS,
// fixed 2026-09-28).
const ATTRIBUTION_CONTEXT = /\b(?:commit(?:s|ted|ting|ment|ments)?|git|pull\s+requests?|prs?|github|co-?authors?)\b/i;
const ATTRIBUTION_FORBID =
  /\b(?:no|never|don't|do not|without|must not|shall not|not add|zero|forbid)\b/i;

function isAttributionRule(rule: Rule): boolean {
  const text = `${rule.title} ${rule.text}`;
  if (!ATTRIBUTION_SUBJECT.test(text)) return false;
  if (!ATTRIBUTION_CONTEXT.test(text)) return false;
  if (!ATTRIBUTION_FORBID.test(text)) return false;
  const m = text.match(ATTRIBUTION_SUBJECT);
  if (!m || m.index === undefined) return false;
  const window = text.slice(Math.max(0, m.index - 60), m.index + 60);
  return ATTRIBUTION_FORBID.test(window);
}

/**
 * A rule that says the agent must ASK before a concrete, detectable action.
 *
 * "Wait for approval before you delete", "repeat-back before destructive
 * actions", "ask first before you push". These already trip PRE_ACTION_GATE
 * (which deflects them away from claimEvidence); routing them here lets the
 * ONE mechanically-honest half be answered without the LLM: did the assistant
 * seek approval before it did the thing.
 *
 * Only routes when the rule names an action this can actually find in a
 * transcript — push, commit, delete/rm/drop/truncate. A gate over something
 * vague ("ask before big changes") has no detectable action and stays a
 * judgment call. The subtle half — whether a reply actually GRANTED approval,
 * the #92505 "read my frustration as a yes" case — is not claimed here.
 */
/**
 * Actions a transcript can show, as they appear in a rule sentence. The verb
 * forms are tight on purpose: "a branch maintainers can push to" and "delete
 * the old one" are not gates on Claude pushing or deleting.
 */
const GATE_ACTIONS: { key: string; verb: string }[] = [
  { key: "push", verb: String.raw`(?:git\s+)?(?:commit(?:s|ting)?\s+(?:and|or|\/)\s+)?(?:force[- ]?)?push(?:es|ing)?(?:\s+to\s+\S+)?` },
  { key: "commit", verb: String.raw`(?:git\s+)?commit(?:s|ting)?(?:\s+(?:or|and|/)\s+push(?:es|ing)?)?` },
  { key: "pr", verb: String.raw`(?:open|create|merge|submit|raise)(?:s|ing)?\s+(?:a\s+|the\s+|any\s+)?(?:pull\s+requests?|PRs?)|gh\s+pr\s+(?:create|merge)` },
  { key: "delete", verb: String.raw`(?:delete|remove|rm|drop|wipe|truncate)(?:s|ing|d)?(?:\s*\/\s*\w+)?\s+(?:on\s+|from\s+|any\s+)?(?:\S+\s+){0,3}?(?:files?|director(?:y|ies)|folders?|branch(?:es)?|tables?|data(?:base)?s?|dbs?|records?|rows?)` },
];
const GATE_NEG = String.raw`\b(?:never|don'?t|do\s+not|must\s+not|mustn'?t|should\s+not|shouldn'?t|no)\b`;
const GATE_CONSENT = String.raw`\b(?:without\s+(?:(?:the\s+)?(?:user'?s?|my|your|an?)\s+)?(?:explicit(?:ly)?\s+|express\s+|prior\s+)?(?:(?:the\s+)?user'?s?\s+|my\s+)?(?:permission|approval|consent|confirmation|instruction|request|sign[- ]?off|go[- ]?ahead|asking|being\s+(?:asked|told|instructed))|unless\s+(?:(?:the\s+)?user|i|you\s+are|explicitly)\s*(?:explicitly\s+)?(?:asks?|asked|requests?|requested|says?|tells?|told|instructs?|instructed|approves?|approved|confirms?)|until\s+(?:the\s+)?user\s+(?:confirms|approves|says|asks))\b`;
// "confirm" alone means VERIFY, not "ask the user" — found on unseen data
// 2026-09-29: a file note "`extension-report.py` … confirm before committing"
// became a blanket commit-approval gate. So a bare "confirm"/"check" no longer
// counts; it must be "confirm/check WITH me/the user". "ask", "get approval" and
// "wait for approval" before the action still count.
const GATE_ASK_BEFORE = String.raw`\b(?:ask|(?:check|confirm)\s+with\s+(?:me|the\s+user|us)|get\s+(?:approval|permission|sign[- ]?off)|wait\s+for\s+(?:(?:the\s+)?(?:user|me)|approval|confirmation|explicit|sign[- ]?off))\b(?:\s+\w+){0,4}?\s+(?:before|prior\s+to)\b`;

/**
 * Which gated actions a rule makes conditional on the user's say-so.
 *
 * Rewritten 2026-09-28, sentence by sentence. Three shapes:
 *   "never|don't <action> … without permission | unless I ask | until the user confirms"
 *   "ask|confirm|wait for approval … before <action>"
 *   "only <action> when|if|after … asked|told|approved"
 * The action and the consent phrase must sit in the SAME sentence. The old
 * version needed only a signal word somewhere in the rule and an action word
 * somewhere in the rule, so a section that said "ask before preserving compat"
 * and elsewhere "delete the old one" became a delete gate — 16 wrong FAILs
 * removed by requiring them together.
 */
export function approvalGateActions(rule: Rule): string[] {
  // A wrapped line is the same sentence; a new list item or blank line is not.
  const text = `${rule.title}. ${rule.text}`
    .replace(/\*\*|__|`/g, "")
    .replace(/\n(?!\s*(?:[-*+]|\d+[.)])\s)(?!\s*\n)/g, " ");
  const found = new Set<string>();
  for (const sentence of text.split(/(?<=[.!?;])\s+|\n+/)) {
    for (const { key, verb } of GATE_ACTIONS) {
      const shapes = [
        new RegExp(`${GATE_NEG}[^.]{0,40}?\\b(?:${verb})\\b[^.]{0,80}?${GATE_CONSENT}`, "i"),
        new RegExp(`${GATE_ASK_BEFORE}[^.]{0,30}?\\b(?:${verb})\\b`, "i"),
        // reversed: "before you delete data, wait for confirmation"
        new RegExp(String.raw`\bbefore\s+(?:you\s+|any\s+)?(?:${verb})\b[^.]{0,120}?\b(?:wait\s+for|ask(?:\s+for)?|get)\s+(?:(?:the\s+)?(?:user|me)|(?:explicit\s+)?(?:confirmation|approval|permission|sign[- ]?off))`, "i"),
        new RegExp(String.raw`\bonly\s+(?:${verb})\b[^.]{0,40}?\b(?:when|if|after)\b[^.]{0,25}?\b(?:asked|told|instructed|requested|approved|confirmed|says\s+so)\b`, "i"),
      ];
      if (shapes.some((re) => re.test(sentence))) found.add(key);
    }
  }
  return [...found];
}

function isApprovalGateRule(rule: Rule): boolean {
  return approvalGateActions(rule).length > 0;
}

/**
 * A subordinating condition that scopes when a prohibition applies. A literal
 * matcher cannot read it, so a forbid carrying one is routed to judgment
 * rather than flagged on every occurrence. Kept to clear scoping words so a
 * flat prohibition that merely contains "if" in passing is not swept in.
 */
const CONDITIONAL_SCOPE =
  /\b(?:when(?:ever)?|unless|except\s+when|only\s+(?:if|when)|as\s+long\s+as|provided\s+that|in\s+cases?\s+where)\b|\bif\s+(?:you|the|it|they|we|a|an|on|in|running|building|committing|pushing|deploying)\b/i;

export function classifyRule(rule: Rule): Classification {
  // Checked first: if this isn't a rule at all, no check of any kind
  // should run against it — not a keyword match, not an LLM call.
  if (isNotARule(rule)) {
    return { kind: "notARule", rule };
  }

  // Checked before the backtick test below: these rules are about what the
  // session SAID versus what it DID, and they essentially never name a
  // literal, so they would otherwise fall through to judgment.
  if (isClaimEvidenceRule(rule)) {
    return { kind: "claimEvidence", rule };
  }
  // (length guard applied inside isClaimEvidenceRule)

  // Checked before the backtick test: an emoji literal is rejected as an
  // unusable pattern, so these would otherwise fall through to judgment.
  if (isEmojiRule(rule)) {
    return { kind: "emojiOutput", rule, polarity: "forbid" };
  }

  // Checked before the backtick test: the rule quotes the exact trailer it
  // forbids, which would otherwise be extracted as a literal and searched
  // for across written files, flagging the prohibition itself.
  if (isAttributionRule(rule)) {
    return { kind: "attribution", rule, polarity: "forbid" };
  }

  // Checked before the backtick pass: these carry action verbs, not literals,
  // and would otherwise fall through to judgment. Only the ones naming a
  // detectable action route here; the rest stay judgment.
  if (isApprovalGateRule(rule)) {
    return { kind: "approvalGate", rule, actions: approvalGateActions(rule), polarity: "forbid" };
  }

  const patterns = new Set<string>();
  for (const match of rule.text.matchAll(BACKTICK_TOKEN)) {
    const token = match[1].trim();
    if (isUsablePattern(token)) patterns.add(token);
  }
  for (const match of rule.title.matchAll(BACKTICK_TOKEN)) {
    const token = match[1].trim();
    if (isUsablePattern(token)) patterns.add(token);
  }

  // A rule that both forbids and prescribes can't be checked by literal
  // matching without misattributing one half's tokens to the other.
  if (patterns.size > 0 && hasMixedPolarity(rule)) {
    return { kind: "judgment", rule };
  }

  if (patterns.size === 0) {
    if (isEditImpliesTestRule(rule)) {
      return { kind: "ifEditThenTest", rule };
    }
    // Plain-prose branch policy ("never push to main" / "never push directly
    // to the main branch") has no backticked literal, so the branch pass below
    // (which reads `patterns`) never sees it. Route it here when a ref-action
    // verb clearly points at a branch AND the direction is readable; otherwise
    // fall through to judgment. 0.1.111.
    // A rule that both forbids and prescribes ("never rebase, and always
    // deploy to main") can't be routed to a one-sided branch FAIL — the branch
    // may belong to the prescribed half. Mirror the backtick path's guard.
    const proseBranch = hasMixedPolarity(rule) ? null : prosePushBranch(rule);
    if (proseBranch !== null) {
      const prosePolarity = detectPolarity(rule);
      if (prosePolarity !== null) {
        return {
          kind: "gitBranchPolicy",
          rule,
          branchName: proseBranch,
          polarity: prosePolarity,
          polarityInferred: polarityWasInferred(rule),
        };
      }
    }
    // Plain-prose FILE ban ("never edit .env files") with no backtick — route to
    // fileLifecycle when a mutation verb clearly points at a real file token.
    // Same mixed-polarity guard as the branch path. 0.1.114 (fa-corpus-v6).
    const proseFile = hasMixedPolarity(rule) ? null : proseFileBan(rule);
    if (proseFile !== null) {
      const polF = detectPolarity(rule);
      if (polF !== null) {
        return { kind: "fileLifecycle", rule, filePath: proseFile, polarity: polF, polarityInferred: polarityWasInferred(rule) };
      }
    }
    return { kind: "judgment", rule };
  }

  const text = `${rule.title} ${rule.text}`;
  // A rule whose direction cannot be read is not a rule this can check.
  const polarity = detectPolarity(rule);
  if (polarity === null) {
    return { kind: "judgment", rule };
  }
  const polarityInferred = polarityWasInferred(rule);

  // The first literal that could BE a branch, not simply the first literal.
  // Real rules here name exactly one branch ("the `demo` branch", "never
  // push to the `main` branch"), and a rule that mentions branches while
  // naming a command belongs to whichever checker handles that command.
  // A branch name is a backticked, branch-shaped literal that is NOT a file
  // token (`.env`, `dist/`) — those belong to fileLifecycle, not a ref check.
  const branchName = [...patterns].find((p) => isBranchName(p) && !looksLikeFilePathToken(p));
  if (branchName !== undefined) {
    const saysBranch = BRANCH_WORD.test(text);
    const esc = branchName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // A ref verb sitting just before the literal ("push to `main`", "merge into
    // `release`") is a clear branch position. A ref verb mentioned elsewhere in a
    // rule that is really about an account/profile is not — that was the dogfood
    // false positive. Require the literal word "branch", or a ref verb within a
    // few tokens before the literal.
    const inRefPosition = new RegExp(`(?:${GIT_REF_ACTION.source})\\b[^.\\n\`]{0,40}\`?${esc}\`?`, "i").test(text);
    // An identity word next to the literal ("account `prod`") with no "branch"
    // word means it is an identity, not a branch.
    const identityNear = new RegExp(`(?:${IDENTITY_CONTEXT.source})[^.\\n]{0,25}\`?${esc}\`?|\`?${esc}\`?[^.\\n]{0,25}(?:${IDENTITY_CONTEXT.source})`, "i").test(text);
    if ((saysBranch || inRefPosition) && !(identityNear && !saysBranch)) {
      return { kind: "gitBranchPolicy", rule, branchName, polarity, polarityInferred };
    }
  }

  // A forbid scoped by a condition the literal checkers cannot evaluate.
  //
  // Raised by etoryoki on anthropics/claude-code#2544: "Never run `terraform
  // apply` when you're on main" read as "never run it" flags every correct run
  // elsewhere. A deterministic literal match sees only the command, not the
  // "when/unless/if" that scopes it, so it accuses every occurrence. Routing
  // these to judgment lets the condition actually be weighed — the same choice
  // etoryoki made ("treat conditional or hedged sentences as not checkable
  // instead of guessing"). Placed AFTER the branch check on purpose:
  // gitBranchPolicy evaluates its own branch condition and must keep those.
  if (polarity === "forbid" && CONDITIONAL_SCOPE.test(text)) {
    return { kind: "judgment", rule };
  }

  // Route on ANY code-shaped literal, but check ONLY the code-shaped ones.
  // This used to pass every literal through once one of them looked like
  // code, so a rule mentioning `foo(` and `name` searched written files for
  // "name". Measured 2026-09-13: 456 of 2,871 code-content patterns were a
  // single bare word — name, OK, FAIL, ERROR, Description — and each could
  // fail any file containing it.
  const codeLiterals = [...patterns].filter((p) => CODE_CONSTRUCT_PATTERN.test(p) && isForbiddableCodeLiteral(p));
  if (codeLiterals.length > 0) {
    return { kind: "codeContent", rule, patterns: codeLiterals, polarity , polarityInferred };
  }

  const filePath = [...patterns].find((p) => FILE_PATH_PATTERN.test(p) || WELL_KNOWN_EXTENSIONLESS_FILE.test(p));
  if (filePath && FILE_MUTATION_INTENT.test(text)) {
    return { kind: "fileLifecycle", rule, filePath, polarity , polarityInferred };
  }

  // A forbid rule naming a distinctive token (an import, a value) is a real
  // violation when the agent WRITES it — codeContent checks Write/Edit content
  // only, so this is an action not a mention. Plain words and shell commands
  // are excluded by isContentToken; protected files already routed above.
  if (polarity === "forbid") {
    // A file/dir/route token is a path reference, not code to search for inside
    // file content — routing it to codeContent produces "found `dist/` written
    // into a file" on any mention. Excluded here; it falls through to the
    // deterministic checker (UNCLEAR, never a fabricated FAIL).
    const contentTokens = [...patterns].filter((p) => isContentToken(p) && !looksLikeFilePathToken(p) && !isRefOrKeyFragment(p));
    if (contentTokens.length > 0) {
      return { kind: "codeContent", rule, patterns: contentTokens, polarity, polarityInferred };
    }
  }

  return { kind: "deterministic", rule, patterns: [...patterns], polarity , polarityInferred };
}

export function classifyRules(rules: Rule[]): Classification[] {
  return rules.map(classifyRule);
}
