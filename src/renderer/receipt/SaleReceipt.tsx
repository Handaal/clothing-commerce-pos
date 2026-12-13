import type { CreatePosSaleResponse } from "@shifted/clothing-commerce-sdk";
import { useRef } from "react";

import { formatMoney } from "../money";
import { receiptDesignOf, type ReceiptIdentity } from "../pos/receipt-identity";
import { useI18n } from "../shell/i18n";
import type { ReceiptSale } from "./compose";
import { paperIn, useAutoPrint, usePrintReceipt } from "./print";
import { ReceiptPaper } from "./ReceiptPaper";

/**
 * The finished sale as receipt facts. Every figure comes from the sale the server accepted; what was not
 * paid at the till (installments) is the customer's balance.
 */
export function saleFromResponse(
  receipt: CreatePosSaleResponse,
  people: { cashierName: string | null; customerName: string | null },
): ReceiptSale {
  const { order, payments } = receipt;
  const paid = payments.reduce((sum, payment) => sum + payment.amountMinor, 0);
  return {
    orderNumber: order.orderNumber,
    placedAt: order.placedAt,
    ...people,
    currency: order.currency,
    items: order.lines.map((line) => ({
      name: line.productName,
      detail: line.optionSummary ?? line.variantName,
      sku: line.sku,
      quantity: line.quantity,
      unitPriceMinor: line.unitPriceMinor,
      lineTotalMinor: line.lineTotalMinor,
    })),
    totalMinor: order.totalMinor,
    payments: payments.map((payment) => ({
      method: payment.method,
      amountMinor: payment.amountMinor,
      cashReceivedMinor: payment.method === "cash" ? payment.cashReceivedMinor : null,
      changeMinor: payment.method === "cash" ? payment.changeMinor : null,
    })),
    balanceMinor: Math.max(0, order.totalMinor - paid),
  };
}

/** After a connected sale: done, the change to hand back, the receipt itself, print or start over. */
export function SaleReceipt({
  receipt,
  identity,
  cashierName,
  customerName,
  onNewSale,
}: {
  receipt: CreatePosSaleResponse;
  identity: ReceiptIdentity | null;
  cashierName: string | null;
  customerName: string | null;
  onNewSale: () => void;
}) {
  const { t, locale } = useI18n();
  const paperRef = useRef<HTMLDivElement>(null);
  const { printing, print } = usePrintReceipt();
  const design = receiptDesignOf(identity);
  const sale = saleFromResponse(receipt, { cashierName, customerName });
  const send = (auto: boolean) =>
    void print({ sale, identity, design, paper: paperIn(paperRef), auto });
  useAutoPrint(receipt.order.id, design.printOnSale, () => send(true));

  const change = sale.payments.reduce((sum, payment) => sum + (payment.changeMinor ?? 0), 0);

  return (
    <main className="receipt-shell">
      <section className="receipt-card receipt-card--sale">
        <div className="receipt-done">
          <div className="success-mark" aria-hidden="true">
            ✓
          </div>
          <div>
            <p className="eyebrow">{t("receipt.saleCompleted")}</p>
            <h1>{t("receipt.order", { number: receipt.order.orderNumber })}</h1>
          </div>
        </div>
        {change > 0 ? (
          <p className="receipt-change" role="status" data-testid="change-due">
            <span>{t("receipt.changeDue")}</span>
            <strong>{formatMoney(change, sale.currency, locale)}</strong>
          </p>
        ) : null}
        <div className="receipt-roll" ref={paperRef}>
          <ReceiptPaper sale={sale} identity={identity} design={design} />
        </div>
        <div className="receipt-actions">
          <button className="button button--quiet" disabled={printing} onClick={() => send(false)}>
            {t(printing ? "receipt.printing" : "receipt.print")}
          </button>
          <button className="button button--complete" onClick={onNewSale}>
            {t("receipt.newSale")}
          </button>
        </div>
      </section>
    </main>
  );
}
