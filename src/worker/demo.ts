import type { Answer, DemoInfo } from "../shared/api";
import { EVENT } from "../shared/event";
import { type AppEnv, FAKE_CODE } from "./config";

/**
 * Demo mode. Every visitor who signs in becomes a super admin, the password and the code
 * are shown on screen, nothing is ever texted or emailed, and the database is put back to
 * the fictional data below every night. Everything in this file is made up: the phone
 * numbers are in the 555-01xx range reserved for fiction and the addresses are example.com.
 */
export const isDemo = (env: AppEnv) => env.DEMO === "on";

/** What the browser shows in the demo banner, or null on a site that is not a demo. */
export function demoInfo(env: AppEnv): DemoInfo | null {
  return isDemo(env) && env.DEMO_PASSWORD ? { password: env.DEMO_PASSWORD, code: FAKE_CODE } : null;
}

/** New phone numbers are refused past this many guests, so a script cannot fill the database. */
export const DEMO_GUEST_CAP = 300;

const OPTIONS = [
  ["jul-02", "Jul 2 to 4", "2027-07-02", "2027-07-04", "Fourth of July weekend"],
  ["jul-09", "Jul 9 to 11", "2027-07-09", "2027-07-11", null],
  ["jul-16", "Jul 16 to 18", "2027-07-16", "2027-07-18", null],
  ["jul-23", "Jul 23 to 25", "2027-07-23", "2027-07-25", null],
] as const;

interface SeedGuest {
  first: string;
  last: string;
  /** One letter per weekend, in order: y, m or n. */
  answers: string;
  column: "invited" | "confirmed";
  signal?: string;
  plusOne?: [first: string, last: string];
  note?: string;
  tags?: string[];
}

const GUESTS: SeedGuest[] = [
  {
    first: "Priya",
    last: "Raman",
    answers: "nyym",
    column: "confirmed",
    signal: "priya.r",
    tags: ["College"],
  },
  { first: "Marcus", last: "Bell", answers: "yyyn", column: "confirmed", tags: ["College"] },
  {
    first: "Elena",
    last: "Sousa",
    answers: "myyn",
    column: "confirmed",
    plusOne: ["Tomas", "Sousa"],
    note: "We can drive two more people up from the city.",
    tags: ["Family"],
  },
  {
    first: "Jonah",
    last: "Whitfield",
    answers: "nmyy",
    column: "confirmed",
    signal: "jonah.w",
    tags: ["Work"],
  },
  { first: "Mei", last: "Tanaka", answers: "yyym", column: "confirmed", tags: ["Climbing"] },
  { first: "Dario", last: "Conti", answers: "nyyy", column: "invited", tags: ["Climbing"] },
  {
    first: "Hannah",
    last: "Okafor",
    answers: "ymyn",
    column: "invited",
    plusOne: ["Chidi", "Okafor"],
    tags: ["Work"],
  },
  {
    first: "Theo",
    last: "Lindqvist",
    answers: "nnym",
    column: "invited",
    note: "Vegetarian, and happy to cook one night.",
  },
  {
    first: "Camille",
    last: "Durand",
    answers: "myyy",
    column: "invited",
    signal: "camille.d",
    tags: ["College"],
  },
  { first: "Nate", last: "Abara", answers: "nynn", column: "invited", tags: ["Family"] },
  { first: "Sofia", last: "Herrera", answers: "yyyn", column: "invited", tags: ["Work"] },
  {
    first: "Ben",
    last: "Castellan",
    answers: "nmmn",
    column: "invited",
    note: "Might have a wedding on the 16th, will know soon.",
  },
];

/** Cards for people who have not signed up yet. A shared group number is one locked group. */
const PROPOSED: { name: string; note?: string; tags?: string[]; group?: number }[] = [
  { name: "Ravi Menon", tags: ["Work"], note: "Ask after the offsite." },
  { name: "Lucy Park", tags: ["College"], group: 1 },
  { name: "Owen Park", tags: ["College"], group: 1 },
  { name: "Ingrid Solberg", tags: ["Climbing"] },
  { name: "Felix Moreau", tags: ["Family"], note: "Cousin. Only if the lodge has room." },
];

const ANSWER: Record<string, Answer> = { y: "yes", m: "maybe", n: "no" };
const phone = (n: number) => `+1202555${String(100 + n).padStart(4, "0")}`;
const id = (kind: string, n: number) => `demo-${kind}-${String(n).padStart(2, "0")}`;

/** Every table that holds anything a visitor typed or caused. */
const CLEARED = [
  "availability",
  "guest_notes",
  "notifications",
  "owner_notices",
  "sessions",
  "guest_ops",
  "guests",
  "planner_people",
  "planner_blocks",
  "planner_events",
  "planner_ops",
  "audit_log",
  "settings",
  "rate_limits",
  "date_options",
];

/**
 * Deletes everything and writes the fictional event back, in one transaction: either the
 * whole reset happens or none of it does. Everyone is signed out.
 */
export async function resetDemo(d1: D1Database, now = Date.now()): Promise<void> {
  const stmts = CLEARED.map((table) => d1.prepare(`DELETE FROM ${table}`));

  OPTIONS.forEach(([optionId, label, start, end, note], i) => {
    stmts.push(
      d1
        .prepare(
          "INSERT INTO date_options (id, label, start_date, end_date, note, sort_order) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )
        .bind(optionId, label, start, end, note, i + 1),
    );
  });

  const HOUR = 3_600_000;
  const position = { proposed: 0, invited: 0, confirmed: 0 };
  GUESTS.forEach((g, i) => {
    // Spread the sign-ups over the last few days so lists sorted by time look lived in.
    const at = now - (GUESTS.length - i) * 7 * HOUR;
    const guestId = id("guest", i);
    stmts.push(
      d1
        .prepare(
          `INSERT INTO guests (id, phone, first_name, last_name, email, on_signal, signal_username,
             wants_plus_one, plus_one_first_name, plus_one_last_name, plus_one_phone, role,
             verified_at, consent_at, consent_version, details_completed_at,
             availability_completed_at, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'guest', ?12, ?12, ?13, ?12, ?12, ?12, ?12)`,
        )
        .bind(
          guestId,
          phone(i),
          g.first,
          g.last,
          `${g.first}.${g.last}@example.com`.toLowerCase(),
          g.signal ? 1 : 0,
          g.signal ?? null,
          g.plusOne ? 1 : 0,
          g.plusOne?.[0] ?? null,
          g.plusOne?.[1] ?? null,
          g.plusOne ? phone(50 + i) : null,
          at,
          EVENT.consentVersion,
        ),
    );
    OPTIONS.forEach(([optionId], o) => {
      stmts.push(
        d1
          .prepare(
            "INSERT INTO availability (guest_id, date_option_id, answer, updated_at) VALUES (?1, ?2, ?3, ?4)",
          )
          .bind(guestId, optionId, ANSWER[g.answers[o] ?? "n"], at),
      );
    });
    if (g.note) {
      stmts.push(
        d1
          .prepare("INSERT INTO guest_notes (guest_id, note, updated_at) VALUES (?1, ?2, ?3)")
          .bind(guestId, g.note, at),
      );
    }
    const blockId = id("block", i);
    position[g.column] += 1;
    stmts.push(
      d1
        .prepare("INSERT INTO planner_blocks (id, column, position) VALUES (?1, ?2, ?3)")
        .bind(blockId, g.column, position[g.column]),
      d1
        .prepare(
          `INSERT INTO planner_people (id, block_id, phone, guest_id, tags, confirmed_at, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
        )
        .bind(
          id("card", i),
          blockId,
          phone(i),
          guestId,
          JSON.stringify(g.tags ?? []),
          g.column === "confirmed" ? at + HOUR : null,
          at,
        ),
    );
  });

  const groupBlocks = new Map<number, { blockId: string; members: number }>();
  PROPOSED.forEach((p, i) => {
    const n = GUESTS.length + i;
    let block = p.group === undefined ? undefined : groupBlocks.get(p.group);
    if (!block) {
      block = { blockId: id("block", n), members: 0 };
      if (p.group !== undefined) groupBlocks.set(p.group, block);
      position.proposed += 1;
      stmts.push(
        d1
          .prepare("INSERT INTO planner_blocks (id, column, position) VALUES (?1, 'proposed', ?2)")
          .bind(block.blockId, position.proposed),
      );
    }
    stmts.push(
      d1
        .prepare(
          `INSERT INTO planner_people (id, block_id, member_order, name, phone, note, tags, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
        )
        .bind(
          id("card", n),
          block.blockId,
          block.members,
          p.name,
          phone(30 + i),
          p.note ?? "",
          JSON.stringify(p.tags ?? []),
          now - 10 * 24 * HOUR,
        ),
    );
    block.members += 1;
  });

  stmts.push(
    d1.prepare("UPDATE planner_state SET revision = revision + 1, cap = 40 WHERE id = 1"),
    d1.prepare("INSERT INTO settings (key, value) VALUES ('demo_reset_at', ?1)").bind(String(now)),
  );
  await d1.batch(stmts);
}

/** Seeds an empty demo database on first use, so a fresh deploy needs no manual step. */
export async function ensureDemoSeeded(d1: D1Database): Promise<void> {
  const row = await d1.prepare("SELECT 1 FROM settings WHERE key = 'demo_reset_at'").first();
  if (!row) await resetDemo(d1);
}
