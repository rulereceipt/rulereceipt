// Stable repo + developer identifiers for the Team push payload. Both are
// HASHED by buildTeamPayload before anything leaves the machine — never sent
// raw. All local; no network.
import { execFileSync } from "node:child_process";

function git(cwd: string, args: string[]): string {
  try {
    return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

/**
 * A STABLE identifier for this repo: the git remote URL if present (stable
 * across clones of the same repo), else the repo root path, else cwd. Hashed
 * before sending, so this value itself never leaves the machine.
 */
export function repoIdentity(cwd: string): string {
  return git(cwd, ["config", "--get", "remote.origin.url"]) || git(cwd, ["rev-parse", "--show-toplevel"]) || cwd;
}

/** The developer's git email (hashed before sending). */
export function developerEmail(cwd: string): string {
  return git(cwd, ["config", "--get", "user.email"]) || "unknown";
}
