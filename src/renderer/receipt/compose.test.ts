import { ReceiptDesignSchema } from "@shifted/clothing-commerce-sdk";
import { describe, expect, it } from "vitest";

import type { ReceiptIdentity } from "../pos/receipt-identity";
import {
  composeReceipt,
  composeShiftReport,
  vatIncluded,
  type ReceiptBlock,
  type ReceiptSale,
} from "./compose";
import { encodeEscPos, textDirection, wrapText } from "./raster";
import { sampleSale, sampleShift } from "./sample";

const identity = {
  businessName: "Zee",
  branchName: "Maadi",
  branchAddressLines: ["9 Road 9", "Cairo"],
  branchPhone: "+20 100 000 0000",
  taxIdentifier: "123",
  receiptFooter: "Branch footer",
} as unknown as ReceiptIdentity;
const env = { t: (key: string) => key, locale: "en" };
const textOf = (blocks: readonly ReceiptBlock[]) =>
  blocks.flatMap((block) =>
    block.kind === "text"
      ? [block.text]
      : block.kind === "pair"
        ? [`${block.label}=${block.value}`]
        : [],
  );
const compose = (sale: ReceiptSale, design: object = {}, locale = "en") =>
  composeReceipt(sale, identity, ReceiptDesignSchema.parse(design), { ...env, locale });

describe("composeReceipt", () => {
  it("never says the same thing twice", () => {
    const lines = textOf(compose(sampleSale(false)));
    expect(new Set(lines).size).toBe(lines.length);
    expect(lines).toContain("receipt.discountLabel=\u2066-150.00\u2069");
    expect(lines).toContain("receipt.changeLabel=100.00");
  });

  it("leaves out the subtotal, received and change when the customer paid the exact price", () => {
    const sale = sampleSale(false);
    const lines = textOf(
      compose({
        ...sale,
        totalMinor: 155_000,
        payments: [
          { method: "cash", amountMinor: 155_000, cashReceivedMinor: 155_000, changeMinor: 0 },
        ],
      }),
    ).join("\n");
    expect(lines).not.toMatch(/subtotalLabel|discountLabel|receivedLabel|changeLabel/u);
  });

  it("shows what is still owed on installments", () => {
    expect(textOf(compose({ ...sampleSale(false), balanceMinor: 40_000 }))).toContain(
      "pay.balanceOwed=400.00",
    );
  });

  it("hides every line that is switched off", () => {
    const hidden = compose(sampleSale(false), {
      showLogo: false,
      showBranch: false,
      showAddress: false,
      showPhone: false,
      showTaxNumber: false,
      showOrderNumber: false,
      showDateTime: false,
      showCashier: false,
      showCustomer: false,
      showItemDetails: false,
      showBarcode: false,
    });
    expect(hidden.some((block) => block.kind === "logo" || block.kind === "barcode")).toBe(false);
    expect(textOf(hidden).join("\n")).not.toMatch(
      /Maadi|Road 9|\+20|taxId|orderLabel|dateLabel|cashierLabel|customerLabel|White/u,
    );
  });

  it("prints the note of the receipt's language, else the other one, else the branch footer", () => {
    const notes = { footerNote: "Thank you", footerNoteAr: "شكرا" };
    expect(textOf(compose(sampleSale(true), notes, "ar"))).toContain("شكرا");
    expect(textOf(compose(sampleSale(true), { footerNote: "Thank you" }, "ar"))).toContain(
      "Thank you",
    );
    expect(textOf(compose(sampleSale(false)))).toContain("Branch footer");
    expect(textOf(compose(sampleSale(false), notes))).not.toContain("Branch footer");
  });
});

describe("thermal raster", () => {
  it("wraps on words and cuts a word that cannot fit", () => {
    expect(wrapText("one two three", 7, (value) => value.length)).toEqual(["one two", "three"]);
    expect(wrapText("abcdefghij", 4, (value) => value.length)).toEqual(["abcd", "efgh", "ij"]);
  });

  it("gives each line its own direction", () => {
    expect(textDirection("9 Road 9, Cairo", true)).toBe("ltr");
    expect(textDirection("2 × 450.00 · أبيض / M", false)).toBe("rtl");
    expect(textDirection("1,550.00", true)).toBe("rtl");
  });

  it("packs dark pixels into bits, most significant first, and cuts at the end", () => {
    const pixels = new Uint8ClampedArray(8 * 4).fill(255);
    pixels.set([0, 0, 0, 255], 0);
    const bytes = [...encodeEscPos(pixels, 8, 1)];
    expect(bytes.slice(0, 2)).toEqual([0x1b, 0x40]);
    expect(bytes.slice(5, 14)).toEqual([0x1d, 0x76, 0x30, 0, 1, 0, 1, 0, 0b1000_0000]);
    expect(bytes.slice(-4)).toEqual([0x1d, 0x56, 66, 0]);
  });
});

describe("VAT lines and the end-of-shift report (SDK 0.71)", () => {
  it("shows the VAT inside the total only when the design asks for it", () => {
    const sale = sampleSale(false);
    expect(textOf(compose(sale)).some((line) => line.startsWith("receipt.taxLabel"))).toBe(false);
    const lines = textOf(compose(sale, { showTaxLines: true, taxRatePercent: 14 }));
    // 1,400.00 including 14 % VAT: 171.93 VAT, 1,228.07 before VAT.
    expect(lines).toContain("receipt.taxLabel=171.93");
    expect(lines).toContain("receipt.beforeTaxLabel=1,228.07");
    expect(vatIncluded(140_000, ReceiptDesignSchema.parse({ showTaxLines: true }))).toBeNull();
  });

  it("prints the shift's sales, cash and moves", () => {
    const lines = textOf(
      composeShiftReport(sampleShift(false), identity, ReceiptDesignSchema.parse({}), env),
    );
    expect(lines).toContain("shiftReport.number=#42");
    expect(lines).toContain("shiftReport.salesTotal=4,200.00");
    expect(lines).toContain("shiftReport.net=4,050.00");
    expect(lines).toContain("shiftReport.cashOut=⁦-200.00⁩");
    expect(lines).toContain("shiftReport.expected=2,850.00");
    expect(lines).toContain("shiftReport.short=⁦-5.00⁩");
    expect(lines.some((line) => line.startsWith("shiftReport.out · Shop expense"))).toBe(true);
  });
});
