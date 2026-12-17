import { describe, expect, it } from "vitest";

import { compareBarcodes, labelsForReceived, labelsForStock, totalLabels } from "./labels";

const stock = (variantId: string, barcode: string | null, onHand: number) => ({
  variantId,
  productName: `Item ${variantId}`,
  sku: `SKU-${variantId}`,
  optionSummary: "Black / M",
  barcode,
  sellingPriceMinor: 50000,
  onHand,
});

describe("barcode labels", () => {
  it("orders barcodes by number, not by text, with no-barcode items last", () => {
    const codes = ["1010", null, "1002", "999", "1000", "1001"];
    expect([...codes].sort(compareBarcodes)).toEqual(["999", "1000", "1001", "1002", "1010", null]);
  });

  it("prints one label per piece in stock, in barcode order, and leaves out empty or barcode-less items", () => {
    const run = labelsForStock([
      stock("c", "1002", 2),
      stock("a", "1000", 3),
      stock("b", "1001", 0),
      stock("d", null, 5),
    ]);
    expect(run.labels.map((item) => [item.barcode, item.copies])).toEqual([
      ["1000", 3],
      ["1002", 2],
    ]);
    expect(totalLabels(run.labels)).toBe(5);
    expect(run.withoutStock).toBe(1);
    expect(run.withoutBarcode).toBe(1);
  });

  it("prints one label per piece received in a purchase", () => {
    const choice = (variantId: string, barcode: string | null) => ({
      variantId,
      productName: "Jacket",
      sku: variantId,
      optionSummary: null,
      barcode,
      sellingPriceMinor: null,
    });
    const run = labelsForReceived([
      { choice: choice("a", "1005"), quantity: 4 },
      { choice: choice("b", null), quantity: 2 },
      { choice: choice("c", "1006"), quantity: 0 },
    ]);
    expect(run.labels.map((item) => [item.barcode, item.copies])).toEqual([["1005", 4]]);
    expect(run.withoutBarcode).toBe(1);
  });
});
