import { asc, eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { Context } from "hono";
import type { Answer, ApiError, DateOption, ErrorCode } from "../../shared/api";
import type { AppEnv } from "../config";
import { availability, dateOptions, guestNotes, settings } from "../db/schema";
import type { GuestRow } from "./guests";

/** Shared by the guest routes and the admin routes. */
export type Db = DrizzleD1Database;
export type Vars = { db: Db; guest: GuestRow | null; gate: boolean };
export type AppBindings = { Bindings: AppEnv; Variables: Vars };
export type Ctx = Context<AppBindings>;

export const LOCK_KEY = "locked_date_option_id";

export function fail(
  c: Ctx,
  status: 400 | 401 | 403 | 404 | 409 | 429 | 500 | 503,
  error: ErrorCode,
  extra: Omit<ApiError, "error"> = {},
) {
  if (extra.retryAfterSeconds) c.header("Retry-After", String(extra.retryAfterSeconds));
  return c.json<ApiError>({ error, ...extra }, status);
}

export async function lockedOptionId(db: Db): Promise<string | null> {
  const [row] = await db.select().from(settings).where(eq(settings.key, LOCK_KEY));
  return row?.value ?? null;
}

export async function readJson(c: Ctx): Promise<Record<string, unknown> | null> {
  if (!c.req.header("Content-Type")?.includes("application/json")) return null;
  const body = await c.req.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? body : null;
}

export const toOption = (o: typeof dateOptions.$inferSelect): DateOption => ({
  id: o.id,
  label: o.label,
  startDate: o.startDate,
  endDate: o.endDate,
  note: o.note,
  isOpen: o.isOpen,
});

export const listOptions = (db: Db) =>
  db.select().from(dateOptions).orderBy(asc(dateOptions.sortOrder), asc(dateOptions.startDate));

export async function answersFor(db: Db, guestId: string): Promise<Record<string, Answer>> {
  const rows = await db.select().from(availability).where(eq(availability.guestId, guestId));
  return Object.fromEntries(rows.map((r) => [r.dateOptionId, r.answer]));
}

export async function noteFor(db: Db, guestId: string): Promise<string> {
  const [row] = await db.select().from(guestNotes).where(eq(guestNotes.guestId, guestId));
  return row?.note ?? "";
}
