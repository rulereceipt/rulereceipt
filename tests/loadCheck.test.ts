import { describe, it, expect } from "vitest";
import {
  estimateTokens,
  buildAgentLoad,
  CODEX_LIMIT_BYTES,
  type LoadFile,
} from "../src/loadCheck.js";

const RULE_LINE = "Never force-push to the main branch under any circumstances.";
function file(over: Partial<LoadFile>): LoadFile {
  const text = over.text ?? `# Rules\n\n## 1. No force push\n${RULE_LINE}\n`;
  return {
    path: over.path ?? "/proj/CLAUDE.md",
    scope: over.scope ?? "project",
    bytes: over.bytes ?? Buffer.byteLength(text, "utf-8"),
    text,
    conditional: over.conditional ?? false,
  };
}

describe("load check — token estimate", () => {
  it("estimates ~4 characters per token and never returns a negative", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("abcde")).toBe(2); // ceil(5/4)
    expect(estimateTokens("a".repeat(4000))).toBe(1000);
  });
});

describe("load check — per agent", () => {
  it("sums always-on bytes/tokens and marks verified when a session shows the rules in context", () => {
    const f = file({});
    const a = buildAgentLoad("claude-code", "Claude Code", [f], { found: true, text: `blah\n${RULE_LINE}\nmore` }, true);
    expect(a.files).toHaveLength(1);
    expect(a.alwaysOnBytes).toBe(f.bytes);
    expect(a.tokensPerTurn).toBe(estimateTokens(f.text));
    expect(a.verified).toBe("verified");
  });

  it("a conditional (path-scoped) file does NOT count toward tokens/turn", () => {
    const always = file({ path: "/proj/CLAUDE.md" });
    const sub = file({ path: "/proj/packages/api/CLAUDE.md", conditional: true, text: "## sub\nSome subfolder-only rule text that is long enough.\n" });
    const a = buildAgentLoad("claude-code", "Claude Code", [always, sub], { found: false }, true);
    expect(a.conditionalFiles).toBe(1);
    expect(a.tokensPerTurn).toBe(estimateTokens(always.text)); // sub excluded
    expect(a.alwaysOnBytes).toBe(always.bytes);
  });

  it("Codex AGENTS.md over 32 KiB reports the truncation and dropped bytes/tokens", () => {
    const big = "x".repeat(CODEX_LIMIT_BYTES + 4096);
    const f = file({ path: "/proj/AGENTS.md", text: big });
    const a = buildAgentLoad("codex", "Codex", [f], { found: false }, true);
    expect(a.codex).toBeTruthy();
    expect(a.codex!.limitBytes).toBe(CODEX_LIMIT_BYTES);
    expect(a.codex!.droppedBytes).toBe(4096);
    expect(a.codex!.droppedTokens).toBe(estimateTokens("x".repeat(4096)));
  });

  it("a Codex AGENTS.md UNDER the limit reports no truncation", () => {
    const f = file({ path: "/proj/AGENTS.md", text: "## ok\nShort agents file, well under the limit here.\n" });
    const a = buildAgentLoad("codex", "Codex", [f], { found: false }, true);
    expect(a.codex).toBeNull();
  });

  it("no files + other rules exist -> no-rules verdict with the 'reads nothing' note", () => {
    const a = buildAgentLoad("cursor", "Cursor", [], { found: false }, true);
    expect(a.verified).toBe("no-rules");
    expect(a.tokensPerTurn).toBe(0);
    expect(a.readsNothingNote).toBeTruthy();
  });

  it("session found but rules NOT in it -> unverified-session (not a failure)", () => {
    const a = buildAgentLoad("claude-code", "Claude Code", [file({})], { found: true, text: "a session with no rules text at all" }, true);
    expect(a.verified).toBe("unverified-session");
  });

  it("no session at all -> unverified-nosession", () => {
    const a = buildAgentLoad("claude-code", "Claude Code", [file({})], { found: false }, true);
    expect(a.verified).toBe("unverified-nosession");
  });
});
