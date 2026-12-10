import type { CashShift, CashShiftReportResponse } from "@shifted/clothing-commerce-sdk";
import { useEffect, useMemo, useRef, useState } from "react";

import type { CashDrawerBridge } from "../../shared/cash-drawer";
import { differenceLabel } from "../cash-drawer/CashDrawerGate";
import { formatDateTime } from "../format";
import { BUSINESS_CURRENCY, formatMoney } from "../money";
import { cachedReceiptIdentity, receiptDesignOf } from "../pos/receipt-identity";
import { composeShiftReport } from "../receipt/compose";
import { usePrintReceipt } from "../receipt/print";
import { BlocksPaper } from "../receipt/ReceiptPaper";
import { useI18n } from "../shell/i18n";

// Cash drawer by shift: for every cashier's shift in the period (business days), the cash counted at the
// start and the end, what should have been in the drawer (start + their cash sales + cash they took on
// customer balances − cash they gave back for returns) and the difference, flagged over / short. A shift
// still open after its business day ended is flagged. Counts still waiting on a till to be sent
// are mentioned so the owner knows the list may grow.

export function CashDrawerReport({
  data,
  bridge,
}: {
  data: CashShiftReportResponse;
  bridge?: CashDrawerBridge;
}) {
  const { t, locale } = useI18n();
  const [waiting, setWaiting] = useState(0);
  const { printing, printBlocks } = usePrintReceipt();
  const [printingShift, setPrintingShift] = useState<CashShift | null>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const identity = useMemo(() => cachedReceiptIdentity(), []);
  const design = receiptDesignOf(identity);
  const reportOf = (shift: CashShift) => composeShiftReport(shift, identity, design, { t, locale });
  // Reprint the end-of-shift report: render its paper (for the system print dialog) and print it.
  useEffect(() => {
    if (!printingShift) return;
    void printBlocks({
      blocks: composeShiftReport(printingShift, identity, design, { t, locale }),
      paper: paperRef.current?.querySelector<HTMLElement>(".receipt-paper"),
    }).finally(() => setPrintingShift(null));
  }, [printingShift, printBlocks, identity, design, t, locale]);
  useEffect(() => {
    let active = true;
    void bridge
      ?.pending()
      .then((items) => active && setWaiting(items.length))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [bridge]);

  const currency = data.shifts[0]?.currency ?? BUSINESS_CURRENCY;
  const shifts = useMemo(
    () => data.shifts.filter((shift) => shift.currency === currency),
    [data, currency],
  );
  const money = (minor: number) => formatMoney(minor, currency, locale);
  const totals = useMemo(() => {
    const counted = shifts.filter((shift) => shift.differenceMinor !== null);
    return {
      counted: counted.length,
      over: counted.reduce((sum, s) => sum + Math.max(0, s.differenceMinor ?? 0), 0),
      short: counted.reduce((sum, s) => sum + Math.max(0, -(s.differenceMinor ?? 0)), 0),
      mismatched: counted.filter((s) => s.differenceMinor !== 0).length,
      uncounted: shifts.filter((s) => s.status !== "open" && s.differenceMinor === null).length,
      open: shifts.filter((s) => s.status === "open").length,
    };
  }, [shifts]);

  const status = (shift: CashShift) =>
    shift.status === "open"
      ? shift.overdue
        ? { text: t("drawer.report.dayOver"), tone: "bad" as const }
        : { text: t("drawer.stillOpen"), tone: "quiet" as const }
      : differenceLabel(shift.differenceMinor, money, t);

  return (
    <div className="cash-drawer-report">
      <p className="insight-hint">{t("drawer.report.hint")}</p>
      {waiting > 0 ? (
        <p className="notice notice--warning" role="status">
          {t("drawer.waiting", { count: waiting })}
        </p>
      ) : null}
      <div className="staff-stats">
        <div className="staff-stat staff-stat--accent">
          <span>{t("drawer.report.shifts")}</span>
          <strong>{shifts.length}</strong>
          <small className="insight-hint">
            {t("drawer.report.openUncounted", { open: totals.open, uncounted: totals.uncounted })}
          </small>
        </div>
        <div className="staff-stat">
          <span>{t("drawer.report.mismatched")}</span>
          <strong>
            {totals.mismatched} / {totals.counted}
          </strong>
        </div>
        <div className="staff-stat">
          <span>{t("drawer.report.totalShort")}</span>
          <strong>{money(totals.short)}</strong>
        </div>
        <div className="staff-stat">
          <span>{t("drawer.report.totalOver")}</span>
          <strong>{money(totals.over)}</strong>
        </div>
      </div>
      {shifts.length === 0 ? (
        <p className="inline-state">{t("drawer.report.empty")}</p>
      ) : (
        <div className="table-scroll">
          <table className="staff-table cash-drawer-table">
            <thead>
              <tr>
                <th>{t("drawer.report.cashier")}</th>
                <th>{t("drawer.report.started")}</th>
                <th>{t("drawer.report.ended")}</th>
                <th>{t("drawer.opening")}</th>
                <th>{t("drawer.cashSales")}</th>
                <th>{t("drawer.cashPayments")}</th>
                <th>{t("drawer.cashRefunds")}</th>
                <th>{t("drawer.expected")}</th>
                <th>{t("drawer.counted")}</th>
                <th>{t("drawer.difference")}</th>
                <th aria-label={t("drawer.printReport")} />
              </tr>
            </thead>
            <tbody>
              {shifts.map((shift) => {
                const label = status(shift);
                return (
                  <tr key={shift.id}>
                    <td>
                      <strong>
                        {shift.shiftNumber ? `#${shift.shiftNumber} · ` : ""}
                        {shift.cashierName ?? shift.openedByName ?? "—"}
                      </strong>
                      <small className="insight-hint">
                        {shift.registerName} · {shift.branchName}
                      </small>
                    </td>
                    <td>
                      {formatDateTime(shift.openedAt, locale)}
                      <small className="insight-hint">{shift.openedByName ?? "—"}</small>
                    </td>
                    <td>
                      {shift.closedAt ? formatDateTime(shift.closedAt, locale) : "—"}
                      <small className="insight-hint">{shift.closedByName ?? ""}</small>
                    </td>
                    <td>{money(shift.openingCashMinor)}</td>
                    <td>{money(shift.cashSalesMinor)}</td>
                    <td>
                      {shift.cashCustomerPaymentsMinor
                        ? money(shift.cashCustomerPaymentsMinor)
                        : "—"}
                    </td>
                    <td>
                      {shift.cashRefundsMinor ? `−${money(shift.cashRefundsMinor)}` : "—"}
                      {shift.cashInMinor || shift.cashOutMinor ? (
                        <small className="insight-hint">
                          {t("drawer.report.moves", {
                            in: money(shift.cashInMinor),
                            out: money(shift.cashOutMinor),
                          })}
                        </small>
                      ) : null}
                    </td>
                    <td>
                      <strong>{money(shift.expectedCashMinor)}</strong>
                    </td>
                    <td>
                      {shift.countedCashMinor === null ? "—" : money(shift.countedCashMinor)}
                      {shift.closingNote ? (
                        <small className="insight-hint">{shift.closingNote}</small>
                      ) : null}
                    </td>
                    <td>
                      <span className={`pill pill--${label.tone}`}>{label.text}</span>
                    </td>
                    <td>
                      {shift.status !== "open" ? (
                        <button
                          type="button"
                          className="chip-button"
                          disabled={printing || printingShift !== null}
                          onClick={() => setPrintingShift(shift)}
                        >
                          {t("drawer.report.print")}
                        </button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {printingShift ? (
        <div ref={paperRef} hidden>
          <BlocksPaper blocks={reportOf(printingShift)} />
        </div>
      ) : null}
    </div>
  );
}
