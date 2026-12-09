// Locale-aware date/time formatting for the renderer. Every desk pulls `locale` from `useI18n()`
// and passes it here, so dates and times follow the app's selected language (Arabic = `ar-EG`,
// which renders Western digits) instead of the host machine's OS locale.
//
// One readable style everywhere: "17 Oct 2026, 2:30 PM" for moments, "17 Oct 2026" for days.
// All helpers accept an ISO string, epoch ms or a Date. A plain calendar date ("2026-10-17") is a
// day, not an instant, so it is built in local time and never shifts across timezones.
// Unparseable input falls back to the raw string (or an em dash when empty).

const EMPTY = "—";
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/u;

function toDate(value: string | number | Date): { date: Date; dateOnly: boolean } {
  if (value instanceof Date) return { date: value, dateOnly: false };
  if (typeof value === "string") {
    const match = DATE_ONLY.exec(value.trim());
    if (match) {
      return {
        date: new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
        dateOnly: true,
      };
    }
  }
  return { date: new Date(value), dateOnly: false };
}

/**
 * Medium date + short time, e.g. "17 Oct 2026, 2:30 PM". Used for timestamps in tables/detail.
 * A calendar-date-only value is shown as the date alone.
 */
export function formatDateTime(
  value: string | number | Date | null | undefined,
  locale: string,
): string {
  if (value === null || value === undefined || value === "") return EMPTY;
  const { date, dateOnly } = toDate(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return dateOnly
    ? date.toLocaleDateString(locale, { dateStyle: "medium" })
    : date.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}

/** Medium date only, e.g. "17 Oct 2026". */
export function formatDate(
  value: string | number | Date | null | undefined,
  locale: string,
): string {
  if (value === null || value === undefined || value === "") return EMPTY;
  const { date } = toDate(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString(locale, { dateStyle: "medium" });
}

/** Hour and minute, e.g. "2:30 PM". Used for attendance clock timestamps. */
export function formatTime(
  value: string | number | Date | null | undefined,
  locale: string,
): string {
  if (value === null || value === undefined || value === "") return EMPTY;
  const { date } = toDate(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleTimeString(locale, { timeStyle: "short" });
}
