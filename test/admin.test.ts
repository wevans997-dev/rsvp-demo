import { env } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { allAnswers, Client, uniquePhone } from "./helpers";

const OWNER = "+12025550100";

afterEach(async () => {
  await env.DB.prepare("DELETE FROM settings").run();
  await env.DB.prepare("DELETE FROM date_options WHERE id LIKE 'opt-%'").run();
  await env.DB.prepare("UPDATE date_options SET is_open = 1").run();
});

async function owner() {
  const c = new Client();
  await c.signIn(OWNER);
  return c;
}

/** A fully signed-up guest. Returns the client and the guest's id. */
async function guest(details: Record<string, unknown> = {}, answers = allAnswers("yes")) {
  const c = new Client();
  const phone = await c.signIn(uniquePhone());
  await c.completeDetails(details);
  await c.completeAvailability(answers, "a private note");
  const id: string = (await c.get("/api/state")).body.me.id;
  return { c, id, phone };
}

const ADMIN_ROUTES = [
  ["GET", "/api/admin/guests"],
  ["GET", "/api/admin/guests/some-id"],
  ["PUT", "/api/admin/guests/some-id/role"],
  ["DELETE", "/api/admin/guests/some-id"],
  ["GET", "/api/admin/dates"],
  ["POST", "/api/admin/dates"],
  ["PUT", "/api/admin/dates/jul-02"],
  ["DELETE", "/api/admin/dates/jul-02"],
  ["POST", "/api/admin/dates/close-all"],
  ["PUT", "/api/admin/lock"],
  ["GET", "/api/admin/export.csv"],
  ["POST", "/api/admin/wipe"],
] as const;

describe("admin access", () => {
  it("gives a signed-out visitor nothing", async () => {
    const c = new Client();
    for (const [method, path] of ADMIN_ROUTES) {
      const res = await c.request(method, path, method === "GET" ? undefined : {});
      expect(res.status, path).toBe(401);
    }
  });

  it("gives a regular guest nothing, on every admin route", async () => {
    const { c } = await guest();
    for (const [method, path] of ADMIN_ROUTES) {
      const res = await c.request(method, path, method === "GET" ? undefined : {});
      expect(res.status, path).toBe(403);
      expect(res.body, path).toEqual({ error: "forbidden" });
    }
    // Nothing changed as a side effect.
    const row = await env.DB.prepare(
      "SELECT count(*) AS n FROM date_options WHERE is_open = 0",
    ).first<{
      n: number;
    }>();
    expect(row?.n).toBe(0);
  });
});

describe("guest list and detail", () => {
  it("lists guests with their answers", async () => {
    const o = await owner();
    const g = await guest({ firstName: "Listed", lastName: "Person" }, allAnswers("maybe"));
    const res = await o.get("/api/admin/guests");
    expect(res.status).toBe(200);
    const row = res.body.guests.find((x: { id: string }) => x.id === g.id);
    expect(row).toMatchObject({
      firstName: "Listed",
      phone: g.phone,
      role: "guest",
      availabilityComplete: true,
      answers: allAnswers("maybe"),
    });
    expect(res.body.options).toHaveLength(4);
  });

  it("shows a guest's full detail and protects the owner", async () => {
    const o = await owner();
    const g = await guest();
    const detail = await o.get(`/api/admin/guests/${g.id}`);
    expect(detail.body).toMatchObject({
      note: "a private note",
      consentVersion: "2026-11-v1",
      notifications: { email: "sent" },
      canChangeRole: true,
      canDelete: true,
    });
    const ownerId: string = (await o.get("/api/state")).body.me.id;
    const self = await o.get(`/api/admin/guests/${ownerId}`);
    expect(self.body).toMatchObject({ canChangeRole: false, canDelete: false });
    expect((await o.get("/api/admin/guests/nope")).status).toBe(404);
  });
});

describe("roles", () => {
  it("grants and removes dashboard access, and records who did it", async () => {
    const o = await owner();
    const g = await guest();
    const granted = await o.put(`/api/admin/guests/${g.id}/role`, { role: "admin" });
    expect(granted.body.guest.role).toBe("admin");
    expect((await g.c.get("/api/admin/guests")).status).toBe(200);

    const removed = await o.put(`/api/admin/guests/${g.id}/role`, { role: "guest" });
    expect(removed.body.guest.role).toBe("guest");
    // Access ends at once: the role is checked on every request.
    expect((await g.c.get("/api/admin/guests")).status).toBe(403);

    const detail = await o.get(`/api/admin/guests/${g.id}`);
    const actions = detail.body.activity.map((a: { detail: string }) => a.detail);
    expect(actions).toEqual(["admin → guest", "guest → admin"]);
  });

  it("never lets anyone demote the owner or invent a role", async () => {
    const o = await owner();
    const g = await guest();
    await o.put(`/api/admin/guests/${g.id}/role`, { role: "admin" });
    const ownerId: string = (await o.get("/api/state")).body.me.id;
    for (const client of [g.c, o]) {
      const res = await client.put(`/api/admin/guests/${ownerId}/role`, { role: "guest" });
      expect(res.status).toBe(403);
    }
    expect((await o.get("/api/state")).body.me.role).toBe("owner");
    const bad = await o.put(`/api/admin/guests/${g.id}/role`, { role: "owner" });
    expect(bad.status).toBe(400);
  });

  it("lets a second admin grant access", async () => {
    const o = await owner();
    const first = await guest();
    const second = await guest();
    await o.put(`/api/admin/guests/${first.id}/role`, { role: "admin" });
    const res = await first.c.put(`/api/admin/guests/${second.id}/role`, { role: "admin" });
    expect(res.status).toBe(200);
  });
});

describe("removing data", () => {
  it("removes one guest and everything attached to them", async () => {
    const o = await owner();
    const g = await guest();
    expect((await o.request("DELETE", `/api/admin/guests/${g.id}`)).status).toBe(200);
    for (const table of ["availability", "guest_notes", "notifications", "sessions"]) {
      const row = await env.DB.prepare(`SELECT count(*) AS n FROM ${table} WHERE guest_id = ?`)
        .bind(g.id)
        .first<{ n: number }>();
      expect(row?.n, table).toBe(0);
    }
    expect((await g.c.get("/api/state")).body.me).toBeNull();
    const log = await env.DB.prepare(
      "SELECT detail FROM audit_log WHERE action = 'guest_deleted' AND target_id = ?",
    )
      .bind(g.id)
      .first<{ detail: string | null }>();
    expect(log).toEqual({ detail: null });
  });

  it("refuses to remove the owner or your own account", async () => {
    const o = await owner();
    const g = await guest();
    await o.put(`/api/admin/guests/${g.id}/role`, { role: "admin" });
    const ownerId: string = (await o.get("/api/state")).body.me.id;
    expect((await g.c.request("DELETE", `/api/admin/guests/${ownerId}`)).status).toBe(403);
    expect((await g.c.request("DELETE", `/api/admin/guests/${g.id}`)).status).toBe(403);
  });

  it("lets only the owner wipe all guest data, and only with the exact phrase", async () => {
    const o = await owner();
    const g = await guest();
    await o.put(`/api/admin/guests/${g.id}/role`, { role: "admin" });
    expect((await g.c.post("/api/admin/wipe", { confirm: "DELETE ALL GUEST DATA" })).status).toBe(
      403,
    );
    expect((await o.post("/api/admin/wipe", { confirm: "delete all guest data" })).status).toBe(
      400,
    );
    const before = await env.DB.prepare("SELECT count(*) AS n FROM guests").first<{ n: number }>();
    const res = await o.post("/api/admin/wipe", { confirm: "DELETE ALL GUEST DATA" });
    expect(res.body).toEqual({ ok: true, deleted: (before?.n ?? 0) - 1 });
    const after = await env.DB.prepare("SELECT role FROM guests").all<{ role: string }>();
    expect(after.results).toEqual([{ role: "owner" }]);
    expect((await o.get("/api/state")).body.me.role).toBe("owner");
  });
});

describe("date options", () => {
  const option = {
    label: "March test",
    startDate: "2027-03-05",
    endDate: "2027-03-07",
    isOpen: true,
  };

  it("validates new options", async () => {
    const o = await owner();
    const res = await o.post("/api/admin/dates", {
      label: " ",
      startDate: "2027-02-30",
      endDate: "2027-03-01",
    });
    expect(res.body.fields).toEqual({
      label: "required",
      startDate: "invalid",
      isOpen: "required",
    });
    const backwards = await o.post("/api/admin/dates", { ...option, endDate: "2027-03-01" });
    expect(backwards.body.fields).toEqual({ endDate: "invalid" });
  });

  it("adds an option last, edits it, and deletes it while it has no answers", async () => {
    const o = await owner();
    const created = await o.post("/api/admin/dates", option);
    expect(created.body.option).toMatchObject({
      label: "March test",
      sortOrder: 5,
      responseCount: 0,
    });
    const id: string = created.body.option.id;
    const edited = await o.put(`/api/admin/dates/${id}`, {
      ...option,
      label: "Renamed",
      isOpen: false,
    });
    expect(edited.body.option).toMatchObject({ label: "Renamed", isOpen: false });
    expect((await o.request("DELETE", `/api/admin/dates/${id}`)).status).toBe(200);
  });

  it("asks before changing dates that guests have already answered", async () => {
    const o = await owner();
    await guest();
    const change = {
      label: "Jul 2 to 4",
      startDate: "2027-07-03",
      endDate: "2027-07-05",
      isOpen: true,
    };
    const refused = await o.put("/api/admin/dates/jul-02", change);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe("confirmation_required");
    const kept = (await o.get("/api/admin/dates")).body.options[0];
    expect(kept.startDate).toBe("2027-07-02");
    const confirmed = await o.put("/api/admin/dates/jul-02", {
      ...change,
      confirmRangeChange: true,
    });
    expect(confirmed.status).toBe(200);
    // Put it back for the other tests.
    await o.put("/api/admin/dates/jul-02", {
      ...change,
      startDate: "2027-07-02",
      endDate: "2027-07-04",
      confirmRangeChange: true,
    });
  });

  it("will not delete an option that has answers", async () => {
    const o = await owner();
    await guest();
    const res = await o.request("DELETE", "/api/admin/dates/jul-02");
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("has_responses");
  });

  it("closes every option and keeps the answers", async () => {
    const o = await owner();
    const g = await guest();
    expect((await o.post("/api/admin/dates/close-all")).status).toBe(200);
    const dates = await o.get("/api/admin/dates");
    expect(dates.body.options.every((x: { isOpen: boolean }) => !x.isOpen)).toBe(true);
    expect((await g.c.get("/api/availability")).body.answers).toEqual(allAnswers("yes"));
  });

  it("locks in the event date, which stops guest edits, and unlocks again", async () => {
    const o = await owner();
    const g = await guest();
    expect((await o.put("/api/admin/lock", { dateOptionId: "nope" })).status).toBe(400);
    expect((await o.put("/api/admin/lock", { dateOptionId: "jul-16" })).status).toBe(200);
    expect((await o.get("/api/admin/dates")).body.lockedOptionId).toBe("jul-16");
    expect((await g.c.completeDetails()).body.error).toBe("locked");
    expect((await o.put("/api/admin/lock", { dateOptionId: null })).status).toBe(200);
    expect((await g.c.completeDetails()).status).toBe(200);
  });
});

describe("export", () => {
  it("downloads matching guests as a spreadsheet-safe CSV", async () => {
    const o = await owner();
    await guest({ firstName: "=HYPERLINK(1)", lastName: 'Quote"y', email: "csv-test@example.com" });
    await guest({ firstName: "Other", lastName: "Person", email: "someone-else@example.com" });
    const res = await o.get("/api/admin/export.csv?q=csv-test@example.com");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    expect(res.headers.get("Content-Disposition")).toMatch(/attachment; filename="guests-/);
    const lines = res.text.trim().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('"Jul 2 to 4, 2027"');
    // A leading = is defused, quotes are doubled, and the + on phone numbers is defused too.
    expect(lines[1]).toContain(`"'=HYPERLINK(1)","Quote""y","'+1202555`);
    expect(lines[1]).toContain('"yes","yes","yes","yes","a private note"');
    expect(res.text).not.toContain("someone-else@example.com");
  });
});
