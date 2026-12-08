import { Hono } from "hono";
import { type Answer, canSeePlanner, type DateOption } from "../shared/api";
import { fullName } from "../shared/format";
import type {
  PlannerBlock,
  PlannerBoard,
  PlannerColumn,
  PlannerEvent,
  PlannerHistoryResponse,
  PlannerOk,
  PlannerPerson,
  PlannerProblem,
  PlusOneRequest,
} from "../shared/planner-api";
import { PLANNER_COLUMNS } from "../shared/planner-api";
import type { GuestRow } from "./lib/guests";
import { type AppBindings, type Ctx, fail, readJson } from "./lib/http";
import { isE164 } from "./lib/validate";

/**
 * The invite planner. Everything here is for the owner and super admins only, and nothing
 * here ever sends a message.
 *
 * Writes follow one pattern: read the board, check the request against it, then write a
 * batch that only commits if the board's revision is still the one that was read.
 */
export const planner = new Hono<AppBindings>();

type Stmt = D1PreparedStatement;

interface PersonRow {
  id: string;
  block_id: string;
  member_order: number;
  name: string | null;
  phone: string | null;
  guest_id: string | null;
  note: string;
  tags: string;
  declined_at: number | null;
  decline_reason: string | null;
  unexpected_signup: number;
  needs_review: number;
  confirmed_at: number | null;
  confirmed_by: string | null;
  plus_one_of: string | null;
  approved_request: string | null;
  version: number;
}
interface BlockRow {
  id: string;
  column: PlannerColumn;
  position: number;
  version: number;
}
interface GuestInfo {
  id: string;
  phone: string;
  first_name: string | null;
  last_name: string | null;
  wants_plus_one: number | null;
  plus_one_first_name: string | null;
  plus_one_last_name: string | null;
  plus_one_phone: string | null;
}
type LoadedBlock = BlockRow & { members: PersonRow[] };
interface Loaded {
  revision: number;
  cap: number;
  blocks: LoadedBlock[];
  guests: Map<string, GuestInfo>;
}

const COLUMN_LABEL: Record<PlannerColumn, string> = {
  proposed: "Proposed",
  invited: "Invited",
  confirmed: "Confirmed",
};
const isColumn = (v: unknown): v is PlannerColumn => PLANNER_COLUMNS.some((c) => c === v);

async function load(d1: D1Database): Promise<Loaded> {
  const [state, blocks, people, guests] = await d1.batch([
    d1.prepare("SELECT revision, cap FROM planner_state WHERE id = 1"),
    d1.prepare("SELECT id, column, position, version FROM planner_blocks ORDER BY position, id"),
    d1.prepare("SELECT * FROM planner_people ORDER BY member_order, created_at"),
    d1.prepare(
      `SELECT id, phone, first_name, last_name, wants_plus_one, plus_one_first_name,
              plus_one_last_name, plus_one_phone FROM guests`,
    ),
  ]);
  const s = (state?.results[0] ?? { revision: 1, cap: 40 }) as { revision: number; cap: number };
  const rows = (people?.results ?? []) as unknown as PersonRow[];
  return {
    revision: s.revision,
    cap: s.cap,
    blocks: ((blocks?.results ?? []) as unknown as BlockRow[]).map((b) => ({
      ...b,
      members: rows.filter((p) => p.block_id === b.id),
    })),
    guests: new Map(((guests?.results ?? []) as unknown as GuestInfo[]).map((g) => [g.id, g])),
  };
}

const columnOf = (s: Loaded, column: PlannerColumn) => s.blocks.filter((b) => b.column === column);
const allPeople = (s: Loaded) => s.blocks.flatMap((b) => b.members);

function nameOf(s: Loaded, p: PersonRow): string {
  const g = p.guest_id ? s.guests.get(p.guest_id) : undefined;
  const fromGuest = g ? fullName(g.first_name, g.last_name) : "";
  if (fromGuest) return fromGuest;
  if (p.name?.trim()) return p.name.trim();
  const phone = g?.phone ?? p.phone;
  return phone ? `Guest ending ${phone.slice(-4)}` : "Unnamed";
}

const blockLabel = (s: Loaded, b: LoadedBlock) => b.members.map((m) => nameOf(s, m)).join(" and ");

/** A short stable fingerprint of a request, so an approval can say exactly what it approves. */
function keyOf(name: string, phone: string | null): string {
  let h = 2166136261;
  for (const ch of `${name}\u0000${phone ?? ""}`) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** What a signed-up host is asking for on their own form right now, if anything. */
function requestOf(s: Loaded, host: PersonRow): PlusOneRequest | null {
  const g = host.guest_id ? s.guests.get(host.guest_id) : undefined;
  if (!g?.wants_plus_one) return null;
  const name = fullName(g.plus_one_first_name, g.plus_one_last_name);
  if (!name && !g.plus_one_phone) return null;
  const shown = name || "Name not given";
  return { name: shown, phone: g.plus_one_phone, requestKey: keyOf(shown, g.plus_one_phone) };
}

interface Approved {
  name: string;
  phone: string | null;
  /** The request key (or "removed") an organiser has already looked at and accepted. */
  acked?: string;
}

function approvedOf(p: PersonRow): Approved | null {
  if (!p.approved_request) return null;
  try {
    return JSON.parse(p.approved_request) as Approved;
  } catch {
    return null;
  }
}

/** How an approved plus-one card compares with what its host's form says now. */
function plusOneStatus(approved: Approved, current: PlusOneRequest | null) {
  if (!current) return approved.acked === "removed" ? "current" : "removed";
  const same = keyOf(approved.name, approved.phone) === current.requestKey;
  return same || approved.acked === current.requestKey ? "current" : "changed";
}

function parseTags(raw: string): string[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((t): t is string => typeof t === "string") : [];
  } catch {
    return [];
  }
}

async function buildBoard(d1: D1Database, s: Loaded, me: GuestRow): Promise<PlannerBoard> {
  const [options, answers, lastMove] = await d1.batch([
    d1.prepare(
      "SELECT id, label, start_date, end_date, note, is_open FROM date_options ORDER BY sort_order, start_date",
    ),
    d1.prepare("SELECT guest_id, date_option_id, answer FROM availability"),
    d1
      .prepare(
        "SELECT summary, undo, undone_at FROM planner_events WHERE actor_id = ?1 AND kind = 'moved' ORDER BY id DESC LIMIT 1",
      )
      .bind(me.id),
  ]);
  const byGuest = new Map<string, Record<string, Answer>>();
  for (const a of (answers?.results ?? []) as {
    guest_id: string;
    date_option_id: string;
    answer: Answer;
  }[]) {
    const mine = byGuest.get(a.guest_id) ?? {};
    mine[a.date_option_id] = a.answer;
    byGuest.set(a.guest_id, mine);
  }
  const people = allPeople(s);

  const toPerson = (p: PersonRow): PlannerPerson => {
    const g = p.guest_id ? s.guests.get(p.guest_id) : undefined;
    const confirmer = p.confirmed_by ? s.guests.get(p.confirmed_by) : undefined;
    // A request stays pending until some card has been approved as this host's plus-one.
    const request = requestOf(s, p);
    const pending = request && !people.some((x) => x.plus_one_of === p.id) ? request : null;
    const host = p.plus_one_of ? people.find((x) => x.id === p.plus_one_of) : undefined;
    const approved = approvedOf(p);
    const hostRequest = host ? requestOf(s, host) : null;
    return {
      id: p.id,
      version: p.version,
      name: nameOf(s, p),
      phone: g?.phone ?? p.phone,
      signedUp: g !== undefined,
      nameLocked: g !== undefined && fullName(g.first_name, g.last_name) !== "",
      unexpectedSignup: p.unexpected_signup === 1,
      needsReview: p.needs_review === 1,
      declinedAt: p.declined_at ? new Date(p.declined_at).toISOString() : null,
      declineReason: p.decline_reason,
      confirmedAt: p.confirmed_at ? new Date(p.confirmed_at).toISOString() : null,
      confirmedByName: confirmer
        ? fullName(confirmer.first_name, confirmer.last_name) || "An organiser"
        : null,
      // A person's own answers only. Nobody inherits anyone else's.
      answers: g ? (byGuest.get(g.id) ?? {}) : null,
      tags: parseTags(p.tags),
      note: p.note,
      pendingPlusOne: pending,
      plusOneOf:
        host && approved
          ? {
              hostPersonId: host.id,
              hostName: nameOf(s, host),
              status: plusOneStatus(approved, hostRequest),
              approved: { name: approved.name, phone: approved.phone },
              current: hostRequest,
            }
          : null,
      isYou: p.guest_id === me.id,
    };
  };
  const toBlock = (b: LoadedBlock): PlannerBlock => ({
    id: b.id,
    version: b.version,
    column: b.column,
    members: b.members.map(toPerson),
  });

  const move = lastMove?.results[0] as
    | { summary: string; undo: string | null; undone_at: number | null }
    | undefined;
  let undo: PlannerBoard["undo"] = null;
  if (move?.undo && !move.undone_at) {
    const u = JSON.parse(move.undo) as UndoData;
    const block = s.blocks.find((b) => b.id === u.blockId);
    if (block && block.version === u.versionAfter) undo = { summary: move.summary };
  }

  return {
    revision: s.revision,
    cap: s.cap,
    columns: {
      proposed: columnOf(s, "proposed").map(toBlock),
      invited: columnOf(s, "invited").map(toBlock),
      confirmed: columnOf(s, "confirmed").map(toBlock),
    },
    options: ((options?.results ?? []) as Record<string, unknown>[]).map(
      (o): DateOption => ({
        id: o.id as string,
        label: o.label as string,
        startDate: o.start_date as string,
        endDate: o.end_date as string,
        note: (o.note as string | null) ?? null,
        isOpen: o.is_open === 1,
      }),
    ),
    tags: [...new Set(allPeople(s).flatMap((p) => parseTags(p.tags)))].sort((a, b) =>
      a.localeCompare(b),
    ),
    undo,
  };
}

// --- Keeping the board in step with guests -----------------------------------

/**
 * Gives every guest a card. Called when a guest first verifies their number and before
 * every planner request, so the board can never miss someone.
 *
 * A guest whose number is already on a card is linked to that card. A lone card in
 * Proposed moves to the bottom of Invited. A card locked in a group in Proposed stays
 * where it is and is flagged for review, so a group is never split automatically.
 * Nobody is ever put into Confirmed here.
 */
export async function linkGuests(d1: D1Database, unexpectedGuestId?: string): Promise<void> {
  const missing = await d1
    .prepare(
      `SELECT g.id, g.phone FROM guests g
       LEFT JOIN planner_people p ON p.guest_id = g.id WHERE p.id IS NULL`,
    )
    .all<{ id: string; phone: string }>();
  for (const g of missing.results) {
    const card = await d1
      .prepare(
        `SELECT p.id, p.block_id, b.column,
                (SELECT count(*) FROM planner_people x WHERE x.block_id = p.block_id) AS members
         FROM planner_people p JOIN planner_blocks b ON b.id = p.block_id
         WHERE p.phone = ?1 AND p.guest_id IS NULL`,
      )
      .bind(g.phone)
      .first<{ id: string; block_id: string; column: PlannerColumn; members: number }>();
    const endOfInvited =
      "(SELECT coalesce(max(position), 0) + 1 FROM planner_blocks WHERE column = 'invited')";
    const stmts: Stmt[] = [];
    if (card) {
      const inProposedGroup = card.column === "proposed" && card.members > 1;
      stmts.push(
        d1
          .prepare(
            "UPDATE planner_people SET guest_id = ?1, needs_review = ?2, version = version + 1 WHERE id = ?3",
          )
          .bind(g.id, inProposedGroup ? 1 : 0, card.id),
      );
      if (card.column === "proposed" && card.members === 1) {
        stmts.push(
          d1
            .prepare(
              `UPDATE planner_blocks SET column = 'invited', position = ${endOfInvited}, version = version + 1 WHERE id = ?1`,
            )
            .bind(card.block_id),
        );
      }
      stmts.push(event(d1, null, "signed_up", "A person on the board signed up"));
    } else {
      const blockId = crypto.randomUUID();
      const unexpected = g.id === unexpectedGuestId ? 1 : 0;
      stmts.push(
        d1
          .prepare(
            `INSERT INTO planner_blocks (id, column, position) VALUES (?1, 'invited', ${endOfInvited})`,
          )
          .bind(blockId),
        d1
          .prepare(
            "INSERT INTO planner_people (id, block_id, phone, guest_id, unexpected_signup) VALUES (?1, ?2, ?3, ?4, ?5)",
          )
          .bind(crypto.randomUUID(), blockId, g.phone, g.id, unexpected),
      );
      if (unexpected)
        stmts.push(event(d1, null, "signed_up", "Someone signed up who was not on the board"));
    }
    stmts.push(d1.prepare("UPDATE planner_state SET revision = revision + 1 WHERE id = 1"));
    try {
      await d1.batch(stmts);
    } catch {
      // Another request linked this guest first. The unique guest_id keeps it to one card.
    }
  }
}

/** Guest details or answers changed: boards that are open should refresh. */
export async function bumpPlannerRevision(d1: D1Database): Promise<void> {
  await d1.prepare("UPDATE planner_state SET revision = revision + 1 WHERE id = 1").run();
}

/** Deleting a guest deletes their card. Emptied blocks go with them. */
export function removeGuestCards(d1: D1Database, guestIds: string[]): Stmt[] {
  if (guestIds.length === 0) return [];
  const marks = guestIds.map((_, i) => `?${i + 1}`).join(", ");
  return [
    d1.prepare(`DELETE FROM planner_people WHERE guest_id IN (${marks})`).bind(...guestIds),
    d1.prepare("DELETE FROM planner_blocks WHERE id NOT IN (SELECT block_id FROM planner_people)"),
    d1.prepare("UPDATE planner_state SET revision = revision + 1 WHERE id = 1"),
  ];
}

/** Deleting all guest data clears the whole board and its history. */
export function clearBoard(d1: D1Database): Stmt[] {
  return [
    d1.prepare("DELETE FROM planner_people"),
    d1.prepare("DELETE FROM planner_blocks"),
    d1.prepare("DELETE FROM planner_events"),
    d1.prepare("DELETE FROM planner_ops"),
    d1.prepare("UPDATE planner_state SET revision = revision + 1 WHERE id = 1"),
  ];
}

// --- The write pattern --------------------------------------------------------

interface UndoData {
  blockId: string;
  fromColumn: PlannerColumn;
  /** The block that sat directly below it before the move, or null if it was last. */
  fromBeforeBlockId: string | null;
  versionAfter: number;
  members: {
    id: string;
    confirmedAt: number | null;
    confirmedBy: string | null;
    declinedAt: number | null;
    declineReason: string | null;
  }[];
}

interface EventSpec {
  kind: string;
  summary: string;
  confirmation?: boolean;
  undo?: UndoData;
}

function event(d1: D1Database, actorId: string | null, kind: string, summary: string): Stmt {
  return d1
    .prepare("INSERT INTO planner_events (actor_id, kind, summary) VALUES (?1, ?2, ?3)")
    .bind(actorId, kind, summary);
}

type Outcome =
  | { stmts: Stmt[]; event: EventSpec | null }
  | { problem: PlannerProblem["error"]; personIds?: string[] }
  | {
      fail: "validation_failed" | "not_found" | "nothing_to_undo";
      fields?: Record<string, string>;
    };

const actorOf = (c: Ctx): GuestRow => {
  const guest = c.var.guest;
  if (!guest) throw new Error("planner route reached without a guest");
  return guest;
};

/**
 * Runs one change. `decide` looks at the freshly read board and either describes the
 * writes or explains why not. The writes commit only if nobody changed the board in
 * between; if somebody did, the board is read again and `decide` gets another look.
 */
async function change(c: Ctx, operationId: unknown, decide: (s: Loaded) => Outcome) {
  const d1 = c.env.DB;
  const me = actorOf(c);
  if (typeof operationId !== "string" || operationId.length < 8 || operationId.length > 100) {
    return fail(c, 400, "validation_failed", { fields: { operationId: "invalid" } });
  }
  const seen = await d1
    .prepare("SELECT 1 FROM planner_ops WHERE operation_id = ?1")
    .bind(operationId)
    .first();
  if (seen) return c.json<PlannerOk>({ ok: true, board: await buildBoard(d1, await load(d1), me) });

  for (let attempt = 0; attempt < 3; attempt++) {
    const s = await load(d1);
    const outcome = decide(s);
    if ("fail" in outcome) {
      const status =
        outcome.fail === "not_found" ? 404 : outcome.fail === "nothing_to_undo" ? 409 : 400;
      return fail(c, status, outcome.fail, outcome.fields ? { fields: outcome.fields } : {});
    }
    if ("problem" in outcome) {
      return c.json<PlannerProblem>(
        {
          error: outcome.problem,
          board: await buildBoard(d1, s, me),
          personIds: outcome.personIds,
        },
        409,
      );
    }
    if (outcome.stmts.length === 0) {
      return c.json<PlannerOk>({ ok: true, board: await buildBoard(d1, s, me) });
    }
    const e = outcome.event;
    try {
      await d1.batch([
        // Fails the whole batch unless the revision is still the one we read.
        d1
          .prepare(
            "INSERT INTO planner_guard (ok) SELECT (SELECT revision FROM planner_state WHERE id = 1) = ?1",
          )
          .bind(s.revision),
        d1.prepare("DELETE FROM planner_guard"),
        ...outcome.stmts,
        d1.prepare("UPDATE planner_state SET revision = revision + 1 WHERE id = 1"),
        d1.prepare("INSERT INTO planner_ops (operation_id) VALUES (?1)").bind(operationId),
        ...(e
          ? [
              d1
                .prepare(
                  "INSERT INTO planner_events (actor_id, kind, summary, confirmation, undo) VALUES (?1, ?2, ?3, ?4, ?5)",
                )
                .bind(
                  me.id,
                  e.kind,
                  e.summary,
                  e.confirmation ? 1 : 0,
                  e.undo ? JSON.stringify(e.undo) : null,
                ),
            ]
          : []),
      ]);
      return c.json<PlannerOk>({ ok: true, board: await buildBoard(d1, await load(d1), me) });
    } catch {
      // The board moved under us. Read it again and decide again.
    }
  }
  return c.json<PlannerProblem>(
    { error: "conflict", board: await buildBoard(d1, await load(d1), me) },
    409,
  );
}

/** Statements that write a column's order as positions 1, 2, 3… */
function renumber(d1: D1Database, column: PlannerColumn, orderedIds: string[]): Stmt[] {
  return orderedIds.map((id, i) =>
    d1
      .prepare("UPDATE planner_blocks SET column = ?1, position = ?2 WHERE id = ?3")
      .bind(column, i + 1, id),
  );
}

const bumpBlock = (d1: D1Database, id: string) =>
  d1.prepare("UPDATE planner_blocks SET version = version + 1 WHERE id = ?1").bind(id);

function cleanTags(v: unknown): string[] | null {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > 8) return null;
  const out: string[] = [];
  for (const t of v) {
    if (typeof t !== "string") return null;
    const tag = t.trim();
    if (!tag) continue;
    if (tag.length > 24) return null;
    if (!out.some((x) => x.toLowerCase() === tag.toLowerCase())) out.push(tag);
  }
  return out;
}

/** The id of a card, other than `exceptId`, that already holds this number. */
function holderOf(s: Loaded, phone: string, exceptId?: string): string | null {
  for (const p of allPeople(s)) {
    if (p.id === exceptId) continue;
    const theirs = p.guest_id ? s.guests.get(p.guest_id)?.phone : p.phone;
    if (theirs === phone) return p.id;
  }
  return null;
}

// --- Routes -------------------------------------------------------------------

planner.use("*", async (c, next) => {
  const guest = c.var.guest;
  if (!guest) return fail(c, 401, "not_authenticated");
  if (!canSeePlanner(guest.role)) return fail(c, 403, "forbidden");
  await linkGuests(c.env.DB);
  await next();
});

planner.get("/", async (c) => {
  const d1 = c.env.DB;
  const since = Number(c.req.query("since"));
  if (Number.isInteger(since)) {
    const row = await d1.prepare("SELECT revision FROM planner_state WHERE id = 1").first<{
      revision: number;
    }>();
    if (row && row.revision === since) return c.json({ unchanged: true, revision: since });
  }
  return c.json<PlannerBoard>(await buildBoard(d1, await load(d1), actorOf(c)));
});

planner.get("/history", async (c) => {
  const d1 = c.env.DB;
  const rows = await d1
    .prepare(
      `SELECT e.id, e.at, e.summary, e.confirmation, e.actor_id, g.first_name, g.last_name
       FROM planner_events e LEFT JOIN guests g ON g.id = e.actor_id ORDER BY e.id DESC LIMIT 200`,
    )
    .all<{
      id: number;
      at: number;
      summary: string;
      confirmation: number;
      actor_id: string | null;
      first_name: string | null;
      last_name: string | null;
    }>();
  const events: PlannerEvent[] = rows.results.map((r) => ({
    id: r.id,
    at: new Date(r.at).toISOString(),
    actorName: r.actor_id === null ? "Automatic" : fullName(r.first_name, r.last_name) || null,
    summary: r.summary,
    confirmation: r.confirmation === 1,
  }));
  return c.json<PlannerHistoryResponse>({ events });
});

planner.post("/people", async (c) => {
  const body = await readJson(c);
  const d1 = c.env.DB;
  return change(c, body?.operationId, (s) => {
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const note = typeof body?.note === "string" ? body.note.trim() : "";
    const tags = cleanTags(body?.tags);
    const phone = body?.phone ?? null;
    const fields: Record<string, string> = {};
    if (!name) fields.name = "required";
    else if (name.length > 120) fields.name = "too_long";
    if (note.length > 2000) fields.note = "too_long";
    if (!tags) fields.tags = "invalid";
    if (phone !== null && phone !== "" && !isE164(phone)) fields.phone = "invalid";
    if (Object.keys(fields).length > 0) return { fail: "validation_failed", fields };
    const number = isE164(phone) ? phone : null;
    if (number) {
      const holder = holderOf(s, number);
      if (holder) return { problem: "duplicate_phone", personIds: [holder] };
    }
    const blockId = crypto.randomUUID();
    return {
      stmts: [
        d1
          .prepare("INSERT INTO planner_blocks (id, column, position) VALUES (?1, 'proposed', ?2)")
          .bind(blockId, columnOf(s, "proposed").length + 1),
        d1
          .prepare(
            "INSERT INTO planner_people (id, block_id, name, phone, note, tags) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
          )
          .bind(crypto.randomUUID(), blockId, name, number, note, JSON.stringify(tags ?? [])),
      ],
      event: { kind: "added", summary: `Added ${name} to Proposed` },
    };
  });
});

planner.put("/people/:id", async (c) => {
  const body = await readJson(c);
  const d1 = c.env.DB;
  const id = c.req.param("id");
  return change(c, body?.operationId, (s) => {
    const person = allPeople(s).find((p) => p.id === id);
    if (!person) return { fail: "not_found" };
    if (person.version !== body?.version) return { problem: "conflict" };

    const sets: string[] = [];
    const values: unknown[] = [];
    const changed: string[] = [];
    const fields: Record<string, string> = {};
    const linked = person.guest_id !== null;
    if (body.name !== undefined) {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      const guest = person.guest_id ? s.guests.get(person.guest_id) : undefined;
      // A signed-up guest's name is theirs to set, on their own profile.
      if (guest && fullName(guest.first_name, guest.last_name)) fields.name = "invalid";
      else if (!name) fields.name = "required";
      else if (name.length > 120) fields.name = "too_long";
      else {
        sets.push("name = ?");
        values.push(name);
        changed.push("name");
      }
    }
    if (body.phone !== undefined) {
      const phone = body.phone === "" ? null : body.phone;
      // A signed-up guest's number is the one they verified.
      if (linked) fields.phone = "invalid";
      else if (phone !== null && !isE164(phone)) fields.phone = "invalid";
      else {
        if (phone !== null) {
          const holder = holderOf(s, phone, person.id);
          if (holder) return { problem: "duplicate_phone", personIds: [holder] };
        }
        sets.push("phone = ?");
        values.push(phone);
        changed.push("phone");
      }
    }
    if (body.note !== undefined) {
      if (typeof body.note !== "string" || body.note.length > 2000) fields.note = "too_long";
      else {
        sets.push("note = ?");
        values.push(body.note.trim());
        changed.push("note");
      }
    }
    if (body.tags !== undefined) {
      const tags = cleanTags(body.tags);
      if (!tags) fields.tags = "invalid";
      else {
        sets.push("tags = ?");
        values.push(JSON.stringify(tags));
        changed.push("tags");
      }
    }
    if (Object.keys(fields).length > 0) return { fail: "validation_failed", fields };
    if (sets.length === 0) return { stmts: [], event: null };
    return {
      stmts: [
        d1
          .prepare(
            `UPDATE planner_people SET ${sets.join(", ")}, version = version + 1 WHERE id = ?`,
          )
          .bind(...values, person.id),
      ],
      // What changed, never the private text itself.
      event: { kind: "edited", summary: `Edited ${nameOf(s, person)}: ${changed.join(", ")}` },
    };
  });
});

planner.delete("/people/:id", async (c) => {
  const d1 = c.env.DB;
  const id = c.req.param("id");
  const version = Number(c.req.query("version"));
  return change(c, c.req.query("operationId"), (s) => {
    const block = s.blocks.find((b) => b.members.some((m) => m.id === id));
    const person = block?.members.find((m) => m.id === id);
    if (!block || !person) return { fail: "not_found" };
    // A signed-up guest's card goes only when the guest is removed from the dashboard.
    if (person.guest_id) return { fail: "validation_failed", fields: { person: "signed_up" } };
    if (person.version !== version) return { problem: "conflict" };
    const stmts = [d1.prepare("DELETE FROM planner_people WHERE id = ?1").bind(id)];
    if (block.members.length === 1) {
      stmts.push(
        d1.prepare("DELETE FROM planner_blocks WHERE id = ?1").bind(block.id),
        ...renumber(
          d1,
          block.column,
          columnOf(s, block.column)
            .filter((b) => b.id !== block.id)
            .map((b) => b.id),
        ),
      );
    } else stmts.push(bumpBlock(d1, block.id));
    return {
      stmts,
      event: { kind: "removed", summary: `Removed ${nameOf(s, person)} from the board` },
    };
  });
});

planner.post("/move", async (c) => {
  const body = await readJson(c);
  const d1 = c.env.DB;
  const me = actorOf(c);
  return change(c, body?.operationId, (s) => {
    const toColumn = body?.toColumn;
    const before = body?.beforeBlockId ?? null;
    if (!isColumn(toColumn)) return { fail: "validation_failed", fields: { toColumn: "invalid" } };
    const block = s.blocks.find((b) => b.id === body?.blockId);
    if (!block) return { fail: "not_found" };
    if (block.version !== body?.blockVersion) return { problem: "conflict" };
    const target = columnOf(s, toColumn).filter((b) => b.id !== block.id);
    // The block it should sit above must still be where the mover saw it.
    if (before !== null && !target.some((b) => b.id === before)) return { problem: "conflict" };

    const fromColumn = block.column;
    const source = columnOf(s, fromColumn);
    const fromIndex = source.findIndex((b) => b.id === block.id);
    const fromBefore = source[fromIndex + 1]?.id ?? null;
    const toIndex = before === null ? target.length : target.findIndex((b) => b.id === before);
    if (fromColumn === toColumn && fromBefore === before) return { stmts: [], event: null };

    // Leaving Proposed needs a number for every member, so each can be matched on sign-up.
    const stmts: Stmt[] = [];
    if (fromColumn === "proposed" && toColumn !== "proposed") {
      const given = (body?.phones ?? {}) as Record<string, unknown>;
      const missing: string[] = [];
      const taken = new Set<string>();
      for (const m of block.members) {
        const has = m.guest_id ? s.guests.get(m.guest_id)?.phone : m.phone;
        if (has) continue;
        const offered = given[m.id];
        if (!isE164(offered) || taken.has(offered)) {
          missing.push(m.id);
          continue;
        }
        const holder = holderOf(s, offered, m.id);
        if (holder) return { problem: "duplicate_phone", personIds: [holder] };
        taken.add(offered);
        stmts.push(
          d1
            .prepare("UPDATE planner_people SET phone = ?1, version = version + 1 WHERE id = ?2")
            .bind(offered, m.id),
        );
      }
      if (missing.length > 0) return { problem: "phone_required", personIds: missing };
    }

    const entering = toColumn === "confirmed" && fromColumn !== "confirmed";
    const leaving = fromColumn === "confirmed" && toColumn !== "confirmed";
    const now = Date.now();
    for (const m of block.members) {
      const sets: string[] = ["needs_review = 0"];
      const values: unknown[] = [];
      // This is the one place a person becomes Confirmed: an explicit move by a
      // signed-in owner or super admin, recorded against each member.
      if (entering) {
        sets.push("confirmed_at = ?", "confirmed_by = ?");
        values.push(now, me.id);
      }
      if (leaving) sets.push("confirmed_at = NULL", "confirmed_by = NULL");
      if (toColumn !== "proposed") sets.push("declined_at = NULL", "decline_reason = NULL");
      stmts.push(
        d1
          .prepare(
            `UPDATE planner_people SET ${sets.join(", ")}, version = version + 1 WHERE id = ?`,
          )
          .bind(...values, m.id),
      );
    }

    const ordered = target.map((b) => b.id);
    ordered.splice(toIndex, 0, block.id);
    stmts.push(...renumber(d1, toColumn, ordered), bumpBlock(d1, block.id));
    if (fromColumn !== toColumn) {
      stmts.push(
        ...renumber(
          d1,
          fromColumn,
          source.filter((b) => b.id !== block.id).map((b) => b.id),
        ),
      );
    }
    const who = blockLabel(s, block);
    const where =
      fromColumn === toColumn
        ? `to position ${toIndex + 1} in ${COLUMN_LABEL[toColumn]}`
        : `from ${COLUMN_LABEL[fromColumn]} to ${COLUMN_LABEL[toColumn]}, position ${toIndex + 1}`;
    return {
      stmts,
      event: {
        kind: "moved",
        summary: `${entering ? "Confirmed" : "Moved"} ${who} ${where}`,
        confirmation: entering,
        undo: {
          blockId: block.id,
          fromColumn,
          fromBeforeBlockId: fromBefore,
          versionAfter: block.version + 1,
          members: block.members.map((m) => ({
            id: m.id,
            confirmedAt: m.confirmed_at,
            confirmedBy: m.confirmed_by,
            declinedAt: m.declined_at,
            declineReason: m.decline_reason,
          })),
        },
      },
    };
  });
});

planner.post("/undo", async (c) => {
  const body = await readJson(c);
  const d1 = c.env.DB;
  const me = actorOf(c);
  const last = await d1
    .prepare(
      "SELECT id, summary, undo, undone_at FROM planner_events WHERE actor_id = ?1 AND kind = 'moved' ORDER BY id DESC LIMIT 1",
    )
    .bind(me.id)
    .first<{ id: number; summary: string; undo: string | null; undone_at: number | null }>();
  return change(c, body?.operationId, (s) => {
    if (!last?.undo || last.undone_at) return { fail: "nothing_to_undo" };
    const u = JSON.parse(last.undo) as UndoData;
    const block = s.blocks.find((b) => b.id === u.blockId);
    // Only reverse a move if nothing has touched the block since. Other people's later
    // changes are never rolled back.
    if (!block || block.version !== u.versionAfter) return { fail: "nothing_to_undo" };

    const target = columnOf(s, u.fromColumn).filter((b) => b.id !== block.id);
    const at = u.fromBeforeBlockId ? target.findIndex((b) => b.id === u.fromBeforeBlockId) : -1;
    const ordered = target.map((b) => b.id);
    ordered.splice(at === -1 ? ordered.length : at, 0, block.id);
    const stmts: Stmt[] = [
      ...renumber(d1, u.fromColumn, ordered),
      bumpBlock(d1, block.id),
      d1
        .prepare("UPDATE planner_events SET undone_at = ?1 WHERE id = ?2")
        .bind(Date.now(), last.id),
    ];
    if (block.column !== u.fromColumn) {
      stmts.push(
        ...renumber(
          d1,
          block.column,
          columnOf(s, block.column)
            .filter((b) => b.id !== block.id)
            .map((b) => b.id),
        ),
      );
    }
    for (const m of u.members) {
      stmts.push(
        d1
          .prepare(
            "UPDATE planner_people SET confirmed_at = ?1, confirmed_by = ?2, declined_at = ?3, decline_reason = ?4, version = version + 1 WHERE id = ?5",
          )
          .bind(m.confirmedAt, m.confirmedBy, m.declinedAt, m.declineReason, m.id),
      );
    }
    return { stmts, event: { kind: "undone", summary: `Undid: ${last.summary}` } };
  });
});

planner.post("/lock", async (c) => {
  const body = await readJson(c);
  const d1 = c.env.DB;
  return change(c, body?.operationId, (s) => {
    const block = s.blocks.find((b) => b.id === body?.blockId);
    const other = s.blocks.find((b) => b.id === body?.otherBlockId);
    if (!block || !other || block.id === other.id) return { fail: "not_found" };
    if (block.version !== body?.blockVersion || other.version !== body?.otherBlockVersion) {
      return { problem: "conflict" };
    }
    // Joining across columns would move someone, possibly into Confirmed, without saying so.
    if (block.column !== other.column) {
      return { fail: "validation_failed", fields: { otherBlockId: "different_column" } };
    }
    return {
      stmts: [
        ...other.members.map((m, i) =>
          d1
            .prepare("UPDATE planner_people SET block_id = ?1, member_order = ?2 WHERE id = ?3")
            .bind(block.id, block.members.length + i, m.id),
        ),
        d1.prepare("DELETE FROM planner_blocks WHERE id = ?1").bind(other.id),
        bumpBlock(d1, block.id),
        ...renumber(
          d1,
          block.column,
          columnOf(s, block.column)
            .filter((b) => b.id !== other.id)
            .map((b) => b.id),
        ),
      ],
      event: {
        kind: "locked",
        summary: `Locked ${blockLabel(s, other)} together with ${blockLabel(s, block)}`,
      },
    };
  });
});

/** Statements that lift one member out into their own block at a given place. */
function detach(
  d1: D1Database,
  s: Loaded,
  block: LoadedBlock,
  person: PersonRow,
  toColumn: PlannerColumn,
  afterBlock: boolean,
): Stmt[] {
  const newId = crypto.randomUUID();
  const ordered = columnOf(s, toColumn).map((b) => b.id);
  if (afterBlock) ordered.splice(ordered.indexOf(block.id) + 1, 0, newId);
  else ordered.push(newId);
  return [
    d1
      .prepare("INSERT INTO planner_blocks (id, column, position) VALUES (?1, ?2, 0)")
      .bind(newId, toColumn),
    d1
      .prepare("UPDATE planner_people SET block_id = ?1, member_order = 0 WHERE id = ?2")
      .bind(newId, person.id),
    bumpBlock(d1, block.id),
    ...renumber(d1, toColumn, ordered),
  ];
}

planner.post("/unlock", async (c) => {
  const body = await readJson(c);
  const d1 = c.env.DB;
  return change(c, body?.operationId, (s) => {
    const block = s.blocks.find((b) => b.members.some((m) => m.id === body?.personId));
    const person = block?.members.find((m) => m.id === body?.personId);
    if (!block || !person) return { fail: "not_found" };
    if (block.version !== body?.blockVersion) return { problem: "conflict" };
    if (block.members.length < 2) return { stmts: [], event: null };
    return {
      // Same column, directly below the group. Confirmation is untouched.
      stmts: detach(d1, s, block, person, block.column, true),
      event: { kind: "unlocked", summary: `Unlocked ${nameOf(s, person)} from their group` },
    };
  });
});

planner.post("/decline", async (c) => {
  const body = await readJson(c);
  const d1 = c.env.DB;
  return change(c, body?.operationId, (s) => {
    const block = s.blocks.find((b) => b.members.some((m) => m.id === body?.personId));
    const person = block?.members.find((m) => m.id === body?.personId);
    if (!block || !person) return { fail: "not_found" };
    if (person.version !== body?.version) return { problem: "conflict" };
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    if (reason.length > 200) return { fail: "validation_failed", fields: { reason: "too_long" } };

    const stmts: Stmt[] = [
      d1
        .prepare(
          "UPDATE planner_people SET declined_at = ?1, decline_reason = ?2, confirmed_at = NULL, confirmed_by = NULL, needs_review = 0, version = version + 1 WHERE id = ?3",
        )
        .bind(Date.now(), reason || null, person.id),
    ];
    if (block.members.length > 1) {
      // Only the person who declined moves. The rest of their group stays put.
      stmts.push(...detach(d1, s, block, person, "proposed", false));
    } else {
      const rest = (col: PlannerColumn) =>
        columnOf(s, col)
          .filter((b) => b.id !== block.id)
          .map((b) => b.id);
      stmts.push(
        ...renumber(d1, "proposed", [...rest("proposed"), block.id]),
        bumpBlock(d1, block.id),
      );
      if (block.column !== "proposed")
        stmts.push(...renumber(d1, block.column, rest(block.column)));
    }
    return {
      stmts,
      event: { kind: "declined", summary: `Recorded that ${nameOf(s, person)} declined` },
    };
  });
});

planner.put("/cap", async (c) => {
  const body = await readJson(c);
  const d1 = c.env.DB;
  return change(c, body?.operationId, (s) => {
    const cap = body?.cap;
    if (typeof cap !== "number" || !Number.isInteger(cap) || cap < 1 || cap > 200) {
      return { fail: "validation_failed", fields: { cap: "invalid" } };
    }
    if (cap === s.cap) return { stmts: [], event: null };
    return {
      stmts: [d1.prepare("UPDATE planner_state SET cap = ?1 WHERE id = 1").bind(cap)],
      event: {
        kind: "cap_changed",
        summary: `Changed the Confirmed guide from ${s.cap} to ${cap}`,
      },
    };
  });
});

// --- Plus-ones ------------------------------------------------------------------

planner.post("/plus-ones/approve", async (c) => {
  const body = await readJson(c);
  const d1 = c.env.DB;
  const me = actorOf(c);
  return change(c, body?.operationId, (s): Outcome => {
    const block = s.blocks.find((b) => b.members.some((m) => m.id === body?.hostPersonId));
    const host = block?.members.find((m) => m.id === body?.hostPersonId);
    if (!block || !host) return { fail: "not_found" };
    const request = requestOf(s, host);
    const alreadyApproved = allPeople(s).some((p) => p.plus_one_of === host.id);
    // The approval must be for exactly the request, and the group, the organiser was looking at.
    if (
      !request ||
      alreadyApproved ||
      request.requestKey !== body?.requestKey ||
      block.version !== body?.hostBlockVersion
    ) {
      return { problem: "conflict" };
    }
    const snapshot = JSON.stringify({
      name: request.name,
      phone: request.phone,
    } satisfies Approved);
    const hostName = nameOf(s, host);

    if (typeof body.existingPersonId === "string") {
      const existing = allPeople(s).find((p) => p.id === body.existingPersonId);
      if (!existing || existing.id === host.id) return { fail: "not_found" };
      const theirs = existing.guest_id ? s.guests.get(existing.guest_id)?.phone : existing.phone;
      if (!request.phone || theirs !== request.phone) {
        return { fail: "validation_failed", fields: { existingPersonId: "invalid" } };
      }
      return {
        // The relationship only. Where the card sits, and whether it is confirmed, is untouched.
        stmts: [
          d1
            .prepare(
              "UPDATE planner_people SET plus_one_of = ?1, approved_request = ?2, version = version + 1 WHERE id = ?3",
            )
            .bind(host.id, snapshot, existing.id),
        ],
        event: {
          kind: "plus_one_linked",
          summary: `Marked ${nameOf(s, existing)} as ${hostName}'s plus-one`,
        },
      };
    }

    if (request.phone) {
      const holder = holderOf(s, request.phone);
      if (holder) return { problem: "duplicate_phone", personIds: [holder] };
    }
    // Outside Proposed every member needs a number, as for any other move there.
    if (block.column !== "proposed" && !request.phone) {
      return { fail: "validation_failed", fields: { phone: "required" } };
    }
    const confirming = block.column === "confirmed";
    // Joining a Confirmed group makes a new person Confirmed. That has to be asked for
    // in so many words; a plain approval is not enough.
    if (confirming && body.confirm !== true) {
      return { fail: "validation_failed", fields: { confirm: "required" } };
    }
    return {
      stmts: [
        d1
          .prepare(
            `INSERT INTO planner_people
               (id, block_id, member_order, name, phone, plus_one_of, approved_request, confirmed_at, confirmed_by)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
          )
          .bind(
            crypto.randomUUID(),
            block.id,
            block.members.length,
            request.name,
            request.phone,
            host.id,
            snapshot,
            confirming ? Date.now() : null,
            confirming ? me.id : null,
          ),
        bumpBlock(d1, block.id),
      ],
      event: {
        kind: "plus_one_approved",
        summary: `${confirming ? "Approved and confirmed" : "Approved"} ${request.name} as ${hostName}'s plus-one`,
        confirmation: confirming,
      },
    };
  });
});

planner.post("/plus-ones/reconcile", async (c) => {
  const body = await readJson(c);
  const d1 = c.env.DB;
  return change(c, body?.operationId, (s): Outcome => {
    const person = allPeople(s).find((p) => p.id === body?.personId);
    if (!person) return { fail: "not_found" };
    if (person.version !== body?.version) return { problem: "conflict" };
    const approved = approvedOf(person);
    const host = allPeople(s).find((p) => p.id === person.plus_one_of);
    if (!approved || !host) return { fail: "validation_failed", fields: { personId: "invalid" } };
    const current = requestOf(s, host);
    const who = nameOf(s, person);

    if (body.action === "detach") {
      return {
        stmts: [
          d1
            .prepare(
              "UPDATE planner_people SET plus_one_of = NULL, approved_request = NULL, version = version + 1 WHERE id = ?1",
            )
            .bind(person.id),
        ],
        event: { kind: "plus_one_detached", summary: `Removed the plus-one link from ${who}` },
      };
    }
    if (body.action === "keep") {
      const kept: Approved = { ...approved, acked: current?.requestKey ?? "removed" };
      return {
        stmts: [
          d1
            .prepare(
              "UPDATE planner_people SET approved_request = ?1, version = version + 1 WHERE id = ?2",
            )
            .bind(JSON.stringify(kept), person.id),
        ],
        event: {
          kind: "plus_one_kept",
          summary: `Kept ${who} as approved after the request changed`,
        },
      };
    }
    if (body.action === "update") {
      // Once the plus-one has signed up, their own name and verified number stand.
      if (!current || person.guest_id) {
        return { fail: "validation_failed", fields: { action: "invalid" } };
      }
      if (current.phone) {
        const holder = holderOf(s, current.phone, person.id);
        if (holder) return { problem: "duplicate_phone", personIds: [holder] };
      }
      return {
        stmts: [
          d1
            .prepare(
              "UPDATE planner_people SET name = ?1, phone = ?2, approved_request = ?3, version = version + 1 WHERE id = ?4",
            )
            .bind(
              current.name,
              current.phone,
              JSON.stringify({ name: current.name, phone: current.phone } satisfies Approved),
              person.id,
            ),
        ],
        event: { kind: "plus_one_updated", summary: `Updated ${who} to match the changed request` },
      };
    }
    return { fail: "validation_failed", fields: { action: "invalid" } };
  });
});
