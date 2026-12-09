import { describe, expect, it } from "vitest";

import { stockLevel } from "./stock-level";

describe("stockLevel", () => {
  it("marks zero (and negative) on hand as out of stock", () => {
    expect(stockLevel(0, 5)).toBe("out");
    expect(stockLevel(-2, 5)).toBe("out");
  });

  it("marks 1…threshold as running low, inclusive of the threshold", () => {
    expect(stockLevel(1, 5)).toBe("low");
    expect(stockLevel(5, 5)).toBe("low");
    expect(stockLevel(1, 1)).toBe("low");
  });

  it("marks anything above the threshold as fine", () => {
    expect(stockLevel(6, 5)).toBe("ok");
    expect(stockLevel(2, 1)).toBe("ok");
  });
});
