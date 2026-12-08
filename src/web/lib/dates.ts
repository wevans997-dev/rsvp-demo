import type { DateOption } from "../../shared/api";
import { formatDateRange } from "../../shared/format";

/**
 * How a date option is titled. Admins can rename options; when a label only repeats the
 * dates ("Jul 2 to 4"), the full range stands alone instead of being shown twice.
 */
export function dateText(option: Pick<DateOption, "label" | "startDate" | "endDate">): {
  title: string;
  range: string | null;
} {
  const range = formatDateRange(option.startDate, option.endDate);
  const repeats = range.toLowerCase().startsWith(option.label.trim().toLowerCase());
  return repeats ? { title: range, range: null } : { title: option.label, range };
}
