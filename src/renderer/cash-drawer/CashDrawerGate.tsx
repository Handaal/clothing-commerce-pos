import type { CashShift, TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import type { CashDrawerBridge, LocalCashShift } from "../../shared/cash-drawer";
import { formatDateTime } from "../format";
import { currencySymbol, formatMoney, parseMajorToMinor } from "../money";
import { useI18n } from "../shell/i18n";
import { useModalA11y } from "../shell/useModalA11y";
import { adoptServerShift, serverView, syncCashDrawer } from "./sync";

// The till cash drawer count. Before the first sale of a shift the cashier counts the cash in the drawer
// (the gate shows `openScreen` in place of the selling screen until they do); "End shift" asks them to
// count it again and then shows whether it matches what should be there. Counts are saved on the till
// first, so this works offline, and sent to the API whenever there is a connection. The expected amount
// is only shown after the count is entered (a blind count), so the count is honest.

const SYNC_EVERY_MS = 30_000;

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
  /** Stops the gate while a sale or return must not be interrupted. */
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
  const [waiting, setWaiting] = useState(0);
  const [closing, setClosing] = useState(false);
  const syncing = useRef(false);
  const money = useCallback(
    (minor: number) => formatMoney(minor, currency, locale),
    [currency, locale],
  );

  const refresh = useCallback(async () => {
    if (!bridge || !registerId) return;
    try {
      let current = await bridge.current(registerId);
      if (!current && client && online)
        current = await adoptServerShift(bridge, client, registerId).catch(() => null);
      const [recent, pending] = await Promise.all([bridge.recent(registerId, 5), bridge.pending()]);
      setShift(current);
      setLastClosed(recent.find((item) => item.closedAt !== null) ?? null);
      setWaiting(pending.length);
      setPhase("ready");
    } catch {
      setPhase("error");
    }
  }, [bridge, registerId, client, online]);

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

  const endShiftButton = shift ? (
    <button
      type="button"
      className="button button--quiet"
      aria-label={t("drawer.endShiftAria")}
      disabled={disabled}
      onClick={() => setClosing(true)}
    >
      {t("drawer.endShift")}
    </button>
  ) : null;

  const openScreen = shift ? null : (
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
      {closing && shift ? (
        <CloseDrawerDialog
          bridge={bridge}
          shift={shift}
          currency={currency}
          operator={operator}
          canSend={Boolean(client && online)}
          send={sync}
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
      <h2>{t("drawer.openTitle")}</h2>
      <p className="muted">{t("drawer.openBody")}</p>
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
  const dialogRef = useModalA11y<HTMLFormElement>(() =>
    result ? onFinished() : busy ? undefined : onCancel(),
  );
  const minor = parseMajorToMinor(amount);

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
          </>
        )}
        {error ? (
          <p className="notice notice--error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="cash-drawer-close__actions">
          {result ? (
            <button type="submit" className="button">
              {t("drawer.done")}
            </button>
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
