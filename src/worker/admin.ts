import { asc, count, desc, eq, inArray, ne } from "drizzle-orm";
import { Hono } from "hono";
import {
  type AdminDateOption,
  type AdminDatesResponse,
  type AdminGuest,
  type AdminGuestDetailResponse,
  type AdminGuestsResponse,
  type AuditEntry,
  type DateOptionResponse,
  matchesSearch,
  type RoleResponse,
  WIPE_PHRASE,
  type WipeResponse,
} from "../shared/admin-api";
import { type Answer, canSeeDashboard, type OkResponse, type Role } from "../shared/api";
import { displayName, formatDateRange } from "../shared/format";
import {
  auditLog,
  availability,
  dateOptions,
  guestNotes,
  guests,
  notifications,
  sessions,
  settings,
} from "./db/schema";
import type { GuestRow } from "./lib/guests";
import {
  type AppBindings,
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
import { clearBoard, removeGuestCards } from "./planner";
import { confirmationStatus } from "./services/notify";

/** Every route in this file needs an admin or the owner. Nobody else receives any data. */
export const admin = new Hono<AppBindings>();

admin.use("*", async (c, next) => {
  const guest = c.var.guest;
  if (!guest) return fail(c, 401, "not_authenticated");
  if (!canSeeDashboard(guest.role)) return fail(c, 403, "forbidden");
  await next();
});

function actor(c: Ctx): GuestRow {
  const guest = c.var.guest;
  if (!guest) throw new Error("admin route reached without a guest");
  return guest;
}

/** Audit rows describe what happened without copying personal details into the log. */
async function audit(db: Db, c: Ctx, action: string, targetId: string | null, detail?: string) {
  await db
    .insert(auditLog)
    .values({ actorId: actor(c).id, action, targetId, detail: detail ?? null });
}

function toAdminGuest(g: GuestRow, answers: Record<string, Answer>): AdminGuest {
  return {
    id: g.id,
    phone: g.phone,
    firstName: g.firstName,
    lastName: g.lastName,
    email: g.email,
    onSignal: g.onSignal,
    signalUsername: g.signalUsername,
    wantsPlusOne: g.wantsPlusOne,
    plusOneFirstName: g.plusOneFirstName,
    plusOneLastName: g.plusOneLastName,
    plusOnePhone: g.plusOnePhone,
    role: g.role,
    verifiedAt: g.verifiedAt?.toISOString() ?? null,
    createdAt: g.createdAt.toISOString(),
    detailsComplete: g.detailsCompletedAt !== null,
    availabilityComplete: g.availabilityCompletedAt !== null,
    answers,
  };
}

async function allGuests(db: Db): Promise<AdminGuest[]> {
  const rows = await db.select().from(guests).orderBy(asc(guests.firstName), asc(guests.lastName));
  const answerRows = await db.select().from(availability);
  const byGuest = new Map<string, Record<string, Answer>>();
  for (const a of answerRows) {
    const mine = byGuest.get(a.guestId) ?? {};
    mine[a.dateOptionId] = a.answer;
    byGuest.set(a.guestId, mine);
  }
  return rows.map((g) => toAdminGuest(g, byGuest.get(g.id) ?? {}));
}

const RANK: Record<Role, number> = { guest: 0, admin: 1, super_admin: 2, owner: 3 };

/**
 * The roles `actor` may give `target`. The owner is never changed. Only the owner grants
 * or removes super admin, and nobody changes someone who outranks or equals them, so a
 * regular admin cannot touch a super admin.
 */
function assignableRoles(actor: GuestRow, target: GuestRow): ("guest" | "admin" | "super_admin")[] {
  if (target.role === "owner") return [];
  if (actor.role === "owner") return ["guest", "admin", "super_admin"];
  if (RANK[target.role] >= RANK.super_admin) return [];
  return ["guest", "admin"];
}

async function findGuest(db: Db, id: string): Promise<GuestRow | null> {
  const [row] = await db.select().from(guests).where(eq(guests.id, id));
  return row ?? null;
}

async function answersOf(db: Db, guestId: string): Promise<Record<string, Answer>> {
  const rows = await db.select().from(availability).where(eq(availability.guestId, guestId));
  return Object.fromEntries(rows.map((r) => [r.dateOptionId, r.answer]));
}

// --- Guests -----------------------------------------------------------------

admin.get("/guests", async (c) => {
  const db = c.var.db;
  return c.json<AdminGuestsResponse>({
    guests: await allGuests(db),
    options: (await listOptions(db)).map(toOption),
    lockedOptionId: await lockedOptionId(db),
  });
});

admin.get("/guests/:id", async (c) => {
  const db = c.var.db;
  const target = await findGuest(db, c.req.param("id"));
  if (!target) return fail(c, 404, "not_found");

  const entries = await db
    .select()
    .from(auditLog)
    .where(eq(auditLog.targetId, target.id))
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(50);
  const actorIds = [...new Set(entries.map((e) => e.actorId).filter((id): id is string => !!id))];
  const actors = actorIds.length
    ? await db.select().from(guests).where(inArray(guests.id, actorIds))
    : [];
  const nameOf = (id: string | null) => {
    const a = actors.find((x) => x.id === id);
    return a ? displayName(a.firstName ?? "", a.lastName ?? "") || "An admin" : null;
  };
  const activity: AuditEntry[] = entries.map((e) => ({
    id: e.id,
    at: e.createdAt.toISOString(),
    action: e.action,
    actorName: nameOf(e.actorId),
    detail: e.detail,
  }));

  return c.json<AdminGuestDetailResponse>({
    guest: toAdminGuest(target, await answersOf(db, target.id)),
    note: await noteFor(db, target.id),
    consentAt: target.consentAt?.toISOString() ?? null,
    consentVersion: target.consentVersion,
    notifications: await confirmationStatus(db, target.id),
    activity,
    canChangeRole: assignableRoles(actor(c), target).length > 0,
    assignableRoles: assignableRoles(actor(c), target),
    canDelete: canDelete(actor(c), target),
  });
});

/** Nobody removes the owner, themselves, or someone who outranks them. */
function canDelete(actor: GuestRow, target: GuestRow): boolean {
  if (target.role === "owner" || target.id === actor.id) return false;
  return actor.role === "owner" || RANK[target.role] < RANK.super_admin;
}

admin.put("/guests/:id/role", async (c) => {
  const db = c.var.db;
  const body = await readJson(c);
  const role = body?.role;
  if (role !== "guest" && role !== "admin" && role !== "super_admin") {
    return fail(c, 400, "validation_failed", { fields: { role: "invalid" } });
  }
  const target = await findGuest(db, c.req.param("id"));
  if (!target) return fail(c, 404, "not_found");
  // The owner can never be demoted, by anyone, through any route. Super admin is the
  // owner's alone to grant or remove.
  if (!assignableRoles(actor(c), target).includes(role)) return fail(c, 403, "forbidden");

  if (target.role !== role) {
    await db.update(guests).set({ role, updatedAt: new Date() }).where(eq(guests.id, target.id));
    await audit(db, c, "role_changed", target.id, `${target.role} → ${role}`);
  }
  const updated = (await findGuest(db, target.id)) ?? target;
  return c.json<RoleResponse>({
    ok: true,
    guest: toAdminGuest(updated, await answersOf(db, updated.id)),
  });
});

/** Deletes guests and everything that hangs off them, in one transaction. */
async function deleteGuests(db: Db, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.batch([
    db.delete(availability).where(inArray(availability.guestId, ids)),
    db.delete(guestNotes).where(inArray(guestNotes.guestId, ids)),
    db.delete(notifications).where(inArray(notifications.guestId, ids)),
    db.delete(sessions).where(inArray(sessions.guestId, ids)),
    db.delete(guests).where(inArray(guests.id, ids)),
  ]);
}

admin.delete("/guests/:id", async (c) => {
  const db = c.var.db;
  const target = await findGuest(db, c.req.param("id"));
  if (!target) return fail(c, 404, "not_found");
  if (!canDelete(actor(c), target)) return fail(c, 403, "forbidden");
  await deleteGuests(db, [target.id]);
  await c.env.DB.batch(removeGuestCards(c.env.DB, [target.id]));
  // No name or number is kept: the point of deleting is that the person is gone.
  await audit(db, c, "guest_deleted", target.id);
  return c.json<OkResponse>({ ok: true });
});

// --- Date options -----------------------------------------------------------

async function adminOptions(db: Db): Promise<AdminDateOption[]> {
  const counts = await db
    .select({ id: availability.dateOptionId, n: count() })
    .from(availability)
    .groupBy(availability.dateOptionId);
  return (await listOptions(db)).map((o) => ({
    ...toOption(o),
    sortOrder: o.sortOrder,
    responseCount: counts.find((x) => x.id === o.id)?.n ?? 0,
  }));
}

const isIsoDate = (v: unknown): v is string =>
  typeof v === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

interface CleanOption {
  label: string;
  startDate: string;
  endDate: string;
  note: string | null;
  sortOrder: number | undefined;
  isOpen: boolean;
}

function parseOption(
  body: Record<string, unknown> | null,
): { ok: CleanOption } | { fields: Record<string, string> } {
  const b = body ?? {};
  const fields: Record<string, string> = {};
  const label = typeof b.label === "string" ? b.label.trim() : "";
  if (!label) fields.label = "required";
  else if (label.length > 80) fields.label = "too_long";
  if (!isIsoDate(b.startDate)) fields.startDate = "invalid";
  if (!isIsoDate(b.endDate)) fields.endDate = "invalid";
  if (isIsoDate(b.startDate) && isIsoDate(b.endDate) && b.endDate < b.startDate) {
    fields.endDate = "invalid";
  }
  const note = typeof b.note === "string" ? b.note.trim() : "";
  if (note.length > 200) fields.note = "too_long";
  if (b.sortOrder !== undefined && !Number.isInteger(b.sortOrder)) fields.sortOrder = "invalid";
  if (typeof b.isOpen !== "boolean") fields.isOpen = "required";
  if (Object.keys(fields).length > 0) return { fields };
  return {
    ok: {
      label,
      startDate: b.startDate as string,
      endDate: b.endDate as string,
      note: note || null,
      sortOrder: b.sortOrder as number | undefined,
      isOpen: b.isOpen as boolean,
    },
  };
}

admin.get("/dates", async (c) => {
  const db = c.var.db;
  return c.json<AdminDatesResponse>({
    options: await adminOptions(db),
    lockedOptionId: await lockedOptionId(db),
  });
});

async function optionResponse(c: Ctx, db: Db, id: string) {
  const option = (await adminOptions(db)).find((o) => o.id === id);
  if (!option) return fail(c, 500, "internal_error");
  return c.json<DateOptionResponse>({ ok: true, option });
}

admin.post("/dates", async (c) => {
  const db = c.var.db;
  const parsed = parseOption(await readJson(c));
  if ("fields" in parsed) return fail(c, 400, "validation_failed", { fields: parsed.fields });
  const existing = await listOptions(db);
  const id = `opt-${crypto.randomUUID().slice(0, 8)}`;
  await db.insert(dateOptions).values({
    id,
    ...parsed.ok,
    // New options go last unless a position was given.
    sortOrder: parsed.ok.sortOrder ?? Math.max(0, ...existing.map((o) => o.sortOrder)) + 1,
  });
  await audit(
    db,
    c,
    "date_option_created",
    id,
    formatDateRange(parsed.ok.startDate, parsed.ok.endDate),
  );
  return optionResponse(c, db, id);
});

admin.put("/dates/:id", async (c) => {
  const db = c.var.db;
  const id = c.req.param("id");
  const body = await readJson(c);
  const parsed = parseOption(body);
  if ("fields" in parsed) return fail(c, 400, "validation_failed", { fields: parsed.fields });
  const current = (await adminOptions(db)).find((o) => o.id === id);
  if (!current) return fail(c, 404, "not_found");

  const rangeChanged =
    current.startDate !== parsed.ok.startDate || current.endDate !== parsed.ok.endDate;
  // Existing answers were given for the old dates. Changing them needs a deliberate yes.
  if (rangeChanged && current.responseCount > 0 && body?.confirmRangeChange !== true) {
    return fail(c, 409, "confirmation_required");
  }
  await db
    .update(dateOptions)
    .set({ ...parsed.ok, sortOrder: parsed.ok.sortOrder ?? current.sortOrder })
    .where(eq(dateOptions.id, id));
  const changes = [
    rangeChanged ? `dates → ${formatDateRange(parsed.ok.startDate, parsed.ok.endDate)}` : "",
    current.isOpen !== parsed.ok.isOpen ? (parsed.ok.isOpen ? "reopened" : "closed") : "",
  ].filter(Boolean);
  await audit(db, c, "date_option_updated", id, changes.join(", ") || "details edited");
  return optionResponse(c, db, id);
});

admin.delete("/dates/:id", async (c) => {
  const db = c.var.db;
  const id = c.req.param("id");
  const current = (await adminOptions(db)).find((o) => o.id === id);
  if (!current) return fail(c, 404, "not_found");
  if (current.responseCount > 0) return fail(c, 409, "has_responses");
  if ((await lockedOptionId(db)) === id) return fail(c, 409, "locked");
  await db.delete(dateOptions).where(eq(dateOptions.id, id));
  await audit(db, c, "date_option_deleted", id);
  return c.json<OkResponse>({ ok: true });
});

admin.post("/dates/close-all", async (c) => {
  const db = c.var.db;
  await db.update(dateOptions).set({ isOpen: false });
  await audit(db, c, "all_dates_closed", null);
  return c.json<OkResponse>({ ok: true });
});

admin.put("/lock", async (c) => {
  const db = c.var.db;
  const body = await readJson(c);
  const id = body?.dateOptionId;
  if (id === null) {
    await db.delete(settings).where(eq(settings.key, LOCK_KEY));
    await audit(db, c, "event_date_unlocked", null);
    return c.json<OkResponse>({ ok: true });
  }
  const option = typeof id === "string" ? (await listOptions(db)).find((o) => o.id === id) : null;
  if (!option) return fail(c, 400, "validation_failed", { fields: { dateOptionId: "invalid" } });
  await db
    .insert(settings)
    .values({ key: LOCK_KEY, value: option.id })
    .onConflictDoUpdate({ target: settings.key, set: { value: option.id } });
  await audit(
    db,
    c,
    "event_date_locked",
    option.id,
    formatDateRange(option.startDate, option.endDate),
  );
  return c.json<OkResponse>({ ok: true });
});

// --- Export and wipe --------------------------------------------------------

/**
 * Quotes a cell and defuses spreadsheet formulas: a cell starting with = + - @ would
 * otherwise be run by Excel or Sheets when the file is opened.
 */
function csvCell(value: string | null | undefined): string {
  let v = value ?? "";
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return `"${v.replaceAll('"', '""')}"`;
}

admin.get("/export.csv", async (c) => {
  const db = c.var.db;
  const query = c.req.query("q") ?? "";
  const options = await listOptions(db);
  const rows = (await allGuests(db)).filter((g) => matchesSearch(g, query));
  const notes = await db.select().from(guestNotes);
  const yesNo = (v: boolean | null) => (v === null ? "" : v ? "Yes" : "No");

  const header = [
    "First name",
    "Last name",
    "Phone",
    "Email",
    "On Signal",
    "Signal username",
    "Wants plus-one",
    "Plus-one first name",
    "Plus-one last name",
    "Plus-one phone",
    "Role",
    "Signed up",
    ...options.map((o) => formatDateRange(o.startDate, o.endDate)),
    "Note",
  ];
  const lines = rows.map((g) =>
    [
      g.firstName,
      g.lastName,
      g.phone,
      g.email,
      yesNo(g.onSignal),
      g.signalUsername,
      yesNo(g.wantsPlusOne),
      g.plusOneFirstName,
      g.plusOneLastName,
      g.plusOnePhone,
      g.role,
      g.createdAt.slice(0, 10),
      ...options.map((o) => g.answers[o.id] ?? ""),
      notes.find((n) => n.guestId === g.id)?.note,
    ]
      .map(csvCell)
      .join(","),
  );
  await audit(db, c, "guests_exported", null, `${rows.length} rows`);
  const csv = [header.map(csvCell).join(","), ...lines].join("\r\n");
  return c.body(`﻿${csv}\r\n`, 200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="guests-${new Date().toISOString().slice(0, 10)}.csv"`,
  });
});

admin.post("/wipe", async (c) => {
  const db = c.var.db;
  if (actor(c).role !== "owner") return fail(c, 403, "forbidden");
  const body = await readJson(c);
  if (body?.confirm !== WIPE_PHRASE) {
    return fail(c, 400, "validation_failed", { fields: { confirm: "invalid" } });
  }
  const targets = await db.select({ id: guests.id }).from(guests).where(ne(guests.role, "owner"));
  await deleteGuests(
    db,
    targets.map((t) => t.id),
  );
  // The invite planner is guest data too: the whole board and its history go.
  await c.env.DB.batch(clearBoard(c.env.DB));
  await audit(db, c, "all_guest_data_deleted", null, `${targets.length} guests`);
  return c.json<WipeResponse>({ ok: true, deleted: targets.length });
});
