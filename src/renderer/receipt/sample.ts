import type { CashShift } from "@shifted/clothing-commerce-sdk";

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

/** An example closed shift for the end-of-shift report preview (SDK 0.71). */
export function sampleShift(arabic: boolean): CashShift {
  const opened = new Date();
  opened.setHours(10, 0, 0, 0);
  const closed = new Date(opened.getTime() + 9 * 60 * 60 * 1000);
  return {
    id: "00000000-0000-4000-8000-000000000001",
    shiftNumber: 42,
    registerId: "00000000-0000-4000-8000-000000000002",
    registerName: arabic ? "الكاشير 1" : "Till 1",
    branchId: "00000000-0000-4000-8000-000000000003",
    branchName: arabic ? "الفرع الرئيسي" : "Main branch",
    currency: "EGP",
    status: "closed",
    overdue: false,
    openedAt: opened.toISOString(),
    openedByMembershipId: "00000000-0000-4000-8000-000000000006",
    openedByName: arabic ? "سارة" : "Sara",
    openingCashMinor: 50_000,
    openingNote: null,
    closedAt: closed.toISOString(),
    closedByMembershipId: null,
    closedByName: arabic ? "سارة" : "Sara",
    countedCashMinor: 284_500,
    closingNote: null,
    cashSalesMinor: 255_000,
    cashSaleCount: 9,
    cashCustomerPaymentsMinor: 10_000,
    cashRefundsMinor: 15_000,
    cashInMinor: 5_000,
    cashOutMinor: 20_000,
    expectedCashMinor: 285_000,
    differenceMinor: -500,
    movements: [
      {
        id: "00000000-0000-4000-8000-000000000004",
        kind: "in",
        amountMinor: 5_000,
        reason: arabic ? "فكة من البنك" : "Change from the bank",
        occurredAt: opened.toISOString(),
        byName: arabic ? "سارة" : "Sara",
      },
      {
        id: "00000000-0000-4000-8000-000000000005",
        kind: "out",
        amountMinor: 20_000,
        reason: arabic ? "مصروف للمحل" : "Shop expense",
        occurredAt: opened.toISOString(),
        byName: arabic ? "سارة" : "Sara",
      },
    ],
    summary: {
      salesByMethod: [
        { method: "cash", amountMinor: 255_000 },
        { method: "card", amountMinor: 120_000 },
        { method: "instapay", amountMinor: 45_000 },
      ],
      salesTotalMinor: 420_000,
      refundsByMethod: [{ method: "cash", amountMinor: 15_000 }],
      refundsTotalMinor: 15_000,
      netSalesMinor: 405_000,
      discountsMinor: 12_000,
      saleCount: 14,
      returnCount: 1,
      itemsSold: 23,
    },
  };
}
