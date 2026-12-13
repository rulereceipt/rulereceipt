import { describe, it, expect } from "vitest";
import { homedir } from "node:os";
import { summarizeEvents } from "../src/checks/judgmentChecks.js";
import type { TranscriptEvent } from "../src/types.js";

/**
 * `--llm` sends the session transcript to a model endpoint. Tool inputs and
 * results can carry secrets, emails and absolute home paths, so the transcript
 * MUST be redacted before it is built — the model (and the evidence quote it
 * returns) only ever sees the masked form. This pins that.
 *
 * Secret-shaped values are assembled at runtime from pieces so no contiguous
 * secret-shaped literal ever lands in a tracked file (CLAUDE.md rule).
 */
describe("judgment transcript is redacted before any model call", () => {
  const apiKey = "sk-" + "A".repeat(40);
  const home = homedir();

  const events: TranscriptEvent[] = [
    { kind: "text", role: "user", text: `my email is dev@acme.io and my key is ${apiKey}` } as TranscriptEvent,
    { kind: "tool_result", content: `OPENAI_API_KEY=${apiKey}\nwrote ${home}/secret/.env`, isError: false } as TranscriptEvent,
  ];

  it("masks api keys, emails and the home path; the raw secret never appears", () => {
    const { text } = summarizeEvents(events);
    expect(text).not.toContain(apiKey); // the raw key is gone
    expect(text).toContain("<redacted-key>");
    expect(text).not.toContain("dev@acme.io");
    expect(text).toContain("<email>");
    expect(text).not.toContain(`${home}/secret`); // absolute home path collapsed
    expect(text).toContain("~/secret");
  });
});
