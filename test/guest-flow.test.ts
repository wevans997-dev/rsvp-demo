import { env } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { allAnswers, Client, OPTION_IDS } from "./helpers";

afterEach(async () => {
  await env.DB.prepare("DELETE FROM settings").run();
  await env.DB.prepare("UPDATE date_options SET is_open = 1").run();
});

describe("details", () => {
  it("names every missing field and saves nothing", async () => {
    const c = new Client();
    await c.signIn();
    const res = await c.put("/api/me/details", { firstName: " ", email: "not-an-email" });
    expect(res.status).toBe(400);
    expect(res.body.fields).toMatchObject({
      firstName: "required",
      lastName: "required",
      email: "invalid",
      onSignal: "required",
      wantsPlusOne: "required",
      consent: "required",
    });
    expect((await c.get("/api/state")).body.nextStep).toBe("details");
  });

  it("does not accept consent that was not given", async () => {
    const c = new Client();
    await c.signIn();
    const res = await c.completeDetails({ consent: false });
    expect(res.body.fields).toEqual({ consent: "required" });
  });

  it("saves the profile, records consent once, and moves to availability", async () => {
    const c = new Client();
    const phone = await c.signIn();
    const res = await c.completeDetails();
    expect(res.status).toBe(200);
    expect(res.body.nextStep).toBe("availability");
    expect(res.body.me).toMatchObject({
      firstName: "Robin",
      email: "robin@example.com",
      signalUsername: "robin.01",
      detailsComplete: true,
    });
    const row = await env.DB.prepare(
      "SELECT consent_at, consent_version FROM guests WHERE phone = ?",
    )
      .bind(phone)
      .first<{ consent_at: number; consent_version: string }>();
    expect(row?.consent_version).toBe("2026-11-v1");
    await c.completeDetails({ firstName: "Robyn" });
    const again = await env.DB.prepare("SELECT consent_at FROM guests WHERE phone = ?")
      .bind(phone)
      .first<{ consent_at: number }>();
    expect(again?.consent_at).toBe(row?.consent_at);
  });

  it("drops conditional values when their switch is off", async () => {
    const c = new Client();
    await c.signIn();
    const res = await c.completeDetails({
      onSignal: false,
      signalUsername: "stale",
      wantsPlusOne: false,
      plusOneFirstName: "Stale",
      plusOneLastName: "Name",
      plusOnePhone: "+12025559871",
    });
    expect(res.body.me).toMatchObject({
      signalUsername: null,
      plusOneFirstName: null,
      plusOneLastName: null,
      plusOnePhone: null,
    });
  });

  it("requires a name and a valid number for a requested plus-one", async () => {
    const c = new Client();
    const phone = await c.signIn();
    const missing = await c.completeDetails({ wantsPlusOne: true });
    expect(missing.body.fields).toEqual({
      plusOneFirstName: "required",
      plusOneLastName: "required",
      plusOnePhone: "required",
    });
    const bad = await c.completeDetails({
      wantsPlusOne: true,
      plusOneFirstName: "Sam",
      plusOneLastName: "Guest",
      plusOnePhone: "555-0100",
    });
    expect(bad.body.fields).toEqual({ plusOnePhone: "invalid" });
    const own = await c.completeDetails({
      wantsPlusOne: true,
      plusOneFirstName: "Sam",
      plusOneLastName: "Guest",
      plusOnePhone: phone,
    });
    expect(own.body.fields).toEqual({ plusOnePhone: "invalid" });
    const ok = await c.completeDetails({
      wantsPlusOne: true,
      plusOneFirstName: "Sam",
      plusOneLastName: "Guest",
      plusOnePhone: "+12025559872",
    });
    expect(ok.status).toBe(200);
    expect(ok.body.me).toMatchObject({
      plusOneFirstName: "Sam",
      plusOneLastName: "Guest",
      plusOnePhone: "+12025559872",
    });
  });
});

describe("availability", () => {
  it("cannot be saved before details", async () => {
    const c = new Client();
    await c.signIn();
    expect((await c.completeAvailability()).status).toBe(409);
  });

  it("starts with no answers selected", async () => {
    const c = new Client();
    await c.signIn();
    await c.completeDetails();
    const res = await c.get("/api/availability");
    expect(res.body.answers).toEqual({});
    expect(res.body.options.map((o: { id: string }) => o.id)).toEqual(OPTION_IDS);
  });

  it("requires an answer for every open option and saves none on failure", async () => {
    const c = new Client();
    await c.signIn();
    await c.completeDetails();
    const res = await c.put("/api/availability", {
      answers: { "jul-02": "yes", "jul-09": "perhaps" },
    });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fields).sort()).toEqual(["jul-09", "jul-16", "jul-23"]);
    expect((await c.get("/api/availability")).body.answers).toEqual({});
  });

  it("saves answers and note, queues one confirmation email, and reports delivery", async () => {
    const c = new Client();
    const phone = await c.signIn();
    await c.completeDetails();
    const first = await c.completeAvailability(
      { ...allAnswers("no"), "jul-02": "yes" },
      "Late Friday",
    );
    expect(first.body).toMatchObject({
      ok: true,
      nextStep: "guest",
      firstCompletion: true,
      notifications: { email: "sent" },
    });
    const second = await c.completeAvailability(allAnswers("maybe"), "");
    expect(second.body.firstCompletion).toBe(false);
    const saved = await c.get("/api/availability");
    expect(saved.body.answers).toEqual(allAnswers("maybe"));
    expect(saved.body.note).toBe("");
    const count = await env.DB.prepare(
      "SELECT count(*) AS n FROM notifications n JOIN guests g ON g.id = n.guest_id WHERE g.phone = ?",
    )
      .bind(phone)
      .first<{ n: number }>();
    expect(count?.n).toBe(1);
    expect((await c.get("/api/notifications")).body).toEqual({ email: "sent" });
  });

  it("leaves a closed option's saved answer alone", async () => {
    const c = new Client();
    await c.signIn();
    await c.completeDetails();
    await c.completeAvailability(allAnswers("yes"));
    await env.DB.prepare("UPDATE date_options SET is_open = 0 WHERE id = 'jul-09'").run();
    const res = await c.put("/api/availability", {
      answers: { "jul-02": "no", "jul-09": "no", "jul-16": "no", "jul-23": "no" },
    });
    expect(res.status).toBe(200);
    expect((await c.get("/api/availability")).body.answers).toEqual({
      "jul-02": "no",
      "jul-09": "yes",
      "jul-16": "no",
      "jul-23": "no",
    });
  });

  it("keeps the profile editable when every option is closed", async () => {
    const c = new Client();
    await c.signIn();
    await c.completeDetails();
    await c.completeAvailability();
    await env.DB.prepare("UPDATE date_options SET is_open = 0").run();
    expect((await c.completeDetails({ firstName: "Still" })).status).toBe(200);
  });

  it("locks profile and availability once the event date is locked in", async () => {
    const c = new Client();
    await c.signIn();
    await c.completeDetails();
    await c.completeAvailability();
    await env.DB.prepare(
      "INSERT INTO settings (key, value) VALUES ('locked_date_option_id', 'jul-16')",
    ).run();
    expect((await c.get("/api/state")).body.locked).toBe(true);
    expect((await c.completeDetails()).body.error).toBe("locked");
    expect((await c.completeAvailability()).body.error).toBe("locked");
    const hub = await c.get("/api/hub");
    expect(hub.body).toMatchObject({ locked: true, lockedOptionId: "jul-16" });
  });
});

describe("guest page", () => {
  it("is not available until signup is complete", async () => {
    const c = new Client();
    await c.signIn();
    expect((await c.get("/api/hub")).status).toBe(409);
  });

  it("shows only first name and last initial for yes and maybe, and nothing private", async () => {
    const alex = new Client();
    await alex.signIn();
    await alex.completeDetails({
      firstName: "Alexandria",
      lastName: "Quillfeather",
      email: "secret-alex@example.com",
      signalUsername: "alexsignal",
      wantsPlusOne: true,
      plusOneFirstName: "Hidden",
      plusOneLastName: "Plusone",
      plusOnePhone: "+12025559876",
    });
    await alex.completeAvailability(
      { "jul-02": "yes", "jul-09": "maybe", "jul-16": "no", "jul-23": "no" },
      "private note text",
    );

    const viewer = new Client();
    await viewer.signIn();
    await viewer.completeDetails({ firstName: "Vee", lastName: "Watcher" });
    await viewer.completeAvailability(allAnswers("no"));

    const hub = await viewer.get("/api/hub");
    const byId = Object.fromEntries(hub.body.options.map((o: { id: string }) => [o.id, o]));
    expect(byId["jul-02"].yes).toContain("Alexandria Q.");
    expect(byId["jul-09"].maybe).toContain("Alexandria Q.");
    expect(byId["jul-16"].yes).not.toContain("Alexandria Q.");
    expect(byId["jul-16"].maybe).not.toContain("Alexandria Q.");
    expect(byId["jul-02"].yes).not.toContain("Vee W.");
    expect(byId["jul-02"].myAnswer).toBe("no");

    const raw = JSON.stringify(hub.body);
    for (const secret of [
      "Quillfeather",
      "secret-alex@example.com",
      "alexsignal",
      "Plusone",
      "+12025559876",
      "private note text",
    ]) {
      expect(raw, secret).not.toContain(secret);
    }
  });
});
