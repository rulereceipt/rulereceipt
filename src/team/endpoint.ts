// The Team endpoints (push → RULERECEIPT_TEAM_ENDPOINT, pull → RULERECEIPT_TEAM_URL)
// carry the FULL signed licence as a bearer credential. Sending that over
// cleartext http would leak it, so the client refuses any non-https endpoint —
// except an explicit localhost, so local development against a dev server works.
export function isSafeTeamEndpoint(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol === "https:") return true;
  if (u.protocol === "http:") {
    const h = u.hostname;
    return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
  }
  return false;
}
