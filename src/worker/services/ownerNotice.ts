import type { DrizzleD1Database } from "drizzle-orm/d1";
import { EVENT } from "../../shared/event";
import { fullName } from "../../shared/format";
import {
  type AnswerSnapshot,
  type ConfirmationData,
  type OwnerNoticeData,
  ownerNoticeEmail,
} from "../../shared/messages";
import type { AppEnv } from "../config";
import { ownerNotices } from "../db/schema";
import type { GuestRow } from "../lib/guests";
import { answersFor, noteFor } from "../lib/http";

type Db = DrizzleD1Database;

/** The parts of a guest's sign-up the owner is told about when they change. */
export async function answerSnapshot(
  db: Db,
  guest: Pick<GuestRow, "id" | "wantsPlusOne" | "plusOneFirstName" | "plusOneLastName">,
): Promise<AnswerSnapshot> {
  const plusOneName = fullName(guest.plusOneFirstName, guest.plusOneLastName);
  return {
    answers: await answersFor(db, guest.id),
    plusOne: guest.wantsPlusOne === true ? plusOneName || "yes" : "no",
    note: await noteFor(db, guest.id),
  };
}

type Outcome = { status: "sent" } | { status: "failed"; error: string };

async function send(env: AppEnv, notice: OwnerNoticeData): Promise<Outcome> {
  if (env.EMAIL_MODE === "fake") return { status: "sent" };
  if (env.EMAIL_MODE !== "cloudflare" || !env.EMAIL || !env.EMAIL_FROM) {
    return { status: "failed", error: "email_off" };
  }
  // The owner's address is the one guest replies already go to.
  if (!env.EMAIL_REPLY_TO) return { status: "failed", error: "no_recipient" };
  try {
    await env.EMAIL.send({
      to: env.EMAIL_REPLY_TO,
      from: { email: env.EMAIL_FROM, name: EVENT.title },
      ...ownerNoticeEmail(notice),
    });
    return { status: "sent" };
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    return { status: "failed", error: `email_${typeof code === "string" ? code : "error"}` };
  }
}

/**
 * Emails the owner that a guest signed up or changed their answers, and records the
 * attempt. Never throws: the guest's save has already succeeded and must stay that way.
 * The owner's own edits are not reported back to them.
 */
export async function notifyOwner(
  env: AppEnv,
  db: Db,
  guest: Pick<GuestRow, "id" | "role">,
  notice: Omit<OwnerNoticeData, "guest"> & { guest: ConfirmationData | null },
): Promise<void> {
  if (guest.role === "owner" || !notice.guest) return;
  if (notice.kind === "updated" && notice.changes.length === 0) return;
  try {
    const outcome = await send(env, { ...notice, guest: notice.guest });
    await db.insert(ownerNotices).values({
      guestId: guest.id,
      kind: notice.kind,
      status: outcome.status,
      error: outcome.status === "failed" ? outcome.error : null,
    });
  } catch {
    // Nothing to do: the notice is a courtesy and the save is already done.
  }
}
