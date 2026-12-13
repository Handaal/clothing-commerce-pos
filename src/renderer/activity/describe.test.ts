import type { ActivityItem } from "@shifted/clothing-commerce-sdk";
import { describe, expect, it } from "vitest";

import { describeActivity } from "./describe";

const t = (key: string, vars?: Record<string, string | number>) =>
  `${key}${vars?.amount ? `|${vars.amount}` : ""}`;
const money = (minor: number) => `EGP ${(minor / 100).toFixed(2)}`;
const item = (over: object) =>
  ({
    id: "1",
    at: "2026-12-13T10:00:00.000Z",
    attention: false,
    currency: "EGP",
    amountMinor: null,
    actorName: "Mona",
    details: {},
    ...over,
  }) as unknown as ActivityItem;

describe("describeActivity", () => {
  it("says whether a drawer was short, over or exact", () => {
    const shift = (amountMinor: number) =>
      describeActivity(item({ kind: "shift_closed", amountMinor }), t, money).title;
    expect(shift(-5000)).toBe("act.shift.short|EGP 50.00");
    expect(shift(5000)).toContain("act.shift.over");
    expect(shift(0)).toContain("act.shift.exact");
  });

  it("keeps a general phrase for a setting or staff action it has no words for", () => {
    const setting = item({ kind: "setting_changed", details: { setting: "write_future_v3" } });
    expect(describeActivity(setting, t, money).detail).toBe("act.setting.other");
    const known = item({ kind: "setting_changed", details: { setting: "write_business_v2" } });
    expect(describeActivity(known, t, money).detail).toBe("act.setting.write_business");
  });
});
