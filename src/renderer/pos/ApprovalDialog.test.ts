import { describe, expect, it } from "vitest";

import { discountNeedsApproval } from "./ApprovalDialog";

describe("when a discount needs a manager", () => {
  const base = { limitPercent: 10, grossMinor: 100_000, promotionMinor: 0 };
  it("asks only above the limit, never with no limit (what an owner gets)", () => {
    expect(discountNeedsApproval({ ...base, manualMinor: 10_000 })).toBe(false);
    expect(discountNeedsApproval({ ...base, manualMinor: 10_001 })).toBe(true);
    expect(discountNeedsApproval({ ...base, limitPercent: 100, manualMinor: 90_000 })).toBe(false);
  });
  it("counts a voucher and an instant discount together", () => {
    const stacked = { ...base, limitPercent: 20, promotionMinor: 20_000 };
    expect(discountNeedsApproval({ ...stacked, manualMinor: 16_000 })).toBe(true);
    expect(discountNeedsApproval({ ...stacked, manualMinor: 1 })).toBe(true);
    expect(discountNeedsApproval({ ...stacked, promotionMinor: 5_000, manualMinor: 15_000 })).toBe(
      false,
    );
  });
  it("leaves vouchers and offers on their own alone", () => {
    expect(discountNeedsApproval({ ...base, promotionMinor: 50_000, manualMinor: 0 })).toBe(false);
  });
});
