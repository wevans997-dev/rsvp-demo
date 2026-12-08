import { env } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { allAnswers, Client, validDetails } from "./helpers";

afterEach(async () => {
  await env.DB.prepare("DELETE FROM settings").run();
  await env.DB.prepare("UPDATE date_options SET is_open = 1").run();
});

const { consent: _consent, ...details } = validDetails;
const op = () => crypto.randomUUID();

async function completeGuest() {
  const c = new Client();
  const phone = await c.signIn();
  await c.completeDetails();
  await c.completeAvailability(allAnswers("yes"), "first note");
  const revision: number = (await c.get("/api/state")).body.me.revision;
  return { c, phone, revision };
}

const save = (c: Client, revision: number, over: Record<string, unknown> = {}) =>
  c.put("/api/me/registration", {
    operationId: op(),
    expectedRevision: revision,
    details,
    answers: allAnswers("maybe"),
    note: "second note",
    ...over,
  });

describe("artwork", () => {
  it("is refused, with no image bytes, to anyone who has not passed the gate", async () => {
    const c = new Client();
    for (const method of ["GET", "HEAD"]) {
      const res = await c.request(method, "/art/collage-800.webp");
      expect(res.status).toBe(401);
      expect(res.text).toBe("");
      expect(res.headers.get("Cache-Control")).toBe("no-store");
    }
    const forged = await c.request("GET", "/art/collage-800.webp", undefined, {
      Cookie: `rsvp_gate=${Date.now() + 1e9}.${"0".repeat(64)}`,
    });
    expect(forged.status).toBe(401);
  });
});

describe("retired snow-sport answer", () => {
  it("is not asked for, is ignored if sent, and a saved one survives later edits", async () => {
    const { c, phone, revision } = await completeGuest();
    // A guest who answered before the question was retired.
    await env.DB.prepare("UPDATE guests SET snow_sport = 'kept' WHERE phone = ?1")
      .bind(phone)
      .run();
    const saved = await save(c, revision, { details: { ...details, snowSport: "ski" } });
    expect(saved.status).toBe(200);
    expect(saved.body.me).not.toHaveProperty("snowSport");
    const row = await env.DB.prepare("SELECT snow_sport FROM guests WHERE phone = ?1")
      .bind(phone)
      .first<{ snow_sport: string | null }>();
    expect(row?.snow_sport).toBe("kept");
  });

  it("lets a new guest finish signing up without one, leaving the column empty", async () => {
    const c = new Client();
    const phone = await c.signIn();
    expect((await c.completeDetails()).status).toBe(200);
    expect((await c.completeAvailability()).status).toBe(200);
    const row = await env.DB.prepare("SELECT snow_sport FROM guests WHERE phone = ?1")
      .bind(phone)
      .first<{ snow_sport: string | null }>();
    expect(row?.snow_sport).toBeNull();
  });
});

describe("combined save", () => {
  it("saves details and availability together and returns the new revision", async () => {
    const { c, revision } = await completeGuest();
    const res = await save(c, revision, { details: { ...details, firstName: "Changed" } });
    expect(res.status).toBe(200);
    expect(res.body.me).toMatchObject({ firstName: "Changed" });
    expect(res.body.me.revision).toBeGreaterThan(revision);
    expect(res.body.availability).toMatchObject({
      answers: allAnswers("maybe"),
      note: "second note",
    });
    expect((await c.get("/api/state")).body.me.revision).toBe(res.body.me.revision);
  });

  it("saves nothing when any part is invalid", async () => {
    const { c, revision } = await completeGuest();
    const res = await save(c, revision, {
      details: { ...details, firstName: "ShouldNotSave", email: "nope" },
      answers: { "jul-02": "no" },
    });
    expect(res.status).toBe(400);
    expect(res.body.fields).toMatchObject({ email: "invalid", "jul-09": "required" });
    expect((await c.get("/api/state")).body.me.firstName).toBe("Robin");
    expect((await c.get("/api/availability")).body.answers).toEqual(allAnswers("yes"));
  });

  it("refuses a save from an out-of-date editor and keeps the newer values", async () => {
    const { c, revision } = await completeGuest();
    await save(c, revision, { details: { ...details, firstName: "Newer" } });
    const stale = await save(c, revision, { details: { ...details, firstName: "Older" } });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe("conflict");
    expect((await c.get("/api/state")).body.me.firstName).toBe("Newer");
  });

  it("applies a repeated operation once", async () => {
    const { c, revision } = await completeGuest();
    const body = {
      operationId: op(),
      expectedRevision: revision,
      details: { ...details, firstName: "Once" },
      answers: allAnswers("no"),
    };
    const first = await c.put("/api/me/registration", body);
    // The retry still carries the old revision, as a real retry would.
    const again = await c.put("/api/me/registration", body);
    expect(again.status).toBe(200);
    expect(again.body.me.revision).toBe(first.body.me.revision);
  });

  it("rejects the whole save once the event date is locked in", async () => {
    const { c, revision } = await completeGuest();
    await env.DB.prepare(
      "INSERT INTO settings (key, value) VALUES ('locked_date_option_id', 'jul-16')",
    ).run();
    const res = await save(c, revision, { details: { ...details, firstName: "TooLate" } });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("locked");
    expect((await c.get("/api/state")).body.me.firstName).toBe("Robin");
  });

  it("names a closed weekend whose answer was changed, and saves nothing", async () => {
    const { c, revision } = await completeGuest();
    await env.DB.prepare("UPDATE date_options SET is_open = 0 WHERE id = 'jul-09'").run();
    const res = await save(c, revision, { details: { ...details, firstName: "Partial" } });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: "option_closed", optionIds: ["jul-09"] });
    expect((await c.get("/api/state")).body.me.firstName).toBe("Robin");
    expect((await c.get("/api/availability")).body.answers).toEqual(allAnswers("yes"));

    // Leaving the closed weekend as saved lets the rest go through.
    const ok = await save(c, revision, { answers: { ...allAnswers("maybe"), "jul-09": "yes" } });
    expect(ok.status).toBe(200);
    expect(ok.body.availability.answers).toEqual({ ...allAnswers("maybe"), "jul-09": "yes" });
  });

  it("does not send confirmations again", async () => {
    const { c, phone, revision } = await completeGuest();
    await save(c, revision);
    const row = await env.DB.prepare(
      "SELECT count(*) AS n FROM notifications n JOIN guests g ON g.id = n.guest_id WHERE g.phone = ?",
    )
      .bind(phone)
      .first<{ n: number }>();
    expect(row?.n).toBe(1);
  });

  it("is only for guests who have finished signing up, and only for their own record", async () => {
    const c = new Client();
    await c.signIn();
    const res = await save(c, 0);
    expect(res.status).toBe(409);
    expect((await new Client().put("/api/me/registration", {})).status).toBe(401);
  });

  it("keeps the plus-one rules: all three fields, and not the guest's own number", async () => {
    const { c, phone, revision } = await completeGuest();
    const res = await save(c, revision, {
      details: { ...details, wantsPlusOne: true, plusOneFirstName: "Sam", plusOnePhone: phone },
    });
    expect(res.body.fields).toMatchObject({ plusOneLastName: "required", plusOnePhone: "invalid" });
  });
});
