import type { OrderListResponse, TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import { useCallback, useEffect, useMemo, useState } from "react";

import { classifyCommerceError } from "../commerce/errors";
import { OrderReceiptModal } from "../customers/OrderReceiptModal";
import { formatDateTime } from "../format";
import { formatMoney } from "../money";
import type { ReceiptIdentity } from "../pos/receipt-identity";
import { useI18n } from "../shell/i18n";
import { SkeletonLines } from "../shell/Skeleton";
import { useModalA11y } from "../shell/useModalA11y";

/** The branch's past till sales, for anyone who sells: find one and print its receipt again. */
export function PastSales({
  client,
  branchId,
  identity,
  onClose,
}: {
  client: Pick<TenantCommerceClient, "listOrders" | "getOrder">;
  branchId: string;
  identity: ReceiptIdentity | null;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const [sales, setSales] = useState<OrderListResponse | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [receiptFor, setReceiptFor] = useState<string | null>(null);
  const dialogRef = useModalA11y<HTMLDivElement>(() => (receiptFor ? undefined : onClose()));

  const load = useCallback(
    async (cursor?: string) => {
      setBusy(true);
      setError(null);
      try {
        const next = await client.listOrders({
          channel: "pos",
          branchId,
          limit: 50,
          ...(cursor ? { cursor } : {}),
        });
        setSales((current) =>
          cursor && current ? { ...next, items: [...current.items, ...next.items] } : next,
        );
      } catch (caught) {
        setError(classifyCommerceError(caught).message);
      } finally {
        setBusy(false);
      }
    },
    [client, branchId],
  );
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading transition for an external read
    void load();
  }, [load]);

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const digits = needle.replace(/\D/gu, "");
    return (sales?.items ?? []).filter(
      (item) =>
        needle === "" ||
        item.orderNumber.toLowerCase().includes(needle) ||
        (item.customerName ?? "").toLowerCase().includes(needle) ||
        (digits.length >= 3 &&
          (item.customerPhone ?? "").replace(/\D/gu, "").includes(digits.replace(/^0/u, ""))),
    );
  }, [sales, query]);

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t("pastSales.title")}
    >
      <div className="modal-card past-sales" ref={dialogRef}>
        <div className="variant-dialog__head">
          <div>
            <h3>{t("pastSales.title")}</h3>
            <p className="muted">{t("pastSales.hint")}</p>
          </div>
          <button className="button button--quiet" onClick={onClose}>
            {t("cashier.closeVariants")}
          </button>
        </div>
        <input
          className="search-input"
          autoFocus
          aria-label={t("pastSales.search")}
          placeholder={t("pastSales.search")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {error ? (
          <div className="notice notice--error" role="alert">
            <span>{error}</span>
            <button className="button button--quiet" onClick={() => void load()}>
              {t("common.retry")}
            </button>
          </div>
        ) : null}
        {busy && !sales ? <SkeletonLines lines={5} label={t("orders.loadingOrders")} /> : null}
        {sales && matches.length === 0 ? (
          <p className="inline-state">{t("pastSales.none")}</p>
        ) : null}
        <ul className="past-sales__list">
          {matches.map((item) => (
            <li key={item.id} className="held-cart-row">
              <div>
                <strong>
                  {t("receipt.order", { number: item.orderNumber })} ·{" "}
                  {formatMoney(item.totalMinor, item.currency, locale)}
                </strong>
                <span>
                  {formatDateTime(item.placedAt, locale)}
                  {item.customerName ? ` · ${item.customerName}` : ""}
                </span>
              </div>
              <button className="button" onClick={() => setReceiptFor(item.id)}>
                {t("pastSales.receipt")}
              </button>
            </li>
          ))}
        </ul>
        {sales?.pageInfo.hasMore ? (
          <button
            className="button button--quiet"
            disabled={busy}
            onClick={() => void load(sales.pageInfo.nextCursor ?? undefined)}
          >
            {t("returns.loadMoreOrders")}
          </button>
        ) : null}
      </div>
      {receiptFor ? (
        <OrderReceiptModal
          client={client}
          orderId={receiptFor}
          identity={identity}
          onClose={() => setReceiptFor(null)}
        />
      ) : null}
    </div>
  );
}
