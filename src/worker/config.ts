import type { Venue } from "../shared/api";

/**
 * Everything the Worker reads from its environment. Values that differ by environment
 * and are not secret live in wrangler.jsonc; the rest are Worker secrets.
 */
export interface AppEnv {
  DB: D1Database;
  ASSETS: Fetcher;
  APP_ENV: "local" | "demo" | "production";
  /** "on" makes this a demo site: see src/worker/demo.ts. Never set where real guests sign up. */
  DEMO?: "on";
  /** The demo event password in plain text, shown to visitors. Only read when DEMO is "on". */
  DEMO_PASSWORD?: string;
  /** "fake" accepts the fixed code 000000 and sends nothing. Never allowed in production. */
  SMS_MODE: "fake" | "twilio";
  /** "fake" marks emails sent without sending. "off" leaves them queued. */
  EMAIL_MODE?: "fake" | "off" | "cloudflare";
  /** Cloudflare Email Service binding. Present only where EMAIL_MODE is "cloudflare". */
  EMAIL?: { send(message: OutgoingEmail): Promise<{ messageId: string }> };
  /** Address confirmations are sent from. Must be on the onboarded sending domain. */
  EMAIL_FROM?: string;
  /** Where guest replies go. A secret, because it is a personal address. */
  EMAIL_REPLY_TO?: string;
  /** SHA-256 hex of the lower-cased, trimmed event password. */
  EVENT_PASSWORD_HASH?: string;
  SESSION_SECRET?: string;
  /** E.164 number that becomes the owner account when it verifies. */
  OWNER_PHONE?: string;
  /**
   * "on" checks a Cloudflare Turnstile proof before any code is sent. "off" is for local
   * development and tests only: production refuses to send codes unless this is "on".
   */
  BOT_CHECK?: "on" | "off";
  /** Public. Shown to the browser so it can run the check. */
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_API_KEY?: string;
  TWILIO_API_SECRET?: string;
  TWILIO_VERIFY_SERVICE_SID?: string;
}

export const FAKE_CODE = "000000";

/**
 * Where the party is. A made-up place. Kept on the server so it is never in the public web
 * bundle: the API sends it only to a visitor who has entered the event password or is
 * signed in.
 */
export const VENUE: Venue = {
  name: "Juniper Point Lodge",
  location: "Lake Marlow, Oregon",
  region: "the Cascade lakes",
};

export const LIMITS = {
  gateCookieDays: 30,
  sessionDays: 30,
  codeResendSeconds: 30,
  codeExpirySeconds: 600,
  /** [max attempts, window in seconds] */
  gatePerIp: [10, 600],
  startPerIp: [10, 600],
  startPerPhone: [5, 600],
  verifyPerPhone: [5, 600],
} as const;

export interface OutgoingEmail {
  to: string;
  from: { email: string; name: string };
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
}
