// The business day (SDK 0.70). The owner picks the hour a shop day starts (Settings → Business, 0–23, in the
// business time zone); a day is the 24 hours from that hour, as in the Modar cafe POS. Reports read whole
// business days, and a cashier's shift must end with the business day it started in. The till learns the
// hour from the POS context (`business.tenant.businessDayStartHour` / `timezone`) and keeps it here so the
// report dates and the end-of-day check work offline too.

export interface BusinessDayConfig {
  /** 0–23; 0 means the calendar day. */
  readonly startHour: number;
  /** IANA time zone of the business; undefined falls back to this computer's clock. */
  readonly timeZone?: string;
}

let current: BusinessDayConfig = { startHour: 0 };

export function setBusinessDay(config: BusinessDayConfig): void {
  const hour = Math.trunc(config.startHour);
  current = {
    startHour: Number.isFinite(hour) ? Math.min(23, Math.max(0, hour)) : 0,
    ...(config.timeZone ? { timeZone: config.timeZone } : {}),
  };
}

export function businessDay(): BusinessDayConfig {
  return current;
}

const HOUR_MS = 3_600_000;

interface WallTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallTime(at: Date, timeZone: string | undefined): WallTime {
  if (!timeZone)
    return {
      year: at.getFullYear(),
      month: at.getMonth() + 1,
      day: at.getDate(),
      hour: at.getHours(),
      minute: at.getMinutes(),
      second: at.getSeconds(),
    };
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: part("year"),
    month: part("month"),
    day: part("day"),
    hour: part("hour") % 24,
    minute: part("minute"),
    second: part("second"),
  };
}

/** The instant a wall-clock time happens in `timeZone` (or on this computer's clock). */
function instantOf(wall: WallTime, timeZone: string | undefined): number {
  if (!timeZone)
    return new Date(
      wall.year,
      wall.month - 1,
      wall.day,
      wall.hour,
      wall.minute,
      wall.second,
    ).getTime();
  const guess = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  const offsetAt = (instant: number) => {
    const seen = wallTime(new Date(instant), timeZone);
    return (
      Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute, seen.second) - instant
    );
  };
  const first = guess - offsetAt(guess);
  const second = guess - offsetAt(first);
  return second;
}

/** The business date (YYYY-MM-DD) an instant belongs to. */
export function businessDateOf(at: Date, config: BusinessDayConfig = current): string {
  const wall = wallTime(at, config.timeZone);
  const shifted = new Date(
    Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour) - config.startHour * HOUR_MS,
  );
  return shifted.toISOString().slice(0, 10);
}

/** Today's business date: before the start hour it is still the previous day. */
export function businessToday(now: Date = new Date(), config: BusinessDayConfig = current): string {
  return businessDateOf(now, config);
}

/** When the business day that `at` falls in ends (the next start hour after it). */
export function businessDayEnd(at: Date, config: BusinessDayConfig = current): Date {
  const date = businessDateOf(at, config);
  const next = new Date(`${date}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return new Date(
    instantOf(
      {
        year: next.getUTCFullYear(),
        month: next.getUTCMonth() + 1,
        day: next.getUTCDate(),
        hour: config.startHour,
        minute: 0,
        second: 0,
      },
      config.timeZone,
    ),
  );
}

/** "06:00" style label for an hour; hour 0 is labelled by the caller as the calendar day. */
export function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}
