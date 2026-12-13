// `team pull <pack>` orchestration. Fetches a shared rule pack your org
// published to the Team dashboard and writes it locally. Like `team push`, it
// is OPT-IN and licence-gated: without a valid Team entitlement it is OFF and
// makes NO network call, so the free CLI stays 100% local. It RECEIVES the
// org's own rules text (never code or transcripts) over a bearer-authenticated
// GET; the server side is GET /packs/<id>.txt (private service).
import { loadActiveEntitlement, loadStoredLicense, type ActiveEntitlement } from "../license/entitlement.js";
import { isSafeTeamEndpoint } from "./endpoint.js";

export type PullTransport = (url: string, authToken: string) => Promise<{ status: number; body: string }>;

export interface PullOptions {
  packId: string;
  dryRun: boolean;
  now?: Date;
  /** Injected entitlement (tests). undefined ⇒ loadActiveEntitlement(). */
  entitlement?: ActiveEntitlement | null;
  /** Trusted-key override forwarded to loadActiveEntitlement (tests). */
  keysOverride?: string[];
  /** Base URL of the Team service (tests). undefined ⇒ RULERECEIPT_TEAM_URL. */
  baseUrl?: string;
  /** The raw signed licence to present as the bearer (tests). undefined ⇒ loadStoredLicense(). */
  license?: string;
  transport?: PullTransport;
}

export interface PullOutcome {
  /** No valid entitlement ⇒ team off, nothing fetched, no network touched. */
  off: boolean;
  fetched: boolean;
  packId: string;
  reason?: string;
  url?: string;
  status?: number;
  body?: string;
}

/** The exact URL a pull WOULD hit for a given base + pack id (no trailing slash issues). */
export function packUrl(base: string, packId: string): string {
  return `${base.replace(/\/+$/, "")}/packs/${encodeURIComponent(packId)}.txt`;
}

export async function runTeamPull(opts: PullOptions): Promise<PullOutcome> {
  const ent =
    opts.entitlement !== undefined ? opts.entitlement : loadActiveEntitlement(opts.now, process.env, opts.keysOverride);
  if (!ent) {
    return {
      off: true,
      fetched: false,
      packId: opts.packId,
      reason:
        "No valid Team licence on this machine — team pull is off and makes no network call. The free CLI stays fully local. Run `rulereceipt activate <key>` with a current key.",
    };
  }

  const base = (opts.baseUrl ?? process.env.RULERECEIPT_TEAM_URL)?.trim();
  if (!base) {
    return {
      off: false,
      fetched: false,
      packId: opts.packId,
      reason: "No Team URL configured (set RULERECEIPT_TEAM_URL). Nothing fetched.",
    };
  }
  if (!isSafeTeamEndpoint(base)) {
    return {
      off: false,
      fetched: false,
      packId: opts.packId,
      reason: "RULERECEIPT_TEAM_URL must be https (or http://localhost for dev) — refusing to send your licence over an insecure connection.",
    };
  }
  const url = packUrl(base, opts.packId);

  // Dry run: show exactly what it WOULD request, touch no network.
  if (opts.dryRun) {
    return { off: false, fetched: false, packId: opts.packId, url };
  }

  // Bearer = the FULL signed licence (server verifies the Ed25519 signature);
  // the order id is decodable from the payload and must never be the credential.
  const authToken = opts.license ?? loadStoredLicense()?.license;
  if (!authToken) {
    return { off: false, fetched: false, packId: opts.packId, url, reason: "Licence key not found locally — run `rulereceipt activate <key>` again." };
  }
  const transport: PullTransport =
    opts.transport ??
    (async (u, token) => {
      const r = await fetch(u, { headers: { authorization: `Bearer ${token}` } });
      return { status: r.status, body: await r.text() };
    });
  const res = await transport(url, authToken);
  if (res.status < 200 || res.status >= 300) {
    return {
      off: false,
      fetched: false,
      packId: opts.packId,
      url,
      status: res.status,
      reason:
        res.status === 404
          ? `No pack "${opts.packId}" found for your org (404).`
          : res.status === 401
            ? "The server rejected the licence (401). Re-activate with a current key."
            : `The server returned ${res.status}. Nothing written.`,
    };
  }
  return { off: false, fetched: true, packId: opts.packId, url, status: res.status, body: res.body };
}
