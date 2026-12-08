import { type AppEnv, FAKE_CODE } from "../config";

export type StartResult = "sent" | "invalid_phone" | "rate_limited" | "failed";
export type CheckResult = "approved" | "wrong" | "expired" | "rate_limited" | "failed";

/** Sends and checks one-time codes. Twilio in production, a fixed code elsewhere. */
export interface CodeService {
  start(phone: string): Promise<StartResult>;
  check(phone: string, code: string): Promise<CheckResult>;
}

const fake: CodeService = {
  async start() {
    return "sent";
  },
  async check(_phone, code) {
    return code === FAKE_CODE ? "approved" : "wrong";
  },
};

function twilio(env: AppEnv): CodeService {
  const base = `https://verify.twilio.com/v2/Services/${env.TWILIO_VERIFY_SERVICE_SID}`;
  const auth = `Basic ${btoa(`${env.TWILIO_API_KEY}:${env.TWILIO_API_SECRET}`)}`;
  const post = async (path: string, body: Record<string, string>) => {
    const res = await fetch(`${base}/${path}`, {
      method: "POST",
      headers: { Authorization: auth, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body),
    });
    const json = (await res.json().catch(() => ({}))) as { status?: string; code?: number };
    return { http: res.status, status: json.status, code: json.code };
  };
  return {
    async start(phone) {
      const r = await post("Verifications", { To: phone, Channel: "sms" });
      if (r.http === 201) return "sent";
      if (r.code === 60200 || r.code === 60205 || r.code === 21211) return "invalid_phone";
      if (r.code === 60203 || r.http === 429) return "rate_limited";
      // Log the provider code only. Never the phone number.
      console.error("verify start failed", r.http, r.code);
      return "failed";
    },
    async check(phone, code) {
      const r = await post("VerificationCheck", { To: phone, Code: code });
      if (r.http === 200) return r.status === "approved" ? "approved" : "wrong";
      // Twilio removes a verification once it expires or is used, then answers 404.
      if (r.http === 404) return "expired";
      if (r.code === 60202 || r.http === 429) return "rate_limited";
      console.error("verify check failed", r.http, r.code);
      return "failed";
    },
  };
}

/** Returns null when sign-in must not run in this environment as configured. */
export function codeService(env: AppEnv): CodeService | null {
  if (env.SMS_MODE === "twilio") {
    const ready =
      env.TWILIO_ACCOUNT_SID &&
      env.TWILIO_API_KEY &&
      env.TWILIO_API_SECRET &&
      env.TWILIO_VERIFY_SERVICE_SID;
    return ready ? twilio(env) : null;
  }
  // The fixed code must never be accepted on the live site.
  if (env.APP_ENV === "production") return null;
  return fake;
}
