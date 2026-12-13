import type {
  OrderDetailResponse,
  OrderSummary,
  TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import {
  orderConfirmationMessage,
  orderDeliveredMessage,
  orderShippedMessage,
  whatsAppLink,
} from "@shifted/clothing-commerce-sdk";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { formatDateTime } from "../format";
import { formatMoney } from "../money";
import { useI18n } from "../shell/i18n";
import { useLiveRefresh } from "../shell/useLiveRefresh";
import { useModalA11y } from "../shell/useModalA11y";
import { SkeletonLines } from "../shell/Skeleton";
import { useToast } from "../shell/Toast";
import { MAX_PAGES } from "./access";
import { ConfirmDialog } from "./ConfirmDialog";
import { describeWebsiteError } from "./errors";
import { PanelHead } from "./PanelHead";
import { announceOnlineOrdersChanged } from "./online-orders-events";
import { PackingSlip, ShipmentPanel } from "./ShipmentPanel";

export type OnlineOrdersClient = Pick<
  TenantCommerceClient,
  | "listOrders"
  | "getOrder"
  | "confirmOrder"
  | "fulfillOrder"
  | "cancelOrder"
  | "collectOrderPayment"
  | "refuseDelivery"
  | "setOrderShipment"
>;

export type OnlineOrderView =
  "toConfirm" | "toFulfil" | "toCollect" | "fulfilled" | "cancelled" | "all";
type FulfillmentStatus = OrderDetailResponse["fulfillmentProgress"]["status"];
type PaymentStatus = NonNullable<OrderSummary["paymentStatus"]>;

/** A payment still waiting for the courier's cash (or an authorization still to settle). */
export function awaitingPayment(payment: PaymentStatus | null | undefined): boolean {
  return payment === "pending" || payment === "authorized";
}
/**
 * A new website order still has to be confirmed with the customer before anything is packed (SDK 0.66).
 * `undefined` means an older server without confirmation: treat the order as confirmed.
 */
export function awaitingConfirmation(
  order: Pick<OrderSummary, "status" | "confirmedAt">,
  fulfillment: FulfillmentStatus | null,
): boolean {
  return (
    order.status === "placed" &&
    order.confirmedAt === null &&
    (fulfillment === null || fulfillment === "unfulfilled")
  );
}
type DetailState = OrderDetailResponse | "error";

/** Every online order (newest first), following the cursor to completion (fails closed at the bound). */
export async function loadOnlineOrders(
  client: Pick<TenantCommerceClient, "listOrders">,
  maxPages = MAX_PAGES,
): Promise<OrderSummary[]> {
  const items: OrderSummary[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const response = await client.listOrders({
      channel: "online",
      limit: 100,
      ...(cursor ? { cursor } : {}),
    });
    items.push(...response.items);
    if (!response.pageInfo.hasMore || response.pageInfo.nextCursor === null) return items;
    cursor = response.pageInfo.nextCursor;
  }
  throw new Error("The order list is larger than this screen can load.");
}

/**
 * Which queue an order belongs in. `null` fulfillment = detail not loaded yet (treated as pending).
 * A fully shipped order whose payment is still uncollected (cash on delivery) is out for delivery until
 * staff record the cash; an unknown payment status (older server) counts as complete.
 */
export function orderView(
  order: Pick<OrderSummary, "status" | "confirmedAt">,
  fulfillment: FulfillmentStatus | null,
  payment: PaymentStatus | null = null,
): Exclude<OnlineOrderView, "all"> {
  if (order.status === "cancelled") return "cancelled";
  if (awaitingConfirmation(order, fulfillment)) return "toConfirm";
  if (fulfillment !== "fulfilled") return "toFulfil";
  return awaitingPayment(payment) ? "toCollect" : "fulfilled";
}

/** Lines still to ship: ordered minus already fulfilled, per line number (only lines with a remainder). */
export function remainingByLine(detail: OrderDetailResponse): Map<number, number> {
  const fulfilled = new Map(
    detail.fulfillmentProgress.lines.map((line) => [line.lineNumber, line.fulfilledQuantity]),
  );
  const remaining = new Map<number, number>();
  for (const line of detail.lines) {
    const left = line.quantity - (fulfilled.get(line.lineNumber) ?? 0);
    if (left > 0) remaining.set(line.lineNumber, left);
  }
  return remaining;
}

const DETAIL_CONCURRENCY = 4;

// Online orders: the fulfilment queue for Storefront orders. Lists every online order the operator can
// read, loads each open order's detail (customer, delivery address, payment, fulfilment progress) and lets
// staff ship items (orders.fulfill + inventory.issue — stock is taken from the location the order's
// reservation holds) or cancel an unshipped order (orders.cancel — releases the held stock). Admin Mobile
// shows the same order data read-only; the API authorizes every action independently.
export function OnlineOrdersPanel({
  client,
  canConfirm = false,
  canFulfill,
  canCancel,
  canCollect = false,
  storeName = "",
}: {
  client: OnlineOrdersClient;
  /** May record that the customer confirmed the order (orders.fulfill; SDK 0.66). */
  canConfirm?: boolean;
  canFulfill: boolean;
  canCancel: boolean;
  /** May mark a shipped cash-on-delivery order delivered + collected (SDK 0.54). */
  canCollect?: boolean;
  /** Shown in the WhatsApp order confirmation ("Thanks for shopping with …"). */
  storeName?: string;
}) {
  const { t, locale } = useI18n();
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  const [details, setDetails] = useState<ReadonlyMap<string, DetailState>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [chosenView, setView] = useState<OnlineOrderView | null>(null);
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const generation = useRef(0);

  const load = useCallback(
    async (base: readonly OrderSummary[] | null = null) => {
      // With `base` (what is on screen) this is a quiet reread: nothing blanks, and an order staff changed
      // meanwhile wins over the older answer.
      const quiet = base !== null;
      const run = ++generation.current;
      if (!quiet) {
        setError(null);
        setOrders(null);
        setDetails(new Map());
      }
      let list: OrderSummary[];
      try {
        list = await loadOnlineOrders(client);
      } catch (err) {
        if (run === generation.current && !quiet) setError(describeWebsiteError(err, t));
        return;
      }
      if (run !== generation.current) return;
      setOrders((current) => (quiet && current !== base ? current : list));
      // The list carries fulfilment status and contact (SDK 0.51), so only orders still to ship need their
      // detail up front (lines to pick, address). Shipped and cancelled orders load on demand when opened.
      // An older server without `fulfillmentStatus` falls back to reading every open order.
      const queue = list
        .filter((order) => order.status === "placed" && order.fulfillmentStatus !== "fulfilled")
        .map((order) => order.id);
      const worker = async () => {
        for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
          let result: DetailState;
          try {
            result = await client.getOrder(id);
          } catch {
            result = "error";
          }
          if (run !== generation.current) return;
          if (quiet && result === "error") continue;
          const settled = result;
          const key = id;
          setDetails((current) => new Map(current).set(key, settled));
        }
      };
      await Promise.all(Array.from({ length: DETAIL_CONCURRENCY }, worker));
    },
    [client, t],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading transition for an external read
    void load();
    return () => {
      // Invalidate the in-flight load (a counter, not a DOM node): late results are dropped on unmount.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      generation.current++;
    };
  }, [load]);
  useLiveRefresh(() => {
    if (orders) void load(orders);
  });

  const fulfillmentOf = useCallback(
    (id: string): FulfillmentStatus | null => {
      const detail = details.get(id);
      if (detail && detail !== "error") return detail.fulfillmentProgress.status;
      return orders?.find((order) => order.id === id)?.fulfillmentStatus ?? null;
    },
    [details, orders],
  );

  const paymentOf = useCallback(
    (id: string): PaymentStatus | null => {
      const detail = details.get(id);
      if (detail && detail !== "error" && detail.commerce?.payment) {
        return detail.commerce.payment.status;
      }
      return orders?.find((order) => order.id === id)?.paymentStatus ?? null;
    },
    [details, orders],
  );

  const counts = useMemo(() => {
    const result: Record<OnlineOrderView, number> = {
      toConfirm: 0,
      toFulfil: 0,
      toCollect: 0,
      fulfilled: 0,
      cancelled: 0,
      all: orders?.length ?? 0,
    };
    for (const order of orders ?? []) {
      result[orderView(order, fulfillmentOf(order.id), paymentOf(order.id))] += 1;
    }
    return result;
  }, [orders, fulfillmentOf, paymentOf]);

  // Until staff pick a tab, show the first queue with work in it: confirm first, then ship.
  const view: OnlineOrderView = chosenView ?? (counts.toConfirm > 0 ? "toConfirm" : "toFulfil");

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const rows = (orders ?? []).filter((order) => {
      if (
        view !== "all" &&
        orderView(order, fulfillmentOf(order.id), paymentOf(order.id)) !== view
      ) {
        return false;
      }
      if (!needle) return true;
      const detail = details.get(order.id);
      const commerce = detail && detail !== "error" ? detail.commerce : undefined;
      return [
        order.orderNumber,
        order.customerName,
        order.customerPhone,
        order.deliveryCity,
        commerce?.customer?.name,
        commerce?.customer?.phone,
        commerce?.delivery?.phone,
        commerce?.delivery?.city,
      ].some((value) => value?.toLowerCase().includes(needle));
    });
    // The work queues are first-in first-out; the other views read newest first (the API order).
    return view === "toConfirm" || view === "toFulfil" || view === "toCollect"
      ? [...rows].reverse()
      : rows;
  }, [orders, details, view, query, fulfillmentOf, paymentOf]);

  const onChanged = (detail: OrderDetailResponse) => {
    setDetails((current) => new Map(current).set(detail.header.id, detail));
    setOrders(
      (current) =>
        current?.map((order) =>
          order.id === detail.header.id
            ? {
                ...order,
                status: detail.header.status,
                confirmedAt: detail.header.confirmedAt,
                fulfillmentStatus: detail.fulfillmentProgress.status,
                ...(detail.commerce?.payment
                  ? { paymentStatus: detail.commerce.payment.status }
                  : {}),
              }
            : order,
        ) ?? null,
    );
  };

  const views: OnlineOrderView[] = [
    "toConfirm",
    "toFulfil",
    "toCollect",
    "fulfilled",
    "cancelled",
    "all",
  ];

  return (
    <>
      <section className="staff-card">
        <PanelHead title={t("website.tab.orders")} intro={t("website.orders.intro")}>
          <button className="button button--quiet" onClick={() => void load()}>
            {t("website.orders.refresh")}
          </button>
        </PanelHead>
        {!canConfirm && !canFulfill && !canCancel && !canCollect ? (
          <p className="notice website-inline-notice" role="status">
            {t("website.orders.readOnly")}
          </p>
        ) : null}
        <div className="website-toolbar">
          <nav className="report-tabs website-views" aria-label={t("website.orders.views")}>
            {views.map((item) => (
              <button
                key={item}
                className={`report-tab${view === item ? " report-tab--active" : ""}`}
                aria-pressed={view === item}
                data-testid={`website-orders-view-${item}`}
                onClick={() => setView(item)}
              >
                {t(`website.orders.view.${item}`)}
                {orders ? <span className="website-count">{counts[item]}</span> : null}
              </button>
            ))}
          </nav>
          <input
            className="search-input website-search"
            type="search"
            aria-label={t("website.orders.search")}
            placeholder={t("website.orders.search")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>

        {error ? (
          <div className="notice notice--error" role="alert">
            <span>{error}</span>
            <button className="button button--quiet" onClick={() => void load()}>
              {t("common.retry")}
            </button>
          </div>
        ) : orders === null ? (
          <SkeletonLines lines={4} label={t("website.orders.loading")} />
        ) : visible.length === 0 ? (
          <p className="staff-empty">
            {query.trim() ? t("website.orders.noMatch") : t(`website.orders.empty.${view}`)}
          </p>
        ) : (
          <div className="staff-table-wrap">
            <table className="staff-table">
              <thead>
                <tr>
                  <th>{t("website.orders.order")}</th>
                  <th>{t("website.orders.placed")}</th>
                  <th>{t("website.orders.customer")}</th>
                  <th>{t("website.orders.city")}</th>
                  <th className="end">{t("website.orders.total")}</th>
                  <th>{t("website.orders.status")}</th>
                  <th className="end">{t("website.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((order) => {
                  const detail = details.get(order.id);
                  const loaded = detail && detail !== "error" ? detail : null;
                  const customerName = loaded?.commerce?.customer?.name ?? order.customerName;
                  const customerPhone = loaded?.commerce?.customer?.phone ?? order.customerPhone;
                  const city = loaded?.commerce?.delivery?.city ?? order.deliveryCity;
                  return (
                    <tr
                      key={order.id}
                      className="website-row--open"
                      data-testid={`website-order-${order.id}`}
                      onClick={() => setOpenId(order.id)}
                    >
                      <td>
                        <strong>{order.orderNumber}</strong>
                      </td>
                      <td className="muted">{formatDateTime(order.placedAt, locale)}</td>
                      <td>
                        {customerName ? (
                          <>
                            <span className="website-cell-primary">{customerName}</span>
                            {customerPhone ? (
                              <small className="website-phone">
                                <bdi dir="ltr">{customerPhone}</bdi>
                              </small>
                            ) : null}
                          </>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>{city ?? <span className="muted">—</span>}</td>
                      <td className="end website-cell-money">
                        {formatMoney(order.totalMinor, order.currency, locale)}
                      </td>
                      <td>
                        <StatusPill
                          status={order.status}
                          refused={order.deliveryRefused ?? false}
                          toConfirm={awaitingConfirmation(order, fulfillmentOf(order.id))}
                          fulfillment={fulfillmentOf(order.id)}
                          payment={paymentOf(order.id)}
                          detailFailed={detail === "error"}
                          pending={
                            order.status === "placed" &&
                            detail === undefined &&
                            order.fulfillmentStatus === undefined
                          }
                        />
                      </td>
                      <td className="end">
                        <button
                          className="button button--quiet website-open-button"
                          data-testid={`website-order-open-${order.id}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            setOpenId(order.id);
                          }}
                        >
                          {t("website.orders.open")}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {openId ? (
        <OnlineOrderDialog
          client={client}
          orderId={openId}
          initial={(() => {
            const detail = details.get(openId);
            return detail && detail !== "error" ? detail : null;
          })()}
          canConfirm={canConfirm}
          canFulfill={canFulfill}
          canCancel={canCancel}
          canCollect={canCollect}
          storeName={storeName}
          onChanged={onChanged}
          onClose={() => setOpenId(null)}
        />
      ) : null}
    </>
  );
}

function StatusPill({
  status,
  refused = false,
  toConfirm = false,
  fulfillment,
  payment = null,
  detailFailed = false,
  pending = false,
}: {
  status: OrderSummary["status"];
  /** Cancelled because the customer did not take the parcel. */
  refused?: boolean;
  toConfirm?: boolean;
  fulfillment: FulfillmentStatus | null;
  payment?: PaymentStatus | null;
  detailFailed?: boolean;
  pending?: boolean;
}) {
  const { t } = useI18n();
  if (status === "cancelled") {
    return (
      <span className="pill pill--bad">
        {t(refused ? "website.orders.state.refused" : "website.orders.state.cancelled")}
      </span>
    );
  }
  if (toConfirm) {
    return <span className="pill pill--warn">{t("website.orders.state.toConfirm")}</span>;
  }
  if (fulfillment === null) {
    return (
      <span className="pill">
        {pending
          ? t("website.orders.state.checking")
          : detailFailed
            ? t("website.orders.state.unknown")
            : t("website.orders.state.unfulfilled")}
      </span>
    );
  }
  if (fulfillment === "fulfilled" && awaitingPayment(payment)) {
    return <span className="pill pill--warn">{t("website.orders.state.outForDelivery")}</span>;
  }
  if (fulfillment === "fulfilled" && payment === "captured") {
    return <span className="pill pill--good">{t("website.orders.state.delivered")}</span>;
  }
  const tone =
    fulfillment === "fulfilled"
      ? " pill--good"
      : fulfillment === "partially_fulfilled"
        ? " pill--warn"
        : "";
  return <span className={`pill${tone}`}>{t(`website.orders.state.${fulfillment}`)}</span>;
}

function OnlineOrderDialog({
  client,
  orderId,
  initial,
  canConfirm,
  canFulfill,
  canCancel,
  canCollect,
  storeName,
  onChanged,
  onClose,
}: {
  client: OnlineOrdersClient;
  storeName: string;
  orderId: string;
  initial: OrderDetailResponse | null;
  canConfirm: boolean;
  canFulfill: boolean;
  canCancel: boolean;
  canCollect: boolean;
  onChanged: (detail: OrderDetailResponse) => void;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [detail, setDetail] = useState<OrderDetailResponse | null>(initial);
  const [error, setError] = useState<string | null>(null);
  const [ship, setShip] = useState<Record<number, string>>(() =>
    initial ? shipDefaults(initial) : {},
  );
  const [confirm, setConfirm] = useState<Action | null>(null);
  const [reason, setReason] = useState("");
  const [restock, setRestock] = useState(true);
  const [printing, setPrinting] = useState(false);
  const [busy, setBusy] = useState(false);
  // One key per confirmed intent: a retry after a network failure replays instead of shipping twice.
  const intentKey = useRef<string | null>(null);
  const ref = useModalA11y<HTMLDivElement>(busy || confirm || printing ? () => undefined : onClose);

  const load = useCallback(async () => {
    setError(null);
    try {
      const fresh = await client.getOrder(orderId);
      setDetail(fresh);
      setShip(shipDefaults(fresh));
      onChanged(fresh);
    } catch (err) {
      setError(describeWebsiteError(err, t));
    }
    // onChanged is a parent callback recreated each render; reloading on its identity would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, orderId, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading transition for an external read
    void load();
  }, [load]);

  const remaining = useMemo(() => (detail ? remainingByLine(detail) : new Map()), [detail]);
  const fulfilledByLine = useMemo(
    () =>
      new Map(
        (detail?.fulfillmentProgress.lines ?? []).map((line) => [
          line.lineNumber,
          line.fulfilledQuantity,
        ]),
      ),
    [detail],
  );

  const shipLines = useMemo(() => {
    const lines: { lineNumber: number; quantity: number }[] = [];
    let invalid = false;
    for (const [lineNumber, left] of remaining) {
      const raw = (ship[lineNumber] ?? "").trim();
      if (raw === "" || raw === "0") continue;
      const quantity = Number(raw);
      if (!Number.isInteger(quantity) || quantity < 0 || quantity > left) {
        invalid = true;
        continue;
      }
      lines.push({ lineNumber, quantity });
    }
    return { lines, invalid, units: lines.reduce((sum, line) => sum + line.quantity, 0) };
  }, [remaining, ship]);

  const placed = detail?.header.status === "placed";
  const toConfirm = detail
    ? awaitingConfirmation(detail.header, detail.fulfillmentProgress.status)
    : false;
  const canShipNow = Boolean(placed && !toConfirm && canFulfill && remaining.size > 0);
  const canCancelNow = Boolean(
    placed && canCancel && detail?.fulfillmentProgress.status === "unfulfilled",
  );
  const codPayment =
    detail?.commerce?.payment?.method === "cash_on_delivery" ? detail.commerce.payment : null;
  const awaitingCollection = Boolean(
    placed &&
    detail?.fulfillmentProgress.status === "fulfilled" &&
    codPayment &&
    awaitingPayment(codPayment.status),
  );
  const canCollectNow = awaitingCollection && canCollect;
  // Anything handed to the courier and not paid yet can still come back.
  const canRefuseNow = Boolean(
    placed &&
    canCollect &&
    detail &&
    detail.fulfillmentProgress.status !== "unfulfilled" &&
    codPayment &&
    awaitingPayment(codPayment.status),
  );

  const openConfirm = (kind: Action) => {
    intentKey.current = crypto.randomUUID();
    setConfirm(kind);
  };

  const run = async (kind: Action) => {
    if (!detail) return;
    setBusy(true);
    try {
      const idempotencyKey = intentKey.current ?? crypto.randomUUID();
      const next =
        kind === "confirm"
          ? await client.confirmOrder({ orderId, idempotencyKey })
          : kind === "fulfil"
            ? await client.fulfillOrder({ orderId, idempotencyKey, lines: shipLines.lines })
            : kind === "collect"
              ? await client.collectOrderPayment({ orderId, idempotencyKey })
              : kind === "refuse"
                ? await client.refuseDelivery({
                    orderId,
                    restock,
                    ...(reason.trim() ? { reason: reason.trim() } : {}),
                  })
                : await client.cancelOrder({
                    orderId,
                    idempotencyKey,
                    ...(reason.trim() ? { reason: reason.trim() } : {}),
                  });
      intentKey.current = null;
      setDetail(next);
      setShip(shipDefaults(next));
      setConfirm(null);
      setReason("");
      onChanged(next);
      announceOnlineOrdersChanged();
      toast.success(
        kind === "confirm"
          ? t("website.orders.confirmedToast", { number: next.header.orderNumber })
          : kind === "fulfil"
            ? next.fulfillmentProgress.status === "fulfilled"
              ? t("website.orders.fulfilledToast", { number: next.header.orderNumber })
              : t("website.orders.partialToast", { number: next.header.orderNumber })
            : kind === "collect"
              ? t("website.orders.collectedToast", {
                  number: next.header.orderNumber,
                  amount: formatMoney(
                    next.commerce?.payment?.amountMinor ?? next.header.totalMinor,
                    next.header.currency,
                    locale,
                  ),
                })
              : kind === "refuse"
                ? t(
                    restock
                      ? "website.orders.refusedToastRestocked"
                      : "website.orders.refusedToast",
                    { number: next.header.orderNumber },
                  )
                : t("website.orders.cancelledToast", { number: next.header.orderNumber }),
      );
    } catch (err) {
      toast.error(describeWebsiteError(err, t));
    } finally {
      setBusy(false);
    }
  };

  const commerce = detail?.commerce;
  const customer = commerce?.customer;
  const delivery = commerce?.delivery;
  const payment = commerce?.payment;
  const money = (minor: number) => formatMoney(minor, detail?.header.currency, locale);

  return (
    <>
      <div
        className="staff-modal__scrim"
        role="presentation"
        onClick={busy || confirm || printing ? undefined : onClose}
      >
        <div
          className="staff-modal settings-modal website-promo-editor website-order-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="website-order-title"
          ref={ref}
          data-testid="website-order-detail"
          onClick={(event) => event.stopPropagation()}
        >
          <h3 id="website-order-title">
            {detail
              ? t("website.orders.detailTitle", { number: detail.header.orderNumber })
              : t("website.orders.loadingOne")}
          </h3>

          {error ? (
            <div className="notice notice--error" role="alert">
              <span>{error}</span>
              <button className="button button--quiet" onClick={() => void load()}>
                {t("common.retry")}
              </button>
            </div>
          ) : null}

          {!detail ? (
            error ? null : (
              <SkeletonLines lines={5} label={t("website.orders.loadingOne")} />
            )
          ) : (
            <>
              <div className="website-promo-headline website-order-headline">
                <StatusPill
                  status={detail.header.status}
                  refused={detail.header.deliveryRefused ?? false}
                  toConfirm={toConfirm}
                  fulfillment={detail.fulfillmentProgress.status}
                  payment={payment?.status ?? null}
                />
                <span className="muted">{formatDateTime(detail.header.placedAt, locale)}</span>
                <strong>{money(detail.header.totalMinor)}</strong>
              </div>

              {detail.commerce?.deliveryFeeMinor !== undefined &&
              (detail.commerce.deliveryFeeMinor > 0 || detail.commerce.delivery?.zoneCode) ? (
                <p className="muted" data-testid="online-order-delivery-fee">
                  {t("website.orders.deliveryFee", {
                    area:
                      detail.commerce.delivery?.region ?? detail.commerce.delivery?.zoneCode ?? "",
                    fee:
                      detail.commerce.deliveryFeeMinor === 0
                        ? t("website.orders.deliveryFree")
                        : money(detail.commerce.deliveryFeeMinor),
                  })}
                </p>
              ) : null}

              {toConfirm ? (
                <p
                  className="notice website-inline-notice"
                  role="status"
                  data-testid="website-order-to-confirm"
                >
                  {t(
                    canConfirm ? "website.orders.toConfirmHint" : "website.orders.noConfirmAccess",
                  )}
                </p>
              ) : detail.header.confirmedAt ? (
                <p className="muted" data-testid="website-order-confirmed-at">
                  {t("website.orders.confirmedOn", {
                    date: formatDateTime(detail.header.confirmedAt, locale),
                  })}
                </p>
              ) : null}

              {detail.cancellation ? (
                <p className="notice notice--warning" role="status">
                  {t("website.orders.cancelledOn", {
                    date: formatDateTime(detail.cancellation.cancelledAt, locale),
                  })}
                  {detail.cancellation.reason ? ` — ${detail.cancellation.reason}` : ""}
                </p>
              ) : null}

              {payment?.method === "cash_on_delivery" && payment.status === "pending" && placed ? (
                <p
                  className="notice website-inline-notice"
                  role="status"
                  data-testid="website-order-cod"
                >
                  {t("website.orders.codCollect", {
                    amount: formatMoney(payment.amountMinor, payment.currency, locale),
                  })}
                </p>
              ) : null}

              <div className="website-order-grid">
                <section>
                  <h4>{t("website.orders.customer")}</h4>
                  {customer ? (
                    <>
                      <dl className="order-kv">
                        <Row label={t("website.orders.name")}>{customer.name}</Row>
                        <Row label={t("website.orders.phone")}>{customer.phone}</Row>
                        {customer.email ? (
                          <Row label={t("website.orders.email")}>{customer.email}</Row>
                        ) : null}
                      </dl>
                      {placed ? (
                        <ConfirmOnWhatsApp
                          detail={detail}
                          storeName={storeName}
                          language={locale === "ar" ? "ar" : "en"}
                          totalLabel={money(detail.header.totalMinor)}
                        />
                      ) : null}
                    </>
                  ) : (
                    <p className="muted">{t("website.orders.noCustomer")}</p>
                  )}
                </section>
                <section>
                  <h4>{t("website.orders.delivery")}</h4>
                  {delivery ? (
                    <dl className="order-kv" data-testid="website-order-delivery">
                      <Row label={t("website.orders.recipient")}>{delivery.recipientName}</Row>
                      <Row label={t("website.orders.phone")}>{delivery.phone}</Row>
                      <Row label={t("website.orders.address")}>
                        {[delivery.line1, delivery.line2].filter(Boolean).join(", ")}
                      </Row>
                      <Row label={t("website.orders.city")}>
                        {[delivery.city, delivery.region, delivery.postalCode]
                          .filter(Boolean)
                          .join(", ")}
                      </Row>
                      <Row label={t("website.orders.country")}>{delivery.countryCode}</Row>
                      {delivery.notes ? (
                        <Row label={t("website.orders.notes")}>{delivery.notes}</Row>
                      ) : null}
                    </dl>
                  ) : (
                    <p className="muted">{t("website.orders.noDelivery")}</p>
                  )}
                </section>
                <section>
                  <h4>{t("website.orders.payment")}</h4>
                  {payment ? (
                    <dl className="order-kv">
                      <Row label={t("website.orders.method")}>
                        {t(`website.orders.method.${payment.method}`)}
                      </Row>
                      <Row label={t("website.orders.paymentStatus")}>
                        <span data-testid="website-order-payment-status">
                          {t(`website.orders.payment.${payment.status}`)}
                        </span>
                      </Row>
                      <Row label={t("website.orders.amount")}>
                        {formatMoney(payment.amountMinor, payment.currency, locale)}
                      </Row>
                      {payment.status === "captured" && payment.capturedAt ? (
                        <Row label={t("website.orders.collectedOn")}>
                          {formatDateTime(payment.capturedAt, locale)}
                        </Row>
                      ) : null}
                    </dl>
                  ) : (
                    <p className="muted">{t("website.orders.noPayment")}</p>
                  )}
                </section>
              </div>

              {detail.fulfillmentProgress.status !== "unfulfilled" ||
              (placed && !toConfirm && canFulfill) ? (
                <ShipmentPanel
                  key={`${detail.commerce?.shipment?.courierName ?? ""}|${detail.commerce?.shipment?.trackingNumber ?? ""}`}
                  client={client}
                  detail={detail}
                  canEdit={canFulfill && Boolean(placed)}
                  onSaved={(next) => {
                    setDetail(next);
                    onChanged(next);
                  }}
                />
              ) : null}

              <h4 className="website-order-items">{t("website.orders.items")}</h4>
              <div className="staff-table-wrap">
                <table className="staff-table">
                  <thead>
                    <tr>
                      <th>{t("website.orders.item")}</th>
                      <th>{t("website.orders.sku")}</th>
                      <th className="end">{t("website.orders.qty")}</th>
                      <th className="end">{t("website.orders.lineTotal")}</th>
                      <th className="end">{t("website.orders.shipped")}</th>
                      {canShipNow ? <th className="end">{t("website.orders.shipNow")}</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {detail.lines.map((line) => {
                      const left = remaining.get(line.lineNumber) ?? 0;
                      return (
                        <tr key={line.lineNumber}>
                          <td>
                            <span className="website-cell-primary">{line.productName}</span>
                            {line.optionSummary || line.variantName ? (
                              <small className="website-line-variant">
                                {line.optionSummary ?? line.variantName}
                              </small>
                            ) : null}
                          </td>
                          <td className="muted">{line.sku}</td>
                          <td className="end">{line.quantity}</td>
                          <td className="end">{money(line.lineTotalMinor)}</td>
                          <td className="end">
                            {fulfilledByLine.get(line.lineNumber) ?? 0} / {line.quantity}
                          </td>
                          {canShipNow ? (
                            <td className="end">
                              {left > 0 ? (
                                <input
                                  className="input website-order-qty"
                                  type="number"
                                  min={0}
                                  max={left}
                                  step={1}
                                  inputMode="numeric"
                                  aria-label={t("website.orders.shipQtyFor", {
                                    item: line.productName,
                                  })}
                                  data-testid={`website-order-ship-${line.lineNumber}`}
                                  value={ship[line.lineNumber] ?? ""}
                                  disabled={busy}
                                  onChange={(event) =>
                                    setShip((current) => ({
                                      ...current,
                                      [line.lineNumber]: event.target.value,
                                    }))
                                  }
                                />
                              ) : (
                                <span className="muted">—</span>
                              )}
                            </td>
                          ) : null}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {(detail.commerce?.discountTotalMinor ?? 0) > 0 ? (
                <dl className="order-kv website-order-sums" data-testid="website-order-sums">
                  <Row label={t("website.orders.beforeOffers")}>
                    {money(detail.commerce!.grossSubtotalMinor!)}
                  </Row>
                  <Row label={t("website.orders.offerSaving")}>
                    −{money(detail.commerce!.discountTotalMinor!)}
                  </Row>
                  {(detail.commerce?.deliveryFeeMinor ?? 0) > 0 ? (
                    <Row label={t("website.orders.deliveryLabel")}>
                      {money(detail.commerce!.deliveryFeeMinor!)}
                    </Row>
                  ) : null}
                  <Row label={t("website.orders.total")}>{money(detail.header.totalMinor)}</Row>
                </dl>
              ) : null}
              {canShipNow && shipLines.invalid ? (
                <p className="website-field-error" role="alert">
                  {t("website.orders.qtyInvalid")}
                </p>
              ) : null}
              {placed && !toConfirm && remaining.size > 0 && !canFulfill ? (
                <p className="notice website-inline-notice" role="status">
                  {t("website.orders.noFulfilAccess")}
                </p>
              ) : null}
              {awaitingCollection && !canCollect ? (
                <p className="notice website-inline-notice" role="status">
                  {t("website.orders.noCollectAccess")}
                </p>
              ) : null}
            </>
          )}

          <div className="staff-modal__actions">
            {canCancelNow ? (
              <button
                className="button button--danger"
                data-testid="website-order-cancel"
                disabled={busy}
                onClick={() => openConfirm("cancel")}
              >
                {t("website.orders.cancelOrder")}
              </button>
            ) : null}
            {canRefuseNow ? (
              <button
                className="button button--danger"
                data-testid="website-order-refuse"
                disabled={busy}
                onClick={() => openConfirm("refuse")}
              >
                {t("website.orders.refuse")}
              </button>
            ) : null}
            {detail && placed ? (
              <button
                className="button button--quiet"
                data-testid="website-order-slip"
                disabled={busy}
                onClick={() => setPrinting(true)}
              >
                {t("website.orders.packingSlip")}
              </button>
            ) : null}
            <button className="button button--quiet" onClick={onClose} disabled={busy}>
              {t("website.orders.close")}
            </button>
            {toConfirm && canConfirm ? (
              <button
                className="button"
                data-testid="website-order-confirm"
                disabled={busy}
                onClick={() => {
                  intentKey.current ??= crypto.randomUUID();
                  void run("confirm");
                }}
              >
                {t("website.orders.confirm")}
              </button>
            ) : null}
            {canCollectNow ? (
              <button
                className="button"
                data-testid="website-order-collect"
                disabled={busy}
                onClick={() => openConfirm("collect")}
              >
                {t("website.orders.collect")}
              </button>
            ) : null}
            {canShipNow ? (
              <button
                className="button"
                data-testid="website-order-fulfil"
                disabled={busy || shipLines.invalid || shipLines.units === 0}
                onClick={() => openConfirm("fulfil")}
              >
                {shipLines.units > 0 && shipLines.units === sum(remaining)
                  ? t("website.orders.fulfilAll")
                  : t("website.orders.fulfilSelected", { count: shipLines.units })}
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {confirm === "fulfil" && detail ? (
        <ConfirmDialog
          tone="primary"
          title={t("website.orders.fulfilTitle", { number: detail.header.orderNumber })}
          message={t("website.orders.fulfilMessage", { count: shipLines.units })}
          confirmLabel={t("website.orders.fulfilConfirm")}
          busy={busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void run("fulfil")}
        />
      ) : null}

      {confirm === "collect" && detail ? (
        <ConfirmDialog
          tone="primary"
          title={t("website.orders.collectTitle", { number: detail.header.orderNumber })}
          message={t("website.orders.collectMessage", {
            amount: formatMoney(
              codPayment?.amountMinor ?? detail.header.totalMinor,
              codPayment?.currency ?? detail.header.currency,
              locale,
            ),
          })}
          confirmLabel={t("website.orders.collectConfirm")}
          busy={busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void run("collect")}
        />
      ) : null}

      {printing && detail ? (
        <PackingSlip
          detail={detail}
          storeName={storeName || t("website.orders.ourStore")}
          onClose={() => setPrinting(false)}
        />
      ) : null}

      {confirm === "refuse" && detail ? (
        <ConfirmDialog
          title={t("website.orders.refuseTitle", { number: detail.header.orderNumber })}
          message={t("website.orders.refuseMessage")}
          confirmLabel={t("website.orders.refuse")}
          busy={busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void run("refuse")}
        >
          <label className="add-product-publish">
            <input
              type="checkbox"
              checked={restock}
              disabled={busy}
              data-testid="website-order-refuse-restock"
              onChange={(event) => setRestock(event.target.checked)}
            />
            <span>{t("website.orders.refuseRestock")}</span>
          </label>
          <label className="field">
            <span>{t("website.orders.cancelReason")}</span>
            <textarea
              className="input"
              rows={2}
              maxLength={500}
              value={reason}
              disabled={busy}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
        </ConfirmDialog>
      ) : null}

      {confirm === "cancel" && detail ? (
        <ConfirmDialog
          title={t("website.orders.cancelTitle", { number: detail.header.orderNumber })}
          message={t("website.orders.cancelMessage")}
          confirmLabel={t("website.orders.cancelOrder")}
          busy={busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void run("cancel")}
        >
          <label className="field">
            <span>{t("website.orders.cancelReason")}</span>
            <textarea
              className="input"
              rows={2}
              maxLength={500}
              data-testid="website-order-cancel-reason"
              value={reason}
              disabled={busy}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

type Action = "confirm" | "fulfil" | "cancel" | "collect" | "refuse";

function shipDefaults(detail: OrderDetailResponse): Record<number, string> {
  return Object.fromEntries(
    [...remainingByLine(detail)].map(([lineNumber, left]) => [lineNumber, String(left)]),
  );
}

function sum(values: ReadonlyMap<number, number>): number {
  let total = 0;
  for (const value of values.values()) total += value;
  return total;
}

/**
 * Phase 4: free click-to-chat order confirmation. Opens WhatsApp (desktop app or web) with the SDK's
 * confirmation text for this customer; staff press send. Nothing is sent or recorded by the POS.
 */
function ConfirmOnWhatsApp({
  detail,
  storeName,
  language,
  totalLabel,
}: {
  detail: OrderDetailResponse;
  storeName: string;
  language: "en" | "ar";
  totalLabel: string;
}) {
  const { t } = useI18n();
  const customer = detail.commerce?.customer;
  const phone = customer?.phone ?? detail.commerce?.delivery?.phone;
  if (!phone || detail.header.status === "cancelled") return null;
  // Once fully shipped, "reply Confirm so we can start preparing it" is wrong: send "on its way".
  const shipped = detail.fulfillmentProgress.status === "fulfilled";
  // Delivered and paid: never ask for the money again.
  const delivered = shipped && !awaitingPayment(detail.commerce?.payment?.status);
  const href = whatsAppLink(
    phone,
    (delivered ? orderDeliveredMessage : shipped ? orderShippedMessage : orderConfirmationMessage)({
      storeName: storeName || t("website.orders.ourStore"),
      orderReference: detail.header.orderNumber,
      customerName: customer?.name ?? detail.commerce?.delivery?.recipientName ?? null,
      totalLabel,
      deliveryCity: detail.commerce?.delivery?.city ?? null,
      courierName: detail.commerce?.shipment?.courierName ?? null,
      trackingNumber: detail.commerce?.shipment?.trackingNumber ?? null,
      language,
    }),
  );
  if (!href) return null;
  return (
    <a
      className="button button--quiet website-order-whatsapp"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="website-order-whatsapp"
    >
      {t(
        delivered
          ? "website.orders.deliveredWhatsApp"
          : shipped
            ? "website.orders.shippedWhatsApp"
            : "website.orders.confirmWhatsApp",
      )}
    </a>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
