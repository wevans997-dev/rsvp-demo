import type { Me, NextStep } from "../../shared/api";
import type { guests } from "../db/schema";

export type GuestRow = typeof guests.$inferSelect;

/** The only shape in which a guest row leaves the API, and only to that guest. */
export function toMe(g: GuestRow): Me {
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
    detailsComplete: g.detailsCompletedAt !== null,
    availabilityComplete: g.availabilityCompletedAt !== null,
    revision: g.updatedAt.getTime(),
  };
}

/** A signed-in guest can never skip an unfinished step. */
export function nextStepFor(g: GuestRow | null, gate: boolean): NextStep {
  if (!g) return gate ? "phone" : "invite";
  if (!g.detailsCompletedAt) return "details";
  if (!g.availabilityCompletedAt) return "availability";
  return "guest";
}
