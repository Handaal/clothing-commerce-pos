import { afterEach, describe, expect, it } from "vitest";

import {
  businessDateOf,
  businessDay,
  businessDayEnd,
  businessToday,
  setBusinessDay,
  setBusinessDayFrom,
  shiftEnd,
} from "./business-day";

afterEach(() => setBusinessDay({ startHour: 0 }));

// Cairo is UTC+2 in December.
const cairo6 = { startHour: 6, timeZone: "Africa/Cairo" };

describe("business day", () => {
  it("counts the hours before the start hour toward the previous day", () => {
    // 03:00 Cairo on 9 December is still the business day of 8 December.
    expect(businessDateOf(new Date("2026-12-09T01:00:00.000Z"), cairo6)).toBe("2026-12-08");
    // 07:00 Cairo is the new day.
    expect(businessDateOf(new Date("2026-12-09T05:00:00.000Z"), cairo6)).toBe("2026-12-09");
    // With a calendar day (hour 0) midnight is the boundary.
    expect(
      businessDateOf(new Date("2026-12-09T01:00:00.000Z"), {
        startHour: 0,
        timeZone: "Africa/Cairo",
      }),
    ).toBe("2026-12-09");
  });

  it("ends a day at the next start hour in the business time zone", () => {
    // Opened 10:00 Cairo on 8 December → ends 06:00 Cairo on 9 December (04:00 UTC).
    expect(businessDayEnd(new Date("2026-12-08T08:00:00.000Z"), cairo6).toISOString()).toBe(
      "2026-12-09T04:00:00.000Z",
    );
    // Opened 02:00 Cairo on 9 December (still the 8th's business day) → also ends 06:00 on the 9th.
    expect(businessDayEnd(new Date("2026-12-09T00:00:00.000Z"), cairo6).toISOString()).toBe(
      "2026-12-09T04:00:00.000Z",
    );
    // Exactly at the start hour a new day begins and runs 24 hours.
    expect(businessDayEnd(new Date("2026-12-09T04:00:00.000Z"), cairo6).toISOString()).toBe(
      "2026-12-10T04:00:00.000Z",
    );
  });

  it("uses the saved setting for today", () => {
    setBusinessDay({ startHour: 6, timeZone: "Africa/Cairo" });
    expect(businessToday(new Date("2026-12-09T01:00:00.000Z"))).toBe("2026-12-08");
    setBusinessDay({ startHour: 99 });
    expect(businessToday(new Date("2026-12-09T12:00:00"))).toBe("2026-12-08");
  });

  it("ends a shift after its length, never after its business day (SDK 0.80)", () => {
    const eight = { ...cairo6, shiftHours: 8 };
    // 10:00 Cairo + 8 hours = 18:00 Cairo.
    expect(shiftEnd(new Date("2026-12-08T08:00:00.000Z"), eight).toISOString()).toBe(
      "2026-12-08T16:00:00.000Z",
    );
    // Opened 23:00 Cairo: 8 hours would be 07:00, but the business day ends at 06:00.
    expect(shiftEnd(new Date("2026-12-08T21:00:00.000Z"), eight).toISOString()).toBe(
      "2026-12-09T04:00:00.000Z",
    );
    // No length: the whole business day.
    expect(shiftEnd(new Date("2026-12-08T08:00:00.000Z"), cairo6).toISOString()).toBe(
      "2026-12-09T04:00:00.000Z",
    );
  });

  it("takes the settings in from the POS context and ignores a length out of range", () => {
    setBusinessDayFrom({
      businessDayStartHour: 6,
      timezone: "Africa/Cairo",
      shiftDurationHours: 8,
      oneShiftPerDay: true,
    });
    expect(businessDay()).toEqual({ ...cairo6, shiftHours: 8, oneShiftPerDay: true });
    setBusinessDay({ startHour: 6, shiftHours: 40 });
    expect(businessDay()).toEqual({ startHour: 6 });
  });
});
