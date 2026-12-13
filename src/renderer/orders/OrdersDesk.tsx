import type {
  OrderDetailResponse,
  OrderListResponse,
  ReturnDetailResponse,
  TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { useCallback, useEffect, useRef, useState } from "react";

import { classifyCommerceError } from "../commerce/errors";
import { useExportSource } from "../export/ExportContext";
import { joinSubtitle, rangeSubtitle } from "../export/helpers";
import { OrderReceiptModal } from "../customers/OrderReceiptModal";
import { formatMoney } from "../money";
import { refundParts } from "../returns/refund-parts";
import type { ReceiptIdentity } from "../pos/receipt-identity";
import { awaitingConfirmation } from "../website/OnlineOrdersPanel";
import { formatDateTime } from "../format";
import { DateRangeFilter } from "../shell/DateRangeFilter";
import { useLiveRefresh } from "../shell/useLiveRefresh";
import { Select } from "../shell/Select";
import { useI18n, type TVars } from "../shell/i18n";
import { SkeletonLines } from "../shell/Skeleton";
import { ChannelPill } from "./ChannelPill";

type OrderListItem = OrderListResponse["items"][number];
type T = (key: string, vars?: TVars) => string;

interface CachedOrderDetail {
  readonly order: OrderDetailResponse;
  readonly returns: readonly ReturnDetailResponse[];
  readonly returnsRestricted: boolean;
}

// Offline-first order detail cache. Keyed by the globally-unique order id, so a previously-viewed
// order renders instantly (no loading skeleton) when re-opened — even after navigating to another
// section and back — while a fresh copy is fetched in the background (stale-while-revalidate). When
// the device is offline, re-opening a cached order still works and the silent refresh simply fails.
// Order ids are unique across the whole system, so there is no cross-tenant collision risk.
const orderDetailCache = new Map<string, CachedOrderDetail>();

// Payment-method labels for the methods the order API reports.
type ApiPaymentMethod = "cash" | "cash_on_delivery" | "electronic" | "card" | "instapay" | "wallet";
function paymentMethodLabel(method: ApiPaymentMethod, t: T): string {
  if (method === "cash") return t("pay.method.cash");
  if (method === "cash_on_delivery") return t("website.orders.method.cash_on_delivery");
  if (method === "electronic") return t("orders.method.electronic");
  if (method === "card" || method === "instapay" || method === "wallet")
    return t(`pay.method.${method}`);
  return t("orders.method.other");
}

function statusPill(status: "placed" | "cancelled", t: T) {
  return (
    <span className={`pill ${status === "cancelled" ? "pill--bad" : "pill--good"}`}>
      {t(`orders.status.${status}`)}
    </span>
  );
}

function fulfillmentPill(status: "unfulfilled" | "partially_fulfilled" | "fulfilled", t: T) {
  const cls =
    status === "fulfilled"
      ? "pill--good"
      : status === "partially_fulfilled"
        ? "pill--warn"
        : "pill";
  return <span className={`pill ${cls}`}>{t(`orders.fulfillment.${status}`)}</span>;
}

function refundPill(status: "pending" | "failed" | "succeeded", t: T) {
  const cls =
    status === "succeeded" ? "pill--good" : status === "failed" ? "pill--bad" : "pill--warn";
  return <span className={`pill ${cls}`}>{t(`orders.refund.${status}`)}</span>;
}

export function OrdersDesk({
  client,
  identity = null,
  initialOrderId = null,
  onBackToCustomer,
}: {
  client: TenantCommerceClient;
  /** Opens this order straight away, e.g. when arriving from a customer's purchase history. */
  initialOrderId?: string | null;
  /** Present only when the operator arrived from a customer. */
  onBackToCustomer?: () => void;
  /** The heading reprinted receipts carry; null until the POS context has loaded. */
  identity?: ReceiptIdentity | null;
}) {
  const [receiptFor, setReceiptFor] = useState<string | null>(null);
  const { t, locale } = useI18n();
  const [list, setList] = useState<OrderListResponse | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [orderView, setOrderView] = useState<"all" | "pos" | "online">("all");
  // Date-range filter mirrors the Reports desk's From/To. The orders list API has no date params,
  // so (like the order-number search above) this filters the already-loaded pages client-side on
  // each order's placedAt. It starts empty — no range — so every loaded order shows by default.
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [order, setOrder] = useState<OrderDetailResponse | null>(null);
  const [returns, setReturns] = useState<ReturnDetailResponse[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [returnsRestricted, setReturnsRestricted] = useState(false);

  const loadFirstPage = useCallback(async () => {
    setListLoading(true);
    setListError(null);
    try {
      setList(
        await client.listOrders({
          limit: 50,
          ...(orderView === "all" ? {} : { channel: orderView === "pos" ? "pos" : "online" }),
        }),
      );
    } catch (err) {
      setListError(classifyCommerceError(err).message);
    } finally {
      setListLoading(false);
    }
  }, [client, orderView]);

  // Initial load deliberately exposes the loading transition before the async result settles.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading transition for an external read
    void loadFirstPage();
  }, [loadFirstPage]);

  // New sales and orders join the top; older pages already loaded stay where they are.
  const pollRef = useRef(0);
  useLiveRefresh(() => {
    if (listLoading || !list) return;
    const poll = ++pollRef.current;
    void client
      .listOrders({
        limit: 50,
        ...(orderView === "all" ? {} : { channel: orderView === "pos" ? "pos" : "online" }),
      })
      .then((fresh) => {
        if (poll !== pollRef.current) return;
        setListError(null);
        setList((current) => {
          if (current !== list) return current; // Reloaded, filtered or paged meanwhile.
          const ids = new Set(fresh.items.map((item) => item.id));
          const older = current.items.filter((item) => !ids.has(item.id));
          return older.length === 0 ? fresh : { ...current, items: [...fresh.items, ...older] };
        });
      })
      .catch(() => undefined);
  });

  const loadMore = useCallback(async () => {
    if (!list?.pageInfo.hasMore) return;
    setListError(null);
    try {
      const next = await client.listOrders({
        limit: 50,
        ...(orderView === "all" ? {} : { channel: orderView === "pos" ? "pos" : "online" }),
        cursor: list.pageInfo.nextCursor ?? undefined,
      });
      setList({ ...next, items: [...list.items, ...next.items] });
    } catch (err) {
      setListError(classifyCommerceError(err).message);
    }
  }, [client, list, orderView]);

  // Tracks the most recently requested order so a slow response for a previously-clicked order can
  // never overwrite the detail the operator is actually looking at.
  const requestRef = useRef<string | null>(null);

  const openOrder = useCallback(
    async (id: string) => {
      requestRef.current = id;
      setSelectedId(id);
      setDetailError(null);

      const cached = orderDetailCache.get(id);
      if (cached) {
        // Offline-first: paint the cached order immediately, no skeleton, then revalidate silently.
        setOrder(cached.order);
        setReturns([...cached.returns]);
        setReturnsRestricted(cached.returnsRestricted);
        setDetailLoading(false);
      } else {
        setOrder(null);
        setReturns([]);
        setReturnsRestricted(false);
        setDetailLoading(true);
      }

      try {
        // The order detail is the required read. The full per-return breakdown needs the separate
        // `returns.read` permission, so it is fetched independently and degrades to the embedded
        // returns summary (or a notice) when the operator is not authorized for return history.
        const detail = await client.getOrder(id);
        let nextReturns: readonly ReturnDetailResponse[] = [];
        let restricted = false;
        try {
          const returnList = await client.listReturns(id);
          nextReturns = returnList.items;
        } catch (returnErr) {
          if (classifyCommerceError(returnErr).kind === "forbidden") {
            restricted = true;
          } else {
            throw returnErr;
          }
        }
        orderDetailCache.set(id, {
          order: detail,
          returns: nextReturns,
          returnsRestricted: restricted,
        });
        // Ignore a stale response for an order the operator has since navigated away from.
        if (requestRef.current !== id) return;
        setOrder(detail);
        setReturns([...nextReturns]);
        setReturnsRestricted(restricted);
      } catch (err) {
        if (requestRef.current !== id) return;
        // A failed background refresh over a cached order is silent — the operator keeps the last
        // known detail (offline-first). Only a cold open with no cache surfaces the error.
        if (!cached) setDetailError(classifyCommerceError(err).message);
      } finally {
        if (requestRef.current === id) setDetailLoading(false);
      }
    },
    [client],
  );

  // Once per requested order, so a later client change never pulls the operator back to it.
  const openedInitialRef = useRef<string | null>(null);
  useEffect(() => {
    if (!initialOrderId || openedInitialRef.current === initialOrderId) return;
    openedInitialRef.current = initialOrderId;
    void openOrder(initialOrderId);
  }, [initialOrderId, openOrder]);

  const normalizedQuery = query.trim().toLowerCase();
  // End date is inclusive of the whole day, so compare against its final millisecond.
  const fromTime = startDate ? new Date(startDate).getTime() : null;
  const toTime = endDate ? new Date(`${endDate}T23:59:59.999`).getTime() : null;
  const visibleItems: readonly OrderListItem[] =
    list === null
      ? []
      : list.items.filter((item) => {
          if (normalizedQuery && !item.orderNumber.toLowerCase().includes(normalizedQuery))
            return false;
          if (fromTime !== null || toTime !== null) {
            const placed = new Date(item.placedAt).getTime();
            if (fromTime !== null && placed < fromTime) return false;
            if (toTime !== null && placed > toTime) return false;
          }
          return true;
        });
  const hasDateFilter = fromTime !== null || toTime !== null;

  // Export (PDF / Excel): the orders in view, and the open order's items when one is selected.
  useExportSource(() => {
    const currency = visibleItems[0]?.currency ?? order?.header.currency ?? "EGP";
    const money = (minor: number, cur = currency) => formatMoney(minor, cur, locale);
    const viewLabel = t(`orders.view.${orderView}`);
    const totalMinor = visibleItems
      .filter((item) => item.status !== "cancelled")
      .reduce((sum, item) => sum + item.totalMinor, 0);
    const channelLabel = (channel: string) =>
      channel === "online" || channel === "pos" ? t(`orders.view.${channel}`) : channel;
    return {
      title: t("nav.orders"),
      subtitle: joinSubtitle(
        viewLabel,
        rangeSubtitle(startDate, endDate, t),
        normalizedQuery ? query.trim() : null,
        list?.pageInfo.hasMore ? t("export.loadedOnly", { count: list.items.length }) : null,
      ),
      filename: t("nav.orders"),
      sections: [
        {
          title: t("orders.allOrders"),
          head: [
            t("orders.order"),
            t("export.col.date"),
            t("export.col.channel"),
            t("export.col.status"),
            t("export.col.amount"),
          ],
          alignEnd: [4],
          body: visibleItems.map((item) => [
            item.orderNumber,
            formatDateTime(item.placedAt, locale),
            channelLabel(item.channel),
            t(`orders.status.${item.status}`),
            money(item.totalMinor, item.currency),
          ]),
          foot: [t("export.total"), String(visibleItems.length), "", "", money(totalMinor)],
        },
        ...(order && selectedId === order.header.id
          ? [
              {
                title: `${t("orders.order")} ${order.header.orderNumber}`,
                head: [
                  t("orders.product"),
                  t("orders.qty"),
                  t("orders.unit"),
                  t("orders.lineTotal"),
                ],
                alignEnd: [1, 2, 3],
                body: order.lines.map((line) => [
                  [line.productName, line.optionSummary ?? line.variantName, line.sku]
                    .filter(Boolean)
                    .join(" · "),
                  line.quantity,
                  money(line.unitPriceMinor, order.header.currency),
                  money(line.lineTotalMinor, order.header.currency),
                ]),
                foot: [
                  t("cashier.total"),
                  order.lines.reduce((sum, line) => sum + line.quantity, 0),
                  "",
                  money(order.header.totalMinor, order.header.currency),
                ],
              },
            ]
          : []),
      ],
    };
  });

  return (
    <main className="orders-shell">
      <header className="staff-topbar">
        <div>
          <p className="eyebrow">{t("orders.sales")}</p>
          <h1>{t("nav.orders")}</h1>
        </div>
        <div className="staff-filters">
          <label>
            {t("orders.searchLabel")}
            <input
              className="search-input"
              value={query}
              placeholder={t("orders.searchPlaceholder")}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <DateRangeFilter
            from={startDate}
            to={endDate}
            onFromChange={setStartDate}
            onToChange={setEndDate}
          />
          <label>
            {t("orders.view")}
            <Select<typeof orderView>
              ariaLabel={t("orders.view")}
              value={orderView}
              onChange={(next) => {
                setOrderView(next);
                setSelectedId(null);
                setList(null);
              }}
              options={[
                { value: "all", label: t("orders.view.all") },
                { value: "pos", label: t("orders.view.pos") },
                { value: "online", label: t("orders.view.online") },
              ]}
            />
          </label>
          {hasDateFilter ? (
            <button
              className="button button--quiet"
              onClick={() => {
                setStartDate("");
                setEndDate("");
              }}
            >
              {t("orders.clearDates")}
            </button>
          ) : null}
          <button className="button button--quiet" onClick={() => void loadFirstPage()}>
            {t("orders.refresh")}
          </button>
        </div>
      </header>

      {listError ? (
        <div className="notice notice--error" role="alert">
          <span>{listError}</span>
          <button className="button button--quiet" onClick={() => void loadFirstPage()}>
            {t("common.retry")}
          </button>
        </div>
      ) : null}

      <div className="orders-layout">
        <section className="orders-list staff-card">
          <div className="staff-card__head">
            <h2>{t("orders.allOrders")}</h2>
            <span>{list ? t("orders.loaded", { count: list.items.length }) : ""}</span>
          </div>
          <div className="orders-list__body">
            {listLoading ? <SkeletonLines lines={6} label={t("orders.loadingOrders")} /> : null}
            {!listLoading && visibleItems.length === 0 ? (
              <p className="staff-empty">
                {normalizedQuery !== ""
                  ? t("orders.noMatch", { query })
                  : hasDateFilter
                    ? t("orders.noneInRange")
                    : t("orders.none")}
              </p>
            ) : null}
            {visibleItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`orders-row${item.id === selectedId ? " orders-row--active" : ""}`}
                onClick={() => void openOrder(item.id)}
              >
                <span className="orders-row__top">
                  <strong>{t("receipt.order", { number: item.orderNumber })}</strong>
                  <strong>{formatMoney(item.totalMinor, item.currency, locale)}</strong>
                </span>
                <span className="orders-row__meta">
                  <ChannelPill channel={item.channel} />
                  {awaitingConfirmation(item, item.fulfillmentStatus ?? null) ? (
                    <span className="pill pill--warn">{t("website.orders.state.toConfirm")}</span>
                  ) : (
                    statusPill(item.status, t)
                  )}
                  <span className="muted">{formatDateTime(item.placedAt, locale)}</span>
                </span>
              </button>
            ))}
            {list?.pageInfo.hasMore ? (
              <button className="button button--quiet orders-more" onClick={() => void loadMore()}>
                {t("orders.loadMore")}
              </button>
            ) : null}
          </div>
        </section>

        <section className="orders-detail">
          {onBackToCustomer ? (
            <button
              type="button"
              className="button button--quiet orders-detail__back"
              onClick={onBackToCustomer}
            >
              {t("orders.backToCustomer")}
            </button>
          ) : null}
          {!selectedId ? (
            <div className="staff-card">
              <p className="staff-empty">{t("orders.selectPrompt")}</p>
            </div>
          ) : detailLoading ? (
            <div className="staff-card">
              <SkeletonLines lines={5} label={t("orders.loadingOrder")} />
            </div>
          ) : detailError ? (
            <div className="notice notice--error" role="alert">
              <span>{detailError}</span>
              <button
                className="button button--quiet"
                onClick={() => selectedId && void openOrder(selectedId)}
              >
                {t("common.retry")}
              </button>
            </div>
          ) : order ? (
            <OrderDetail
              order={order}
              returns={returns}
              returnsRestricted={returnsRestricted}
              onReceipt={() => setReceiptFor(order.header.id)}
            />
          ) : null}
        </section>
      </div>
      {receiptFor ? (
        <OrderReceiptModal
          client={client}
          orderId={receiptFor}
          identity={identity}
          onClose={() => setReceiptFor(null)}
        />
      ) : null}
    </main>
  );
}

function OrderDetail({
  order,
  returns,
  returnsRestricted,
  onReceipt,
}: {
  order: OrderDetailResponse;
  returns: readonly ReturnDetailResponse[];
  returnsRestricted: boolean;
  onReceipt: () => void;
}) {
  const { t, locale } = useI18n();
  const currency = order.header.currency;
  const money = (minor: number) => formatMoney(minor, currency, locale);
  const grossSubtotalMinor = order.lines.reduce((sum, line) => sum + line.lineTotalMinor, 0);
  const commerce = order.commerce;
  const deliveryFeeMinor = commerce?.deliveryFeeMinor ?? 0;
  const discountMinor = grossSubtotalMinor + deliveryFeeMinor - order.header.totalMinor;
  const fulfilledByLine = new Map(
    order.fulfillmentProgress.lines.map((line) => [line.lineNumber, line]),
  );
  const returnedByLine = new Map(
    (order.returns?.lines ?? []).map((line) => [line.lineNumber, line.returnedQuantity]),
  );

  return (
    <article className="order-detail">
      <header className="order-detail__head">
        <div>
          <p className="eyebrow">{t("orders.order")}</p>
          <h2>{order.header.orderNumber}</h2>
          <p className="muted">{formatDateTime(order.header.placedAt, locale)}</p>
        </div>
        <div className="order-detail__badges">
          <ChannelPill channel={order.header.channel} />
          {statusPill(order.header.status, t)}
          {awaitingConfirmation(order.header, order.fulfillmentProgress.status) ? (
            <span className="pill pill--warn">{t("website.orders.state.toConfirm")}</span>
          ) : (
            fulfillmentPill(order.fulfillmentProgress.status, t)
          )}
          <button type="button" className="button button--quiet" onClick={onReceipt}>
            {t("customers.reprint")}
          </button>
        </div>
      </header>

      {order.cancellation ? (
        <div className="notice notice--warning" role="status">
          <strong>{t("orders.cancelled")}</strong>
          <span>
            {formatDateTime(order.cancellation.cancelledAt, locale)}
            {order.cancellation.reason ? ` · ${order.cancellation.reason}` : ""}
          </span>
        </div>
      ) : null}

      <div className="order-detail__grid">
        <section className="order-card">
          <h3>{t("orders.customer")}</h3>
          {commerce?.customer ? (
            <dl className="order-kv">
              <div>
                <dt>{t("orders.name")}</dt>
                <dd>{commerce.customer.name}</dd>
              </div>
              {commerce.customer.email ? (
                <div>
                  <dt>{t("orders.email")}</dt>
                  <dd>{commerce.customer.email}</dd>
                </div>
              ) : null}
              <div>
                <dt>{t("orders.phone")}</dt>
                <dd>{commerce.customer.phone}</dd>
              </div>
            </dl>
          ) : (
            <p className="muted">{t("orders.walkIn")}</p>
          )}
        </section>

        <section className="order-card">
          <h3>{t("orders.payment")}</h3>
          {commerce?.payment ? (
            <dl className="order-kv">
              <div>
                <dt>{t("orders.method")}</dt>
                <dd>{paymentMethodLabel(commerce.payment.method, t)}</dd>
              </div>
              <div>
                <dt>{t("orders.statusLabel")}</dt>
                <dd>
                  <span className="pill">
                    {t(`website.orders.payment.${commerce.payment.status}`)}
                  </span>
                </dd>
              </div>
              {commerce.payment.provider ? (
                <div>
                  <dt>{t("orders.provider")}</dt>
                  <dd>{commerce.payment.provider}</dd>
                </div>
              ) : null}
              <div>
                <dt>{t("orders.amount")}</dt>
                <dd>
                  {formatMoney(commerce.payment.amountMinor, commerce.payment.currency, locale)}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="muted">{t("orders.noPayment")}</p>
          )}
        </section>
      </div>

      <section className="order-card">
        <h3>{t("orders.items")}</h3>
        <div className="staff-table-wrap">
          <table className="staff-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{t("orders.product")}</th>
                <th className="end">{t("orders.qty")}</th>
                <th className="end">{t("orders.fulfilled")}</th>
                <th className="end">{t("orders.returned")}</th>
                <th className="end">{t("orders.unit")}</th>
                <th className="end">{t("orders.lineTotal")}</th>
              </tr>
            </thead>
            <tbody>
              {order.lines.map((line) => {
                const returned = returnedByLine.get(line.lineNumber) ?? 0;
                return (
                  <tr key={line.lineNumber}>
                    <td className="muted">{line.lineNumber}</td>
                    <td>
                      <strong>{line.productName}</strong>
                      <small>
                        {line.optionSummary || line.variantName
                          ? `${line.optionSummary ?? line.variantName} · `
                          : ""}
                        {t("cashier.sku", { sku: line.sku })}
                      </small>
                    </td>
                    <td className="end">{line.quantity}</td>
                    <td className="end muted">
                      {fulfilledByLine.get(line.lineNumber)?.fulfilledQuantity ?? 0}
                    </td>
                    <td className={`end ${returned > 0 ? "bad" : "muted"}`}>{returned || "—"}</td>
                    <td className="end">{money(line.unitPriceMinor)}</td>
                    <td className="end">{money(line.lineTotalMinor)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="order-totals">
          <div>
            <span>{t("pos.grossSubtotal")}</span>
            <strong>{money(grossSubtotalMinor)}</strong>
          </div>
          {discountMinor > 0 ? (
            <div className="order-totals__discount">
              <span>{t("orders.discount")}</span>
              <strong>−{money(discountMinor)}</strong>
            </div>
          ) : null}
          {deliveryFeeMinor > 0 ? (
            <div>
              <span>{t("receipt.deliveryLabel")}</span>
              <strong>{money(deliveryFeeMinor)}</strong>
            </div>
          ) : null}
          <div className="order-totals__due">
            <span>{t("cashier.total")}</span>
            <strong>{money(order.header.totalMinor)}</strong>
          </div>
        </div>
      </section>

      <section className="order-card">
        <h3>
          {t("orders.returnsHeading")}
          {order.returns &&
          (order.returns.pendingRefundMinor > 0 || order.returns.refundedMinor > 0) ? (
            <span className="order-returns__summary">
              {order.returns.refundedMinor > 0
                ? ` ${t("orders.refunded", { amount: money(order.returns.refundedMinor) })}`
                : ""}
              {order.returns.pendingRefundMinor > 0
                ? `${order.returns.refundedMinor > 0 ? " ·" : ""} ${t("orders.pending", {
                    amount: money(order.returns.pendingRefundMinor),
                  })}`
                : ""}
            </span>
          ) : null}
        </h3>
        {returnsRestricted ? (
          <p className="muted">{t("orders.returnsRestricted")}</p>
        ) : returns.length === 0 ? (
          <p className="muted">{t("orders.noReturns")}</p>
        ) : (
          <div className="order-returns">
            {returns.map((ret) => (
              <article className="order-return" key={ret.id}>
                <div className="order-return__head">
                  <strong>{formatDateTime(ret.createdAt, locale)}</strong>
                  <span>
                    {refundPill(ret.refund.status, t)}
                    <span className="order-return__amount">
                      {formatMoney(ret.refund.amountMinor, ret.refund.currency, locale)}
                    </span>
                  </span>
                </div>
                <p className="muted">
                  {t("orders.refundLine", {
                    method: refundParts(ret)
                      .map((part, _index, parts) =>
                        parts.length === 1
                          ? paymentMethodLabel(part.method, t)
                          : `${paymentMethodLabel(part.method, t)} ${formatMoney(part.amountMinor, ret.refund.currency, locale)}`,
                      )
                      .join(" + "),
                  })}{" "}
                  · {ret.source}
                  {ret.refund.settlementReference
                    ? ` · ${t("orders.ref", { ref: ret.refund.settlementReference })}`
                    : ""}
                  {ret.refund.settledAt
                    ? ` · ${t("orders.settled", {
                        when: formatDateTime(ret.refund.settledAt, locale),
                      })}`
                    : ""}
                </p>
                <ul className="order-return__lines">
                  {ret.lines.map((line) => (
                    <li key={line.orderLineId}>
                      {t("orders.returnLine", {
                        line: line.lineNumber,
                        qty: line.quantity,
                        disposition:
                          line.disposition === "restock"
                            ? t("orders.restock")
                            : t("orders.nonRestock"),
                        reason: line.reason,
                        amount: formatMoney(line.amountMinor, ret.currency, locale),
                      })}
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        )}
      </section>
    </article>
  );
}
