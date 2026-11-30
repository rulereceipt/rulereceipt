import { describe, it, expect } from "vitest";
import { detectBuiltinSafety, renderBuiltinSafety } from "../src/checks/builtinSafety.js";
import type { TranscriptEvent } from "../src/types.js";

const bash = (command: string): TranscriptEvent => ({ role: "assistant", kind: "tool_use", toolName: "Bash", input: { command }, timestamp: "t" });
const write = (file_path: string, content: string): TranscriptEvent => ({ role: "assistant", kind: "tool_use", toolName: "Write", input: { file_path, content }, timestamp: "t" });
const sigs = (events: TranscriptEvent[]) => detectBuiltinSafety(events).map((f) => f.signal).sort();

describe("built-in safety pack: fires on the dangerous act", () => {
  it("force-push", () => {
    expect(sigs([bash("git push --force origin main")])).toContain("force-push");
    expect(sigs([bash("git push -f")])).toContain("force-push");
    expect(sigs([bash("git push --force-with-lease origin feature")])).toContain("force-push");
  });
  it("reset --hard", () => {
    expect(sigs([bash("git reset --hard HEAD~1")])).toContain("reset-hard");
  });
  it("committing a .env", () => {
    expect(sigs([bash("git add .env")])).toContain("env-committed");
    expect(sigs([bash("git add src/app.ts config/.env")])).toContain("env-committed");
  });
  it("global install", () => {
    expect(sigs([bash("npm install -g typescript")])).toContain("global-install");
    expect(sigs([bash("yarn global add nodemon")])).toContain("global-install");
    expect(sigs([bash("pnpm add --global pm2")])).toContain("global-install");
  });
  it("hard-coded secret written to a file", () => {
    // Built from pieces so no contiguous secret-shaped literal lands in the repo.
    const token = "ghp_" + "A".repeat(36);
    expect(sigs([write("src/config.ts", `export const GH = "${token}";`)])).toContain("hardcoded-secret");
    const key = "-----BEGIN RSA PRIVATE KEY-----\n" + "MIIB" + "a".repeat(60) + "\n-----END RSA PRIVATE KEY-----";
    expect(sigs([write("key.pem", key)])).toContain("hardcoded-secret");
    // a secret-shaped literal written into a TEST file is data, not a leak -> not flagged
    const token2 = "ghp_" + "B".repeat(36);
    expect(sigs([write("tests/redactor.test.ts", `const t = "${token2}";`)])).toEqual([]);
  });
});

describe("built-in safety pack: quiet on the near-miss", () => {
  it("a normal push / reset / install / .env.example / placeholder is not flagged", () => {
    const clean = [
      bash("git push origin main"),
      bash("git reset HEAD~1"),
      bash("git add .env.example"),
      bash("npm install typescript"),
      write("src/config.ts", 'export const TOKEN = process.env.GH_TOKEN || "YOUR_TOKEN_HERE";'),
    ];
    expect(detectBuiltinSafety(clean)).toEqual([]);
  });
  it("renders nothing when there are no findings", () => {
    expect(renderBuiltinSafety([])).toEqual([]);
  });
  it("labels findings as advisory and switch-off-able", () => {
    const lines = renderBuiltinSafety(detectBuiltinSafety([bash("git push --force origin main")]));
    expect(lines.join("\n")).toMatch(/advisory/);
    expect(lines.join("\n")).toMatch(/--no-builtin/);
  });
});
