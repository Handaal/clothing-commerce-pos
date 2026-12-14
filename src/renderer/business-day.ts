// The business day (SDK 0.70). The owner picks the hour a shop day starts (Settings → Business, 0–23, in the
// business time zone); a day is the 24 hours from that hour, as in the Modar cafe POS. Reports read whole
// business days, and a cashier's shift must end with the business day it started in. The till learns the
// hour from the POS context (`business.tenant.businessDayStartHour` / `timezone`) and keeps it here, saved on
// this till, so the report dates and the end-of-day check work offline too. Since SDK 0.80 the owner also picks
// how long a shift lasts (never past its business day) and whether a cashier works one shift a day or more.

export interface BusinessDayConfig {
  /** 0–23; 0 means the calendar day. */
  readonly startHour: number;
  /** IANA time zone of the business; undefined falls back to this computer's clock. */
  readonly timeZone?: string;
  /** Hours a shift lasts from its opening (1–23); null or missing: until the business day ends. */
  readonly shiftHours?: number | null;
  /** A cashier starts at most one shift per business day. */
  readonly oneShiftPerDay?: boolean;
}

const STORAGE_KEY = "pos.business-day";

function clean(config: BusinessDayConfig): BusinessDayConfig {
  const hour = Math.trunc(config.startHour);
  const shiftHours = config.shiftHours ?? null;
  return {
    startHour: Number.isFinite(hour) ? Math.min(23, Math.max(0, hour)) : 0,
    ...(config.timeZone ? { timeZone: config.timeZone } : {}),
    ...(shiftHours !== null && Number.isInteger(shiftHours) && shiftHours >= 1 && shiftHours <= 23
      ? { shiftHours }
      : {}),
    ...(config.oneShiftPerDay === true ? { oneShiftPerDay: true } : {}),
  };
}

function saved(): BusinessDayConfig | null {
  try {
    const value = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "null",
    ) as BusinessDayConfig | null;
    return value && typeof value.startHour === "number" ? clean(value) : null;
  } catch {
    return null; // No storage (tests, other contexts): use the calendar day until the context loads.
  }
}

const remembered = saved();
let current: BusinessDayConfig = remembered ?? { startHour: 0 };
let known = remembered !== null;

/** Takes in the business's settings and remembers them for a start without a connection. */
export function setBusinessDay(config: BusinessDayConfig): void {
  current = clean(config);
  known = true;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Storage full or unavailable: the settings still apply until the till restarts.
  }
}

/** Takes in the settings as the POS context and the business settings carry them. */
export function setBusinessDayFrom(settings: {
  readonly businessDayStartHour: number;
  readonly timezone?: string | undefined;
  readonly shiftDurationHours: number | null;
  readonly oneShiftPerDay: boolean;
}): void {
  setBusinessDay({
    startHour: settings.businessDayStartHour,
    ...(settings.timezone ? { timeZone: settings.timezone } : {}),
    shiftHours: settings.shiftDurationHours,
    oneShiftPerDay: settings.oneShiftPerDay,
  });
}

/** Whether this till has ever learnt the business's settings (else `businessDay()` is only a default). */
export function businessDayKnown(): boolean {
  return known;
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

/** When a shift opened at `openedAt` must end: after its length, but never after its business day. */
export function shiftEnd(openedAt: Date, config: BusinessDayConfig = current): Date {
  const dayEnd = businessDayEnd(openedAt, config);
  if (!config.shiftHours) return dayEnd;
  return new Date(Math.min(openedAt.getTime() + config.shiftHours * HOUR_MS, dayEnd.getTime()));
}

/** "06:00" style label for an hour; hour 0 is labelled by the caller as the calendar day. */
export function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}
