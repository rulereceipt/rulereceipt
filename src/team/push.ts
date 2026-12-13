// `team push` orchestration. Runs the SAME deterministic check `check` runs on
// the latest session, builds the counts-only payload, and (only with a valid
// entitlement AND an explicit non-dry-run AND a configured endpoint) sends it.
// Without a valid Team entitlement it is OFF and makes NO network call — the
// free CLI stays 100% local. LLM is never used here (opinions never count).
import { loadActiveEntitlement, loadStoredLicense, type ActiveEntitlement } from "../license/entitlement.js";
import { isSafeTeamEndpoint } from "./endpoint.js";
import { buildTeamPayload, type TeamPayload } from "./payload.js";
import { repoIdentity, developerEmail } from "./identity.js";
import { loadRules } from "../rules.js";
import { findLatestSession } from "../adapters/index.js";
import { evaluateSession } from "../evaluate.js";
import type { Rule, CheckResult } from "../types.js";

function unclearForLlm(rule: Rule): CheckResult {
  return {
    ruleId: rule.id,
    ruleTitle: rule.title,
    ruleSource: rule.source,
    status: "UNCLEAR",
    needsHuman: true,
    evidence: "needs human review / opinion-only (--llm); never counted as followed or broken",
  };
}

export type Transport = (endpoint: string, body: string, authToken: string) => Promise<{ status: number }>;

export interface PushOptions {
  cwd: string;
  dryRun: boolean;
  cliVersion: string;
  now?: Date;
  transport?: Transport;
  /** Injected entitlement (tests). undefined ⇒ loadActiveEntitlement(). */
  entitlement?: ActiveEntitlement | null;
  /** Trusted-key override forwarded to loadActiveEntitlement (tests). */
  keysOverride?: string[];
  /** The raw signed licence to present as the bearer (tests). undefined ⇒ loadStoredLicense(). */
  license?: string;
}

export interface PushOutcome {
  /** No valid entitlement ⇒ team off, nothing sent, no network touched. */
  off: boolean;
  reason?: string;
  payload?: TeamPayload;
  sent?: boolean;
  endpoint?: string;
  status?: number;
}

export async function runTeamPush(opts: PushOptions): Promise<PushOutcome> {
  const ent =
    opts.entitlement !== undefined ? opts.entitlement : loadActiveEntitlement(opts.now, process.env, opts.keysOverride);
  if (!ent) {
    return {
      off: true,
      reason: "No valid Team licence on this machine — team features are off. The free CLI stays fully local. Run `rulereceipt activate <key>` with a current key.",
    };
  }

  const cwd = opts.cwd;
  const latest = findLatestSession(cwd);
  if (!latest) {
    return { off: false, reason: "No coding session found for this project to report on." };
  }
  const events = latest.adapter.parse(latest.file);
  const rules = loadRules(cwd, latest.adapter.tool);
  const { results } = await evaluateSession(cwd, rules, events, false, unclearForLlm);

  const payload = buildTeamPayload({
    licenseId: ent.orderId,
    agent: latest.adapter.tool,
    repoIdentity: repoIdentity(cwd),
    developerEmail: developerEmail(cwd),
    cliVersion: opts.cliVersion,
    results,
    date: opts.now,
  });

  if (opts.dryRun) return { off: false, payload, sent: false };

  const endpoint = process.env.RULERECEIPT_TEAM_ENDPOINT?.trim();
  if (!endpoint) {
    return { off: false, payload, sent: false, reason: "No endpoint configured (set RULERECEIPT_TEAM_ENDPOINT). Payload built but NOT sent." };
  }
  if (!isSafeTeamEndpoint(endpoint)) {
    return { off: false, payload, sent: false, reason: "RULERECEIPT_TEAM_ENDPOINT must be https (or http://localhost for dev) — refusing to send your licence over an insecure connection." };
  }
  // The bearer is the FULL signed licence, not the order id — the server
  // verifies its Ed25519 signature, so the token is unforgeable. (The order id
  // is embedded and decodable in the payload; it is not a secret and must never
  // be the credential.)
  const authToken = opts.license ?? loadStoredLicense()?.license;
  if (!authToken) {
    return { off: false, payload, sent: false, reason: "Licence key not found locally — run `rulereceipt activate <key>` again." };
  }
  const transport: Transport =
    opts.transport ??
    (async (url, body, token) => {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body,
      });
      return { status: r.status };
    });
  const res = await transport(endpoint, JSON.stringify(payload), authToken);
  return { off: false, payload, sent: res.status >= 200 && res.status < 300, endpoint, status: res.status };
}
