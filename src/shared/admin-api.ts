/**
 * Contract for the admin dashboard. Every route here is under /api/admin and needs a
 * signed-in guest whose role is admin or owner; anyone else gets 403 `forbidden` and no data.
 * Errors use the same `ApiError` shape as the guest API.
 */
import type { Answer, DateOption, NotificationStatus, Role } from "./api";

/** One guest as an admin sees them. Never sent to a non-admin. */
export interface AdminGuest {
  id: string;
  phone: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  onSignal: boolean | null;
  signalUsername: string | null;
  wantsPlusOne: boolean | null;
  plusOneFirstName: string | null;
  plusOneLastName: string | null;
  plusOnePhone: string | null;
  role: Role;
  /** ISO timestamps. */
  verifiedAt: string | null;
  createdAt: string;
  detailsComplete: boolean;
  availabilityComplete: boolean;
  /** Option id to answer. A missing key means not answered, which is not "no". */
  answers: Record<string, Answer>;
}

/**
 * GET /api/admin/guests. Every guest and every date option, in one call.
 * The party is small, so searching, sorting, the availability grid and its totals are all
 * computed in the browser from this one list, always over the same filtered rows.
 */
export interface AdminGuestsResponse {
  guests: AdminGuest[];
  options: DateOption[];
  lockedOptionId: string | null;
}

export interface AuditEntry {
  id: number;
  /** ISO timestamp. */
  at: string;
  /** For example "role_changed", "guest_deleted", "date_option_updated". */
  action: string;
  /** Display name of whoever did it, or null if that account no longer exists. */
  actorName: string | null;
  /** Human-readable summary, for example "guest → admin". */
  detail: string | null;
}

/** GET /api/admin/guests/:id */
export interface AdminGuestDetailResponse {
  guest: AdminGuest;
  note: string;
  consentAt: string | null;
  consentVersion: string | null;
  notifications: NotificationStatus;
  /** Newest first. Actions where this guest was the target. */
  activity: AuditEntry[];
  /** False when the signed-in admin may not change this person's role at all. */
  canChangeRole: boolean;
  /**
   * The roles the signed-in admin may give this person. Empty when canChangeRole is false.
   * The owner can never be changed. Only the owner may grant or remove super_admin, and a
   * regular admin cannot change a super_admin.
   */
  assignableRoles: ("guest" | "admin" | "super_admin")[];
  /** False for the owner and for the admin's own account. */
  canDelete: boolean;
}

/**
 * PUT /api/admin/guests/:id/role. Grants or removes dashboard access.
 * 403 `forbidden` if the target is the owner. Recorded in the audit log.
 */
export interface RoleRequest {
  role: "guest" | "admin" | "super_admin";
}
export interface RoleResponse {
  ok: true;
  guest: AdminGuest;
}

/**
 * DELETE /api/admin/guests/:id. Removes the guest and everything attached to them.
 * 403 `forbidden` for the owner or the admin's own account. Recorded in the audit log.
 */

export interface AdminDateOption extends DateOption {
  sortOrder: number;
  /** How many guests have answered this option. */
  responseCount: number;
}

/** GET /api/admin/dates */
export interface AdminDatesResponse {
  options: AdminDateOption[];
  /** The option locked in as the event date, or null. While set, all guest editing is off. */
  lockedOptionId: string | null;
}

/**
 * POST /api/admin/dates creates; PUT /api/admin/dates/:id updates. Both return the option.
 * Dates are ISO date-only strings and endDate must not be before startDate.
 * Updating the date range of an option that already has responses returns 409
 * `confirmation_required` unless `confirmRangeChange` is true: old answers were given
 * for the old dates.
 */
export interface DateOptionRequest {
  label: string;
  startDate: string;
  endDate: string;
  note?: string | null;
  sortOrder?: number;
  isOpen: boolean;
  confirmRangeChange?: boolean;
}
export interface DateOptionResponse {
  ok: true;
  option: AdminDateOption;
}

/** DELETE /api/admin/dates/:id. 409 `has_responses` if any guest has answered it. */

/** POST /api/admin/dates/close-all. Closes every option. Answers are kept. */

/**
 * PUT /api/admin/lock. Locks in the event date (or clears the lock with null).
 * While locked, guests cannot edit their profile or availability.
 */
export interface LockRequest {
  dateOptionId: string | null;
}

/**
 * GET /api/admin/export.csv?q=<search>. A CSV download of the guests whose name, phone or
 * email contains the search text (all guests when empty). Cells are made safe for spreadsheets.
 */

/**
 * POST /api/admin/wipe. Owner only. Deletes every guest except the owner, with all their
 * answers, notes, sessions and notifications. The phrase must match exactly.
 */
export const WIPE_PHRASE = "DELETE ALL GUEST DATA";
export interface WipeRequest {
  confirm: string;
}
export interface WipeResponse {
  ok: true;
  deleted: number;
}

/** How the guest list and export match a search. Shared so both sides agree. */
export function matchesSearch(
  g: Pick<AdminGuest, "firstName" | "lastName" | "phone" | "email">,
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const digits = q.replace(/\D/g, "");
  return (
    `${g.firstName ?? ""} ${g.lastName ?? ""}`.toLowerCase().includes(q) ||
    (g.email ?? "").toLowerCase().includes(q) ||
    (digits.length >= 3 && g.phone.replace(/\D/g, "").includes(digits))
  );
}
