import type { OrderDetailResponse, TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import { useEffect, useRef, useState } from "react";

import { classifyCommerceError } from "../commerce/errors";
import { receiptDesignOf, type ReceiptIdentity } from "../pos/receipt-identity";
import type { ReceiptSale } from "../receipt/compose";
import { paperIn, usePrintReceipt } from "../receipt/print";
import { ReceiptPaper } from "../receipt/ReceiptPaper";
import { useI18n } from "../shell/i18n";
import { SkeletonLines } from "../shell/Skeleton";
import { useModalA11y } from "../shell/useModalA11y";

/** A past order as a receipt. POS orders carry their cashier and tenders (SDK 0.66). */
export function saleFromOrder(order: OrderDetailResponse, cancelledLabel: string): ReceiptSale {
  const { header, sale, commerce } = order;
  const payments =
    sale?.payments ??
    (commerce?.payment?.status === "captured"
      ? [
          {
            method: commerce.payment.method,
            amountMinor: commerce.payment.amountMinor,
            cashReceivedMinor: null,
            changeMinor: null,
          },
        ]
      : []);
  const paid = payments.reduce((sum, payment) => sum + payment.amountMinor, 0);
  return {
    orderNumber: header.orderNumber,
    placedAt: header.placedAt,
    cashierName: sale?.cashierName ?? null,
    customerName: commerce?.customer?.name ?? null,
    currency: header.currency,
    items: order.lines.map((line) => ({
      name: line.productName,
      detail: line.optionSummary ?? line.variantName ?? null,
      sku: line.sku,
      quantity: line.quantity,
      unitPriceMinor: line.unitPriceMinor,
      lineTotalMinor: line.lineTotalMinor,
    })),
    deliveryFeeMinor: commerce?.deliveryFeeMinor ?? 0,
    totalMinor: header.totalMinor,
    payments,
    balanceMinor: sale ? Math.max(0, header.totalMinor - paid) : 0,
    notice: header.status === "cancelled" ? cancelledLabel : null,
  };
}

// Shows a past order as its receipt and prints it again. Opened from the Orders desk and from a customer's
// purchase history.
export function OrderReceiptModal({
  client,
  orderId,
  identity,
  onClose,
}: {
  client: Pick<TenantCommerceClient, "getOrder">;
  orderId: string;
  identity: ReceiptIdentity | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const dialogRef = useModalA11y<HTMLDivElement>(onClose);
  const paperRef = useRef<HTMLDivElement>(null);
  const { printing, print } = usePrintReceipt();
  const [order, setOrder] = useState<OrderDetailResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    /* eslint-disable react-hooks/set-state-in-effect -- reset the loading transition for a new order */
    setOrder(null);
    setError(null);
    /* eslint-enable react-hooks/set-state-in-effect */
    void client
      .getOrder(orderId)
      .then((detail) => active && setOrder(detail))
      .catch((err) => active && setError(classifyCommerceError(err).message));
    return () => {
      active = false;
    };
  }, [client, orderId]);

  const design = receiptDesignOf(identity);
  const sale = order ? saleFromOrder(order, t("receipt.cancelled")) : null;

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" onClick={onClose}>
      <div
        className="modal-card receipt-modal"
        ref={dialogRef}
        onClick={(event) => event.stopPropagation()}
      >
        {error ? (
          <div className="notice notice--error" role="alert">
            {error}
          </div>
        ) : !sale ? (
          <SkeletonLines lines={6} label={t("customers.loadingReceipt")} />
        ) : (
          <div className="receipt-roll" ref={paperRef}>
            <ReceiptPaper sale={sale} identity={identity} design={design} />
          </div>
        )}
        <div className="staff-modal__actions">
          <button className="button button--quiet" onClick={onClose}>
            {t("vouchers.close")}
          </button>
          <button
            className="button"
            disabled={!sale || printing}
            onClick={() => {
              if (sale) void print({ sale, identity, design, paper: paperIn(paperRef) });
            }}
          >
            {t(printing ? "receipt.printing" : "customers.reprint")}
          </button>
        </div>
      </div>
    </div>
  );
}
