import type {
  CommerceClient,
  OrderDetailResponse,
  OrderListResponse,
  ReturnDetailResponse,
  ReturnEligibilityResponse,
  TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OfflineBridge, OfflineReturnGrantView } from "../../shared/offline";
import type {
  ReturnReply,
  ReturnSession,
  ReturnWorkflow,
  ReturnsBridge,
} from "../../shared/returns";
import { formatMoney } from "../money";
import { formatDateTime } from "../format";
import { useI18n } from "../shell/i18n";
import { SkeletonLines } from "../shell/Skeleton";
import type { PosRegister } from "../pos/context";
import { CONNECTION_REQUIRED, returnFailure, type ReturnIntent } from "./commands.mjs";
import { ApprovalDialog } from "../pos/ApprovalDialog";
import { estimateRefundParts, isCashOnly, refundParts, type RefundPart } from "./refund-parts";

interface Props {
  client: TenantCommerceClient;
  health: CommerceClient["getHealth"];
  register: PosRegister;
  onLocked: (locked: boolean) => void;
  getToken: () => Promise<string | null>;
  bridge?: ReturnsBridge;
  /**
   * Offline-returns preparation (ADR-041 A). When an eligible order is opened while connected, main
   * caches a server-issued return grant for it so the return can still be captured if the link drops.
   * Best effort: a failure (offline selling not enrolled, policy off) leaves the connected flow intact.
   */
  offline?: Pick<OfflineBridge, "prepareReturnGrant">;
  /** SDK 0.71: the business asks for a manager's approval before a return at the till. */
  needsApproval?: boolean;
  /** Website orders can be returned here too; only for someone allowed to make returns themselves. */
  canReturnOnline?: boolean;
}
/** One item being returned: how many, why, and whether it goes back on the shelf. */
type Selection = { quantity: number; reason: string; disposition: "restock" | "non_restock" };

/** Quick reasons offered when the business has not configured its own list (free text still works). */
const QUICK_REASON_KEYS = [
  "returns.quick.size",
  "returns.quick.changedMind",
  "returns.quick.damaged",
  "returns.quick.wrongItem",
] as const;

/** Why the server says a sale cannot come back; each has its own plain sentence. */
const RETURN_REFUSALS = new Set([
  "RETURNS_DISABLED",
  "ORDER_NOT_RETURNABLE",
  "PAYMENT_NOT_CAPTURED",
  "RETURN_WINDOW_EXPIRED",
  "RETURN_QUANTITY_EXCEEDED",
]);

/**
 * Returns & refunds, as a guided flow: 1 find the sale → 2 pick the items (how many, why, back to
 * stock?) → 3 confirm → 4 refund. The durable main-process bridge still owns every write (idempotency
 * key, crash recovery, exact replay); this component only organises the cashier's steps around it.
 */
export function ReturnDesk({
  client,
  health,
  register,
  onLocked,
  getToken,
  bridge = window.returns,
  offline,
  needsApproval = false,
  canReturnOnline = false,
}: Props) {
  const { t, locale } = useI18n();
  const [connected, setConnected] = useState(false);
  const connectedRef = useRef(false);
  const [orders, setOrders] = useState<OrderListResponse | null>(null);
  const [query, setQuery] = useState("");
  const [channel, setChannel] = useState<"pos" | "online">("pos");
  const [order, setOrder] = useState<OrderDetailResponse | null>(null);
  const [eligibility, setEligibility] = useState<ReturnEligibilityResponse | null>(null);
  const [history, setHistory] = useState<ReturnDetailResponse[]>([]);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [selection, setSelection] = useState<Record<string, Selection>>({});
  const [workflow, setWorkflow] = useState<ReturnWorkflow | null>(null);
  const [recoveryChecked, setRecoveryChecked] = useState(false);
  const tokenRef = useRef(getToken);
  useEffect(() => {
    tokenRef.current = getToken;
  });
  const [review, setReview] = useState(false);
  const [askingApproval, setAskingApproval] = useState(false);
  const approvalRef = useRef<string | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [uncertain, setUncertain] = useState<"create" | "settle" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReturnDetailResponse | null>(null);
  const [reference, setReference] = useState("");
  const [cashConfirmed, setCashConfirmed] = useState(false);
  const [offlineGrant, setOfflineGrant] = useState<OfflineReturnGrantView | null>(null);
  const locked = pending || uncertain !== null || !recoveryChecked;
  const activeWorkflow = workflow !== null && workflow.stage !== "completed";

  const session = useCallback(async (): Promise<ReturnSession> => {
    const accessToken = await tokenRef.current();
    if (!accessToken) throw new Error(t("returns.err.restoreSession"));
    return { tenantId: client.tenantId, accessToken };
  }, [client.tenantId, t]);
  const displayReply = useCallback(
    async (reply: ReturnReply) => {
      setWorkflow(reply.workflow);
      setError(
        reply.error?.code === "REFUND_EXCEEDS_PAID"
          ? t("returns.err.exceedsPaid")
          : (reply.error?.message ?? null),
      );
      setUncertain(
        reply.workflow?.stage === "prepared"
          ? "create"
          : reply.workflow?.stage === "settlement_prepared"
            ? "settle"
            : null,
      );
      if (
        !reply.error &&
        reply.workflow?.stage !== "prepared" &&
        reply.workflow?.stage !== "settlement_prepared"
      )
        setRecoveryChecked(true);
      if (reply.workflow?.result) {
        const latest = reply.workflow.result;
        setResult(latest);
        // The same return in the list below must not still say "to hand back" once it was paid.
        setHistory((current) => current.map((item) => (item.id === latest.id ? latest : item)));
        setReview(false);
        try {
          const [detail, eligible] = await Promise.all([
            client.getOrder(reply.workflow.orderId),
            client.getReturnEligibility(reply.workflow.orderId),
          ]);
          setOrder(detail);
          setEligibility(eligible);
        } catch {
          /* Canonical acknowledgement remains visible if detail reads fail. */
        }
      }
    },
    [client, t],
  );

  useEffect(() => {
    if (!bridge || !connected || recoveryChecked) return;
    let active = true;
    void session()
      .then((auth) => bridge.inspect(auth))
      .then(async (reply) => {
        if (!active) return;
        if (
          !reply.error &&
          (reply.workflow?.stage === "prepared" || reply.workflow?.stage === "settlement_prepared")
        ) {
          await displayReply(reply);
          const recovered = await bridge.recover(await session());
          if (active) await displayReply(recovered);
        } else await displayReply(reply);
      })
      .catch(() => {
        if (active) setError(t("returns.err.checkPrevious"));
      });
    return () => {
      active = false;
    };
  }, [bridge, connected, recoveryChecked, session, displayReply, t]);

  useEffect(() => {
    let active = true;
    let probing = false;
    let generation = 0;
    const offline = () => {
      generation++;
      connectedRef.current = false;
      setConnected(false);
    };
    const probe = async () => {
      if (!navigator.onLine) {
        offline();
        return;
      }
      if (probing) return;
      probing = true;
      const current = generation;
      let available = false;
      try {
        await health();
        available = true;
      } catch {
        /* reachability only */
      }
      if (active && generation === current) {
        connectedRef.current = available && navigator.onLine;
        setConnected(connectedRef.current);
      }
      probing = false;
    };
    void probe();
    const timer = window.setInterval(() => void probe(), 5000);
    window.addEventListener("offline", offline);
    window.addEventListener("online", probe);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", probe);
    };
  }, [health]);

  useEffect(() => {
    onLocked(locked || activeWorkflow);
    return () => onLocked(false);
  }, [locked, activeWorkflow, onLocked]);

  async function recoverSaved() {
    if (!bridge || !connectedRef.current || pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    try {
      await displayReply(await bridge.recover(await session()));
    } catch {
      setError(t("returns.err.completeConfirmation"));
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }
  async function finishWorkflow() {
    if (!bridge || !workflow || !connectedRef.current || pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    try {
      await displayReply(await bridge.finish(await session(), workflow.id));
    } catch {
      setError(t("returns.err.archive"));
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  async function read(action: () => Promise<void>) {
    if (pendingRef.current || !connectedRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      const view = returnFailure(failure);
      setError(view.uncertain ? t("returns.err.loadData") : view.message);
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }
  const loadRecentSales = useCallback(
    (cursor?: string) =>
      read(async () => {
        const next = await client.listOrders({
          channel,
          ...(channel === "pos" ? { branchId: register.branchId } : {}),
          status: "placed",
          limit: 50,
          ...(cursor ? { cursor } : {}),
        });
        setOrders((current) =>
          cursor && current ? { ...next, items: [...current.items, ...next.items] } : next,
        );
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `read` is stable in behaviour (refs only)
    [client, register.branchId, channel],
  );
  // Recent till sales load by themselves as soon as the desk is connected and nothing is in progress.
  const autoLoaded = useRef(false);
  useEffect(() => {
    if (!connected || !recoveryChecked || autoLoaded.current || orders !== null) return;
    autoLoaded.current = true;
    void loadRecentSales();
  }, [connected, recoveryChecked, orders, loadRecentSales]);

  async function loadOrder(id: string) {
    const [detail, eligible, returns] = await Promise.all([
      client.getOrder(id),
      client.getReturnEligibility(id),
      client.listReturns(id),
    ]);
    setOrder(detail);
    setEligibility(eligible);
    setHistory(returns.items);
    setHistoryCursor(returns.pageInfo.nextCursor);
    setSelection({});
    setReview(false);
    setResult(null);
    setReference(defaultReference(isCashOnly(eligible.payments ?? [])));
    setCashConfirmed(false);
    setOfflineGrant(null);
    if (offline && eligible.eligible) {
      // Best effort and non-blocking: never delays or fails the connected return flow.
      void session()
        .then((auth) =>
          offline.prepareReturnGrant({
            tenantId: auth.tenantId,
            accessToken: auth.accessToken,
            orderId: id,
          }),
        )
        .then((grant) => {
          if (grant.orderId === id) setOfflineGrant(grant);
        })
        .catch(() => setOfflineGrant(null));
    }
  }
  function defaultReference(cashOnly: boolean) {
    return t(cashOnly ? "returns.defaultReference" : "returns.defaultReferenceAny", {
      register: register.registerName,
    });
  }
  function startOver() {
    if (activeWorkflow || pendingRef.current) return;
    setOrder(null);
    setEligibility(null);
    setHistory([]);
    setHistoryCursor(null);
    setSelection({});
    setReview(false);
    setResult(null);
    setReference("");
    setCashConfirmed(false);
    setOfflineGrant(null);
    setError(null);
    void loadRecentSales();
  }

  const lines: ReturnIntent["lines"] =
    eligibility?.lines.flatMap((line) => {
      const item = selection[line.orderLineId];
      return item && item.quantity > 0
        ? [
            {
              orderLineId: line.orderLineId,
              quantity: item.quantity,
              reason: item.reason.trim(),
              disposition: item.disposition,
            },
          ]
        : [];
    }) ?? [];
  const reasonsOk = lines.every(
    (line) =>
      line.reason.length > 0 &&
      line.reason.length <= 500 &&
      (eligibility?.policy.allowedReasons == null ||
        eligibility.policy.allowedReasons.includes(line.reason)),
  );
  const valid =
    !!eligibility?.eligible &&
    lines.length > 0 &&
    lines.length <= 100 &&
    reasonsOk &&
    lines.every((line) => {
      const eligible = eligibility.lines.find((item) => item.orderLineId === line.orderLineId);
      return (
        Number.isSafeInteger(line.quantity) &&
        line.quantity > 0 &&
        line.quantity <= (eligible?.eligibleQuantity ?? 0)
      );
    });
  const restock = lines.some((line) => line.disposition === "restock");
  const unitsChosen = lines.reduce((sum, line) => sum + line.quantity, 0);

  const fullPrice = lines.reduce((sum, line) => {
    const eligible = eligibility?.lines.find((item) => item.orderLineId === line.orderLineId);
    return sum + (eligible?.unitPriceMinor ?? 0) * line.quantity;
  }, 0);
  // A guide figure only: the paid share of each line (order total net of delivery ÷ gross of lines).
  // The server works out the exact refund when the return is accepted.
  const refundValue = (() => {
    if (!order || !eligibility) return 0;
    const gross = order.lines.reduce((sum, line) => sum + line.lineTotalMinor, 0);
    const paid = order.header.totalMinor - (order.header.deliveryFeeMinor ?? 0);
    const ratio = gross > 0 ? Math.min(1, paid / gross) : 1;
    return Math.round(fullPrice * ratio);
  })();
  // What the customer still owes on this sale comes off first; only the rest is handed back.
  const estimatedCredit = Math.min(refundValue, eligibility?.debt?.owedMinor ?? 0);
  const estimatedRefund =
    Math.min(refundValue, eligibility?.maxRefundableMinor ?? 0) - estimatedCredit;
  const discounted = !!order && refundValue < fullPrice;
  const estimatedParts = estimateRefundParts(
    estimatedRefund,
    eligibility?.payments,
    eligibility?.debt,
  );
  // The items are worth more than the customer has paid (and not yet got back) on this sale.
  const exceedsPaid = !!eligibility && refundValue > eligibility.maxRefundableMinor;

  function update(id: string, change: Partial<Selection>) {
    setSelection((current) => {
      const base: Selection = current[id] ?? { quantity: 0, reason: "", disposition: "restock" };
      return { ...current, [id]: { ...base, ...change } };
    });
    setReview(false);
  }
  function setQuantity(id: string, quantity: number, max: number) {
    update(id, { quantity: Math.max(0, Math.min(max, Math.floor(quantity) || 0)) });
  }
  function pickReason(id: string, reason: string) {
    // A damaged/faulty item should not go back on the shelf by default.
    const damaged = reason === t("returns.quick.damaged") || /damag|fault|defect/i.test(reason);
    update(id, { reason, ...(damaged ? { disposition: "non_restock" as const } : {}) });
  }

  async function submit(kind: "create" | "settle") {
    if (
      !bridge ||
      !recoveryChecked ||
      pendingRef.current ||
      !connectedRef.current ||
      !navigator.onLine ||
      !order ||
      !eligibility
    )
      return;
    if (kind === "create" && (!valid || !review)) return;
    if (
      kind === "create" &&
      (needsApproval || eligibility.approvalRequired) &&
      !approvalRef.current
    ) {
      setAskingApproval(true);
      return;
    }
    if (kind === "settle" && (!result || !cashConfirmed || !reference.trim())) return;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    try {
      const response =
        kind === "create"
          ? await bridge.start(await session(), {
              orderId: order.header.id,
              lines,
              inventoryLocationId: restock ? register.defaultInventoryLocationId : null,
              refundMode: "pending",
              settlementReference: null,
              registerId: register.registerId,
              ...(approvalRef.current ? { approvalId: approvalRef.current } : {}),
            })
          : await bridge.settle(await session(), result!.id, reference.trim());
      await displayReply(response);
    } catch (failure) {
      const view = returnFailure(failure);
      setError(view.message);
      setRecoveryChecked(false);
      if (view.uncertain) {
        connectedRef.current = false;
        setConnected(false);
      }
    } finally {
      // An approval is used once, accepted or refused; the next try asks again.
      if (kind === "create") approvalRef.current = null;
      pendingRef.current = false;
      setPending(false);
    }
  }
  function itemLabel(lineNumber: number) {
    const item = order?.lines.find((line) => line.lineNumber === lineNumber);
    return item ? `${item.productName} · ${item.sku}` : t("returns.orderLine", { n: lineNumber });
  }
  function disposition(value: "restock" | "non_restock") {
    return value === "restock" ? t("returns.backToStockShort") : t("returns.notBackToStockShort");
  }
  function methodLabel(method: string) {
    const key = `returns.methodName.${method}`;
    const label = t(key);
    return label === key ? method : label;
  }
  /** Which payment gets how much back. Nothing to add when it is all one cash payment. */
  function partsList(parts: readonly RefundPart[], currency: string) {
    if (parts.length === 0 || (parts.length === 1 && isCashOnly(parts))) return null;
    return (
      <ul className="returns-parts" aria-label={t("returns.partsLabel")}>
        {parts.map((part, index) => (
          <li key={index}>
            <span>{methodLabel(part.method)}</span>
            <strong>{formatMoney(part.amountMinor, currency, locale)}</strong>
          </li>
        ))}
      </ul>
    );
  }
  function refundStatusLabel(status: string) {
    const key = `returns.refundStatus.${status}`;
    const label = t(key);
    return label === key ? status : label;
  }

  const filteredOrders = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const digits = needle.replace(/\D/g, "");
    return (orders?.items ?? []).filter((item) => {
      if (!needle) return true;
      if (item.orderNumber.toLowerCase().includes(needle)) return true;
      if ((item.customerName ?? "").toLowerCase().includes(needle)) return true;
      return digits.length >= 3 && (item.customerPhone ?? "").replace(/\D/g, "").includes(digits);
    });
  }, [orders, query]);

  // The return on screen is not repeated under "previous returns".
  const earlier = history.filter((item) => item.id !== result?.id);
  const cashOnly = !result || isCashOnly(refundParts(result));
  const step: 1 | 2 | 3 | 4 = result ? 4 : review ? 3 : order && eligibility ? 2 : 1;

  function receipt(value: ReturnDetailResponse, compact = false) {
    return (
      <article
        className={`return-receipt${compact ? " return-receipt--compact" : ""}`}
        key={value.id}
      >
        <header className="return-receipt__head">
          <div>
            <h3>
              {t("returns.accepted", {
                number: order?.header.orderNumber ?? workflow?.orderReference ?? "",
              })}
            </h3>
            <time dateTime={value.createdAt}>{formatDateTime(value.createdAt, locale)}</time>
          </div>
          <span className={`return-status return-status--${value.refund.status}`}>
            {value.refund.amountMinor === 0 && value.debtCreditMinor
              ? t("returns.nothingToHandBack")
              : t("returns.refundStatus", {
                  amount: formatMoney(value.refund.amountMinor, value.refund.currency, locale),
                  status: refundStatusLabel(value.refund.status),
                })}
          </span>
        </header>
        <ul className="return-receipt__lines">
          {value.lines.map((line) => (
            <li key={line.orderLineId}>
              <span>
                {itemLabel(line.lineNumber)} × {line.quantity}
              </span>
              <span className="return-receipt__meta">
                {line.reason} · {disposition(line.disposition)}
              </span>
              <strong>{formatMoney(line.amountMinor, value.currency, locale)}</strong>
            </li>
          ))}
        </ul>
        {value.debtCreditMinor ? (
          <p className="return-receipt__note">
            {t("returns.offDebt", {
              amount: formatMoney(value.debtCreditMinor, value.currency, locale),
            })}
          </p>
        ) : null}
        {!compact && value.refund.amountMinor > 0 ? (
          <p className="return-receipt__note">
            {t("returns.method", {
              method: refundParts(value)
                .map((part) => methodLabel(part.method))
                .join(" + "),
            })}
            {value.refund.settledAt
              ? ` · ${t("returns.settledAt", { when: formatDateTime(value.refund.settledAt, locale) })}`
              : ""}
            {value.refund.status === "pending" ? ` · ${t("returns.settlementOwed")}` : ""}
            {value.refund.status === "pending" && value.refund.method === "electronic"
              ? ` ${t("returns.electronicNote")}`
              : ""}
            {value.refund.status === "failed" ? ` ${t("returns.failedNote")}` : ""}
          </p>
        ) : null}
      </article>
    );
  }

  const stepLabels = [
    t("returns.step.find"),
    t("returns.step.items"),
    t("returns.step.confirm"),
    t("returns.step.refund"),
  ];

  return (
    <section className="returns-panel returns-flow" aria-label={t("returns.ariaLabel")}>
      {askingApproval && order ? (
        <ApprovalDialog
          client={client}
          registerId={register.registerId}
          kind="refund"
          detail={`${t("mgrApproval.refundDetail", { order: order.header.orderNumber })} · ${formatMoney(
            estimatedRefund,
            order.header.currency,
            locale,
          )}`}
          onApproved={(approval) => {
            approvalRef.current = approval.approvalId;
            setAskingApproval(false);
            void submit("create");
          }}
          onCancel={() => setAskingApproval(false)}
        />
      ) : null}
      <header className="returns-flow__head">
        <div>
          <h2>{t("returns.title")}</h2>
          <p className="returns-flow__sub">{t("returns.subtitle")}</p>
        </div>
        <span
          className={`returns-conn ${connected ? "returns-conn--on" : "returns-conn--off"}`}
          role="status"
        >
          {connected ? t("returns.connectedAvailable") : CONNECTION_REQUIRED}
        </span>
      </header>

      <ol className="returns-steps" aria-label={t("returns.stepsLabel")}>
        {stepLabels.map((label, index) => {
          const n = index + 1;
          return (
            <li
              key={label}
              className={n === step ? "is-current" : n < step ? "is-done" : undefined}
              aria-current={n === step ? "step" : undefined}
            >
              <span className="returns-steps__n">{n < step ? "✓" : n}</span>
              {label}
            </li>
          );
        })}
      </ol>

      {error ? (
        <p className="notice notice--warning" role="alert">
          {error}
        </p>
      ) : null}
      {!bridge ? (
        <p className="notice notice--warning" role="alert">
          {t("returns.noDurable")}
        </p>
      ) : null}
      {bridge && !recoveryChecked && !uncertain && !error && connected ? (
        <SkeletonLines lines={5} label={t("returns.opening")} />
      ) : null}
      {uncertain || (!recoveryChecked && error) ? (
        <div className="returns-banner">
          <p>{t("returns.confirmingPrev")}</p>
          <button
            className="button"
            disabled={!bridge || !connected || pending}
            onClick={() => void recoverSaved()}
          >
            {t("returns.recoverSaved")}
          </button>
        </div>
      ) : null}
      {workflow?.stage === "return_acknowledged" ? (
        <div className="returns-banner">
          <p>{t("returns.prevAcknowledged", { ref: workflow.orderReference })}</p>
          <button
            className="button button--quiet"
            disabled={!connected || pending}
            onClick={() => void finishWorkflow()}
          >
            {workflow.result?.refund.status === "pending"
              ? t("returns.finishPending")
              : t("returns.finishAck")}
          </button>
        </div>
      ) : null}
      {result && (!order || !eligibility) ? receipt(result) : null}

      {/* ── Step 1: find the sale ─────────────────────────────────────────────── */}
      {step === 1 ? (
        <fieldset className="returns-card" disabled={!connected || locked || activeWorkflow}>
          <legend>{t("returns.findOrder")}</legend>
          <label className="returns-search">
            <span className="visually-hidden">{t("returns.filterLabel")}</span>
            <input
              className="search-input"
              type="search"
              placeholder={t("returns.searchPlaceholder")}
              aria-label={t("returns.filterLabel")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {canReturnOnline ? (
            <div className="returns-chips" role="radiogroup" aria-label={t("returns.channel")}>
              {(["pos", "online"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={channel === value}
                  className={`returns-chip${channel === value ? " is-active" : ""}`}
                  onClick={() => {
                    if (channel === value) return;
                    setChannel(value);
                    setOrders(null);
                    autoLoaded.current = false;
                  }}
                >
                  {t(`returns.channel.${value}`)}
                </button>
              ))}
            </div>
          ) : null}
          <p className="returns-hint">
            {channel === "pos"
              ? t("returns.ordersFrom", { branch: register.branchName })
              : t("returns.ordersOnline")}
          </p>
          {orders === null && pending ? (
            <SkeletonLines lines={5} label={t("orders.loadingOrders")} />
          ) : orders === null ? (
            <button className="button" onClick={() => void loadRecentSales()}>
              {t("returns.loadConnected")}
            </button>
          ) : null}
          <ul className="returns-orders" aria-label={t("returns.recentSales")}>
            {filteredOrders.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="returns-order"
                  onClick={() => void read(() => loadOrder(item.id))}
                >
                  <span className="returns-order__no">
                    {t("receipt.order", { number: item.orderNumber })} ·{" "}
                    {formatMoney(item.totalMinor, item.currency, locale)}
                  </span>
                  <span className="returns-order__meta">
                    {formatDateTime(item.placedAt, locale)}
                    {item.customerName ? ` · ${item.customerName}` : ""}
                    {item.customerPhone ? ` · ${item.customerPhone}` : ""}
                  </span>
                  <span className="returns-order__go" aria-hidden="true">
                    →
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {orders && filteredOrders.length === 0 ? (
            <p className="returns-hint">{t("returns.noMatchLoaded")}</p>
          ) : null}
          {orders?.pageInfo.hasMore ? (
            <button
              className="button button--quiet"
              onClick={() => void loadRecentSales(orders.pageInfo.nextCursor ?? undefined)}
            >
              {t("returns.loadMoreOrders")}
            </button>
          ) : null}
        </fieldset>
      ) : null}

      {order && eligibility ? (
        <>
          {/* Order summary, shown on steps 2–4 */}
          <div className="returns-order-card">
            <div>
              <h3>{t("returns.originalOrder", { number: order.header.orderNumber })}</h3>
              <p className="returns-hint">
                {formatDateTime(order.header.placedAt, locale)} ·{" "}
                {formatMoney(order.header.totalMinor, order.header.currency, locale)}
                {eligibility.policy.windowDays !== null
                  ? ` · ${t("returns.windowDays", { days: eligibility.policy.windowDays })}`
                  : ""}
              </p>
            </div>
            <div className="returns-order-card__side">
              {/* Once this return is in, whether the rest could go back too is only noise. */}
              {!result ? (
                <span
                  className={`return-status ${eligibility.eligible ? "return-status--succeeded" : "return-status--failed"}`}
                >
                  {eligibility.eligible ? t("returns.eligible") : t("returns.notEligible")}
                </span>
              ) : null}
              {!result ? (
                <button
                  className="button button--quiet"
                  disabled={locked || activeWorkflow}
                  onClick={startOver}
                >
                  {t("returns.changeSale")}
                </button>
              ) : null}
            </div>
          </div>
          {!result && !eligibility.eligible ? (
            <p className="notice notice--warning">
              {t(
                `returns.why.${RETURN_REFUSALS.has(eligibility.reason ?? "") ? eligibility.reason : "other"}`,
              )}
            </p>
          ) : null}
          {offlineGrant && offlineGrant.orderId === order.header.id ? (
            <p className="returns-hint" role="status">
              {t("offlineReturns.prepared", {
                when: formatDateTime(offlineGrant.expiresAt, locale),
              })}
            </p>
          ) : null}

          {/* ── Step 2: pick the items ───────────────────────────────────────── */}
          {step === 2 ? (
            <>
              <fieldset
                className="returns-card"
                disabled={!connected || locked || activeWorkflow || !eligibility.eligible}
              >
                <legend>{t("returns.selectItems")}</legend>
                <p className="returns-hint">{t("returns.selectItemsHint")}</p>
                <div className="returns-items">
                  {eligibility.lines.map((line) => {
                    const selected = selection[line.orderLineId];
                    const quantity = selected?.quantity ?? 0;
                    const max = line.eligibleQuantity;
                    const reasons = eligibility.policy.allowedReasons;
                    return (
                      <div
                        className={`returns-item${quantity > 0 ? " is-picked" : ""}${max === 0 ? " is-done" : ""}`}
                        key={line.orderLineId}
                      >
                        <div className="returns-item__top">
                          <div>
                            <strong className="returns-item__name">
                              {itemLabel(line.lineNumber)}
                            </strong>
                            <span className="returns-item__meta">
                              {t("returns.lineInfoShort", {
                                purchased: line.purchasedQuantity,
                                returned: line.returnedQuantity,
                                amount: formatMoney(
                                  line.unitPriceMinor,
                                  eligibility.currency,
                                  locale,
                                ),
                              })}
                            </span>
                          </div>
                          {max === 0 ? (
                            <span className="returns-item__meta">{t("returns.allReturned")}</span>
                          ) : (
                            <div className="returns-stepper">
                              <button
                                type="button"
                                aria-label={t("returns.fewer", { n: line.lineNumber })}
                                disabled={quantity <= 0}
                                onClick={() => setQuantity(line.orderLineId, quantity - 1, max)}
                              >
                                −
                              </button>
                              <input
                                type="number"
                                min="0"
                                max={max}
                                step="1"
                                inputMode="numeric"
                                aria-label={t("returns.quantityFor", { n: line.lineNumber })}
                                value={quantity}
                                onChange={(event) =>
                                  setQuantity(line.orderLineId, Number(event.target.value), max)
                                }
                              />
                              <button
                                type="button"
                                aria-label={t("returns.more", { n: line.lineNumber })}
                                disabled={quantity >= max}
                                onClick={() => setQuantity(line.orderLineId, quantity + 1, max)}
                              >
                                +
                              </button>
                              <span className="returns-item__of">
                                {t("returns.ofEligible", { n: max })}
                              </span>
                            </div>
                          )}
                        </div>
                        {quantity > 0 && selected ? (
                          <div className="returns-item__details">
                            <div
                              className="returns-chips"
                              role={reasons !== null ? "radiogroup" : "group"}
                              aria-label={
                                reasons !== null
                                  ? t("returns.reasonFor", { n: line.lineNumber })
                                  : t("returns.quickReasons")
                              }
                            >
                              {(reasons ?? QUICK_REASON_KEYS.map((key) => t(key))).map((reason) => (
                                <button
                                  type="button"
                                  key={reason}
                                  role={reasons !== null ? "radio" : undefined}
                                  aria-checked={
                                    reasons !== null ? selected.reason === reason : undefined
                                  }
                                  aria-pressed={
                                    reasons === null ? selected.reason === reason : undefined
                                  }
                                  className={`returns-chip${selected.reason === reason ? " is-active" : ""}`}
                                  onClick={() => pickReason(line.orderLineId, reason)}
                                >
                                  {reason}
                                </button>
                              ))}
                            </div>
                            {reasons === null ? (
                              <input
                                className="returns-reason-input"
                                maxLength={500}
                                placeholder={t("returns.reasonPlaceholder")}
                                aria-label={t("returns.reasonFor", { n: line.lineNumber })}
                                value={selected.reason}
                                onChange={(event) =>
                                  pickReason(line.orderLineId, event.target.value)
                                }
                              />
                            ) : null}
                            <label className="returns-toggle">
                              <input
                                type="checkbox"
                                aria-label={t("returns.dispositionFor", { n: line.lineNumber })}
                                checked={selected.disposition === "restock"}
                                onChange={(event) =>
                                  update(line.orderLineId, {
                                    disposition: event.target.checked ? "restock" : "non_restock",
                                  })
                                }
                              />
                              <span>
                                <strong>{t("returns.backToStock")}</strong>
                                <small>
                                  {selected.disposition === "restock"
                                    ? t("returns.backToStockOn", {
                                        location: register.defaultInventoryLocationName,
                                      })
                                    : t("returns.backToStockOff")}
                                </small>
                              </span>
                            </label>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </fieldset>
              <div className="returns-footer">
                <div>
                  <strong>
                    {unitsChosen === 0
                      ? t("returns.nothingPicked")
                      : t("returns.pickedCount", { n: unitsChosen })}
                  </strong>
                  {unitsChosen > 0 ? (
                    <span className="returns-hint">
                      {t("returns.estimatedRefund", {
                        amount: formatMoney(estimatedRefund, eligibility.currency, locale),
                      })}
                      {estimatedCredit > 0
                        ? ` · ${t("returns.offDebt", {
                            amount: formatMoney(estimatedCredit, eligibility.currency, locale),
                          })}`
                        : ""}
                    </span>
                  ) : null}
                  {unitsChosen > 0 && !reasonsOk ? (
                    <span className="returns-hint returns-hint--warn">
                      {t("returns.reasonMissing")}
                    </span>
                  ) : null}
                </div>
                <button
                  className="button"
                  disabled={!connected || locked || !valid}
                  onClick={() => setReview(true)}
                >
                  {t("returns.reviewReturn")}
                </button>
              </div>
            </>
          ) : null}

          {/* ── Step 3: confirm ──────────────────────────────────────────────── */}
          {step === 3 ? (
            <div className="returns-card returns-review">
              <h3>{t("returns.confirmReceived")}</h3>
              <ul className="return-receipt__lines">
                {lines.map((line) => {
                  const eligible = eligibility.lines.find(
                    (item) => item.orderLineId === line.orderLineId,
                  )!;
                  return (
                    <li key={line.orderLineId}>
                      <span>
                        {itemLabel(eligible.lineNumber)} × {line.quantity}
                      </span>
                      <span className="return-receipt__meta">
                        {line.reason} · {disposition(line.disposition)}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <p className="returns-total">
                {t("returns.estimatedRefund", {
                  amount: formatMoney(estimatedRefund, eligibility.currency, locale),
                })}
              </p>
              {estimatedCredit > 0 ? (
                <p>
                  <strong>
                    {t("returns.offDebt", {
                      amount: formatMoney(estimatedCredit, eligibility.currency, locale),
                    })}
                  </strong>
                </p>
              ) : null}
              {discounted ? (
                <p className="returns-hint">
                  {t("returns.discountShare", {
                    price: formatMoney(fullPrice, eligibility.currency, locale),
                  })}
                </p>
              ) : null}
              {partsList(estimatedParts, eligibility.currency)}
              {exceedsPaid ? (
                <p className="notice notice--warning">{t("returns.err.exceedsPaid")}</p>
              ) : null}
              <p className="returns-hint">
                {restock
                  ? t("returns.restockDestination", {
                      location: register.defaultInventoryLocationName,
                    })
                  : t("returns.nonRestockNote")}
              </p>
              <p className="returns-hint">{t("returns.confirmNote")}</p>
              <div className="returns-actions">
                <button
                  className="button button--quiet"
                  disabled={!connected || locked}
                  onClick={() => setReview(false)}
                >
                  {t("returns.editReturn")}
                </button>
                <button
                  className="button"
                  disabled={!connected || locked || activeWorkflow || !valid}
                  onClick={() => void submit("create")}
                >
                  {t("returns.confirmReturn")}
                </button>
              </div>
            </div>
          ) : null}

          {/* ── Step 4: refund ───────────────────────────────────────────────── */}
          {step === 4 && result ? (
            <>
              {receipt(result)}
              {result.refund.status === "pending" &&
              result.refund.amountMinor > 0 &&
              result.refund.method !== "electronic" &&
              !eligibility.policy.manualRefundsEnabled ? (
                <p className="notice notice--warning" role="note">
                  {t("returns.manualOff")}
                </p>
              ) : null}
              {result.refund.status === "pending" &&
              result.refund.amountMinor > 0 &&
              result.refund.method !== "electronic" &&
              eligibility.policy.manualRefundsEnabled &&
              (eligibility.policy.maxManualRefundMinor === null ||
                result.refund.amountMinor <= eligibility.policy.maxManualRefundMinor) ? (
                <div className="returns-card return-settlement">
                  <h3>{t(cashOnly ? "returns.recordCashRefund" : "returns.recordRefund")}</h3>
                  <p className="returns-handback">
                    {t(cashOnly ? "returns.handBackNote" : "returns.handBackPartsNote", {
                      amount: formatMoney(
                        result.refund.amountMinor,
                        result.refund.currency,
                        locale,
                      ),
                    })}
                  </p>
                  {partsList(refundParts(result), result.refund.currency)}
                  <label>
                    {t("returns.settlementReference")}
                    <input
                      maxLength={200}
                      disabled={locked}
                      value={reference}
                      onChange={(event) => setReference(event.target.value)}
                    />
                  </label>
                  <label className="returns-toggle">
                    <input
                      type="checkbox"
                      checked={cashConfirmed}
                      disabled={locked}
                      onChange={(event) => setCashConfirmed(event.target.checked)}
                    />
                    <span>{t(cashOnly ? "returns.cashAttest" : "returns.partsAttest")}</span>
                  </label>
                  <button
                    className="button"
                    disabled={!connected || locked || !cashConfirmed || !reference.trim()}
                    onClick={() => void submit("settle")}
                  >
                    {uncertain === "settle"
                      ? t(cashOnly ? "returns.retryCash" : "returns.retryRefund")
                      : t(cashOnly ? "returns.recordCashRefund" : "returns.recordRefund")}
                  </button>
                </div>
              ) : null}
              <div className="returns-actions">
                <button
                  className="button button--quiet"
                  disabled={!connected || locked}
                  onClick={() =>
                    void read(async () => setResult(await client.getReturn(result.id)))
                  }
                >
                  {t("returns.refreshResult")}
                </button>
                <button className="button" disabled={locked || activeWorkflow} onClick={startOver}>
                  {t("returns.newReturn")}
                </button>
              </div>
            </>
          ) : null}

          {earlier.length > 0 ? (
            <details className="returns-history">
              <summary>
                {t("returns.previousReturns")} ({earlier.length})
              </summary>
              {earlier.map((item) => (
                <div key={item.id} className="returns-history__item">
                  {receipt(item, true)}
                  {!result ? (
                    <button
                      className="button button--quiet"
                      disabled={!connected || locked || activeWorkflow}
                      onClick={() => {
                        setResult(item);
                        setReference(defaultReference(isCashOnly(refundParts(item))));
                        setCashConfirmed(false);
                      }}
                    >
                      {t("returns.openPrevious")}
                    </button>
                  ) : null}
                </div>
              ))}
              {historyCursor ? (
                <button
                  className="button button--quiet"
                  disabled={!connected || locked}
                  onClick={() =>
                    void read(async () => {
                      const next = await client.listReturns(order.header.id, {
                        cursor: historyCursor,
                      });
                      setHistory((current) => [...current, ...next.items]);
                      setHistoryCursor(next.pageInfo.nextCursor);
                    })
                  }
                >
                  {t("returns.loadMoreReturns")}
                </button>
              ) : null}
            </details>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
