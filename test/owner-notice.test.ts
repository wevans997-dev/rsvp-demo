import { env } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, describe, expect, it } from "vitest";
import {
  type AnswerSnapshot,
  type ConfirmationData,
  describeChanges,
  ownerNoticeEmail,
} from "../src/shared/messages";
import type { AppEnv, OutgoingEmail } from "../src/worker/config";
import { notifyOwner } from "../src/worker/services/ownerNotice";
import { allAnswers, Client, validDetails } from "./helpers";

afterEach(async () => {
  await env.DB.prepare("DELETE FROM settings").run();
  await env.DB.prepare("UPDATE date_options SET is_open = 1").run();
});

const { consent: _consent, ...details } = validDetails;
const OWNER_PHONE = "+12025550100";

async function noticesFor(phone: string) {
  const { results } = await env.DB.prepare(
    `SELECT n.kind, n.status, n.error FROM owner_notices n
       JOIN guests g ON g.id = n.guest_id WHERE g.phone = ?1 ORDER BY n.id`,
  )
    .bind(phone)
    .all<{ kind: string; status: string; error: string | null }>();
  return results;
}

async function signedUp(phone?: string) {
  const c = new Client();
  const used = await c.signIn(phone);
  await c.completeDetails();
  await c.completeAvailability(allAnswers("yes"), "first note");
  return { c, phone: used };
}

const revisionOf = async (c: Client): Promise<number> =>
  (await c.get("/api/state")).body.me.revision;

const save = async (c: Client, over: Record<string, unknown> = {}) =>
  c.put("/api/me/registration", {
    operationId: crypto.randomUUID(),
    expectedRevision: await revisionOf(c),
    details,
    answers: allAnswers("yes"),
    note: "first note",
    ...over,
  });

describe("owner notices", () => {
  it("records one notice when a guest finishes signing up", async () => {
    const { phone } = await signedUp();
    expect(await noticesFor(phone)).toEqual([{ kind: "new", status: "sent", error: null }]);
  });

  it("records a notice when weekend answers, the plus-one or the note change", async () => {
    const { c, phone } = await signedUp();
    expect((await save(c, { answers: { ...allAnswers("yes"), "jul-09": "no" } })).status).toBe(200);
    expect(
      (
        await save(c, {
          answers: { ...allAnswers("yes"), "jul-09": "no" },
          details: {
            ...details,
            wantsPlusOne: true,
            plusOneFirstName: "Sam",
            plusOneLastName: "Lee",
            plusOnePhone: "+12025550199",
          },
        })
      ).status,
    ).toBe(200);
    expect(
      (await c.completeAvailability({ ...allAnswers("yes"), "jul-09": "no" }, "")).status,
    ).toBe(200);
    expect((await noticesFor(phone)).map((n) => n.kind)).toEqual([
      "new",
      "updated",
      "updated",
      "updated",
    ]);
  });

  it("stays quiet when a save changes nothing the owner is told about", async () => {
    const { c, phone } = await signedUp();
    expect((await save(c)).status).toBe(200);
    expect((await save(c, { details: { ...details, firstName: "Renamed" } })).status).toBe(200);
    expect((await c.completeAvailability(allAnswers("yes"), "first note")).status).toBe(200);
    expect(await noticesFor(phone)).toHaveLength(1);
  });

  it("does not repeat a notice when the same save is retried", async () => {
    const { c, phone } = await signedUp();
    const body = {
      operationId: crypto.randomUUID(),
      expectedRevision: await revisionOf(c),
      details,
      answers: allAnswers("maybe"),
      note: "first note",
    };
    expect((await c.put("/api/me/registration", body)).status).toBe(200);
    expect((await c.put("/api/me/registration", body)).status).toBe(200);
    expect(await noticesFor(phone)).toHaveLength(2);
  });

  it("does not report the owner's own sign-up or edits back to them", async () => {
    const { c } = await signedUp(OWNER_PHONE);
    expect((await save(c, { answers: allAnswers("no") })).status).toBe(200);
    expect(await noticesFor(OWNER_PHONE)).toEqual([]);
  });
});

const guest: ConfirmationData = {
  firstName: "Robin",
  lastName: "Tester",
  phone: "+12025550147",
  email: "robin@example.com",
  onSignal: false,
  signalUsername: null,
  wantsPlusOne: true,
  plusOneName: "Sam Lee",
  answers: [
    { startDate: "2027-07-02", endDate: "2027-07-04", answer: "yes" },
    { startDate: "2027-07-09", endDate: "2027-07-11", answer: "no" },
  ],
  note: "Late Friday",
  guestUrl: "https://example.com/guest",
};

describe("owner notice wording", () => {
  const options = [
    { id: "a", startDate: "2027-07-02", endDate: "2027-07-04" },
    { id: "b", startDate: "2027-07-09", endDate: "2027-07-11" },
  ];
  const base: AnswerSnapshot = { answers: { a: "yes", b: "maybe" }, plusOne: "no", note: "" };

  it("words each difference and nothing else", () => {
    expect(describeChanges(base, base, options)).toEqual([]);
    expect(
      describeChanges(
        base,
        { answers: { a: "yes", b: "no" }, plusOne: "Sam Lee", note: "Late Friday" },
        options,
      ),
    ).toEqual(["Jul 9 to 11, 2027: Maybe → No", "Plus-one: no → Sam Lee", "Note added"]);
    expect(
      describeChanges({ ...base, note: "x" }, { ...base, answers: { b: "maybe" } }, options),
    ).toEqual(["Jul 2 to 4, 2027: Yes → No answer", "Note removed"]);
  });

  it("writes a new sign-up and a change differently, escaping what guests typed", () => {
    const fresh = ownerNoticeEmail({
      kind: "new",
      guest,
      changes: [],
      adminUrl: "https://example.com/admin",
    });
    expect(fresh.subject).toBe("New sign-up: Robin Tester");
    expect(fresh.text).toContain("Robin Tester signed up.");
    expect(fresh.text).toContain("Jul 9 to 11, 2027: No");
    expect(fresh.text).toContain("Plus-one: Sam Lee");
    expect(fresh.text).not.toContain("What changed");

    const changed = ownerNoticeEmail({
      kind: "updated",
      guest: { ...guest, note: "<b>hi</b>" },
      changes: ["Jul 9 to 11, 2027: Maybe → No"],
      adminUrl: "https://example.com/admin",
    });
    expect(changed.subject).toBe("Answers changed: Robin Tester");
    expect(changed.text).toContain("What changed\nJul 9 to 11, 2027: Maybe → No");
    expect(changed.html).toContain("&lt;b&gt;hi&lt;/b&gt;");
    expect(changed.html).not.toContain("<b>hi</b>");
  });
});

describe("owner notice delivery", () => {
  it("sends to the owner's address through the email service and records failures", async () => {
    const { phone } = await signedUp();
    const row = await env.DB.prepare("SELECT id FROM guests WHERE phone = ?1")
      .bind(phone)
      .first<{ id: string }>();
    if (!row) throw new Error("guest missing");
    const sent: OutgoingEmail[] = [];
    const live = {
      ...env,
      EMAIL_MODE: "cloudflare",
      EMAIL_FROM: "party@example.com",
      EMAIL_REPLY_TO: "owner@example.com",
      EMAIL: {
        send: async (m: OutgoingEmail) => {
          sent.push(m);
          return { messageId: "1" };
        },
      },
    } as unknown as AppEnv;
    const db = drizzle(env.DB);
    const notice = { kind: "updated" as const, guest, changes: ["x"], adminUrl: "https://e/admin" };

    await notifyOwner(live, db, { id: row.id, role: "guest" }, notice);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: "owner@example.com",
      subject: "Answers changed: Robin Tester",
    });
    expect(sent[0]?.from.email).toBe("party@example.com");

    await notifyOwner(
      { ...live, EMAIL_REPLY_TO: undefined } as AppEnv,
      db,
      { id: row.id, role: "guest" },
      notice,
    );
    const broken = {
      ...live,
      EMAIL: {
        send: async () => Promise.reject(Object.assign(new Error("x"), { code: "E_LIMIT" })),
      },
    } as unknown as AppEnv;
    await notifyOwner(broken, db, { id: row.id, role: "guest" }, notice);
    await notifyOwner(live, db, { id: row.id, role: "guest" }, { ...notice, changes: [] });
    expect(sent).toHaveLength(1);
    expect((await noticesFor(phone)).slice(1)).toEqual([
      { kind: "updated", status: "sent", error: null },
      { kind: "updated", status: "failed", error: "no_recipient" },
      { kind: "updated", status: "failed", error: "email_E_LIMIT" },
    ]);
  });
});
