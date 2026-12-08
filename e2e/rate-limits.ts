import { execFileSync } from "node:child_process";

/** Clears the local database's code-request counters. Local database only. */
export function resetRateLimits() {
  execFileSync(
    "npx",
    ["wrangler", "d1", "execute", "DB", "--local", "--command", "DELETE FROM rate_limits"],
    { stdio: "ignore" },
  );
}
