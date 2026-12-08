import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { Client, uniquePhone } from "./helpers";

describe("event password gate", () => {
  it("starts every visitor at the invite step", async () => {
    const res = await new Client().get("/api/state");
    expect(res.body).toMatchObject({ gate: false, me: null, nextStep: "invite", locked: false });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("rejects a wrong password and sets no cookie", async () => {
    const c = new Client();
    const res = await c.post("/api/gate", { password: "nope" });
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("wrong_password");
    expect(c.hasCookie("rsvp_gate")).toBe(false);
  });

  it("accepts the password in any case with stray spaces, then moves to the phone step", async () => {
    const c = new Client();
    expect((await c.post("/api/gate", { password: "  LetMeIn " })).status).toBe(200);
    expect((await c.get("/api/state")).body).toMatchObject({ gate: true, nextStep: "phone" });
  });

  it("keeps the venue from anyone who has not entered the password", async () => {
    const c = new Client();
    const before = await c.get("/api/state");
    expect(before.body.venue).toBeNull();
    expect(before.text).not.toMatch(/Juniper|Marlow|Cascade/);
    const wrong = await c.post("/api/gate", { password: "nope" });
    expect(wrong.text).not.toMatch(/Juniper|Marlow|Cascade/);

    const opened = await c.passGate();
    expect(opened.body).toEqual({
      ok: true,
      venue: {
        name: "Juniper Point Lodge",
        location: "Lake Marlow, Oregon",
        region: "the Cascade lakes",
      },
    });
    expect((await c.get("/api/state")).body.venue).toEqual(opened.body.venue);
  });

  it("gives a signed-in guest the venue without the password cookie", async () => {
    const c = new Client();
    await c.signIn();
    const session = c.cookie("rsvp_session");
    const res = await new Client().request("GET", "/api/state", undefined, {
      Cookie: `rsvp_session=${session}`,
    });
    expect(res.body.me).not.toBeNull();
    expect(res.body.venue?.name).toBe("Juniper Point Lodge");
  });

  it("refuses a forged gate cookie", async () => {
    const c = new Client();
    const forged = `${Date.now() + 1e9}.${"0".repeat(64)}`;
    const res = await c.request("GET", "/api/state", undefined, { Cookie: `rsvp_gate=${forged}` });
    expect(res.body.gate).toBe(false);
  });

  it("limits password guessing per address", async () => {
    const c = new Client();
    for (let i = 0; i < 10; i++) await c.post("/api/gate", { password: `guess-${i}` });
    const res = await c.post("/api/gate", { password: "letmein" });
    expect(res.status).toBe(429);
    expect(res.body.retryAfterSeconds).toBeGreaterThan(0);
    expect(res.headers.get("Retry-After")).toBeTruthy();
  });
});

describe("phone verification", () => {
  it("will not send a code before the gate is passed", async () => {
    const res = await new Client().post("/api/auth/start", { phone: uniquePhone() });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("gate_required");
  });

  it("sends no code without a valid bot-check proof", async () => {
    const c = new Client();
    await c.passGate();
    const phone = uniquePhone();
    for (const botToken of [undefined, "", "wrong", 42]) {
      const res = await c.post("/api/auth/start", { phone, botToken });
      expect(res.status).toBe(403);
      expect(res.body.error).toBe("bot_check_failed");
    }
    // None of those attempts counted as a send: the first real request is not rate limited.
    const ok = await c.post("/api/auth/start", { phone, botToken: "bot-check-off" });
    expect(ok.status).toBe(200);
  });

  it("tells the app whether a bot check runs here", async () => {
    expect((await new Client().get("/api/state")).body.botCheck).toBeNull();
  });

  it("rejects numbers that are not in international format", async () => {
    const c = new Client();
    await c.passGate();
    for (const phone of ["3525550100", "+1", "+0123456789", 42, undefined]) {
      expect(
        (await c.post("/api/auth/start", { phone, botToken: "bot-check-off" })).body.error,
      ).toBe("invalid_phone");
    }
  });

  it("returns server-owned timings and enforces the resend wait", async () => {
    const c = new Client();
    await c.passGate();
    const phone = uniquePhone();
    const first = await c.post("/api/auth/start", { phone, botToken: "bot-check-off" });
    expect(first.body).toEqual({ ok: true, resendAfterSeconds: 30, expiresInSeconds: 600 });
    const again = await c.post("/api/auth/start", { phone, botToken: "bot-check-off" });
    expect(again.status).toBe(429);
    expect(again.body.retryAfterSeconds).toBeLessThanOrEqual(30);
  });

  it("rejects a wrong code, then locks out after five attempts", async () => {
    const c = new Client();
    await c.passGate();
    const phone = uniquePhone();
    await c.post("/api/auth/start", { phone, botToken: "bot-check-off" });
    for (let i = 0; i < 5; i++) {
      const res = await c.post("/api/auth/verify", { phone, code: "123456" });
      expect(res.body.error).toBe("wrong_code");
    }
    const locked = await c.post("/api/auth/verify", { phone, code: "000000" });
    expect(locked.status).toBe(429);
    expect(c.hasCookie("rsvp_session")).toBe(false);
  });

  it("creates the guest on first verification and sends them to details", async () => {
    const c = new Client();
    await c.passGate();
    const phone = uniquePhone();
    await c.post("/api/auth/start", { phone, botToken: "bot-check-off" });
    const res = await c.post("/api/auth/verify", { phone, code: "000000" });
    expect(res.status).toBe(200);
    expect(res.body.nextStep).toBe("details");
    expect(res.body.me).toMatchObject({ phone, role: "guest", detailsComplete: false });
    expect((await c.get("/api/state")).body.me.phone).toBe(phone);
  });

  it("stores only a hash of the session token", async () => {
    const c = new Client();
    await c.signIn();
    const { results } = await env.DB.prepare("SELECT token_hash FROM sessions").all<{
      token_hash: string;
    }>();
    for (const r of results) expect(r.token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("recognises a returning guest on a new device without duplicating them", async () => {
    const phone = await new Client().signIn();
    const second = new Client();
    await second.signIn(phone);
    const row = await env.DB.prepare("SELECT count(*) AS n FROM guests WHERE phone = ?")
      .bind(phone)
      .first<{ n: number }>();
    expect(row?.n).toBe(1);
  });

  it("makes the configured owner number the owner", async () => {
    const c = new Client();
    await c.signIn("+12025550100");
    expect((await c.get("/api/state")).body.me.role).toBe("owner");
  });

  it("ends the session on log out", async () => {
    const c = new Client();
    await c.signIn();
    await c.post("/api/auth/logout");
    expect((await c.get("/api/state")).body.me).toBeNull();
    expect((await c.get("/api/availability")).status).toBe(401);
  });

  it("refuses a log out posted from another site", async () => {
    const c = new Client();
    await c.signIn();
    const res = await c.request("POST", "/api/auth/logout", undefined, {
      Origin: "https://evil.example",
      "Content-Type": "text/plain",
    });
    expect(res.status).toBe(403);
    expect((await c.get("/api/state")).body.me).not.toBeNull();
  });

  it("requires a session for every guest route", async () => {
    const c = new Client();
    await c.passGate();
    for (const [method, path] of [
      ["PUT", "/api/me/details"],
      ["GET", "/api/availability"],
      ["PUT", "/api/availability"],
      ["GET", "/api/notifications"],
      ["GET", "/api/hub"],
    ] as const) {
      const res = await c.request(method, path, method === "PUT" ? {} : undefined);
      expect(res.status, path).toBe(401);
      expect(res.body.error).toBe("not_authenticated");
    }
  });
});
