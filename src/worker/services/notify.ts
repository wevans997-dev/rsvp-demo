import { and, eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { DeliveryStatus, NotificationStatus } from "../../shared/api";
import { EVENT } from "../../shared/event";
import { type ConfirmationData, confirmationEmail } from "../../shared/messages";
import type { AppEnv } from "../config";
import { notifications } from "../db/schema";

type Db = DrizzleD1Database;
const KIND = "confirmation";

/**
 * Records that this guest is owed a confirmation email. Safe to call twice.
 * Confirmations go by email only: the site texts nothing but sign-in codes.
 */
export async function queueConfirmations(db: Db, guestId: string): Promise<void> {
  await db
    .insert(notifications)
    .values({ guestId, channel: "email", kind: KIND })
    .onConflictDoNothing();
}

type Outcome = { status: "sent" } | { status: "failed"; error: string } | { status: "queued" };

async function sendEmail(env: AppEnv, data: ConfirmationData): Promise<Outcome> {
  if (env.EMAIL_MODE === "fake") return { status: "sent" };
  // Not configured here: leave it queued rather than pretend.
  if (env.EMAIL_MODE !== "cloudflare" || !env.EMAIL || !env.EMAIL_FROM) return { status: "queued" };
  try {
    await env.EMAIL.send({
      to: data.email,
      from: { email: env.EMAIL_FROM, name: EVENT.title },
      ...(env.EMAIL_REPLY_TO ? { replyTo: env.EMAIL_REPLY_TO } : {}),
      ...confirmationEmail(data),
    });
    return { status: "sent" };
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    return { status: "failed", error: `email_${typeof code === "string" ? code : "error"}` };
  }
}

/**
 * Tries to deliver this guest's queued confirmation. Never throws: delivery problems
 * are recorded on the notification row and must not affect the guest's saved answers.
 */
export async function deliverConfirmations(
  env: AppEnv,
  db: Db,
  guestId: string,
  data: ConfirmationData,
): Promise<void> {
  const queued = await db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.guestId, guestId),
        eq(notifications.kind, KIND),
        eq(notifications.status, "queued"),
      ),
    );
  for (const n of queued) {
    let outcome: Outcome;
    try {
      outcome = await sendEmail(env, data);
    } catch {
      outcome = { status: "failed", error: "network" };
    }
    if (outcome.status === "queued") continue;
    await db
      .update(notifications)
      .set({
        status: outcome.status,
        error: outcome.status === "failed" ? outcome.error : null,
        sentAt: outcome.status === "sent" ? new Date() : null,
      })
      .where(eq(notifications.id, n.id));
  }
}

export async function confirmationStatus(db: Db, guestId: string): Promise<NotificationStatus> {
  const rows = await db
    .select({ channel: notifications.channel, status: notifications.status })
    .from(notifications)
    .where(and(eq(notifications.guestId, guestId), eq(notifications.kind, KIND)));
  const email: DeliveryStatus = rows.find((r) => r.channel === "email")?.status ?? "none";
  return { email };
}
