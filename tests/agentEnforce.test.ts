import { describe, it, expect } from "vitest";
import { buildAgentEnforcement, renderAgentEnforcement, NO_NATIVE_DENY } from "../src/agentEnforce.js";
import type { HookPlan } from "../src/hookGen.js";

/**
 * `check --hooks` for agents other than Claude Code (feature 15). The honesty
 * bar is the same as blockHint's: emit a native deny ONLY where the agent really
 * has one that expresses the rule. Verified 2026-12-02:
 *   - Copilot CLI: `--deny-tool 'shell(<cmd>)'` is documented and deny overrides
 *     allow — so a shell-command deny translates cleanly.
 *   - Codex / Gemini CLI / Cursor: no reliable per-command deny (approval+sandbox
 *     only / string-match being deprecated / bypassable denylist) — so we do NOT
 *     dress one up; we steer to the agent-agnostic git guard + `check` in CI.
 */

function plan(over: Partial<HookPlan> = {}): HookPlan {
  return {
    deny: [],
    ask: [],
    guardRules: [],
    nativeImpossible: [],
    afterRunOnly: [],
    considered: 1,
    ...over,
  };
}

describe("buildAgentEnforcement", () => {
  it("translates a shell-command deny into a Copilot --deny-tool 'shell(...)'", () => {
    const e = buildAgentEnforcement(plan({ deny: [{ entry: "Bash(git push:*)", rules: ["1"], note: "cc note" }] }));
    expect(e.copilot).toHaveLength(1);
    expect(e.copilot[0].flag).toBe("copilot --deny-tool 'shell(git push)'");
    expect(e.copilot[0].rules).toEqual(["1"]);
  });

  it("does NOT invent a Copilot path deny from an Edit/Write entry", () => {
    const e = buildAgentEnforcement(plan({ deny: [{ entry: "Edit(/repo/.env)", rules: ["2"], note: "cc" }, { entry: "Write(/repo/.env)", rules: ["2"], note: "cc" }] }));
    expect(e.copilot).toEqual([]); // a path isn't a reliable Copilot deny → git guard instead
  });

  it("lists Codex, Gemini CLI and Cursor as having no reliable native deny, each with its reason", () => {
    const e = buildAgentEnforcement(plan({ deny: [{ entry: "Bash(git push:*)", rules: ["1"], note: "cc" }] }));
    const agents = e.noNativeDeny.map((x) => x.agent);
    expect(agents).toEqual(["Codex", "Gemini CLI", "Cursor"]);
    // the reason must name the real mechanism, not a vague "unsupported"
    expect(e.noNativeDeny.find((x) => x.agent === "Codex")!.reason).toMatch(/approval|sandbox/i);
    expect(e.noNativeDeny.find((x) => x.agent === "Gemini CLI")!.reason).toMatch(/string|deprecat|policy/i);
    expect(e.noNativeDeny.find((x) => x.agent === "Cursor")!.reason).toMatch(/bypass|allowlist|removed/i);
  });

  it("reports nothing to enforce for other agents when there is no preventable command/guard rule", () => {
    const e = buildAgentEnforcement(plan({ afterRunOnly: [{ id: "9", title: "surface bad news first" }] }));
    expect(e.copilot).toEqual([]);
    expect(e.noNativeDeny).toEqual([]); // don't lecture about agents when nothing is blockable anyway
  });

  it("surfaces the agent-agnostic path (guard + CI) whenever something IS preventable", () => {
    const e = buildAgentEnforcement(plan({ guardRules: [{ id: "1", title: "never push to main" }] }));
    expect(e.agentAgnostic).toBe(true);
    expect(e.noNativeDeny.length).toBe(3);
  });
});

describe("renderAgentEnforcement", () => {
  it("prints the Copilot flag and steers the rest to the git guard + check", () => {
    const out = renderAgentEnforcement(
      buildAgentEnforcement(plan({ deny: [{ entry: "Bash(git push:*)", rules: ["1"], note: "cc" }], guardRules: [{ id: "1", title: "never push to main" }] }))
    ).join("\n");
    expect(out).toContain("Copilot CLI");
    expect(out).toContain("--deny-tool 'shell(git push)'");
    expect(out).toContain("rulereceipt protect --git");
    expect(out).toContain("rulereceipt check");
    // Each no-native-deny agent is named honestly, not promised a block.
    for (const a of NO_NATIVE_DENY) expect(out).toContain(a.agent);
  });

  it("is empty when nothing is enforceable for other agents", () => {
    expect(renderAgentEnforcement(buildAgentEnforcement(plan({ afterRunOnly: [{ id: "9", title: "x" }] })))).toEqual([]);
  });
});
