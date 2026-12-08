import { resetRateLimits } from "./rate-limits";

/**
 * Rate-limit counters live in the local database and outlast a test run. Clearing them
 * here lets the suite be run again straight away. Local database only.
 */
export default function globalSetup() {
  resetRateLimits();
}
