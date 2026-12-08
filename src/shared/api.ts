/**
 * The contract between the web app and the API. Both sides import these types.
 * Every route is JSON under /api. Errors are `{ error: ErrorCode, ... }` with a 4xx/5xx status.
 */

export const ANSWERS = ["yes", "maybe", "no"] as const;
export type Answer = (typeof ANSWERS)[number];

/**
 * guest < admin < super_admin < owner. Admins and above see the dashboard.
 * Only super_admin and owner see the invite planner.
 */
export type Role = "guest" | "admin" | "super_admin" | "owner";

export const canSeeDashboard = (role: Role) => role !== "guest";
export const canSeePlanner = (role: Role) => role === "super_admin" || role === "owner";

/** Where the app should send the visitor. The server decides; the client follows. */
export type NextStep = "invite" | "phone" | "details" | "availability" | "guest";

export type ErrorCode =
  | "wrong_password"
  | "gate_required"
  | "forbidden"
  | "invalid_phone"
  | "wrong_code"
  | "code_expired"
  | "rate_limited"
  | "bot_check_failed"
  | "bot_check_unavailable"
  | "not_authenticated"
  | "validation_failed"
  | "locked"
  | "option_closed"
  | "not_open"
  | "not_found"
  | "confirmation_required"
  | "has_responses"
  | "conflict"
  | "phone_required"
  | "duplicate_phone"
  | "nothing_to_undo"
  | "internal_error";

export interface ApiError {
  error: ErrorCode;
  /** Seconds until the caller may retry. Present on rate_limited. */
  retryAfterSeconds?: number;
  /** Field name to message key. Present on validation_failed. */
  fields?: Record<string, string>;
  /** Date options that closed and whose answers the request tried to change. On option_closed. */
  optionIds?: string[];
}

/** The signed-in guest's own record. Never returned for anyone else. */
export interface Me {
  id: string;
  /** E.164. Read-only: changing it is out of scope for version 1. */
  phone: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  onSignal: boolean | null;
  signalUsername: string | null;
  wantsPlusOne: boolean | null;
  plusOneFirstName: string | null;
  plusOneLastName: string | null;
  /** E.164 number of the requested plus-one. */
  plusOnePhone: string | null;
  role: Role;
  detailsComplete: boolean;
  availabilityComplete: boolean;
  /**
   * Changes every time this guest's saved details or answers change. The combined editor
   * sends back the revision it opened with, so an old tab cannot overwrite newer values.
   */
  revision: number;
}

/**
 * Where the party is. Private: the server sends it only to a visitor who has entered the
 * event password or is signed in. It is never in the web bundle, so the public entrance
 * cannot show or leak it. Wording in `src/shared/event.ts` has `{venue}` and `{region}`
 * slots that `withVenue` fills in.
 */
export interface Venue {
  /** The place's name, for example on the masthead. */
  name: string;
  /** Town and state, for the masthead's right-hand side. */
  location: string;
  /** How the invitation describes the area, for example "the ... foothills". */
  region: string;
}

/** GET /api/state. The single bootstrap call the app makes on load. */
export interface StateResponse {
  /** True when this device has passed the event password. */
  gate: boolean;
  /** Null until the visitor has passed the event password or signed in. */
  venue: Venue | null;
  me: Me | null;
  nextStep: NextStep;
  /** True once an admin has locked in the event date: all guest editing is off. */
  locked: boolean;
  /**
   * The Cloudflare Turnstile site key to run before asking for a code, or null where the
   * check is switched off (local development and automated tests). When null, send
   * `BOT_CHECK_OFF_TOKEN` as the token.
   */
  botCheck: { siteKey: string } | null;
  /** Set only on a demo site: what to type to get in. Null everywhere else. */
  demo: DemoInfo | null;
}

/** The demo's event password and its fixed sign-in code, shown to every visitor. */
export interface DemoInfo {
  password: string;
  code: string;
}

/** The token the server expects where the bot check is switched off. */
export const BOT_CHECK_OFF_TOKEN = "bot-check-off";

/** POST /api/gate. Also used for invite links: the app posts the link's password here. */
export interface GateRequest {
  password: string;
}
export interface OkResponse {
  ok: true;
}
/** The answer to a correct event password: the venue comes with it. */
export interface GateResponse {
  ok: true;
  venue: Venue;
}

/** POST /api/auth/start. Requires the gate. Sends a code by text. */
/**
 * 403 `bot_check_failed`: the proof was missing, already used or rejected. Get a new one.
 * 503 `bot_check_unavailable`: the check itself could not be reached. No text was sent;
 * try again shortly.
 */
export interface AuthStartRequest {
  /** E.164, for example +13525550100. */
  phone: string;
  /**
   * Proof from the Turnstile widget that a real browser is asking. Each proof works once,
   * so a resend needs a fresh one. No text is ever sent without it.
   */
  botToken: string;
}
export interface AuthStartResponse {
  ok: true;
  /** Server-owned timings. Do not hard-code these in the UI. */
  resendAfterSeconds: number;
  expiresInSeconds: number;
}

/** POST /api/auth/verify. Requires the gate. Sets the session cookie on success. */
export interface AuthVerifyRequest {
  phone: string;
  /** Six digits. */
  code: string;
}
export interface AuthVerifyResponse {
  ok: true;
  me: Me;
  nextStep: NextStep;
}

/** PUT /api/me/details. Requires a session. 409 locked once the event date is locked in. */
export interface DetailsRequest {
  firstName: string;
  lastName: string;
  email: string;
  onSignal: boolean;
  /** Only read when onSignal is true. Blank means "use my mobile number". */
  signalUsername?: string | null;
  wantsPlusOne: boolean;
  /** Both required when wantsPlusOne is true. A preference, not a reservation. */
  plusOneFirstName?: string | null;
  plusOneLastName?: string | null;
  /** Required when wantsPlusOne is true. E.164, and not the guest's own number. */
  plusOnePhone?: string | null;
  /** Must be true. The server stores the time and the wording version. */
  consent: boolean;
}
export interface DetailsResponse {
  ok: true;
  me: Me;
  nextStep: NextStep;
}

export interface DateOption {
  id: string;
  label: string;
  /** ISO date-only strings, for example 2027-02-05. Never shift them by timezone. */
  startDate: string;
  endDate: string;
  note: string | null;
  /** A closed option keeps its saved answer but cannot be changed. */
  isOpen: boolean;
}

/** GET /api/availability. Requires a session. */
export interface AvailabilityResponse {
  options: DateOption[];
  /** Option id to answer. A missing key means not answered, which is not the same as "no". */
  answers: Record<string, Answer>;
  note: string;
  locked: boolean;
}

/** PUT /api/availability. Every open option needs an answer. Saved atomically. */
export interface AvailabilityRequest {
  answers: Record<string, Answer>;
  note?: string;
}

export type DeliveryStatus = "sent" | "queued" | "failed" | "none";
/** Confirmations go by email only. The site texts nothing but sign-in codes. */
export interface NotificationStatus {
  email: DeliveryStatus;
}
export interface AvailabilitySaveResponse {
  ok: true;
  nextStep: NextStep;
  /** True only the first time availability is completed, when confirmations are queued. */
  firstCompletion: boolean;
  notifications: NotificationStatus;
}

/** GET /api/notifications. Requires a session. Real delivery state for the thank-you screen. */
export type NotificationsResponse = NotificationStatus;

/** One date option on the guest page, with the people who said yes or maybe. */
export interface HubOption extends DateOption {
  /** Display names only, as "First L.". Guests who said no or have not answered are absent. */
  yes: string[];
  maybe: string[];
  myAnswer: Answer | null;
}

/** GET /api/hub. Requires a session with details and availability complete. */
export interface HubResponse {
  me: Me;
  options: HubOption[];
  note: string;
  locked: boolean;
  /** The option an admin locked in as the event date, if any. */
  lockedOptionId: string | null;
}

/**
 * PUT /api/me/registration. The combined editor's single save, for a guest who has already
 * finished signing up. Details and availability are saved together or not at all.
 *
 * - `operationId`: any unique string per save attempt. Resending the same id is safe and
 *   applies the save once, so "Try again" after a lost reply reuses it.
 * - `expectedRevision`: `me.revision` from when the editor opened. If the saved record has
 *   changed since (another tab or device), the answer is 409 `conflict` and nothing is saved.
 * - `answers`: every open option needs an answer. A closed option keeps its saved answer;
 *   sending a different one for it is 409 `option_closed` with `optionIds`, and nothing is
 *   saved. Sending the saved answer for a closed option, or leaving it out, is fine.
 * - 409 `locked` once an admin has locked in the event date: nothing is saved.
 * - 400 `validation_failed` with `fields` keyed by detail field name, option id, or "note".
 * - Consent is not sent: it was recorded at sign-up and is not changed here.
 * - Editing never re-sends confirmation messages.
 */
export interface RegistrationRequest {
  operationId: string;
  expectedRevision: number;
  details: Omit<DetailsRequest, "consent">;
  answers: Record<string, Answer>;
  note?: string;
}
export interface RegistrationResponse {
  ok: true;
  /** The saved record, with its new `revision`. */
  me: Me;
  availability: AvailabilityResponse;
}

/**
 * Artwork is private to people who have entered the event password. Every image of the
 * poster is served from /art/<file> by the Worker, which answers 401 with no image bytes
 * unless the request carries a valid event-password cookie or a signed-in session.
 * Nothing under /art may be requested before the gate is passed.
 */
export const ART_PATH = "/art";
