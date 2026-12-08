import { BOT_CHECK_OFF_TOKEN } from "../../shared/api";
import type { AppEnv } from "../config";

export type BotCheckResult = "passed" | "failed" | "unavailable";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** What the browser needs to run the check, or null where the check is off. */
export function botCheckConfig(env: AppEnv): { siteKey: string } | null {
  return env.BOT_CHECK === "on" && env.TURNSTILE_SITE_KEY
    ? { siteKey: env.TURNSTILE_SITE_KEY }
    : null;
}

/**
 * True when codes may be sent in this environment as configured. The live site must have
 * the real check: without it a script that knew the event password could make us text
 * strangers and run up the bill.
 */
export function botCheckReady(env: AppEnv): boolean {
  if (env.BOT_CHECK === "on") return Boolean(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY);
  return env.APP_ENV !== "production";
}

/**
 * Confirms a Turnstile proof with Cloudflare. If Cloudflare cannot be reached the answer
 * is "unavailable", never "passed": no text is sent on an unproven request.
 */
export async function verifyBotToken(
  env: AppEnv,
  token: unknown,
  ip: string | null,
  fetcher: typeof fetch = fetch,
): Promise<BotCheckResult> {
  if (typeof token !== "string" || token.length === 0 || token.length > 2048) return "failed";
  if (env.BOT_CHECK !== "on") return token === BOT_CHECK_OFF_TOKEN ? "passed" : "failed";
  if (!env.TURNSTILE_SECRET_KEY) return "unavailable";
  try {
    const res = await fetcher(VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        secret: env.TURNSTILE_SECRET_KEY,
        response: token,
        ...(ip ? { remoteip: ip } : {}),
      }),
    });
    if (!res.ok) return "unavailable";
    const body = (await res.json()) as { success?: boolean };
    return body.success === true ? "passed" : "failed";
  } catch {
    return "unavailable";
  }
}
