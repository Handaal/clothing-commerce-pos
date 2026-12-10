import { describe, expect, it } from "vitest";

import { discountNeedsApproval } from "./ApprovalDialog";

describe("when an instant discount needs a manager", () => {
  const base = { isAdmin: false, limitPercent: 10, basisMinor: 100_000 };
  it("asks only above the limit, never an owner or manager, never with no limit", () => {
    expect(
      discountNeedsApproval({ ...base, discount: { kind: "percentage", percentBp: 1000 } }),
    ).toBe(false);
    expect(
      discountNeedsApproval({ ...base, discount: { kind: "percentage", percentBp: 1001 } }),
    ).toBe(true);
    expect(
      discountNeedsApproval({
        ...base,
        isAdmin: true,
        discount: { kind: "percentage", percentBp: 9000 },
      }),
    ).toBe(false);
    expect(
      discountNeedsApproval({
        ...base,
        limitPercent: 100,
        discount: { kind: "percentage", percentBp: 9000 },
      }),
    ).toBe(false);
  });
  it("measures a fixed amount against what is left to pay", () => {
    expect(
      discountNeedsApproval({ ...base, discount: { kind: "fixed_amount", amountMinor: 10_000 } }),
    ).toBe(false);
    expect(
      discountNeedsApproval({ ...base, discount: { kind: "fixed_amount", amountMinor: 10_001 } }),
    ).toBe(true);
  });
});
