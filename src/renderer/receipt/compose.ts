import type { CashShift, ReceiptDesign } from "@shifted/clothing-commerce-sdk";

import { formatDateTime } from "../format";
import type { ReceiptIdentity } from "../pos/receipt-identity";

/**
 * What a receipt says, as an ordered list of simple blocks. The on-screen receipt (`ReceiptPaper`) and the
 * thermal print (`raster.ts`) draw the same list, so what staff see is what the printer produces.
 */
export interface ReceiptSale {
  readonly orderNumber: string;
  readonly placedAt: string | null;
  readonly cashierName: string | null;
  readonly customerName: string | null;
  readonly currency: string;
  readonly items: readonly {
    readonly name: string;
    readonly detail: string | null;
    readonly sku: string;
    readonly quantity: number;
    readonly unitPriceMinor: number;
    readonly lineTotalMinor: number;
  }[];
  readonly deliveryFeeMinor?: number;
  readonly totalMinor: number;
  /** What was paid at the till; empty when unknown (an old order) or collected later (delivery). */
  readonly payments: readonly {
    readonly method: string;
    readonly amountMinor: number;
    readonly cashReceivedMinor: number | null;
    readonly changeMinor: number | null;
  }[];
  /** Installments: what the customer still owes on this order. */
  readonly balanceMinor?: number;
  /** A short line in bold under the order details, e.g. "Cancelled". */
  readonly notice?: string | null;
}

export type ReceiptTextSize = "xl" | "lg" | "md" | "sm";

export type ReceiptBlock =
  | { readonly kind: "logo" }
  | {
      readonly kind: "text";
      readonly text: string;
      readonly size: ReceiptTextSize;
      readonly bold?: boolean;
    }
  | {
      readonly kind: "pair";
      readonly label: string;
      readonly value: string;
      readonly size: ReceiptTextSize;
      readonly bold?: boolean;
    }
  | { readonly kind: "rule" }
  | { readonly kind: "barcode"; readonly value: string };

type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** "1,250.00" in western digits: the currency is stated once, on the total. */
export function receiptAmount(minor: number): string {
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(minor / 100);
}

const METHOD_KEYS: Record<string, string> = {
  cash: "pay.method.cash",
  card: "pay.method.card",
  instapay: "pay.method.instapay",
  wallet: "pay.method.wallet",
  cash_on_delivery: "website.orders.method.cash_on_delivery",
  electronic: "website.orders.method.electronic",
};

/** The note in the receipt's language, or the other language when only that one is written. */
function note(locale: string, en: string, ar: string): string {
  return (locale.startsWith("ar") ? ar.trim() || en.trim() : en.trim() || ar.trim()).trim();
}

function formatRate(rate: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(rate);
}

/** The VAT inside a VAT-inclusive total, or null when the design does not print tax lines. */
export function vatIncluded(totalMinor: number, design: ReceiptDesign): number | null {
  if (!design.showTaxLines || !(design.taxRatePercent > 0)) return null;
  return Math.round((totalMinor * design.taxRatePercent) / (100 + design.taxRatePercent));
}

export function composeReceipt(
  sale: ReceiptSale,
  identity: ReceiptIdentity | null,
  design: ReceiptDesign,
  { t, locale }: { t: Translate; locale: string },
): readonly ReceiptBlock[] {
  const blocks: ReceiptBlock[] = [];
  const text = (value: string, size: ReceiptTextSize = "md", bold = false) => {
    for (const line of value.split(/\r?\n/u)) {
      if (line.trim()) blocks.push({ kind: "text", text: line.trim(), size, bold });
    }
  };
  const pair = (label: string, value: string, size: ReceiptTextSize = "md", bold = false) =>
    blocks.push({ kind: "pair", label, value, size, bold });
  const rule = () => {
    if (blocks.length > 0 && blocks.at(-1)?.kind !== "rule") blocks.push({ kind: "rule" });
  };

  // Who sold it.
  if (design.showLogo) blocks.push({ kind: "logo" });
  if (identity) {
    text(identity.businessName, "xl", true);
    text(note(locale, design.headerNote, design.headerNoteAr));
    if (
      design.showBranch &&
      identity.branchName.toLocaleLowerCase() !== identity.businessName.toLocaleLowerCase()
    ) {
      text(identity.branchName, "md", true);
    }
    if (design.showAddress && identity.branchAddressLines.length > 0) {
      text(identity.branchAddressLines.join(", "), "sm");
    }
    // Isolated so "+20 …" keeps its order inside an Arabic receipt.
    if (design.showPhone && identity.branchPhone) text(`\u2066${identity.branchPhone}\u2069`, "sm");
    if (design.showTaxNumber && identity.taxIdentifier) {
      text(t("receipt.taxId", { id: `\u2066${identity.taxIdentifier}\u2069` }), "sm");
    }
  } else {
    text(note(locale, design.headerNote, design.headerNoteAr));
  }

  // Which sale.
  rule();
  if (design.showOrderNumber) pair(t("receipt.orderLabel"), sale.orderNumber, "md", true);
  if (design.showDateTime && sale.placedAt) {
    pair(t("receipt.dateLabel"), formatDateTime(sale.placedAt, locale));
  }
  if (design.showCashier && sale.cashierName) pair(t("receipt.cashierLabel"), sale.cashierName);
  if (design.showCustomer && sale.customerName) pair(t("receipt.customerLabel"), sale.customerName);
  if (sale.notice) text(sale.notice, "md", true);

  // What was bought.
  rule();
  for (const item of sale.items) {
    pair(item.name, receiptAmount(item.lineTotalMinor), "md", true);
    const extras = [
      item.quantity > 1 ? `${item.quantity} × ${receiptAmount(item.unitPriceMinor)}` : "",
      design.showItemDetails ? (item.detail?.trim() ?? "") : "",
      design.showSku ? item.sku : "",
    ].filter(Boolean);
    if (extras.length > 0) pair(extras.join(" · "), "", "sm");
  }

  // What it came to. The subtotal appears only when something sits between it and the total.
  rule();
  const gross = sale.items.reduce((sum, item) => sum + item.lineTotalMinor, 0);
  const delivery = sale.deliveryFeeMinor ?? 0;
  const discount = gross + delivery - sale.totalMinor;
  pair(t("receipt.itemsLabel"), String(sale.items.reduce((sum, item) => sum + item.quantity, 0)));
  if (discount > 0 || delivery > 0) pair(t("receipt.subtotalLabel"), receiptAmount(gross));
  if (discount > 0) pair(t("receipt.discountLabel"), `\u2066-${receiptAmount(discount)}\u2069`);
  if (delivery > 0) pair(t("receipt.deliveryLabel"), receiptAmount(delivery));
  pair(
    t("receipt.totalLabel"),
    `${receiptAmount(sale.totalMinor)} ${t("receipt.currency")}`,
    "lg",
    true,
  );
  // SDK 0.71: prices include VAT; show the part of the total that is VAT (a VAT-registered shop).
  const tax = vatIncluded(sale.totalMinor, design);
  if (tax !== null) {
    pair(t("receipt.beforeTaxLabel"), receiptAmount(sale.totalMinor - tax), "sm");
    pair(
      t("receipt.taxLabel", { rate: formatRate(design.taxRatePercent) }),
      receiptAmount(tax),
      "sm",
    );
  }

  // How it was paid.
  if (sale.payments.length > 0 || (sale.balanceMinor ?? 0) > 0) {
    rule();
    for (const payment of sale.payments) {
      const key = METHOD_KEYS[payment.method];
      pair(key ? t(key) : payment.method, receiptAmount(payment.amountMinor));
      if (payment.cashReceivedMinor !== null && payment.cashReceivedMinor > payment.amountMinor) {
        pair(t("receipt.receivedLabel"), receiptAmount(payment.cashReceivedMinor));
        pair(
          t("receipt.changeLabel"),
          receiptAmount(payment.changeMinor ?? payment.cashReceivedMinor - payment.amountMinor),
          "md",
          true,
        );
      }
    }
    if ((sale.balanceMinor ?? 0) > 0) {
      pair(t("pay.balanceOwed"), receiptAmount(sale.balanceMinor ?? 0), "md", true);
    }
  }

  // Goodbye. A branch footer written before SDK 0.66 still prints until the design has its own.
  const footer = note(locale, design.footerNote, design.footerNoteAr) || identity?.receiptFooter;
  if (footer || design.showBarcode) rule();
  if (footer) text(footer);
  if (design.showBarcode && /^[\x20-\x7E]+$/u.test(sale.orderNumber)) {
    blocks.push({ kind: "barcode", value: sale.orderNumber });
  }
  text(t("receipt.poweredBy"), "sm");
  return blocks;
}

/**
 * The end-of-shift report (SDK 0.71, like the Modar cafe POS): printed when a shift ends and again from the
 * cash drawer report. Same paper and printer as receipts. Figures come from the server's view of the shift.
 */
export function composeShiftReport(
  shift: CashShift,
  identity: ReceiptIdentity | null,
  design: ReceiptDesign,
  { t, locale }: { t: Translate; locale: string },
): readonly ReceiptBlock[] {
  const blocks: ReceiptBlock[] = [];
  const pair = (label: string, value: string, size: ReceiptTextSize = "md", bold = false) =>
    blocks.push({ kind: "pair", label, value, size, bold });
  const rule = () => {
    if (blocks.length > 0 && blocks.at(-1)?.kind !== "rule") blocks.push({ kind: "rule" });
  };
  const signed = (minor: number) =>
    minor < 0 ? `\u2066-${receiptAmount(-minor)}\u2069` : receiptAmount(minor);
  const method = (key: string) => (METHOD_KEYS[key] ? t(METHOD_KEYS[key]!) : key);

  if (design.showLogo) blocks.push({ kind: "logo" });
  if (identity) blocks.push({ kind: "text", text: identity.businessName, size: "lg", bold: true });
  blocks.push({ kind: "text", text: t("shiftReport.title"), size: "lg", bold: true });
  rule();
  if (shift.shiftNumber) pair(t("shiftReport.number"), `#${shift.shiftNumber}`, "md", true);
  pair(t("shiftReport.till"), shift.registerName);
  pair(t("shiftReport.cashier"), shift.openedByName ?? "—");
  pair(t("shiftReport.opened"), formatDateTime(shift.openedAt, locale));
  if (shift.closedAt) pair(t("shiftReport.closed"), formatDateTime(shift.closedAt, locale));
  if (shift.status === "closed_without_count")
    blocks.push({ kind: "text", text: t("shiftReport.notCounted"), size: "md", bold: true });

  const summary = shift.summary;
  if (summary) {
    rule();
    blocks.push({ kind: "text", text: t("shiftReport.sales"), size: "md", bold: true });
    for (const row of summary.salesByMethod)
      pair(method(row.method), receiptAmount(row.amountMinor));
    pair(t("shiftReport.salesTotal"), receiptAmount(summary.salesTotalMinor), "md", true);
    if (summary.refundsTotalMinor > 0) {
      for (const row of summary.refundsByMethod)
        pair(t("shiftReport.refundBy", { method: method(row.method) }), signed(-row.amountMinor));
    }
    pair(t("shiftReport.net"), receiptAmount(summary.netSalesMinor), "md", true);
    rule();
    pair(t("shiftReport.orders"), String(summary.saleCount));
    if (summary.returnCount > 0) pair(t("shiftReport.returns"), String(summary.returnCount));
    pair(t("shiftReport.items"), String(summary.itemsSold));
    if (summary.discountsMinor > 0)
      pair(t("shiftReport.discounts"), receiptAmount(summary.discountsMinor));
  }

  rule();
  blocks.push({ kind: "text", text: t("shiftReport.cash"), size: "md", bold: true });
  pair(t("shiftReport.opening"), receiptAmount(shift.openingCashMinor));
  pair(t("shiftReport.cashSales"), receiptAmount(shift.cashSalesMinor));
  if (shift.cashCustomerPaymentsMinor > 0)
    pair(t("shiftReport.cashPayments"), receiptAmount(shift.cashCustomerPaymentsMinor));
  if (shift.cashRefundsMinor > 0)
    pair(t("shiftReport.cashRefunds"), signed(-shift.cashRefundsMinor));
  if (shift.cashInMinor > 0) pair(t("shiftReport.cashIn"), receiptAmount(shift.cashInMinor));
  if (shift.cashOutMinor > 0) pair(t("shiftReport.cashOut"), signed(-shift.cashOutMinor));
  pair(t("shiftReport.expected"), receiptAmount(shift.expectedCashMinor), "md", true);
  if (shift.countedCashMinor !== null) {
    pair(t("shiftReport.counted"), receiptAmount(shift.countedCashMinor), "md", true);
    const difference = shift.differenceMinor ?? 0;
    pair(
      difference === 0
        ? t("shiftReport.balanced")
        : difference > 0
          ? t("shiftReport.over")
          : t("shiftReport.short"),
      signed(difference),
      "md",
      true,
    );
  }
  if (shift.movements.length > 0) {
    rule();
    blocks.push({ kind: "text", text: t("shiftReport.moves"), size: "md", bold: true });
    for (const move of shift.movements)
      pair(
        `${move.kind === "in" ? t("shiftReport.in") : t("shiftReport.out")} · ${move.reason}`,
        move.kind === "in" ? receiptAmount(move.amountMinor) : signed(-move.amountMinor),
        "sm",
      );
  }
  rule();
  blocks.push({ kind: "text", text: t("shiftReport.signature"), size: "sm" });
  blocks.push({ kind: "text", text: t("receipt.poweredBy"), size: "sm" });
  return blocks;
}
