import { describe, expect, it } from "vitest";
import type { AppEnv } from "../src/worker/config";
import { botCheckConfig, botCheckReady, verifyBotToken } from "../src/worker/services/botCheck";

const on = {
  APP_ENV: "production",
  BOT_CHECK: "on",
  TURNSTILE_SITE_KEY: "site",
  TURNSTILE_SECRET_KEY: "secret",
} as AppEnv;

const answering = (status: number, body: unknown) =>
  (async (_url: unknown, init?: RequestInit) => {
    answering.lastBody = String(init?.body);
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
answering.lastBody = "";

describe("bot check with Turnstile on", () => {
  it("passes only when Cloudflare says the proof is good", async () => {
    expect(await verifyBotToken(on, "tok", "1.2.3.4", answering(200, { success: true }))).toBe(
      "passed",
    );
    expect(answering.lastBody).toContain("secret=secret");
    expect(answering.lastBody).toContain("response=tok");
    expect(answering.lastBody).toContain("remoteip=1.2.3.4");
    expect(await verifyBotToken(on, "tok", null, answering(200, { success: false }))).toBe(
      "failed",
    );
  });

  it("never accepts the switched-off token on the live site", async () => {
    const res = await verifyBotToken(on, "bot-check-off", null, answering(200, { success: false }));
    expect(res).toBe("failed");
  });

  it("rejects a missing or oversized proof without calling Cloudflare", async () => {
    const never = (async () => {
      throw new Error("should not be called");
    }) as typeof fetch;
    for (const token of [undefined, "", 7, "x".repeat(3000)]) {
      expect(await verifyBotToken(on, token, null, never)).toBe("failed");
    }
  });

  it("fails closed when Cloudflare cannot be reached or misbehaves", async () => {
    const down = (async () => {
      throw new Error("network");
    }) as typeof fetch;
    expect(await verifyBotToken(on, "tok", null, down)).toBe("unavailable");
    expect(await verifyBotToken(on, "tok", null, answering(500, {}))).toBe("unavailable");
    const noSecret = { ...on, TURNSTILE_SECRET_KEY: undefined } as AppEnv;
    expect(await verifyBotToken(noSecret, "tok", null, answering(200, { success: true }))).toBe(
      "unavailable",
    );
  });
});

describe("bot check configuration", () => {
  it("gives the browser the site key only when the check is on", () => {
    expect(botCheckConfig(on)).toEqual({ siteKey: "site" });
    expect(botCheckConfig({ ...on, BOT_CHECK: "off" } as AppEnv)).toBeNull();
  });

  it("refuses to send codes on the live site unless the real check is fully configured", () => {
    expect(botCheckReady(on)).toBe(true);
    expect(botCheckReady({ ...on, BOT_CHECK: "off" } as AppEnv)).toBe(false);
    expect(botCheckReady({ ...on, BOT_CHECK: undefined } as AppEnv)).toBe(false);
    expect(botCheckReady({ ...on, TURNSTILE_SECRET_KEY: undefined } as AppEnv)).toBe(false);
    expect(botCheckReady({ ...on, APP_ENV: "local", BOT_CHECK: "off" } as AppEnv)).toBe(true);
  });
});
