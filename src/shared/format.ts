const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Reads an ISO date-only string as written, with no timezone involved. */
function parts(iso: string): { y: number; m: number; d: number } {
  const [y, m, d] = iso.split("-").map(Number);
  return { y: y ?? 0, m: m ?? 1, d: d ?? 1 };
}

/** "Jul 2 to 4, 2027" or "Jan 30 to Feb 1, 2027". */
export function formatDateRange(startIso: string, endIso: string): string {
  const a = parts(startIso);
  const b = parts(endIso);
  const month = (m: number) => MONTHS[m - 1] ?? "";
  if (a.y !== b.y) {
    return `${month(a.m)} ${a.d}, ${a.y} to ${month(b.m)} ${b.d}, ${b.y}`;
  }
  if (a.m !== b.m) return `${month(a.m)} ${a.d} to ${month(b.m)} ${b.d}, ${b.y}`;
  return `${month(a.m)} ${a.d} to ${b.d}, ${b.y}`;
}

/** Joins the parts of a name that are present. */
export function fullName(first: string | null, last: string | null): string {
  return [first, last]
    .map((p) => p?.trim())
    .filter(Boolean)
    .join(" ");
}

/** How one guest appears to other guests: first name and last initial only. */
export function displayName(firstName: string, lastName: string): string {
  const initial = lastName.trim().charAt(0).toUpperCase();
  return initial ? `${firstName.trim()} ${initial}.` : firstName.trim();
}
