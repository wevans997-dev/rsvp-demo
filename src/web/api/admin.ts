import type {
  AdminDatesResponse,
  AdminGuestDetailResponse,
  AdminGuestsResponse,
  DateOptionRequest,
  DateOptionResponse,
  LockRequest,
  RoleRequest,
  RoleResponse,
  WipeRequest,
  WipeResponse,
} from "../../shared/admin-api";
import type { OkResponse } from "../../shared/api";
import { request } from "./client";

const id = encodeURIComponent;

/** Every call needs an admin or owner session; anyone else gets 403 `forbidden` and no data. */
export const adminApi = {
  guests: () => request<AdminGuestsResponse>("GET", "/admin/guests"),
  guest: (guestId: string) =>
    request<AdminGuestDetailResponse>("GET", `/admin/guests/${id(guestId)}`),
  setRole: (guestId: string, body: RoleRequest) =>
    request<RoleResponse>("PUT", `/admin/guests/${id(guestId)}/role`, body),
  deleteGuest: (guestId: string) => request<OkResponse>("DELETE", `/admin/guests/${id(guestId)}`),
  dates: () => request<AdminDatesResponse>("GET", "/admin/dates"),
  createDate: (body: DateOptionRequest) =>
    request<DateOptionResponse>("POST", "/admin/dates", body),
  updateDate: (optionId: string, body: DateOptionRequest) =>
    request<DateOptionResponse>("PUT", `/admin/dates/${id(optionId)}`, body),
  deleteDate: (optionId: string) => request<OkResponse>("DELETE", `/admin/dates/${id(optionId)}`),
  closeAllDates: () => request<OkResponse>("POST", "/admin/dates/close-all"),
  setLock: (body: LockRequest) => request<OkResponse>("PUT", "/admin/lock", body),
  wipe: (body: WipeRequest) => request<WipeResponse>("POST", "/admin/wipe", body),
};

/** The browser saves this as a file, so it is a link target, not a fetch. */
export function exportUrl(query: string): string {
  return `/api/admin/export.csv?q=${encodeURIComponent(query.trim())}`;
}
