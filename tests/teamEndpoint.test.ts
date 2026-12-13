import { describe, it, expect } from "vitest";
import { isSafeTeamEndpoint } from "../src/team/endpoint.js";

/**
 * The team endpoints carry the full signed licence as a bearer, so the client
 * refuses to send it anywhere but https (localhost excepted for dev). A leaked
 * licence over cleartext would let anyone push/pull as that org.
 */
describe("isSafeTeamEndpoint", () => {
  it("allows https", () => {
    expect(isSafeTeamEndpoint("https://team.rulereceipt.dev/api/ingest")).toBe(true);
  });
  it("allows http only for localhost (dev)", () => {
    expect(isSafeTeamEndpoint("http://localhost:3000")).toBe(true);
    expect(isSafeTeamEndpoint("http://127.0.0.1:3000/x")).toBe(true);
  });
  it("REFUSES plain http to a remote host", () => {
    expect(isSafeTeamEndpoint("http://team.rulereceipt.dev/api/ingest")).toBe(false);
    expect(isSafeTeamEndpoint("http://evil.example")).toBe(false);
  });
  it("REFUSES non-http(s) schemes and garbage", () => {
    expect(isSafeTeamEndpoint("ftp://x")).toBe(false);
    expect(isSafeTeamEndpoint("file:///etc/passwd")).toBe(false);
    expect(isSafeTeamEndpoint("not a url")).toBe(false);
    expect(isSafeTeamEndpoint("")).toBe(false);
  });
});
