import type { ReceiptSale } from "./compose";

/** An example sale that uses every line a receipt can have, for the preview and the sample print. */
export function sampleSale(arabic: boolean): ReceiptSale {
  return {
    orderNumber: "100125",
    placedAt: new Date().toISOString(),
    cashierName: arabic ? "سارة" : "Sara",
    customerName: arabic ? "منى عادل" : "Mona Adel",
    currency: "EGP",
    items: [
      {
        name: arabic ? "قميص كتان" : "Linen shirt",
        detail: arabic ? "أبيض / M" : "White / M",
        sku: "LS-WHT-M",
        quantity: 2,
        unitPriceMinor: 45_000,
        lineTotalMinor: 90_000,
      },
      {
        name: arabic ? "بنطلون تشينو" : "Chino trousers",
        detail: arabic ? "بيج / 32" : "Beige / 32",
        sku: "CH-BEI-32",
        quantity: 1,
        unitPriceMinor: 65_000,
        lineTotalMinor: 65_000,
      },
    ],
    totalMinor: 140_000,
    payments: [
      { method: "cash", amountMinor: 140_000, cashReceivedMinor: 150_000, changeMinor: 10_000 },
    ],
  };
}
