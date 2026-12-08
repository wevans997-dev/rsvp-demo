import type {
  ApiError,
  AuthStartRequest,
  AuthStartResponse,
  AuthVerifyRequest,
  AuthVerifyResponse,
  AvailabilityRequest,
  AvailabilityResponse,
  AvailabilitySaveResponse,
  DetailsRequest,
  DetailsResponse,
  ErrorCode,
  GateRequest,
  GateResponse,
  HubResponse,
  NotificationsResponse,
  OkResponse,
  RegistrationRequest,
  RegistrationResponse,
  StateResponse,
} from "../../shared/api";

/** "network" covers anything that is not a well-formed API error: offline, timeouts, bad JSON. */
export type FailureCode = ErrorCode | "network";

export class ApiFailure extends Error {
  readonly code: FailureCode;
  readonly retryAfterSeconds: number | undefined;
  readonly fields: Record<string, string>;
  /** Date options that closed under the request. Present on option_closed. */
  readonly optionIds: string[];
  /** The parsed error body, for errors that carry more than a code. Never logged. */
  readonly payload: unknown;

  constructor(code: FailureCode, detail: Omit<ApiError, "error"> = {}, payload: unknown = null) {
    // The message is the code only: never request bodies, which hold personal data.
    super(code);
    this.name = "ApiFailure";
    this.code = code;
    this.retryAfterSeconds = detail.retryAfterSeconds;
    this.fields = detail.fields ?? {};
    this.optionIds = detail.optionIds ?? [];
    this.payload = payload;
  }
}

export function failureCode(error: unknown): FailureCode {
  return error instanceof ApiFailure ? error.code : "network";
}

type AccessLossHandler = (code: "not_authenticated" | "gate_required") => void;
let onAccessLoss: AccessLossHandler = () => {};

/** The session layer registers here so a 401 from any call sends the visitor back to sign in. */
export function setAccessLossHandler(handler: AccessLossHandler): void {
  onAccessLoss = handler;
}

function isApiError(value: unknown): value is ApiError {
  return typeof value === "object" && value !== null && "error" in value;
}

export async function request<T>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body?: object,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiFailure("network");
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ApiFailure(response.ok ? "network" : "internal_error");
  }

  if (response.ok) return payload as T;
  if (!isApiError(payload)) throw new ApiFailure("internal_error");

  const headerRetry = Number(response.headers.get("Retry-After"));
  const failure = new ApiFailure(
    payload.error,
    {
      fields: payload.fields,
      optionIds: payload.optionIds,
      retryAfterSeconds:
        payload.retryAfterSeconds ??
        (Number.isFinite(headerRetry) && headerRetry > 0 ? headerRetry : undefined),
    },
    payload,
  );
  if (failure.code === "not_authenticated" || failure.code === "gate_required") {
    onAccessLoss(failure.code);
  }
  throw failure;
}

/**
 * An artwork image failed to load. Images cannot report their status, so ask the server:
 * a 401 means the event password no longer holds, and the visitor goes back to the entrance
 * exactly as they would after a 401 from the API.
 */
export async function checkArtAccess(url: string): Promise<void> {
  try {
    const response = await fetch(url, { method: "HEAD", credentials: "same-origin" });
    if (response.status === 401) onAccessLoss("gate_required");
  } catch {
    // Offline or blocked: the page keeps its text fallback.
  }
}

export const api = {
  state: () => request<StateResponse>("GET", "/state"),
  gate: (body: GateRequest) => request<GateResponse>("POST", "/gate", body),
  authStart: (body: AuthStartRequest) => request<AuthStartResponse>("POST", "/auth/start", body),
  authVerify: (body: AuthVerifyRequest) =>
    request<AuthVerifyResponse>("POST", "/auth/verify", body),
  logout: () => request<OkResponse>("POST", "/auth/logout"),
  saveDetails: (body: DetailsRequest) => request<DetailsResponse>("PUT", "/me/details", body),
  availability: () => request<AvailabilityResponse>("GET", "/availability"),
  saveAvailability: (body: AvailabilityRequest) =>
    request<AvailabilitySaveResponse>("PUT", "/availability", body),
  notifications: () => request<NotificationsResponse>("GET", "/notifications"),
  hub: () => request<HubResponse>("GET", "/hub"),
  saveRegistration: (body: RegistrationRequest) =>
    request<RegistrationResponse>("PUT", "/me/registration", body),
};
