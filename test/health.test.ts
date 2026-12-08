import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("health", () => {
  it("reports ok and reaches the database", async () => {
    const res = await SELF.fetch("https://example.com/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, env: "local", dateOptions: 4 });
  });

  it("returns JSON 404 for unknown API routes", async () => {
    const res = await SELF.fetch("https://example.com/api/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });
});

describe("seed data", () => {
  it("offers the four July 2027 weekends, Friday to Sunday", async () => {
    const { results } = await env.DB.prepare(
      "SELECT start_date, end_date FROM date_options ORDER BY sort_order",
    ).all<{ start_date: string; end_date: string }>();
    expect(results.map((r) => [r.start_date, r.end_date])).toEqual([
      ["2027-07-02", "2027-07-04"],
      ["2027-07-09", "2027-07-11"],
      ["2027-07-16", "2027-07-18"],
      ["2027-07-23", "2027-07-25"],
    ]);
    for (const r of results) {
      expect(new Date(`${r.start_date}T12:00:00Z`).getUTCDay()).toBe(5);
      expect(new Date(`${r.end_date}T12:00:00Z`).getUTCDay()).toBe(0);
    }
  });
});
