import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

const now = sql`(unixepoch() * 1000)`;
const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });
const bool = (name: string) => integer(name, { mode: "boolean" });

import { ANSWERS } from "../../shared/api";

export const ROLES = ["guest", "admin", "super_admin", "owner"] as const;
export const PLANNER_COLUMN_NAMES = ["proposed", "invited", "confirmed"] as const;
export const CHANNELS = ["email"] as const;
export const NOTIFICATION_STATUSES = ["queued", "sent", "failed"] as const;

/**
 * One row per person. The row is created as soon as a phone number is verified,
 * so the profile fields stay empty until the guest fills in the details step.
 */
export const guests = sqliteTable("guests", {
  id: text("id").primaryKey(),
  /** E.164 format, for example +13525550100. */
  phone: text("phone").notNull().unique(),
  firstName: text("first_name"),
  lastName: text("last_name"),
  email: text("email"),
  onSignal: bool("on_signal"),
  signalUsername: text("signal_username"),
  wantsPlusOne: bool("wants_plus_one"),
  /** Legacy single-field name. No longer written; kept so a deploy never reads a missing column. */
  plusOneName: text("plus_one_name"),
  plusOneFirstName: text("plus_one_first_name"),
  plusOneLastName: text("plus_one_last_name"),
  /** E.164. Given by the guest so the plus-one can be matched if they sign up. Never texted. */
  plusOnePhone: text("plus_one_phone"),
  /**
   * Legacy: the answer to a question that is no longer asked. Nothing reads or writes it
   * any more.
   */
  snowSport: text("snow_sport"),
  role: text("role", { enum: ROLES }).notNull().default("guest"),
  verifiedAt: timestamp("verified_at"),
  consentAt: timestamp("consent_at"),
  /** Which wording of the consent text the guest agreed to. */
  consentVersion: text("consent_version"),
  detailsCompletedAt: timestamp("details_completed_at"),
  availabilityCompletedAt: timestamp("availability_completed_at"),
  createdAt: timestamp("created_at").notNull().default(now),
  updatedAt: timestamp("updated_at").notNull().default(now),
});

/** The proposed weekends guests answer yes, maybe or no to. */
export const dateOptions = sqliteTable("date_options", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  /** ISO dates, for example 2027-02-05. */
  startDate: text("start_date").notNull(),
  endDate: text("end_date").notNull(),
  note: text("note"),
  sortOrder: integer("sort_order").notNull().default(0),
  isOpen: bool("is_open").notNull().default(true),
});

export const availability = sqliteTable(
  "availability",
  {
    guestId: text("guest_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    dateOptionId: text("date_option_id")
      .notNull()
      .references(() => dateOptions.id, { onDelete: "cascade" }),
    answer: text("answer", { enum: ANSWERS }).notNull(),
    updatedAt: timestamp("updated_at").notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.guestId, t.dateOptionId] })],
);

/** Free-text note from the availability step. */
export const guestNotes = sqliteTable("guest_notes", {
  guestId: text("guest_id")
    .primaryKey()
    .references(() => guests.id, { onDelete: "cascade" }),
  note: text("note").notNull(),
  updatedAt: timestamp("updated_at").notNull().default(now),
});

/** Logged-in devices. Only a hash of the cookie token is stored. */
export const sessions = sqliteTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    guestId: text("guest_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at").notNull(),
    lastSeenAt: timestamp("last_seen_at").notNull().default(now),
    createdAt: timestamp("created_at").notNull().default(now),
  },
  (t) => [index("sessions_guest_idx").on(t.guestId)],
);

/** Role changes and other admin actions. Rows outlive the guests they mention. */
export const auditLog = sqliteTable("audit_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  actorId: text("actor_id"),
  action: text("action").notNull(),
  targetId: text("target_id"),
  detail: text("detail"),
  createdAt: timestamp("created_at").notNull().default(now),
});

/**
 * One row per message we owe a guest. Saving a guest's answers never depends on
 * delivery: rows start as queued and are updated by the sender.
 */
export const notifications = sqliteTable(
  "notifications",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    guestId: text("guest_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    channel: text("channel", { enum: CHANNELS }).notNull(),
    kind: text("kind").notNull(),
    status: text("status", { enum: NOTIFICATION_STATUSES }).notNull().default("queued"),
    /** Short provider error code. Never message content. */
    error: text("error"),
    createdAt: timestamp("created_at").notNull().default(now),
    sentAt: timestamp("sent_at"),
  },
  // One confirmation per guest per channel, however many times they save.
  (t) => [uniqueIndex("notifications_dedupe_idx").on(t.guestId, t.channel, t.kind)],
);

/**
 * One row per email we tried to send the owner about a guest's answers: a first sign-up
 * ("new") or a later change ("updated"). A record only; nothing retries from it.
 */
export const ownerNotices = sqliteTable("owner_notices", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  guestId: text("guest_id")
    .notNull()
    .references(() => guests.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["new", "updated"] }).notNull(),
  status: text("status", { enum: NOTIFICATION_STATUSES }).notNull(),
  /** Short error code. Never message content. */
  error: text("error"),
  createdAt: timestamp("created_at").notNull().default(now),
});

/** Guest save operations already applied, so a retried save changes nothing twice. */
export const guestOps = sqliteTable("guest_ops", {
  operationId: text("operation_id").primaryKey(),
  guestId: text("guest_id").notNull(),
  createdAt: timestamp("created_at").notNull().default(now),
});

/** Fixed-window counters for rate limiting. Keys are hashed, never raw phone numbers. */
export const rateLimits = sqliteTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: integer("window_start").notNull(),
  count: integer("count").notNull(),
});

/** Event-wide settings, for example the date option an admin locked in. */
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

// --- Invite planner ---------------------------------------------------------
// Private to the owner and super admins. Nothing here is ever shown to guests.

/** One position in a planner column: a single person or a locked group. */
export const plannerBlocks = sqliteTable("planner_blocks", {
  id: text("id").primaryKey(),
  column: text("column", { enum: PLANNER_COLUMN_NAMES }).notNull(),
  position: integer("position").notNull(),
  /** Bumped when the block moves or its membership changes. */
  version: integer("version").notNull().default(1),
});

/**
 * One card. A card may exist long before the person signs up; `guestId` links it to
 * their guest record once they verify the same phone number.
 */
export const plannerPeople = sqliteTable(
  "planner_people",
  {
    id: text("id").primaryKey(),
    blockId: text("block_id")
      .notNull()
      .references(() => plannerBlocks.id),
    memberOrder: integer("member_order").notNull().default(0),
    /** Typed on the card. Superseded by the guest's own name once they sign up. */
    name: text("name"),
    phone: text("phone").unique(),
    guestId: text("guest_id").unique(),
    note: text("note").notNull().default(""),
    /** JSON array of strings. */
    tags: text("tags").notNull().default("[]"),
    declinedAt: timestamp("declined_at"),
    declineReason: text("decline_reason"),
    unexpectedSignup: bool("unexpected_signup").notNull().default(false),
    needsReview: bool("needs_review").notNull().default(false),
    /** Only ever set by an explicit move into Confirmed by the owner or a super admin. */
    confirmedAt: timestamp("confirmed_at"),
    confirmedBy: text("confirmed_by"),
    /** The card of the guest this person was approved as a plus-one of. */
    plusOneOf: text("plus_one_of"),
    /** JSON: the name and number that were approved, to notice later changes by the host. */
    approvedRequest: text("approved_request"),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at").notNull().default(now),
  },
  (t) => [index("planner_people_block_idx").on(t.blockId)],
);

/** Append-only history of the board. `undo` holds what a move needs to be reversed. */
export const plannerEvents = sqliteTable("planner_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  /** Null for automatic changes such as linking a sign-up. */
  actorId: text("actor_id"),
  at: timestamp("at").notNull().default(now),
  kind: text("kind").notNull(),
  summary: text("summary").notNull(),
  confirmation: bool("confirmation").notNull().default(false),
  undo: text("undo"),
  undoneAt: timestamp("undone_at"),
});

/** Operation ids already applied, so a retried request changes nothing twice. */
export const plannerOps = sqliteTable("planner_ops", {
  operationId: text("operation_id").primaryKey(),
  createdAt: timestamp("created_at").notNull().default(now),
});

/** A single row: the board's revision counter and the Confirmed column's guide number. */
export const plannerState = sqliteTable("planner_state", {
  id: integer("id").primaryKey(),
  revision: integer("revision").notNull().default(1),
  cap: integer("cap").notNull().default(40),
});

/**
 * Always empty. A write batch first tries to insert `revision = expected` here; if the
 * board changed since it was read, that is 0, the check fails and the whole batch rolls
 * back. This is how a read-then-write stays atomic in D1, which has no interactive
 * transactions.
 */
export const plannerGuard = sqliteTable("planner_guard", { ok: integer("ok").notNull() }, (t) => [
  check("planner_guard_ok", sql`${t.ok} = 1`),
]);
