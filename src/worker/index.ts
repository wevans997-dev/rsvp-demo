import { and, eq, gt, inArray, isNotNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import {
  ANSWERS,
  type Answer,
  type ApiError,
  type AuthStartResponse,
  type AuthVerifyResponse,
  type AvailabilityResponse,
  type AvailabilitySaveResponse,
  type DetailsResponse,
  type GateResponse,
  type HubResponse,
  type OkResponse,
  type RegistrationResponse,
  type StateResponse,
} from "../shared/api";
import { EVENT } from "../shared/event";
import { displayName, fullName } from "../shared/format";
import { type AnswerSnapshot, type ConfirmationData, describeChanges } from "../shared/messages";
import { admin } from "./admin";
import { type AppEnv, LIMITS, VENUE } from "./config";
import { availability, guestNotes, guests, sessions } from "./db/schema";
import { DEMO_GUEST_CAP, demoInfo, ensureDemoSeeded, isDemo, resetDemo } from "./demo";
import { hmacHex, randomToken, sha256Hex, timingSafeEqual } from "./lib/crypto";
import { type GuestRow, nextStepFor, toMe } from "./lib/guests";
import {
  type AppBindings,
  answersFor,
  type Ctx,
  type Db,
  fail,
  LOCK_KEY,
  listOptions,
  lockedOptionId,
  noteFor,
  readJson,
  toOption,
} from "./lib/http";
import { clear, hit } from "./lib/rateLimit";
import { isCode, isE164, parseDetails } from "./lib/validate";
import { bumpPlannerRevision, linkGuests, planner } from "./planner";
import { botCheckConfig, botCheckReady, verifyBotToken } from "./services/botCheck";
import { confirmationStatus, deliverConfirmations, queueConfirmations } from "./services/notify";
import { answerSnapshot, notifyOwner } from "./services/ownerNotice";
import { codeService } from "./services/verify";

const GATE_COOKIE = "rsvp_gate";
const SESSION_COOKIE = "rsvp_session";
const DAY = 86_400;

const app = new Hono<AppBindings>();

/**
 * Cloudflare sets this header on every real request. It is only missing in local
 * development, where every request would share one counter, so per-address limits
 * are skipped there.
 */
const clientIp = (c: Ctx) => c.req.header("CF-Connecting-IP") ?? null;

async function hitByIp(c: Ctx, name: string, rule: readonly [number, number]) {
  const ip = clientIp(c);
  return ip ? hit(c.env.DB, `${name}:${ip}`, rule) : { ok: true, retryAfterSeconds: 0 };
}

function cookieOptions(c: Ctx, days: number) {
  return {
    httpOnly: true,
    // Local development runs over plain http.
    secure: c.env.APP_ENV !== "local",
    sameSite: "Lax" as const,
    path: "/",
    maxAge: days * DAY,
  };
}

/** The gate cookie is tied to the current password, so rotating it locks devices out again. */
async function gateSignature(env: AppEnv, expires: number): Promise<string> {
  return hmacHex(env.SESSION_SECRET ?? "", `gate|${expires}|${env.EVENT_PASSWORD_HASH ?? ""}`);
}

async function hasValidGate(c: Ctx): Promise<boolean> {
  const raw = getCookie(c, GATE_COOKIE);
  if (!raw || !c.env.SESSION_SECRET) return false;
  const [exp, sig] = raw.split(".");
  const expires = Number(exp);
  if (!sig || !Number.isFinite(expires) || expires < Date.now()) return false;
  return timingSafeEqual(sig, await gateSignature(c.env, expires));
}

async function loadGuest(c: Ctx, db: Db): Promise<GuestRow | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const [row] = await db
    .select({ guest: guests, lastSeenAt: sessions.lastSeenAt })
    .from(sessions)
    .innerJoin(guests, eq(guests.id, sessions.guestId))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())));
  if (!row) return null;
  if (Date.now() - row.lastSeenAt.getTime() > 3_600_000) {
    await db
      .update(sessions)
      .set({ lastSeenAt: new Date() })
      .where(eq(sessions.tokenHash, tokenHash));
  }
  return row.guest;
}

// ---------------------------------------------------------------------------

app.use("/api/*", csrf());

/**
 * The poster artwork. Checked on every request, including HEAD and revalidation, before
 * any image bytes are read: a valid event-password cookie or a signed-in session.
 */
app.on(["GET", "HEAD"], "/art/*", async (c) => {
  const allowed = (await hasValidGate(c)) || (await loadGuest(c, drizzle(c.env.DB))) !== null;
  if (!allowed) return c.body(null, 401, { "Cache-Control": "no-store" });
  const asset = await c.env.ASSETS.fetch(c.req.raw);
  // A missing file falls through to the app's HTML page. Never pass that off as an image.
  const isImage = asset.headers.get("Content-Type")?.startsWith("image/") ?? false;
  if (asset.status !== 304 && !(asset.ok && isImage)) {
    return c.body(null, 404, { "Cache-Control": "no-store" });
  }
  const headers = new Headers(asset.headers);
  // The guest's own browser may keep it for an hour. No shared cache may keep it at all.
  headers.set("Cache-Control", "private, max-age=3600");
  headers.set("Vary", "Cookie");
  return new Response(asset.body, { status: asset.status, headers });
});

app.use("/api/*", async (c, next) => {
  if (isDemo(c.env)) await ensureDemoSeeded(c.env.DB);
  const db = drizzle(c.env.DB);
  const guest = await loadGuest(c, db);
  c.set("db", db);
  c.set("guest", guest);
  // A signed-in guest has been through the gate at least once.
  c.set("gate", guest !== null || (await hasValidGate(c)));
  await next();
  c.header("Cache-Control", "no-store");
});

/** Used by the post-deploy smoke test: proves the Worker runs and can reach its database. */
app.get("/api/health", async (c) => {
  const row = await c.env.DB.prepare("SELECT count(*) AS n FROM date_options").first<{
    n: number;
  }>();
  return c.json({ ok: true, env: c.env.APP_ENV, build: __BUILD_SHA__, dateOptions: row?.n ?? 0 });
});

app.get("/api/state", async (c) => {
  const guest = c.var.guest;
  return c.json<StateResponse>({
    gate: c.var.gate,
    venue: c.var.gate ? VENUE : null,
    me: guest ? toMe(guest) : null,
    nextStep: nextStepFor(guest, c.var.gate),
    locked: (await lockedOptionId(c.var.db)) !== null,
    botCheck: botCheckConfig(c.env),
    demo: demoInfo(c.env),
  });
});

app.post("/api/gate", async (c) => {
  if (!c.env.EVENT_PASSWORD_HASH || !c.env.SESSION_SECRET) return fail(c, 503, "not_open");
  const limit = await hitByIp(c, "gate", LIMITS.gatePerIp);
  if (!limit.ok)
    return fail(c, 429, "rate_limited", { retryAfterSeconds: limit.retryAfterSeconds });

  const body = await readJson(c);
  const password = typeof body?.password === "string" ? body.password.trim().toLowerCase() : "";
  const matches = timingSafeEqual(await sha256Hex(password), c.env.EVENT_PASSWORD_HASH);
  if (!password || !matches) return fail(c, 401, "wrong_password");

  const expires = Date.now() + LIMITS.gateCookieDays * DAY * 1000;
  setCookie(
    c,
    GATE_COOKIE,
    `${expires}.${await gateSignature(c.env, expires)}`,
    cookieOptions(c, LIMITS.gateCookieDays),
  );
  // A correct entry clears the count, so guests sharing one network do not lock each other out.
  const ip = clientIp(c);
  if (ip) await clear(c.env.DB, `gate:${ip}`);
  return c.json<GateResponse>({ ok: true, venue: VENUE });
});

app.post("/api/auth/start", async (c) => {
  if (!c.var.gate) return fail(c, 403, "gate_required");
  const service = codeService(c.env);
  if (!service || !botCheckReady(c.env)) return fail(c, 503, "not_open");
  const body = await readJson(c);
  const phone = body?.phone;
  if (!isE164(phone)) return fail(c, 400, "invalid_phone");

  // Before anything that costs money or texts a stranger: prove a real browser is asking.
  const bot = await verifyBotToken(c.env, body?.botToken, clientIp(c));
  if (bot === "failed") return fail(c, 403, "bot_check_failed");
  if (bot === "unavailable") return fail(c, 503, "bot_check_unavailable");

  const limits = [
    await hitByIp(c, "start-ip", LIMITS.startPerIp),
    await hit(c.env.DB, `start-phone:${phone}`, LIMITS.startPerPhone),
    await hit(c.env.DB, `resend:${phone}`, [1, LIMITS.codeResendSeconds]),
  ];
  const blocked = limits.find((l) => !l.ok);
  if (blocked) {
    return fail(c, 429, "rate_limited", { retryAfterSeconds: blocked.retryAfterSeconds });
  }

  const result = await service.start(phone);
  if (result === "invalid_phone") return fail(c, 400, "invalid_phone");
  if (result === "rate_limited") return fail(c, 429, "rate_limited", { retryAfterSeconds: 600 });
  if (result === "failed") return fail(c, 500, "internal_error");
  return c.json<AuthStartResponse>({
    ok: true,
    resendAfterSeconds: LIMITS.codeResendSeconds,
    expiresInSeconds: LIMITS.codeExpirySeconds,
  });
});

app.post("/api/auth/verify", async (c) => {
  if (!c.var.gate) return fail(c, 403, "gate_required");
  const service = codeService(c.env);
  if (!service) return fail(c, 503, "not_open");
  const body = await readJson(c);
  const phone = body?.phone;
  const code = body?.code;
  if (!isE164(phone)) return fail(c, 400, "invalid_phone");
  if (!isCode(code)) return fail(c, 400, "wrong_code");

  const attemptsKey = `verify:${phone}`;
  const limit = await hit(c.env.DB, attemptsKey, LIMITS.verifyPerPhone);
  if (!limit.ok)
    return fail(c, 429, "rate_limited", { retryAfterSeconds: limit.retryAfterSeconds });

  const result = await service.check(phone, code);
  if (result === "wrong") return fail(c, 400, "wrong_code");
  if (result === "expired") return fail(c, 400, "code_expired");
  if (result === "rate_limited") return fail(c, 429, "rate_limited", { retryAfterSeconds: 600 });
  if (result === "failed") return fail(c, 500, "internal_error");
  await clear(c.env.DB, attemptsKey);

  const db = c.var.db;
  const demo = isDemo(c.env);
  const isOwner = c.env.OWNER_PHONE !== undefined && phone === c.env.OWNER_PHONE;
  const [known] = await db.select({ id: guests.id }).from(guests).where(eq(guests.phone, phone));
  if (demo && !known) {
    const total = await c.env.DB.prepare("SELECT count(*) AS n FROM guests").first<{ n: number }>();
    // The demo is full until tonight's reset. Numbers already on the list can still sign in.
    if ((total?.n ?? 0) >= DEMO_GUEST_CAP) {
      return fail(c, 429, "rate_limited", { retryAfterSeconds: 3600 });
    }
  }
  await db
    .insert(guests)
    .values({
      id: crypto.randomUUID(),
      phone,
      role: isOwner ? "owner" : demo ? "super_admin" : "guest",
      verifiedAt: new Date(),
    })
    .onConflictDoNothing({ target: guests.phone });
  if (isOwner) await db.update(guests).set({ role: "owner" }).where(eq(guests.phone, phone));
  // On the demo every visitor sees everything, including one who signs in as a sample guest.
  else if (demo)
    await db.update(guests).set({ role: "super_admin" }).where(eq(guests.phone, phone));
  const [guest] = await db.select().from(guests).where(eq(guests.phone, phone));
  if (!guest) return fail(c, 500, "internal_error");

  if (!known) {
    // Put the new guest on the invite planner. Signing in must never depend on it.
    await linkGuests(c.env.DB, isOwner ? undefined : guest.id).catch(() =>
      console.error("planner link failed"),
    );
  }

  const token = randomToken();
  await db.insert(sessions).values({
    tokenHash: await sha256Hex(token),
    guestId: guest.id,
    expiresAt: new Date(Date.now() + LIMITS.sessionDays * DAY * 1000),
  });
  setCookie(c, SESSION_COOKIE, token, cookieOptions(c, LIMITS.sessionDays));
  return c.json<AuthVerifyResponse>({
    ok: true,
    me: toMe(guest),
    nextStep: nextStepFor(guest, true),
  });
});

app.post("/api/auth/logout", async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    await c.var.db.delete(sessions).where(eq(sessions.tokenHash, await sha256Hex(token)));
  }
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json<OkResponse>({ ok: true });
});

// Everything below needs a signed-in guest.
app.use("/api/me/*", requireGuest);
app.use("/api/availability", requireGuest);
app.use("/api/notifications", requireGuest);
app.use("/api/hub", requireGuest);

async function requireGuest(c: Ctx, next: () => Promise<void>) {
  if (!c.var.guest) return fail(c, 401, "not_authenticated");
  await next();
}

/** Narrowing helper for routes behind requireGuest. */
function me(c: Ctx): GuestRow {
  const guest = c.var.guest;
  if (!guest) throw new Error("route is missing requireGuest");
  return guest;
}

app.put("/api/me/details", async (c) => {
  const db = c.var.db;
  const guest = me(c);
  if ((await lockedOptionId(db)) !== null) return fail(c, 409, "locked");
  const parsed = parseDetails(await readJson(c), guest.phone);
  if ("fields" in parsed) return fail(c, 400, "validation_failed", { fields: parsed.fields });

  const now = new Date();
  const [updated] = await db
    .update(guests)
    .set({
      ...parsed.ok,
      plusOneName: null,
      detailsCompletedAt: guest.detailsCompletedAt ?? now,
      // Consent is recorded once, with the wording the guest actually saw.
      consentAt: guest.consentAt ?? now,
      consentVersion: guest.consentVersion ?? EVENT.consentVersion,
      updatedAt: now,
    })
    .where(eq(guests.id, guest.id))
    .returning();
  if (!updated) return fail(c, 500, "internal_error");
  await bumpPlannerRevision(c.env.DB).catch(() => {});
  return c.json<DetailsResponse>({
    ok: true,
    me: toMe(updated),
    nextStep: nextStepFor(updated, true),
  });
});

app.put("/api/me/registration", async (c) => {
  const db = c.var.db;
  const d1 = c.env.DB;
  const guest = me(c);
  const body = await readJson(c);
  const operationId = body?.operationId;
  if (typeof operationId !== "string" || operationId.length < 8 || operationId.length > 100) {
    return fail(c, 400, "validation_failed", { fields: { operationId: "invalid" } });
  }
  if (!guest.detailsCompletedAt || !guest.availabilityCompletedAt) {
    return fail(c, 409, "validation_failed", { fields: { signup: "incomplete" } });
  }
  const saved = async () => {
    const [fresh] = await db.select().from(guests).where(eq(guests.id, guest.id));
    return c.json<RegistrationResponse>({
      ok: true,
      me: toMe(fresh ?? guest),
      availability: {
        options: (await listOptions(db)).map(toOption),
        answers: await answersFor(db, guest.id),
        note: await noteFor(db, guest.id),
        locked: (await lockedOptionId(db)) !== null,
      },
    });
  };
  const seen = await d1
    .prepare("SELECT 1 FROM guest_ops WHERE operation_id = ?1 AND guest_id = ?2")
    .bind(operationId, guest.id)
    .first();
  if (seen) return saved();

  /** Why a save cannot go ahead right now, checked both before writing and after a lost race. */
  const blocker = async (given: Record<string, unknown>) => {
    if ((await lockedOptionId(db)) !== null) return fail(c, 409, "locked");
    const current = await answersFor(db, guest.id);
    const closed = (await listOptions(db))
      .filter((o) => !o.isOpen && given[o.id] !== undefined && given[o.id] !== current[o.id])
      .map((o) => o.id);
    if (closed.length > 0) return fail(c, 409, "option_closed", { optionIds: closed });
    return null;
  };

  const given = (body?.answers ?? {}) as Record<string, unknown>;
  const blocked = await blocker(given);
  if (blocked) return blocked;

  const fields: Record<string, string> = {};
  const details = parseDetails({ ...(body?.details as object), consent: true }, guest.phone);
  if ("fields" in details) Object.assign(fields, details.fields);
  const note = typeof body?.note === "string" ? body.note.trim() : "";
  if (note.length > 1000) fields.note = "too_long";
  const open = (await listOptions(db)).filter((o) => o.isOpen);
  const toSave: { id: string; answer: Answer }[] = [];
  for (const option of open) {
    const answer = ANSWERS.find((a) => a === given[option.id]);
    if (answer) toSave.push({ id: option.id, answer });
    else fields[option.id] = "required";
  }
  if (Object.keys(fields).length > 0 || "fields" in details) {
    return fail(c, 400, "validation_failed", { fields });
  }
  const expected = body?.expectedRevision;
  if (expected !== guest.updatedAt.getTime()) return fail(c, 409, "conflict");

  const d = details.ok;
  const before = await answerSnapshot(db, guest);
  const now = Math.max(Date.now(), guest.updatedAt.getTime() + 1);
  const openMarks = toSave.map((_, i) => `?${i + 3}`).join(", ") || "NULL";
  try {
    // One transaction. The first statement aborts all of it if, since we read, this guest's
    // record changed, the event was locked, or one of these weekends was closed.
    await d1.batch([
      d1
        .prepare(
          `INSERT INTO planner_guard (ok) SELECT
             (SELECT updated_at FROM guests WHERE id = ?1) = ?2
             AND NOT EXISTS (SELECT 1 FROM settings WHERE key = '${LOCK_KEY}')
             AND NOT EXISTS (SELECT 1 FROM date_options WHERE is_open = 0 AND id IN (${openMarks}))`,
        )
        .bind(guest.id, expected, ...toSave.map((a) => a.id)),
      d1.prepare("DELETE FROM planner_guard"),
      d1
        .prepare(
          `UPDATE guests SET first_name = ?1, last_name = ?2, email = ?3, on_signal = ?4,
             signal_username = ?5, wants_plus_one = ?6, plus_one_first_name = ?7,
             plus_one_last_name = ?8, plus_one_phone = ?9, plus_one_name = NULL,
             updated_at = ?10 WHERE id = ?11`,
        )
        .bind(
          d.firstName,
          d.lastName,
          d.email,
          d.onSignal ? 1 : 0,
          d.signalUsername,
          d.wantsPlusOne ? 1 : 0,
          d.plusOneFirstName,
          d.plusOneLastName,
          d.plusOnePhone,
          now,
          guest.id,
        ),
      ...toSave.map((a) =>
        d1
          .prepare(
            `INSERT INTO availability (guest_id, date_option_id, answer, updated_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (guest_id, date_option_id) DO UPDATE SET answer = ?3, updated_at = ?4`,
          )
          .bind(guest.id, a.id, a.answer, now),
      ),
      note
        ? d1
            .prepare(
              `INSERT INTO guest_notes (guest_id, note, updated_at) VALUES (?1, ?2, ?3)
               ON CONFLICT (guest_id) DO UPDATE SET note = ?2, updated_at = ?3`,
            )
            .bind(guest.id, note, now)
        : d1.prepare("DELETE FROM guest_notes WHERE guest_id = ?1").bind(guest.id),
      d1
        .prepare("INSERT INTO guest_ops (operation_id, guest_id) VALUES (?1, ?2)")
        .bind(operationId, guest.id),
    ]);
  } catch {
    // Nothing was saved. Say which of the three things changed underneath the save.
    return (await blocker(given)) ?? fail(c, 409, "conflict");
  }
  await bumpPlannerRevision(d1).catch(() => {});
  await tellOwner(c, db, guest.id, before);
  return saved();
});

app.get("/api/availability", async (c) => {
  const db = c.var.db;
  const guest = me(c);
  return c.json<AvailabilityResponse>({
    options: (await listOptions(db)).map(toOption),
    answers: await answersFor(db, guest.id),
    note: await noteFor(db, guest.id),
    locked: (await lockedOptionId(db)) !== null,
  });
});

app.put("/api/availability", async (c) => {
  const db = c.var.db;
  const guest = me(c);
  if (!guest.detailsCompletedAt) {
    return fail(c, 409, "validation_failed", { fields: { details: "required" } });
  }
  if ((await lockedOptionId(db)) !== null) return fail(c, 409, "locked");

  const body = await readJson(c);
  const given = (body?.answers ?? {}) as Record<string, unknown>;
  const note = typeof body?.note === "string" ? body.note.trim() : "";
  const options = await listOptions(db);
  const fields: Record<string, string> = {};
  if (note.length > 1000) fields.note = "too_long";

  // Closed options keep whatever was saved; only open ones are read from the request.
  const toSave: { dateOptionId: string; answer: Answer }[] = [];
  for (const option of options.filter((o) => o.isOpen)) {
    const answer = ANSWERS.find((a) => a === given[option.id]);
    if (answer) toSave.push({ dateOptionId: option.id, answer });
    else fields[option.id] = "required";
  }
  if (Object.keys(fields).length > 0) return fail(c, 400, "validation_failed", { fields });

  const now = new Date();
  const firstCompletion = guest.availabilityCompletedAt === null;
  const before = firstCompletion ? null : await answerSnapshot(db, guest);
  const upserts = toSave.map((row) =>
    db
      .insert(availability)
      .values({ guestId: guest.id, ...row, updatedAt: now })
      .onConflictDoUpdate({
        target: [availability.guestId, availability.dateOptionId],
        set: { answer: row.answer, updatedAt: now },
      }),
  );
  const noteWrite = note
    ? db
        .insert(guestNotes)
        .values({ guestId: guest.id, note, updatedAt: now })
        .onConflictDoUpdate({ target: guestNotes.guestId, set: { note, updatedAt: now } })
    : db.delete(guestNotes).where(eq(guestNotes.guestId, guest.id));
  const markComplete = db
    .update(guests)
    .set({ availabilityCompletedAt: guest.availabilityCompletedAt ?? now, updatedAt: now })
    .where(eq(guests.id, guest.id));
  // One batch is one transaction in D1: all of it saves or none of it does.
  await db.batch([markComplete, noteWrite, ...upserts]);
  await bumpPlannerRevision(c.env.DB).catch(() => {});

  if (firstCompletion) {
    await queueConfirmations(db, guest.id);
    const data = await confirmationData(c, db, guest);
    if (data) await deliverConfirmations(c.env, db, guest.id, data);
  }
  await tellOwner(c, db, guest.id, before);
  return c.json<AvailabilitySaveResponse>({
    ok: true,
    nextStep: "guest",
    firstCompletion,
    notifications: await confirmationStatus(db, guest.id),
  });
});

/**
 * Emails the owner about a save that just succeeded: a first sign-up when there is no
 * earlier snapshot, otherwise whatever differs from it. Never fails the request.
 */
async function tellOwner(c: Ctx, db: Db, guestId: string, before: AnswerSnapshot | null) {
  try {
    const [fresh] = await db.select().from(guests).where(eq(guests.id, guestId));
    if (!fresh) return;
    const changes = before
      ? describeChanges(before, await answerSnapshot(db, fresh), await listOptions(db))
      : [];
    await notifyOwner(c.env, db, fresh, {
      kind: before ? "updated" : "new",
      guest: await confirmationData(c, db, fresh),
      changes,
      adminUrl: `${new URL(c.req.url).origin}/admin`,
    });
  } catch {
    // The save is done; a missed notice must not turn it into an error.
  }
}

async function confirmationData(c: Ctx, db: Db, guest: GuestRow): Promise<ConfirmationData | null> {
  const { firstName, lastName, email } = guest;
  if (!firstName || !lastName || !email) return null;
  const answers = await answersFor(db, guest.id);
  return {
    firstName,
    lastName,
    phone: guest.phone,
    email,
    onSignal: guest.onSignal === true,
    signalUsername: guest.signalUsername,
    wantsPlusOne: guest.wantsPlusOne === true,
    plusOneName: fullName(guest.plusOneFirstName, guest.plusOneLastName) || null,
    answers: (await listOptions(db)).map((o) => ({
      startDate: o.startDate,
      endDate: o.endDate,
      answer: answers[o.id] ?? null,
    })),
    note: await noteFor(db, guest.id),
    guestUrl: `${new URL(c.req.url).origin}/guest`,
  };
}

app.get("/api/notifications", async (c) => c.json(await confirmationStatus(c.var.db, me(c).id)));

app.get("/api/hub", async (c) => {
  const db = c.var.db;
  const guest = me(c);
  if (!guest.detailsCompletedAt || !guest.availabilityCompletedAt) {
    return fail(c, 409, "validation_failed", { fields: { signup: "incomplete" } });
  }
  // Only the three columns needed to build "First L." ever leave this query.
  const rows = await db
    .select({
      dateOptionId: availability.dateOptionId,
      answer: availability.answer,
      firstName: guests.firstName,
      lastName: guests.lastName,
    })
    .from(availability)
    .innerJoin(guests, eq(guests.id, availability.guestId))
    .where(
      and(inArray(availability.answer, ["yes", "maybe"]), isNotNull(guests.detailsCompletedAt)),
    );
  const names = (optionId: string, answer: Answer) =>
    rows
      .filter((r) => r.dateOptionId === optionId && r.answer === answer)
      .map((r) => displayName(r.firstName ?? "", r.lastName ?? ""))
      .sort((a, b) => a.localeCompare(b));

  const mine = await answersFor(db, guest.id);
  const lockedId = await lockedOptionId(db);
  return c.json<HubResponse>({
    me: toMe(guest),
    options: (await listOptions(db)).map((o) => ({
      ...toOption(o),
      yes: names(o.id, "yes"),
      maybe: names(o.id, "maybe"),
      myAnswer: mine[o.id] ?? null,
    })),
    note: await noteFor(db, guest.id),
    locked: lockedId !== null,
    lockedOptionId: lockedId,
  });
});

app.route("/api/admin", admin);
app.route("/api/planner", planner);

app.all("/api/*", (c) => fail(c, 404, "not_found"));

app.onError((err, c) => {
  // Thrown by middleware, for example the cross-site request check.
  if (err instanceof HTTPException) {
    return c.json<ApiError>(
      { error: err.status === 403 ? "forbidden" : "internal_error" },
      err.status,
    );
  }
  // Error messages can carry request data. Log the name only.
  console.error("unhandled error", err instanceof Error ? err.name : "unknown");
  return c.json<ApiError>({ error: "internal_error" }, 500);
});

export default {
  fetch: app.fetch,
  /** The nightly cron trigger. It only exists on the demo, where it puts the sample data back. */
  async scheduled(_controller: ScheduledController, env: AppEnv) {
    if (isDemo(env)) await resetDemo(env.DB);
  },
} satisfies ExportedHandler<AppEnv>;
