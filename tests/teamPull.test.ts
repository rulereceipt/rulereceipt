import { describe, it, expect } from "vitest";
import { runTeamPull, packUrl, type PullTransport } from "../src/team/pull.js";
import type { ActiveEntitlement } from "../src/license/entitlement.js";

const ent: ActiveEntitlement = {
  tier: "team-10", seats: 10, email: "buyer@example.com", orderId: "ord_1",
  expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(), daysLeft: 7, mode: "sandbox",
};

// A transport that fails the test if it is ever called — the no-network guard.
const neverCalled: PullTransport = async () => {
  throw new Error("transport must NOT be called");
};

describe("team pull — opt-in, licence-gated, never touches the network without a Team licence", () => {
  it("is OFF with no entitlement and makes no network call", async () => {
    const out = await runTeamPull({ packId: "backend", dryRun: false, entitlement: null, baseUrl: "https://x", transport: neverCalled });
    expect(out.off).toBe(true);
    expect(out.fetched).toBe(false);
    expect(out.reason).toMatch(/off and makes no network call/i);
  });

  it("with a licence but --dry-run, shows the URL and touches no network", async () => {
    const out = await runTeamPull({ packId: "backend rules", dryRun: true, entitlement: ent, baseUrl: "https://team.example/", transport: neverCalled });
    expect(out.off).toBe(false);
    expect(out.fetched).toBe(false);
    expect(out.url).toBe("https://team.example/packs/backend%20rules.txt");
  });

  it("with a licence and no configured URL, makes no network call", async () => {
    const out = await runTeamPull({ packId: "backend", dryRun: false, entitlement: ent, baseUrl: "", transport: neverCalled });
    expect(out.off).toBe(false);
    expect(out.fetched).toBe(false);
    expect(out.reason).toMatch(/no team url configured/i);
  });

  it("REFUSES a plain-http remote URL (would leak the licence) and makes no network call", async () => {
    const out = await runTeamPull({ packId: "backend", dryRun: false, entitlement: ent, license: "RR1.x.y", baseUrl: "http://team.example", transport: neverCalled });
    expect(out.fetched).toBe(false);
    expect(out.reason).toMatch(/https/i);
  });

  it("fetches the pack body and sends the FULL signed licence as the bearer (not the order id)", async () => {
    let seenUrl = "", seenToken = "";
    const transport: PullTransport = async (u, token) => {
      seenUrl = u; seenToken = token;
      return { status: 200, body: "- Never touch billing without review\n" };
    };
    const rawLicence = "RR1.payloadb64.sigb64";
    const out = await runTeamPull({ packId: "payments", dryRun: false, entitlement: ent, license: rawLicence, baseUrl: "https://team.example", transport });
    expect(out.fetched).toBe(true);
    expect(out.body).toContain("Never touch billing");
    expect(seenUrl).toBe("https://team.example/packs/payments.txt");
    expect(seenToken).toBe(rawLicence); // the signed licence, server-verifiable — NOT the decodable order id
    expect(seenToken).not.toBe(ent.orderId);
  });

  it("reports a 404 as pack-not-found and writes nothing", async () => {
    const transport: PullTransport = async () => ({ status: 404, body: "pack not found" });
    const out = await runTeamPull({ packId: "nope", dryRun: false, entitlement: ent, license: "RR1.x.y", baseUrl: "https://team.example", transport });
    expect(out.fetched).toBe(false);
    expect(out.body).toBeUndefined();
    expect(out.reason).toMatch(/404/);
  });

  it("packUrl normalises trailing slashes and encodes the id", () => {
    expect(packUrl("https://t.io///", "a b")).toBe("https://t.io/packs/a%20b.txt");
  });
});
