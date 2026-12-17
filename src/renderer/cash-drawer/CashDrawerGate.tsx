import type { CashShift, TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

import type {
  CashDrawerBridge,
  CashDrawerCashier,
  CashMovementKind,
  LocalCashMovement,
  LocalCashShift,
} from "../../shared/cash-drawer";
import { businessDay, businessDayEnd, businessDayKnown, shiftEnd } from "../business-day";
import { formatDateTime } from "../format";
import { currencySymbol, formatMoney, parseMajorToMinor } from "../money";
import { useI18n } from "../shell/i18n";
import { useModalA11y } from "../shell/useModalA11y";
import { cachedReceiptIdentity, receiptDesignOf } from "../pos/receipt-identity";
import { composeShiftReport } from "../receipt/compose";
import { usePrintReceipt } from "../receipt/print";
import { BlocksPaper } from "../receipt/ReceiptPaper";
import { loadAdvanceStaff, type AdvanceStaff } from "./advance-staff";
import { adoptServerShift, serverView, syncCashDrawer } from "./sync";

// The cashier's cash drawer count. A shift belongs to the signed-in cashier (like the Modar cafe POS):
// before their first sale the cashier counts the cash in the drawer (the gate shows `openScreen` in place of
// the selling screen until they do); "End shift" asks them to count it again and then shows whether it
// matches what should be there. A shift must end with its business day, or earlier when the owner set a shift
// length (Settings → Business): once its time is up the selling screen is replaced until the cashier counts and
// ends the shift, but never in the middle of a sale. With "one shift a day" a cashier who ended their shift
// starts the next one the next business day. Counts are saved on the till first, so
// this works offline, and sent to the API whenever there is a connection. The expected amount is only shown
// after the count is entered (a blind count), so the count is honest.

const SYNC_EVERY_MS = 30_000;
const CLOCK_EVERY_MS = 30_000;

/**
 * When the shift must end. Worked out from the settings this till last saw, so a change the owner makes
 * during the shift counts; a till that never saw them uses the server's answer.
 */
export function shiftEndsAt(shift: LocalCashShift): Date {
  if (!businessDayKnown()) {
    const server = serverView(shift);
    const end = server?.endsAt ?? server?.businessDayEndsAt;
    if (end) return new Date(end);
  }
  return shiftEnd(new Date(shift.openedAt));
}

/** A shift the cashier already worked, on this till or another. */
interface EndedShift {
  readonly openedAt: string;
  readonly closedAt: string;
}

function belongsTo(shift: LocalCashShift, cashier: CashDrawerCashier): boolean {
  return cashier.membershipId
    ? shift.openedByMembershipId === cashier.membershipId
    : shift.openedByMembershipId === null && shift.openedByName === cashier.name;
}

export interface CashDrawerOperator {
  readonly membershipId: string | null;
  readonly name: string;
}

export interface CashDrawerSlots {
  /** Replace the selling screen with this while no shift is open (null once the drawer is counted). */
  readonly openScreen: ReactNode | null;
  /** The "End shift" button for the header (null while no shift is open). */
  readonly endShiftButton: ReactNode | null;
  readonly shift: LocalCashShift | null;
}

export interface CashDrawerGateProps {
  readonly bridge: CashDrawerBridge | undefined;
  readonly registerId: string | null;
  readonly currency: string;
  readonly operator: CashDrawerOperator;
  /** Null while there is no server session (offline PIN unlock): counts are kept for later. */
  readonly client: TenantCommerceClient | null;
  readonly online: boolean;
  /** A sale or return is in progress: the shift can't be ended and its end time waits for it. */
  readonly disabled?: boolean;
  readonly children: (slots: CashDrawerSlots) => ReactNode;
}

type Phase = "loading" | "ready" | "error";

/** Over / short / matches wording and tone for a difference (counted − expected). */
export function differenceLabel(
  differenceMinor: number | null,
  money: (minor: number) => string,
  t: (key: string, vars?: Record<string, string | number>) => string,
): { text: string; tone: "good" | "bad" | "warn" | "quiet" } {
  if (differenceMinor === null) return { text: t("drawer.notCounted"), tone: "quiet" };
  if (differenceMinor === 0) return { text: t("drawer.balanced"), tone: "good" };
  if (differenceMinor > 0)
    return { text: t("drawer.over", { amount: money(differenceMinor) }), tone: "warn" };
  return { text: t("drawer.short", { amount: money(-differenceMinor) }), tone: "bad" };
}

export function CashDrawerGate({
  bridge,
  registerId,
  currency,
  operator,
  client,
  online,
  disabled = false,
  children,
}: CashDrawerGateProps) {
  const { t, locale } = useI18n();
  const [phase, setPhase] = useState<Phase>("loading");
  const [shift, setShift] = useState<LocalCashShift | null>(null);
  const [lastClosed, setLastClosed] = useState<LocalCashShift | null>(null);
  const [endedShift, setEndedShift] = useState<EndedShift | null>(null);
  const [waiting, setWaiting] = useState(0);
  const [closing, setClosing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const syncing = useRef(false);
  const cashier = useMemo(
    () => ({ membershipId: operator.membershipId, name: operator.name }),
    [operator.membershipId, operator.name],
  );
  const money = useCallback(
    (minor: number) => formatMoney(minor, currency, locale),
    [currency, locale],
  );

  const refresh = useCallback(async () => {
    if (!bridge || !registerId) return;
    try {
      let current = await bridge.current(cashier);
      let ended: EndedShift | null = null;
      if (!current && client && online) {
        const server = await adoptServerShift(bridge, client, registerId, cashier).catch(
          () => null,
        );
        current = server?.shift ?? null;
        if (server?.endedToday?.closedAt)
          ended = { openedAt: server.endedToday.openedAt, closedAt: server.endedToday.closedAt };
      }
      const [recent, pending] = await Promise.all([
        bridge.recent(registerId, 200),
        bridge.pending(),
      ]);
      // The count on this till may not have reached the server yet.
      const local = recent.find((item) => item.closedAt !== null && belongsTo(item, cashier));
      if (local?.closedAt && (!ended || Date.parse(local.openedAt) > Date.parse(ended.openedAt)))
        ended = { openedAt: local.openedAt, closedAt: local.closedAt };
      setEndedShift(ended);
      setShift(current);
      setLastClosed(recent.find((item) => item.closedAt !== null) ?? null);
      setWaiting(pending.length);
      setPhase("ready");
    } catch {
      setPhase("error");
    }
  }, [bridge, registerId, client, online, cashier]);

  const sync = useCallback(async () => {
    if (!bridge || !client || !online || syncing.current) return;
    syncing.current = true;
    try {
      await syncCashDrawer(bridge, client);
    } catch {
      // A failed run is retried on the next tick; the saved counts are never lost.
    } finally {
      syncing.current = false;
    }
    const pending = await bridge.pending().catch(() => null);
    if (pending) setWaiting(pending.length);
  }, [bridge, client, online]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial read of the till's saved shift
    void refresh();
  }, [refresh]);

  useEffect(() => {
    // The end-of-day check runs on the till's clock, online or not.
    const timer = window.setInterval(() => setNow(Date.now()), CLOCK_EVERY_MS);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!bridge || !client || !online) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- send saved counts once back online
    void sync();
    const timer = window.setInterval(() => void sync(), SYNC_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [bridge, client, online, sync]);

  if (!bridge || !registerId)
    return <>{children({ openScreen: null, endShiftButton: null, shift: null })}</>;

  if (phase === "loading")
    return (
      <>
        {children({
          openScreen: <p className="inline-state">{t("drawer.loading")}</p>,
          endShiftButton: null,
          shift: null,
        })}
      </>
    );

  if (phase === "error")
    return (
      <>
        {children({
          openScreen: (
            <div className="cash-drawer-open">
              <p className="notice notice--error" role="alert">
                {t("drawer.loadFailed")}
              </p>
              <button type="button" className="button" onClick={() => void refresh()}>
                {t("drawer.retry")}
              </button>
            </div>
          ),
          endShiftButton: null,
          shift: null,
        })}
      </>
    );

  const end = shift ? shiftEndsAt(shift) : null;
  const timeUp = end !== null && now >= end.getTime();
  // Its own length ran out while the business day goes on.
  const lengthUp = timeUp && now < businessDayEnd(new Date(shift!.openedAt)).getTime();
  // One shift a day: after ending it, the cashier's next shift starts with the next business day.
  const nextShiftAt =
    !shift && endedShift && businessDay().oneShiftPerDay
      ? businessDayEnd(new Date(endedShift.openedAt))
      : null;
  const doneForToday = nextShiftAt !== null && now < nextShiftAt.getTime();

  const endShiftButton = shift ? (
    <div className="header-group header-group--drawer">
      <button
        type="button"
        className="button button--quiet"
        disabled={disabled || timeUp}
        onClick={() => setMoving(true)}
      >
        {t("drawer.move.button")}
      </button>
      <button
        type="button"
        className="button button--quiet"
        aria-label={t("drawer.endShiftAria")}
        disabled={disabled}
        onClick={() => setClosing(true)}
      >
        {t("drawer.endShift")}
      </button>
    </div>
  ) : null;

  const openScreen = shift ? (
    timeUp && !disabled ? (
      <div className="cash-drawer-open" role="alert">
        <h2>{t(lengthUp ? "drawer.shiftOverTitle" : "drawer.dayOverTitle")}</h2>
        <p className="muted">
          {t(lengthUp ? "drawer.shiftOverBody" : "drawer.dayOverBody", {
            name: shift.openedByName,
            time: formatDateTime(end!.toISOString(), locale),
          })}
        </p>
        <button type="button" className="button" onClick={() => setClosing(true)}>
          {t("drawer.dayOverButton")}
        </button>
      </div>
    ) : null
  ) : doneForToday ? (
    <div className="cash-drawer-open" role="status">
      <h2>{t("drawer.doneTodayTitle", { name: operator.name })}</h2>
      <p className="muted">
        {t("drawer.doneTodayBody", {
          ended: formatDateTime(endedShift!.closedAt, locale),
          next: formatDateTime(nextShiftAt!.toISOString(), locale),
        })}
      </p>
      <p className="insight-hint">{t("drawer.doneTodayHint")}</p>
      {waiting > 0 ? (
        <p className="insight-hint" role="status">
          {t("drawer.waiting", { count: waiting })}
        </p>
      ) : null}
    </div>
  ) : (
    <OpenDrawerForm
      bridge={bridge}
      registerId={registerId}
      currency={currency}
      operator={operator}
      lastClosed={lastClosed}
      waiting={waiting}
      onOpened={async (opened) => {
        setShift(opened);
        await sync();
      }}
    />
  );

  return (
    <>
      {children({ openScreen, endShiftButton, shift })}
      {moving && shift ? (
        <CashMoveDialog
          bridge={bridge}
          shift={shift}
          currency={currency}
          operator={operator}
          money={money}
          loadStaff={() => loadAdvanceStaff(client, shift.registerId, online)}
          onSaved={sync}
          onClose={() => setMoving(false)}
        />
      ) : null}
      {closing && shift ? (
        <CloseDrawerDialog
          bridge={bridge}
          shift={shift}
          currency={currency}
          operator={operator}
          canSend={Boolean(client && online)}
          send={sync}
          clockOutAll={
            client && online ? async () => (await client.clockOutAll({})).items.length : null
          }
          onFinished={() => {
            setClosing(false);
            void refresh();
          }}
          onCancel={() => setClosing(false)}
          money={money}
        />
      ) : null}
    </>
  );
}

function OpenDrawerForm({
  bridge,
  registerId,
  currency,
  operator,
  lastClosed,
  waiting,
  onOpened,
}: {
  bridge: CashDrawerBridge;
  registerId: string;
  currency: string;
  operator: CashDrawerOperator;
  lastClosed: LocalCashShift | null;
  waiting: number;
  onOpened: (shift: LocalCashShift) => Promise<void>;
}) {
  const { t, locale } = useI18n();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const start = new Date();
  const end = shiftEnd(start);
  const endsEarly = end.getTime() < businessDayEnd(start).getTime();

  async function submit(event: FormEvent) {
    event.preventDefault();
    const minor = parseMajorToMinor(amount);
    if (minor === null) {
      setError(t("drawer.invalidAmount"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const opened = await bridge.open({
        registerId,
        currency,
        openingCashMinor: minor,
        operatorMembershipId: operator.membershipId,
        operatorName: operator.name,
        note: note.trim() || null,
      });
      await onOpened(opened);
    } catch {
      setError(t("drawer.saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="cash-drawer-open" onSubmit={(event) => void submit(event)}>
      <h2>{t("drawer.openTitle", { name: operator.name })}</h2>
      <p className="muted">{t("drawer.openBody")}</p>
      <p className="insight-hint">
        {t(endsEarly ? "drawer.shiftEndsAt" : "drawer.dayEndsAt", {
          time: formatDateTime(end.toISOString(), locale),
        })}
      </p>
      {lastClosed?.countedCashMinor !== null && lastClosed?.countedCashMinor !== undefined ? (
        <p className="insight-hint">
          {t("drawer.lastClose", {
            amount: formatMoney(lastClosed.countedCashMinor, currency, locale),
            name: lastClosed.closedByName ?? "—",
          })}
        </p>
      ) : null}
      <label className="field">
        <span>{t("drawer.cashInDrawer", { symbol: currencySymbol(currency, locale) })}</span>
        <input
          autoFocus
          inputMode="decimal"
          placeholder="0.00"
          value={amount}
          disabled={busy}
          onChange={(event) => setAmount(event.target.value)}
        />
      </label>
      <label className="field">
        <span>{t("drawer.noteOptional")}</span>
        <input
          value={note}
          maxLength={500}
          disabled={busy}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      {error ? (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      ) : null}
      {waiting > 0 ? (
        <p className="insight-hint" role="status">
          {t("drawer.waiting", { count: waiting })}
        </p>
      ) : null}
      <button type="submit" className="button" disabled={busy || amount.trim() === ""}>
        {busy ? t("drawer.saving") : t("drawer.start")}
      </button>
    </form>
  );
}

function CloseDrawerDialog({
  bridge,
  shift,
  currency,
  operator,
  canSend,
  send,
  clockOutAll,
  onFinished,
  onCancel,
  money,
}: {
  bridge: CashDrawerBridge;
  shift: LocalCashShift;
  currency: string;
  operator: CashDrawerOperator;
  canSend: boolean;
  send: () => Promise<void>;
  /** Clocks out everyone still clocked in; null when there is no connection. Returns how many. */
  clockOutAll: (() => Promise<number>) | null;
  onFinished: () => void;
  onCancel: () => void;
  money: (minor: number) => string;
}) {
  const { t, locale } = useI18n();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ local: LocalCashShift; server: CashShift | null } | null>(
    null,
  );
  const [clockOutEveryone, setClockOutEveryone] = useState(false);
  const [clockedOut, setClockedOut] = useState<number | null>(null);
  const { printing, printBlocks } = usePrintReceipt();
  const reportRef = useRef<HTMLDivElement>(null);
  const identity = useMemo(() => cachedReceiptIdentity(), []);
  const design = receiptDesignOf(identity);
  const dialogRef = useModalA11y<HTMLFormElement>(() =>
    result ? onFinished() : busy ? undefined : onCancel(),
  );
  const minor = parseMajorToMinor(amount);
  // One shift a day: say that ending it now is final for today (not when the day is over anyway).
  const [oneShiftUntil] = useState(() => {
    const next = businessDayEnd(new Date(shift.openedAt));
    return businessDay().oneShiftPerDay && next.getTime() > Date.now() ? next : null;
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (result) {
      onFinished();
      return;
    }
    if (minor === null) {
      setError(t("drawer.invalidAmount"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const closed = await bridge.close({
        registerId: shift.registerId,
        shiftId: shift.id,
        countedCashMinor: minor,
        operatorMembershipId: operator.membershipId,
        operatorName: operator.name,
        note: note.trim() || null,
      });
      if (canSend) await send();
      const latest =
        (await bridge.recent(shift.registerId, 5)).find((item) => item.id === shift.id) ?? closed;
      const server = latest.closeSyncedAt ? serverView(latest) : null;
      setResult({ local: latest, server });
      if (clockOutEveryone && clockOutAll) setClockedOut(await clockOutAll().catch(() => null));
      // Print the end-of-shift report straight away when this till has a receipt printer.
      if (server) {
        const printer = await window.printing?.getPrinter().catch(() => null);
        if (printer?.enabled)
          void printBlocks({ blocks: composeShiftReport(server, identity, design, { t, locale }) });
      }
    } catch {
      setError(t("drawer.saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  const server = result?.server ?? null;
  const difference = server ? differenceLabel(server.differenceMinor, money, t) : null;

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t("drawer.endTitle")}
    >
      <form
        className="modal-card cash-drawer-close"
        ref={dialogRef}
        onSubmit={(event) => void submit(event)}
      >
        <div className="variant-dialog__head">
          <h3>{result ? t("drawer.resultTitle") : t("drawer.endTitle")}</h3>
        </div>
        <p className="insight-hint">
          {t("drawer.openedBy", {
            name: shift.openedByName,
            time: formatDateTime(shift.openedAt, locale),
            amount: money(shift.openingCashMinor),
          })}
        </p>
        {result ? (
          server ? (
            <dl className="cash-drawer-summary">
              <dt>{t("drawer.opening")}</dt>
              <dd>{money(server.openingCashMinor)}</dd>
              <dt>{t("drawer.cashSales")}</dt>
              <dd>+ {money(server.cashSalesMinor)}</dd>
              {server.cashCustomerPaymentsMinor ? (
                <>
                  <dt>{t("drawer.cashPayments")}</dt>
                  <dd>+ {money(server.cashCustomerPaymentsMinor)}</dd>
                </>
              ) : null}
              {server.cashRefundsMinor ? (
                <>
                  <dt>{t("drawer.cashRefunds")}</dt>
                  <dd>− {money(server.cashRefundsMinor)}</dd>
                </>
              ) : null}
              {server.cashInMinor ? (
                <>
                  <dt>{t("drawer.move.in")}</dt>
                  <dd>+ {money(server.cashInMinor)}</dd>
                </>
              ) : null}
              {server.cashOutMinor ? (
                <>
                  <dt>{t("drawer.move.out")}</dt>
                  <dd>− {money(server.cashOutMinor)}</dd>
                </>
              ) : null}
              <dt>{t("drawer.expected")}</dt>
              <dd>
                <strong>{money(server.expectedCashMinor)}</strong>
              </dd>
              <dt>{t("drawer.counted")}</dt>
              <dd>
                <strong>{money(server.countedCashMinor ?? 0)}</strong>
              </dd>
              <dt>{t("drawer.difference")}</dt>
              <dd>
                <span className={`pill pill--${difference!.tone}`}>{difference!.text}</span>
              </dd>
            </dl>
          ) : (
            <>
              <p>
                {t("drawer.counted")}: <strong>{money(result.local.countedCashMinor ?? 0)}</strong>
              </p>
              <p className="notice notice--warning" role="status">
                {result.local.lastSyncError
                  ? t("drawer.syncError", { message: result.local.lastSyncError })
                  : t("drawer.offlineResult")}
              </p>
            </>
          )
        ) : (
          <>
            <p className="muted">{t("drawer.endBody")}</p>
            {oneShiftUntil ? (
              <p className="notice notice--warning">
                {t("drawer.endOneShift", {
                  name: shift.openedByName,
                  time: formatDateTime(oneShiftUntil.toISOString(), locale),
                })}
              </p>
            ) : null}
            <label className="field">
              <span>{t("drawer.cashInDrawer", { symbol: currencySymbol(currency, locale) })}</span>
              <input
                autoFocus
                inputMode="decimal"
                placeholder="0.00"
                value={amount}
                disabled={busy}
                onChange={(event) => setAmount(event.target.value)}
              />
            </label>
            <label className="field">
              <span>{t("drawer.noteOptional")}</span>
              <input
                value={note}
                maxLength={500}
                disabled={busy}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
            {clockOutAll ? (
              <label className="field settings-check">
                <input
                  type="checkbox"
                  checked={clockOutEveryone}
                  disabled={busy}
                  onChange={(event) => setClockOutEveryone(event.target.checked)}
                />
                <span>{t("drawer.clockOutAll")}</span>
              </label>
            ) : null}
          </>
        )}
        {result && clockedOut !== null ? (
          <p className="insight-hint" role="status">
            {t("drawer.clockedOut", { count: clockedOut })}
          </p>
        ) : null}
        {result && !server ? <p className="insight-hint">{t("drawer.reportLater")}</p> : null}
        {server ? (
          <div ref={reportRef} hidden>
            <BlocksPaper blocks={composeShiftReport(server, identity, design, { t, locale })} />
          </div>
        ) : null}
        {error ? (
          <p className="notice notice--error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="cash-drawer-close__actions">
          {result ? (
            <>
              {server ? (
                <button
                  type="button"
                  className="button button--quiet"
                  disabled={printing}
                  onClick={() =>
                    void printBlocks({
                      blocks: composeShiftReport(server, identity, design, { t, locale }),
                      paper: reportRef.current?.querySelector<HTMLElement>(".receipt-paper"),
                    })
                  }
                >
                  {t("drawer.printReport")}
                </button>
              ) : null}
              <button type="submit" className="button">
                {t("drawer.done")}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="button button--quiet"
                disabled={busy}
                onClick={onCancel}
              >
                {t("common.cancel")}
              </button>
              <button type="submit" className="button" disabled={busy || minor === null}>
                {busy
                  ? t("drawer.ending")
                  : minor === null
                    ? t("drawer.endShift")
                    : t("drawer.confirmEnd", { amount: money(minor) })}
              </button>
            </>
          )}
        </div>
      </form>
    </div>
  );
}

const MOVE_REASONS: Record<CashMovementKind, readonly string[]> = {
  in: ["drawer.move.reason.change", "drawer.move.reason.float"],
  out: ["drawer.move.reason.expense", "drawer.move.reason.bank", "drawer.move.reason.supplier"],
};

/**
 * Cash in / cash out during the shift (like Modar's Cash In / Cash Out), saved on the till first. Common
 * reasons are chips (themed, unlike the browser's own suggestion list). Cash out can be a staff advance
 * (سلفة, SDK 0.86): pick the person and the server deducts the amount from their pay for that period.
 */
export function CashMoveDialog({
  bridge,
  shift,
  currency,
  operator,
  money,
  loadStaff,
  onSaved,
  onClose,
}: {
  bridge: CashDrawerBridge;
  shift: LocalCashShift;
  currency: string;
  operator: CashDrawerOperator;
  money: (minor: number) => string;
  /** Who can get an advance: the till's list, or the copy kept on this till when offline. */
  loadStaff: () => Promise<{ staff: AdvanceStaff[]; fromCache: boolean }>;
  /** Sends the saved move on; resolves when the server has answered (or there is no connection). */
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const [kind, setKind] = useState<CashMovementKind>("out");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  // Staff advance: the person picked (null until chosen); `advance` is true while that option is on.
  const [advance, setAdvance] = useState(false);
  const [advanceFor, setAdvanceFor] = useState<AdvanceStaff | null>(null);
  const [staff, setStaff] = useState<AdvanceStaff[] | null>(null);
  const [staffFromCache, setStaffFromCache] = useState(false);
  const [staffQuery, setStaffQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [moves, setMoves] = useState<readonly LocalCashMovement[]>([]);
  const [leaving, setLeaving] = useState(false);
  const minor = parseMajorToMinor(amount);
  // Cash that was typed but never recorded leaves the drawer short with no trace, so closing asks first.
  function close() {
    if (busy) return;
    if (amount.trim() !== "" && !leaving) setLeaving(true);
    else onClose();
  }
  const dialogRef = useModalA11y<HTMLFormElement>(close);

  const load = useCallback(async () => {
    setMoves(await bridge.movements(shift.id).catch(() => []));
  }, [bridge, shift.id]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the shift's saved moves
    void load();
  }, [load]);

  function chooseAdvance() {
    setAdvance(true);
    setAdvanceFor(null);
    setError(null);
    if (staff === null) {
      void loadStaff()
        .then((result) => {
          setStaff(result.staff);
          setStaffFromCache(result.fromCache);
        })
        .catch(() => setStaff([]));
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (minor === null || minor < 1) {
      setError(t("drawer.invalidAmount"));
      return;
    }
    if (advance) {
      if (!advanceFor) {
        setError(t("drawer.advance.pickStaff"));
        return;
      }
      const note = reason.trim();
      const advanceReason = (
        note
          ? t("drawer.advance.reasonWithNote", { name: advanceFor.name, note })
          : t("drawer.advance.reason", { name: advanceFor.name })
      ).slice(0, 200);
      if (await record("out", minor, advanceReason, advanceFor)) {
        setAmount("");
        setReason("");
        setAdvance(false);
        setAdvanceFor(null);
      }
      return;
    }
    if (!reason.trim()) {
      setError(t("drawer.move.reasonRequired"));
      return;
    }
    if (await record(kind, minor, reason.trim())) {
      setAmount("");
      setReason("");
    }
  }

  async function record(
    moveKind: CashMovementKind,
    amountMinor: number,
    moveReason: string,
    advanceTo: AdvanceStaff | null = null,
  ): Promise<boolean> {
    setBusy(true);
    setError(null);
    setLeaving(false);
    try {
      const saved = await bridge.recordMovement({
        shiftId: shift.id,
        registerId: shift.registerId,
        kind: moveKind,
        amountMinor,
        reason: moveReason,
        operatorMembershipId: operator.membershipId,
        operatorName: operator.name,
        ...(advanceTo
          ? { advanceMembershipId: advanceTo.membershipId, advanceName: advanceTo.name }
          : {}),
      });
      await onSaved();
      const latest = await bridge.movements(shift.id).catch(() => []);
      setMoves(latest);
      // The server refuses cash out of more than the drawer holds; say so while the cash is in hand.
      const refused = latest.find((move) => move.id === saved.id)?.lastSyncError;
      if (refused) setError(t("drawer.move.refusedBody", { message: refused }));
      return !refused;
    } catch {
      setError(t("drawer.saveFailed"));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const undoReason = (move: LocalCashMovement) =>
    t("drawer.move.undoReason", { reason: move.reason }).slice(0, 200);
  const undoPrefix = t("drawer.move.undoReason", { reason: "" }).trim();
  const isUndone = (move: LocalCashMovement) =>
    moves.some(
      (other) =>
        other.kind !== move.kind &&
        other.amountMinor === move.amountMinor &&
        other.reason === undoReason(move) &&
        other.occurredAt >= move.occurredAt &&
        !other.lastSyncError,
    );

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t("drawer.move.title")}
    >
      <form
        className="modal-card cash-drawer-close"
        ref={dialogRef}
        onSubmit={(event) => void submit(event)}
      >
        <div className="variant-dialog__head">
          <h3>{t("drawer.move.title")}</h3>
        </div>
        <div className="cash-move-kind" role="radiogroup" aria-label={t("drawer.move.title")}>
          {(["in", "out"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={kind === value}
              className={`category-chip${kind === value ? " category-chip--active" : ""}`}
              onClick={() => {
                setKind(value);
                if (value === "in") {
                  setAdvance(false);
                  setAdvanceFor(null);
                }
              }}
            >
              {value === "in" ? t("drawer.move.in") : t("drawer.move.out")}
            </button>
          ))}
        </div>
        <p className="insight-hint">
          {advance
            ? t("drawer.advance.hint")
            : kind === "in"
              ? t("drawer.move.inHint")
              : t("drawer.move.outHint")}
        </p>
        <label className="field">
          <span>{t("drawer.move.amount", { symbol: currencySymbol(currency, locale) })}</span>
          <input
            autoFocus
            inputMode="decimal"
            placeholder="0.00"
            value={amount}
            disabled={busy}
            onChange={(event) => {
              setAmount(event.target.value);
              setLeaving(false);
            }}
          />
        </label>
        <div className="cash-move-reasons" role="group" aria-label={t("drawer.move.quickReasons")}>
          {MOVE_REASONS[kind].map((key) => (
            <button
              key={key}
              type="button"
              className={`category-chip${!advance && reason === t(key) ? " category-chip--active" : ""}`}
              disabled={busy}
              onClick={() => {
                setAdvance(false);
                setAdvanceFor(null);
                setReason(t(key));
              }}
            >
              {t(key)}
            </button>
          ))}
          {kind === "out" ? (
            <button
              type="button"
              className={`category-chip${advance ? " category-chip--active" : ""}`}
              aria-pressed={advance}
              disabled={busy}
              data-testid="cash-move-advance"
              onClick={chooseAdvance}
            >
              {t("drawer.advance.option")}
            </button>
          ) : null}
        </div>
        {advance ? (
          <div className="cash-advance-staff" data-testid="cash-advance-staff">
            <span className="cash-advance-staff__label">{t("drawer.advance.who")}</span>
            {staff === null ? (
              <p className="muted">{t("drawer.advance.loading")}</p>
            ) : staff.length === 0 ? (
              <p className="notice notice--warning">{t("drawer.advance.noStaff")}</p>
            ) : (
              <>
                {staff.length > 6 ? (
                  <input
                    className="search-input"
                    placeholder={t("drawer.advance.search")}
                    aria-label={t("drawer.advance.search")}
                    value={staffQuery}
                    onChange={(event) => setStaffQuery(event.target.value)}
                  />
                ) : null}
                <div
                  className="cash-advance-staff__list"
                  role="radiogroup"
                  aria-label={t("drawer.advance.who")}
                >
                  {staff
                    .filter((person) =>
                      person.name.toLowerCase().includes(staffQuery.trim().toLowerCase()),
                    )
                    .map((person) => (
                      <button
                        key={person.membershipId}
                        type="button"
                        role="radio"
                        aria-checked={advanceFor?.membershipId === person.membershipId}
                        className={`category-chip${advanceFor?.membershipId === person.membershipId ? " category-chip--active" : ""}`}
                        disabled={busy}
                        data-testid={`cash-advance-${person.membershipId}`}
                        onClick={() => {
                          setAdvanceFor(person);
                          setError(null);
                        }}
                      >
                        {person.name}
                      </button>
                    ))}
                </div>
                {staffFromCache ? <p className="muted">{t("drawer.advance.offlineList")}</p> : null}
              </>
            )}
          </div>
        ) : null}
        <label className="field">
          <span>{advance ? t("drawer.advance.note") : t("drawer.move.reason")}</span>
          <input
            value={reason}
            maxLength={150}
            disabled={busy}
            data-testid="cash-move-reason"
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        {error ? (
          <p className="notice notice--error" role="alert">
            {error}
          </p>
        ) : null}
        {moves.length > 0 ? (
          <ul className="cash-move-list" aria-label={t("drawer.move.list")}>
            {moves.map((move) => (
              <li key={move.id}>
                <span className={`pill pill--${move.kind === "in" ? "good" : "warn"}`}>
                  {move.kind === "in" ? t("drawer.move.in") : t("drawer.move.out")}
                </span>{" "}
                {move.advanceMembershipId ? (
                  <span className="pill cash-advance-pill">{t("drawer.advance.pill")}</span>
                ) : null}{" "}
                <strong>{money(move.amountMinor)}</strong> · {move.reason} ·{" "}
                <span className="muted">{formatDateTime(move.occurredAt, locale)}</span>{" "}
                {move.lastSyncError ? (
                  <span className="pill pill--bad" title={move.lastSyncError}>
                    {t("drawer.move.refused")}
                  </span>
                ) : move.reason.startsWith(undoPrefix) ? null : isUndone(move) ? (
                  <span className="pill">{t("drawer.move.undone")}</span>
                ) : (
                  <button
                    type="button"
                    className="chip-button"
                    disabled={busy}
                    onClick={() =>
                      void record(
                        move.kind === "in" ? "out" : "in",
                        move.amountMinor,
                        undoReason(move),
                        // Undoing an advance hands it back: the server removes that deduction.
                        move.advanceMembershipId
                          ? { membershipId: move.advanceMembershipId, name: move.advanceName ?? "" }
                          : null,
                      )
                    }
                  >
                    {t("drawer.move.undo")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : null}
        {leaving && amount.trim() !== "" ? (
          <p className="notice notice--warning" role="alert">
            {t("drawer.move.unsaved", { amount: minor === null ? amount : money(minor) })}
          </p>
        ) : null}
        <div className="cash-drawer-close__actions">
          <button type="button" className="button button--quiet" disabled={busy} onClick={close}>
            {leaving && amount.trim() !== "" ? t("drawer.move.discard") : t("drawer.done")}
          </button>
          <button
            type="submit"
            className="button"
            disabled={busy || minor === null || (advance && !advanceFor)}
          >
            {busy
              ? t("drawer.saving")
              : minor === null
                ? t("drawer.move.save")
                : advance && advanceFor
                  ? t("drawer.advance.save", { amount: money(minor), name: advanceFor.name })
                  : kind === "in"
                    ? t("drawer.move.saveIn", { amount: money(minor) })
                    : t("drawer.move.saveOut", { amount: money(minor) })}
          </button>
        </div>
      </form>
    </div>
  );
}
