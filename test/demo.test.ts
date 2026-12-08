import { env } from "cloudflare:test";
import { afterAll, describe, expect, it } from "vitest";
import type { AppEnv } from "../src/worker/config";
import { DEMO_GUEST_CAP, resetDemo } from "../src/worker/demo";
import worker from "../src/worker/index";

const PASSWORD = "summer";
const sha256 = async (text: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

/** The local environment with demo mode switched on, as the deployed demo has it. */
const demoEnv = async (): Promise<AppEnv> => ({
  ...(env as unknown as AppEnv),
  APP_ENV: "demo",
  DEMO: "on",
  DEMO_PASSWORD: PASSWORD,
  EVENT_PASSWORD_HASH: await sha256(PASSWORD),
  OWNER_PHONE: undefined,
});

/** A browser stand-in that talks to the Worker with the demo environment. */
class DemoClient {
  private cookies = new Map<string, string>();
  private ip = `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

  async request(method: string, path: string, body?: unknown) {
    const res = await worker.fetch(
      new Request(`https://example.com${path}`, {
        method,
        headers: {
          "CF-Connecting-IP": this.ip,
          ...(method === "GET" ? {} : { Origin: "https://example.com" }),
          Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      await demoEnv(),
      { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext,
    );
    for (const line of res.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const [name = "", value = ""] = pair.split("=");
      this.cookies.set(name, value);
    }
    // biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary JSON bodies
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  }

  async signIn(phone: string) {
    await this.request("POST", "/api/gate", { password: PASSWORD });
    await this.request("POST", "/api/auth/start", { phone, botToken: "bot-check-off" });
    return this.request("POST", "/api/auth/verify", { phone, code: "000000" });
  }
}

const count = async (table: string) =>
  (await env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? 0;

// Leave the shared test database as the other test files expect it: no guests, four dates.
afterAll(async () => {
  await resetDemo(env.DB);
  for (const table of ["availability", "guest_notes", "sessions", "guests", "settings"]) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
  await env.DB.prepare("DELETE FROM planner_people").run();
  await env.DB.prepare("DELETE FROM planner_blocks").run();
});

describe("demo mode", () => {
  it("is off unless switched on", async () => {
    const res = await worker.fetch(
      new Request("https://example.com/api/state"),
      env as unknown as AppEnv,
      {} as ExecutionContext,
    );
    expect(((await res.json()) as { demo: unknown }).demo).toBeNull();
  });

  it("tells the browser the password and code, and seeds the sample event on first use", async () => {
    const c = new DemoClient();
    const state = await c.request("GET", "/api/state");
    expect(state.body.demo).toEqual({ password: PASSWORD, code: "000000" });
    expect(await count("guests")).toBe(12);
    expect(await count("date_options")).toBe(4);
    expect(await count("planner_people")).toBe(17);
  });

  it("makes every visitor a super admin with the dashboard and the planner", async () => {
    const c = new DemoClient();
    const res = await c.signIn("+12025550177");
    expect(res.status).toBe(200);
    expect(res.body.me.role).toBe("super_admin");
    const guests = await c.request("GET", "/api/admin/guests");
    expect(guests.status).toBe(200);
    expect((await c.request("GET", "/api/planner")).status).toBe(200);
    // There is no owner on the demo, so the owner-only full wipe is closed to everyone.
    expect((await c.request("POST", "/api/admin/wipe", { confirm: "x" })).status).toBe(403);
  });

  it("promotes a sample guest whose number a visitor signs in with", async () => {
    const res = await new DemoClient().signIn("+12025550100");
    expect(res.body.me).toMatchObject({ role: "super_admin", firstName: "Priya" });
  });

  it("puts everything back on reset and signs everyone out", async () => {
    const c = new DemoClient();
    await c.signIn("+12025550178");
    await env.DB.prepare("UPDATE date_options SET is_open = 0").run();
    await env.DB.prepare(
      "INSERT INTO settings (key, value) VALUES ('locked_date_option_id', 'jul-16')",
    ).run();
    expect(await count("guests")).toBeGreaterThan(12);

    await worker.scheduled({} as ScheduledController, await demoEnv());

    expect(await count("guests")).toBe(12);
    expect(await count("sessions")).toBe(0);
    expect(await count("settings")).toBe(1);
    const open = await env.DB.prepare(
      "SELECT count(*) AS n FROM date_options WHERE is_open = 1",
    ).first<{ n: number }>();
    expect(open?.n).toBe(4);
    expect((await c.request("GET", "/api/state")).body.me).toBeNull();
  });

  it("does nothing on the nightly trigger when demo mode is off", async () => {
    const before = await count("guests");
    await env.DB.prepare("INSERT INTO guests (id, phone) VALUES ('keep-me', '+12025550190')").run();
    await worker.scheduled({} as ScheduledController, env as unknown as AppEnv);
    expect(await count("guests")).toBe(before + 1);
  });

  it("refuses new numbers once the demo is full, but not numbers already on the list", async () => {
    await resetDemo(env.DB);
    const have = await count("guests");
    const filler = Array.from({ length: DEMO_GUEST_CAP - have }, (_, i) =>
      env.DB.prepare("INSERT INTO guests (id, phone) VALUES (?1, ?2)").bind(
        `fill-${i}`,
        `+1303555${String(i).padStart(4, "0")}`,
      ),
    );
    await env.DB.batch(filler);
    expect((await new DemoClient().signIn("+12025550179")).status).toBe(429);
    expect((await new DemoClient().signIn("+12025550101")).status).toBe(200);
  });
});
