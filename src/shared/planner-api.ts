/**
 * Contract for the invite planner: a private board for planning who to invite.
 * Every route is under /api/planner and needs the owner or a super_admin. Anyone else,
 * including a regular admin, gets 403 `forbidden` and no data.
 *
 * Nothing here ever sends a message to anyone.
 *
 * Safe saves without live connections:
 * - Every change carries an `operationId` (any unique string, for example a UUID). Sending
 *   the same id twice applies the change once, so a retry after a lost reply is safe.
 * - Every change carries the `version` of each card or block it was based on. If someone
 *   else changed that card or block in the meantime the server answers 409 `conflict` with
 *   the current board and changes nothing.
 * - The page asks for the board again every few seconds with `?since=<revision>`.
 */
import type { Answer, DateOption } from "./api";

export type PlannerColumn = "proposed" | "invited" | "confirmed";
export const PLANNER_COLUMNS: PlannerColumn[] = ["proposed", "invited", "confirmed"];

/** One person on the board. Private to the owner and super admins. */
export interface PlannerPerson {
  id: string;
  /** Changes whenever this person's own fields change. Send it back with edits. */
  version: number;
  /** For a signed-up guest this is their profile name; otherwise what was typed on the card. */
  name: string;
  /** E.164, or null. Read-only once the person has signed up (it is their verified number). */
  phone: string | null;
  /** True once this card is linked to someone who verified their number on the site. */
  signedUp: boolean;
  /** True when the name comes from the guest's own profile and cannot be edited here. */
  nameLocked: boolean;
  /** Signed up without a card existing for them. */
  unexpectedSignup: boolean;
  /** Signed up while locked in a group that is still in Proposed: the group needs a decision. */
  needsReview: boolean;
  /** ISO date-time of the latest decline, or null. Cleared when moved to Invited or Confirmed. */
  declinedAt: string | null;
  declineReason: string | null;
  /** Set only by an explicit move into Confirmed by the owner or a super admin. */
  confirmedAt: string | null;
  confirmedByName: string | null;
  /**
   * The person's own answers by date option id, or null when they have not signed up.
   * A signed-up person's missing key means not answered. Never copied from anyone else.
   */
  answers: Record<string, Answer> | null;
  tags: string[];
  note: string;
  /**
   * A plus-one this person asked for on the sign-up form that has not been approved yet.
   * Show it as "Pending +1 request" with the name and number. It is not a person and
   * counts toward nothing until approved with POST /api/planner/plus-ones/approve.
   */
  pendingPlusOne: PlusOneRequest | null;
  /**
   * Set on a card that was approved as someone's plus-one. Show "Approved +1 · <hostName>".
   * `status` compares what was approved with what the host's sign-up form says now:
   * - "current": unchanged.
   * - "changed": the host edited the name or number. Show both and offer to reconcile.
   * - "removed": the host withdrew the request. Offer to reconcile.
   * Nothing is ever changed automatically: the card, its position and any confirmation
   * stay as they are until an organiser reconciles.
   */
  plusOneOf: {
    hostPersonId: string;
    hostName: string;
    status: "current" | "changed" | "removed";
    approved: { name: string; phone: string | null };
    /** What the host's form says now. Null when the request was removed. */
    current: PlusOneRequest | null;
  } | null;
  /** True for the signed-in user's own card. */
  isYou: boolean;
}

/**
 * One position in a column. A single person is a block with one member; a locked group
 * is a block with several, which moves and ranks as one.
 */
export interface PlannerBlock {
  id: string;
  /** Changes whenever the block moves or its membership changes. */
  version: number;
  column: PlannerColumn;
  members: PlannerPerson[];
}

export interface PlannerBoard {
  /** Increases with every change to the board or to guest data shown on it. */
  revision: number;
  /**
   * The Confirmed column's guide number, in people. A visual guide only: nothing is blocked.
   * Draw the red line after this many people, even through the middle of a group.
   */
  cap: number;
  /** Blocks in rank order, top first. */
  columns: Record<PlannerColumn, PlannerBlock[]>;
  /** For the availability strip and weekend filter. Use short labels such as "Feb 5". */
  options: DateOption[];
  /** Every tag in use, alphabetical, for the tag filter and suggestions. */
  tags: string[];
  /** The signed-in user's latest move, if it can still be undone. */
  undo: { summary: string } | null;
}

/** GET /api/planner?since=<revision>. `unchanged` when nothing moved since that revision. */
export type PlannerBoardResponse = PlannerBoard | { unchanged: true; revision: number };

/** Every successful change returns the whole board; it is small. */
export interface PlannerOk {
  ok: true;
  board: PlannerBoard;
}

/**
 * 409 `conflict`: someone changed this card or block first. Nothing was saved.
 * 409 `phone_required`: `personIds` lists members who need a number before the move.
 * 409 `duplicate_phone`: another card already has this number; `personIds` names it.
 * All three carry the current board so the page can show what is saved now.
 */
export interface PlannerProblem {
  error: "conflict" | "phone_required" | "duplicate_phone";
  board: PlannerBoard;
  personIds?: string[];
}

/** A plus-one a guest asked for on their own sign-up form. */
export interface PlusOneRequest {
  name: string;
  phone: string | null;
  /**
   * Identifies exactly this name and number. Send it back when approving, so an approval
   * made from an out-of-date screen cannot create the wrong person.
   */
  requestKey: string;
}

/**
 * POST /api/planner/plus-ones/approve. Turns a host's pending request into a card of its
 * own, locked into the host's block, in the host's column.
 *
 * - 409 `conflict` if `requestKey` no longer matches the host's request, or the host's
 *   block changed.
 * - When the host is in Confirmed, approval would put a new person into Confirmed, so
 *   `confirm` must be true and the button must say "Approve & confirm +1". Without it the
 *   server answers 400 with fields `{ confirm: "required" }` and nothing changes; the
 *   alternative for the organiser is to keep the request pending.
 * - 409 `duplicate_phone` if a card already has that number (for example the plus-one
 *   signed up separately); `personIds` names it. To use that existing card, resend with
 *   `existingPersonId` set to it: the card is marked as this host's plus-one where it
 *   stands. It is not moved, grouped or confirmed; do that by hand if wanted.
 * - A newly created plus-one has not signed up, so `answers` is null. Never show the
 *   host's answers for them.
 */
export interface ApprovePlusOneRequest {
  operationId: string;
  hostPersonId: string;
  hostBlockVersion: number;
  requestKey: string;
  confirm?: boolean;
  existingPersonId?: string;
}

/**
 * POST /api/planner/plus-ones/reconcile. Settles a plus-one card whose host changed or
 * removed the request (`plusOneOf.status` of "changed" or "removed").
 * - "update": copy the host's current name and number onto the card. Only for "changed",
 *   and refused (400) if the plus-one has signed up, since their own details then stand.
 * - "keep": leave the card exactly as it is and stop flagging it.
 * - "detach": leave the card as it is but remove the plus-one relationship.
 * None of these move, unlock, unconfirm or delete anyone.
 */
export interface ReconcilePlusOneRequest {
  operationId: string;
  personId: string;
  version: number;
  action: "update" | "keep" | "detach";
}

/** POST /api/planner/people. Adds a card at the bottom of Proposed. Only a name is needed. */
export interface AddPersonRequest {
  operationId: string;
  name: string;
  phone?: string | null;
  tags?: string[];
  note?: string;
}

/**
 * PUT /api/planner/people/:id. Send only the fields being changed.
 * `name` and `phone` are refused (400) for a signed-up person.
 */
export interface EditPersonRequest {
  operationId: string;
  version: number;
  name?: string;
  phone?: string | null;
  tags?: string[];
  note?: string;
}

/**
 * DELETE /api/planner/people/:id?version=<n>&operationId=<id>. Removes a card that was
 * added by mistake. Refused (400) for a signed-up person: remove the guest instead.
 */

/**
 * POST /api/planner/move. Moves a whole block to a column and position.
 * - `beforeBlockId` is the block it should sit directly above, or null for the bottom.
 * - Proposed to Invited needs a phone number for every member. Numbers typed in the
 *   "phone required" dialog go in `phones` (person id to E.164) and are saved with the move.
 * - Moving into Confirmed is the explicit confirmation: it records who confirmed each member.
 * - Moving out of Confirmed removes the confirmation. Moving to Invited or Confirmed
 *   clears a Declined marker.
 */
export interface MoveRequest {
  operationId: string;
  blockId: string;
  blockVersion: number;
  toColumn: PlannerColumn;
  beforeBlockId: string | null;
  phones?: Record<string, string>;
}

/**
 * POST /api/planner/lock. Joins two blocks in the same column into one group, which takes
 * the position of `blockId`. The other block's members are added after its own.
 */
export interface LockRequest {
  operationId: string;
  blockId: string;
  blockVersion: number;
  otherBlockId: string;
  otherBlockVersion: number;
}

/** POST /api/planner/unlock. Releases one person, who lands directly below the group. */
export interface UnlockRequest {
  operationId: string;
  personId: string;
  blockVersion: number;
}

/**
 * POST /api/planner/decline. Marks the person declined and moves them, alone, to the bottom
 * of Proposed. If they were in a group they are released from it first.
 */
export interface DeclineRequest {
  operationId: string;
  personId: string;
  version: number;
  reason?: string;
}

/** PUT /api/planner/cap. A whole number from 1 to 200. */
export interface CapRequest {
  operationId: string;
  cap: number;
}

/**
 * POST /api/planner/undo. Reverses the signed-in user's latest move if the block has not
 * changed since. 409 `nothing_to_undo` otherwise.
 */
export interface UndoRequest {
  operationId: string;
}

export interface PlannerEvent {
  id: number;
  /** ISO date-time. */
  at: string;
  /** Display name of who did it, "Automatic" for sign-up linking, or null if unknown. */
  actorName: string | null;
  /** Human-readable, for example "Moved Riley E. from Invited to Confirmed, position 2". */
  summary: string;
  /** True when this change put someone into Confirmed by hand. */
  confirmation: boolean;
}

/** GET /api/planner/history. Newest first, up to 200. */
export interface PlannerHistoryResponse {
  events: PlannerEvent[];
}

/** People in a column, which is what the header and the cap count. Never count blocks. */
export function countPeople(blocks: PlannerBlock[]): number {
  return blocks.reduce((n, b) => n + b.members.length, 0);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Feb 5": the compact label for a weekend on a card, from its ISO start date. */
export function shortDateLabel(startIso: string): string {
  const [, m, d] = startIso.split("-").map(Number);
  return `${MONTHS[(m ?? 1) - 1] ?? ""} ${d ?? ""}`.trim();
}
