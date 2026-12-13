import type {
  Adjustment,
  AttendanceEntry,
  LeaveEntry,
  PayrollReportResponse,
  PayrollRow,
  PayrollSettings,
  StaffSummary,
  TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { PosAuthBridge, PosUser } from "../../shared/pos-auth";
import { useExportSource } from "../export/ExportContext";
import { rangeSubtitle } from "../export/helpers";
import { classifyCommerceError } from "../commerce/errors";
import { PayrollCyclePanel } from "./PayrollCyclePanel";
import { TeamPanel } from "./TeamPanel";
import { currencySymbol, formatMoney, minorToMajorInput, parseMajorToMinor } from "../money";
import { formatDate, formatDateTime } from "../format";
import { DatePicker } from "../shell/DatePicker";
import { DateRangeFilter } from "../shell/DateRangeFilter";
import { useI18n, type TVars } from "../shell/i18n";
import { DateTimeField } from "../shell/DateTimeField";
import { Icons } from "../shell/icons";
import { RowMenu } from "../shell/RowMenu";
import { WhenChanged } from "../shell/SaveBar";
import { Select } from "../shell/Select";
import { SkeletonTable } from "../shell/Skeleton";
import { useToast } from "../shell/Toast";
import { useModalA11y } from "../shell/useModalA11y";

type T = (key: string, vars?: TVars) => string;

// ── date helpers (local calendar dates, YYYY-MM-DD) ──────────────────────────
const isoDate = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const todayISO = (): string => isoDate(new Date());
/** Pay is agreed by the month, so the page opens on this month. */
const monthStartISO = (): string => `${todayISO().slice(0, 8)}01`;
const daysAgoISO = (n: number): string => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return isoDate(d);
};
// ISO ↔ DateTimeField value (local wall-clock, no seconds).
const toLocalInput = (iso: string | null): string => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromLocalInput = (local: string): string | null => {
  if (!local) return null;
  const d = new Date(local);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const fmtMinutes = (min: number | null, t: T): string => {
  if (min == null) return "—";
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h > 0 ? t("staff.hoursMinutes", { h, m }) : t("staff.minutes", { m });
};

type EntryEdit = {
  id?: string;
  membershipId: string;
  clockIn: string;
  clockOut: string;
};
type AdjEdit = {
  membershipId: string;
  name: string;
  type: "bonus" | "deduction";
  amount: string;
  reason: string;
  date: string;
};
type CompEdit = {
  membershipId: string;
  name: string;
  base: string;
  overtime: string;
  normalHours: string;
  employedFrom: string;
};
type SettingsEdit = {
  normalHours: string;
  shiftDurationHours: string;
  leaveGraceMinutes: string;
  leaveDeduction: string;
};

/** Which tab of the Staff page is showing. */
export type StaffView = "team" | "attendance" | "payroll";

export function StaffAttendance({
  view,
  client,
  currency,
  branchId,
  rosterBridge,
  operator = null,
}: {
  view: StaffView;
  client: TenantCommerceClient;
  currency: string;
  branchId: string | null;
  rosterBridge?: PosAuthBridge;
  operator?: PosUser | null;
}) {
  const { t, locale } = useI18n();
  const [from, setFrom] = useState(monthStartISO());
  const [to, setTo] = useState(todayISO());
  const [payroll, setPayroll] = useState<PayrollReportResponse>({
    items: [],
    totals: {
      baseSalaryMinor: 0,
      overtimeAmountMinor: 0,
      bonusMinor: 0,
      deductionMinor: 0,
      leaveDeductionMinor: 0,
      netPayMinor: 0,
    },
  });
  const [adjustments, setAdjustments] = useState<Adjustment[]>([]);
  const [leaves, setLeaves] = useState<LeaveEntry[]>([]);
  const [entries, setEntries] = useState<AttendanceEntry[]>([]);
  const [staff, setStaff] = useState<StaffSummary[]>([]);
  const [settings, setSettings] = useState<PayrollSettings>({
    normalHours: 0,
    shiftDurationHours: 9,
    leaveGraceMinutes: 15,
    leaveDeductionPerHourMinor: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const [entryEdit, setEntryEdit] = useState<EntryEdit | null>(null);
  const [adjEdit, setAdjEdit] = useState<AdjEdit | null>(null);
  const [compEdit, setCompEdit] = useState<CompEdit | null>(null);
  const [settingsEdit, setSettingsEdit] = useState<SettingsEdit | null>(null);
  // Bumped after adding a staff member to re-run the roster load.
  const [staffNonce, setStaffNonce] = useState(0);

  const money = useCallback(
    (minor: number) => formatMoney(minor, currency, locale),
    [currency, locale],
  );

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [report, adj, lv, recent, ps] = await Promise.all([
        client.getPayrollReport({ from, to }),
        client.listAdjustments({ from, to }),
        client.listLeaves({ from, to }),
        client.listAttendance({ limit: 50 }),
        client.getPayrollSettings(),
      ]);
      setPayroll(report);
      setAdjustments(adj.items);
      setLeaves(lv.items);
      setEntries(recent.items);
      setSettings(ps);
    } catch (err) {
      setError(classifyCommerceError(err).message);
    } finally {
      setLoading(false);
    }
  }, [client, from, to]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load reads external attendance data
    void reload();
  }, [reload]);
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const all: StaffSummary[] = [];
        let cursor: string | undefined;
        do {
          const page = await client.listStaff({ limit: 100, cursor });
          all.push(...page.items);
          cursor = page.pageInfo.nextCursor ?? undefined;
        } while (cursor && active);
        if (active) setStaff(all);
      } catch {
        // The payroll and attendance reads report their own failures independently.
      }
    })();
    return () => {
      active = false;
    };
  }, [client, staffNonce]);

  // A salary always puts the person on payroll, so anyone missing here (or at zero) has none yet.
  const salaried = useMemo(
    () => new Set(payroll.items.filter((r) => r.baseSalaryMinor > 0).map((r) => r.membershipId)),
    [payroll.items],
  );
  const roleByMember = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of staff) m.set(s.membershipId, s.roles.map((r) => r.roleName).join(", "));
    return m;
  }, [staff]);
  const nameByMember = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of staff) m.set(s.membershipId, s.displayName ?? t("staff.member"));
    for (const r of payroll.items)
      if (r.memberDisplayName && !m.has(r.membershipId)) m.set(r.membershipId, r.memberDisplayName);
    return m;
  }, [staff, payroll.items, t]);
  const displayName = (membershipId: string, fallback?: string | null): string =>
    nameByMember.get(membershipId) ?? fallback ?? t("staff.member");

  // Members currently clocked in (derived from the recent entry log).
  const openMembers = useMemo(
    () => new Set(entries.filter((e) => e.clockOut === null).map((e) => e.membershipId)),
    [entries],
  );
  const totalHours = payroll.items.reduce((s, r) => s + r.workedHours, 0);

  const quick = (days: number) => {
    setFrom(daysAgoISO(days));
    setTo(todayISO());
  };

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await action();
      toast.success(done);
      await reload();
    } catch (err) {
      toast.error(classifyCommerceError(err).message);
    } finally {
      setBusy(false);
    }
  };

  const saveEntry = () => {
    if (!entryEdit) return;
    const clockIn = fromLocalInput(entryEdit.clockIn);
    if (!clockIn) {
      toast.error(t("staff.err.clockIn"));
      return;
    }
    const clockOut = entryEdit.clockOut ? fromLocalInput(entryEdit.clockOut) : null;
    void run(async () => {
      if (entryEdit.id) {
        await client.updateAttendanceEntry({ entryId: entryEdit.id, clockIn, clockOut });
      } else {
        await client.addAttendanceEntry({
          membershipId: entryEdit.membershipId,
          branchId,
          clockIn,
          clockOut,
        });
      }
      setEntryEdit(null);
    }, t("staff.ok.entrySaved"));
  };

  const saveAdjustment = () => {
    if (!adjEdit) return;
    const amountMinor = parseMajorToMinor(adjEdit.amount);
    if (amountMinor === null) {
      toast.error(t("staff.err.amount"));
      return;
    }
    void run(async () => {
      await client.createAdjustment({
        membershipId: adjEdit.membershipId,
        type: adjEdit.type,
        amountMinor,
        reason: adjEdit.reason.trim() || null,
        effectiveDate: adjEdit.date || undefined,
      });
      setAdjEdit(null);
    }, t("staff.ok.adjAdded"));
  };

  const saveCompensation = () => {
    if (!compEdit) return;
    const base = parseMajorToMinor(compEdit.base);
    const overtime = parseMajorToMinor(compEdit.overtime);
    const normalHours = Number(compEdit.normalHours);
    if (base === null || overtime === null || !Number.isFinite(normalHours) || normalHours < 0) {
      toast.error(t("staff.err.comp"));
      return;
    }
    void run(async () => {
      await client.setCompensation({
        membershipId: compEdit.membershipId,
        baseSalaryMinor: base,
        overtimeRateMinor: overtime,
        normalHours,
        currency,
        ...(compEdit.employedFrom ? { employedFrom: compEdit.employedFrom } : {}),
      });
      setCompEdit(null);
    }, t("staff.ok.compUpdated"));
  };

  const saveSettings = () => {
    if (!settingsEdit) return;
    const normalHours = Number(settingsEdit.normalHours);
    const shift = Number(settingsEdit.shiftDurationHours);
    const grace = Number(settingsEdit.leaveGraceMinutes);
    const leaveDeduction = parseMajorToMinor(settingsEdit.leaveDeduction || "0");
    if (
      !Number.isFinite(normalHours) ||
      normalHours < 0 ||
      !Number.isFinite(shift) ||
      shift <= 0 ||
      !Number.isInteger(grace) ||
      grace < 0 ||
      grace > 1440 ||
      leaveDeduction === null
    ) {
      toast.error(t("staff.err.settings"));
      return;
    }
    void run(async () => {
      await client.updatePayrollSettings({
        normalHours,
        shiftDurationHours: shift,
        leaveGraceMinutes: grace,
        leaveDeductionPerHourMinor: leaveDeduction,
      });
      setSettingsEdit(null);
    }, t("staff.ok.settingsSaved"));
  };

  // Export (PDF / Excel) from the header menu: the payroll for the period, like shifted-cafe-v2's
  // attendance export.
  useExportSource(() => {
    const money = (minor: number, cur: string) => formatMoney(minor, cur, locale);
    const cur = payroll.items[0]?.currency ?? currency;
    const sum = (pick: (row: (typeof payroll.items)[number]) => number) =>
      payroll.items.reduce((total, row) => total + pick(row), 0);
    return {
      title: t("staff.title"),
      subtitle: rangeSubtitle(from, to, t),
      filename: `payroll ${from}_${to}`,
      landscape: true,
      sections: [
        {
          head: [
            t("staff.col.employee"),
            t("staff.col.role"),
            t("staff.col.workedHours"),
            t("staff.col.workedDays"),
            t("staff.col.overtimeHours"),
            t("staff.col.base"),
            t("staff.col.overtime"),
            t("staff.col.bonus"),
            t("staff.col.deductions"),
            t("staff.col.netPay"),
          ],
          alignEnd: [2, 3, 4, 5, 6, 7, 8, 9],
          body: payroll.items.map((r) => [
            displayName(r.membershipId, r.memberDisplayName),
            roleByMember.get(r.membershipId) ?? "",
            r.workedHours.toFixed(2),
            r.workedDays ?? "",
            r.overtimeHours,
            money(r.basePayMinor ?? r.baseSalaryMinor, r.currency),
            money(r.overtimeAmountMinor, r.currency),
            money(r.bonusMinor, r.currency),
            money(r.deductionMinor + r.leaveDeductionMinor, r.currency),
            money(r.netPayMinor, r.currency),
          ]),
          foot: [
            t("export.total"),
            String(payroll.items.length),
            sum((r) => r.workedHours).toFixed(2),
            "",
            sum((r) => r.overtimeHours),
            money(
              sum((r) => r.basePayMinor ?? r.baseSalaryMinor),
              cur,
            ),
            money(
              sum((r) => r.overtimeAmountMinor),
              cur,
            ),
            money(
              sum((r) => r.bonusMinor),
              cur,
            ),
            money(
              sum((r) => r.deductionMinor + r.leaveDeductionMinor),
              cur,
            ),
            money(
              sum((r) => r.netPayMinor),
              cur,
            ),
          ],
        },
      ],
    };
  });
  const sym = currencySymbol(currency, locale);

  return (
    <main className="staff-shell">
      <header className="staff-topbar">
        <div>
          <p className="eyebrow">{t("staff.workforce")}</p>
          <h1>{t(`staff.tab.${view}`)}</h1>
        </div>
        {view === "team" ? null : (
          <div className="staff-filters">
            <button className="button button--quiet" onClick={() => quick(0)}>
              {t("staff.today")}
            </button>
            <button className="button button--quiet" onClick={() => quick(7)}>
              {t("staff.week")}
            </button>
            <button className="button button--quiet" onClick={() => quick(30)}>
              {t("staff.month")}
            </button>
            <DateRangeFilter from={from} to={to} onFromChange={setFrom} onToChange={setTo} />

            <button className="button button--quiet" onClick={() => window.print()}>
              {t("staff.print")}
            </button>
            {view === "payroll" ? (
              <button
                className="button button--quiet"
                onClick={() =>
                  setSettingsEdit({
                    normalHours: String(settings.normalHours),
                    shiftDurationHours: String(settings.shiftDurationHours),
                    leaveGraceMinutes: String(settings.leaveGraceMinutes),
                    leaveDeduction: minorToMajorInput(settings.leaveDeductionPerHourMinor),
                  })
                }
              >
                {t("staff.payrollSettings")}
              </button>
            ) : null}
          </div>
        )}
      </header>

      {error ? (
        <div className="notice notice--error" role="alert">
          <span>{error}</span>
          <button className="button button--quiet" onClick={() => void reload()}>
            {t("common.retry")}
          </button>
        </div>
      ) : null}

      {view === "team" ? null : (
        <div className="staff-stats">
          <div className="staff-stat">
            <span>{t("staff.totalHours")}</span>
            <strong>{totalHours.toFixed(1)}</strong>
          </div>
          <div className="staff-stat">
            <span>{t("staff.clockedInNow")}</span>
            <strong>{openMembers.size}</strong>
          </div>
          <div className="staff-stat">
            <span>{t("customers.people")}</span>
            <strong>{payroll.items.length}</strong>
          </div>
          <div className="staff-stat staff-stat--accent">
            <span>{t("staff.netPayroll")}</span>
            <strong>{money(payroll.totals.netPayMinor)}</strong>
          </div>
        </div>
      )}

      {view === "team" ? (
        <TeamPanel
          client={client}
          currency={currency}
          rosterBridge={rosterBridge}
          operator={operator}
          salaried={salaried}
          onSetSalary={(member) =>
            setCompEdit({
              membershipId: member.membershipId,
              name: member.displayName ?? t("staff.member"),
              base: "",
              overtime: "0",
              normalHours: "0",
              employedFrom: "",
            })
          }
          onChanged={() => {
            setStaffNonce((value) => value + 1);
            void reload();
          }}
        />
      ) : null}

      {view === "payroll" ? <PayrollCyclePanel client={client} /> : null}

      {/* Payroll */}
      {view === "payroll" ? (
        <section className="staff-card">
          <div className="staff-card__head">
            <h2>{t("staff.payroll")}</h2>
            <span>
              {t("staff.netTotal")}: <strong>{money(payroll.totals.netPayMinor)}</strong>
            </span>
          </div>
          <div className="staff-table-wrap">
            <table className="staff-table">
              <thead>
                <tr>
                  <th>{t("staff.col.employee")}</th>
                  <th className="end">{t("staff.workedHrs")}</th>
                  <th className="end">{t("staff.days")}</th>
                  <th className="end">{t("staff.col.base")}</th>
                  <th className="end">{t("staff.col.overtime")}</th>
                  <th className="end">{t("staff.col.bonus")}</th>
                  <th className="end">{t("staff.col.deductions")}</th>
                  <th className="end">{t("staff.col.netPay")}</th>
                  <th className="end">{t("orders.statusLabel")}</th>
                  <th className="end">{t("staff.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {payroll.items.map((r: PayrollRow) => (
                  <tr key={r.membershipId}>
                    <td>
                      <strong>{displayName(r.membershipId, r.memberDisplayName)}</strong>
                      <small>{roleByMember.get(r.membershipId) || ""}</small>
                    </td>
                    <td className="end">
                      {r.workedHours.toFixed(1)}
                      <span className="muted"> / {r.normalHours}</span>
                      {r.overtimeHours > 0 ? (
                        <span className="good"> +{r.overtimeHours}h</span>
                      ) : null}
                    </td>
                    <td className="end">{r.workedDays ?? "—"}</td>
                    <td className="end">
                      {money(r.basePayMinor ?? r.baseSalaryMinor)}
                      {r.basePayMinor !== undefined && r.basePayMinor !== r.baseSalaryMinor ? (
                        <small>{t("staff.ofMonthly", { amount: money(r.baseSalaryMinor) })}</small>
                      ) : null}
                    </td>
                    <td className="end good">
                      {r.overtimeAmountMinor > 0 ? `+${money(r.overtimeAmountMinor)}` : "—"}
                    </td>
                    <td className="end good">
                      {r.bonusMinor > 0 ? `+${money(r.bonusMinor)}` : "—"}
                    </td>
                    <td
                      className="end bad"
                      title={
                        r.leaveDeductionMinor > 0
                          ? t("staff.leaveDeductionIncluded", {
                              amount: money(r.leaveDeductionMinor),
                            })
                          : undefined
                      }
                    >
                      {r.deductionMinor + r.leaveDeductionMinor > 0
                        ? `−${money(r.deductionMinor + r.leaveDeductionMinor)}`
                        : "—"}
                    </td>
                    <td className="end accent">
                      <strong>{money(r.netPayMinor)}</strong>
                    </td>
                    <td className="end">
                      {openMembers.has(r.membershipId) ? (
                        <span className="pill pill--good">{t("staff.in")}</span>
                      ) : (
                        <span className="pill">{t("staff.out")}</span>
                      )}
                    </td>
                    <td className="end">
                      <RowMenu
                        disabled={busy}
                        items={[
                          {
                            key: "adjust",
                            label: t("staff.adjust"),
                            icon: <Icons.adjust />,
                            onSelect: () =>
                              setAdjEdit({
                                membershipId: r.membershipId,
                                name: displayName(r.membershipId, r.memberDisplayName),
                                type: "deduction",
                                amount: "",
                                reason: "",
                                date: todayISO(),
                              }),
                          },
                          {
                            key: "pay",
                            label: t("staff.pay"),
                            icon: <Icons.edit />,
                            onSelect: () =>
                              setCompEdit({
                                membershipId: r.membershipId,
                                name: displayName(r.membershipId, r.memberDisplayName),
                                base: minorToMajorInput(r.baseSalaryMinor),
                                overtime: minorToMajorInput(r.overtimeRateMinor),
                                normalHours: String(r.normalHours),
                                employedFrom: r.employedFrom ?? "",
                              }),
                          },
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!loading && payroll.items.length === 0 ? (
            <p className="staff-empty">{t("staff.noPayroll")}</p>
          ) : null}
        </section>
      ) : null}

      {/* Adjustments log */}
      {view === "payroll" && adjustments.length > 0 ? (
        <section className="staff-card">
          <div className="staff-card__head">
            <h2>{t("staff.adjustments")}</h2>
          </div>
          <div className="staff-table-wrap">
            <table className="staff-table">
              <thead>
                <tr>
                  <th>{t("staff.col.employee")}</th>
                  <th>{t("staff.type")}</th>
                  <th>{t("customers.date")}</th>
                  <th>{t("staff.reason")}</th>
                  <th className="end">{t("orders.amount")}</th>
                  <th className="end">{t("staff.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {adjustments.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <strong>{displayName(a.membershipId, a.memberDisplayName)}</strong>
                    </td>
                    <td>
                      <span
                        className={`pill ${a.type === "deduction" ? "pill--bad" : "pill--good"}`}
                      >
                        {t(`staff.adjType.${a.type}`)}
                      </span>
                    </td>
                    <td className="muted">{formatDate(a.effectiveDate, locale)}</td>
                    <td className="muted">{a.reason ?? "—"}</td>
                    <td className={`end ${a.type === "deduction" ? "bad" : "good"}`}>
                      {a.type === "deduction" ? "−" : "+"}
                      {money(a.amountMinor)}
                    </td>
                    <td className="end">
                      <button
                        className="link bad"
                        disabled={busy}
                        onClick={() =>
                          void run(() => client.removeAdjustment(a.id), t("staff.ok.adjRemoved"))
                        }
                      >
                        {t("cashier.remove")}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* Attendance log (recent, editable) */}
      {view === "attendance" ? (
        <section className="staff-card">
          <div className="staff-card__head">
            <h2>{t("staff.attendanceLog")}</h2>
            <button
              className="button"
              disabled={busy || staff.length === 0}
              onClick={() =>
                setEntryEdit({
                  membershipId: staff[0]?.membershipId ?? "",
                  clockIn: toLocalInput(new Date().toISOString()),
                  clockOut: "",
                })
              }
            >
              {t("staff.addEntry")}
            </button>
          </div>
          <div className="staff-table-wrap">
            <table className="staff-table">
              <thead>
                <tr>
                  <th>{t("staff.col.employee")}</th>
                  <th>{t("staff.clockIn")}</th>
                  <th>{t("staff.clockOut")}</th>
                  <th className="end">{t("staff.hours")}</th>
                  <th className="end">{t("staff.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={e.id}>
                    <td>
                      <strong>{displayName(e.membershipId, e.memberDisplayName)}</strong>
                    </td>
                    <td className="muted">{formatDateTime(e.clockIn, locale)}</td>
                    <td className="muted">
                      {e.clockOut ? (
                        formatDateTime(e.clockOut, locale)
                      ) : (
                        <span className="pill pill--good">{t("staff.stillIn")}</span>
                      )}
                    </td>
                    <td className="end">
                      {e.workedMinutes != null ? (e.workedMinutes / 60).toFixed(1) : "—"}
                    </td>
                    <td className="end">
                      <RowMenu
                        disabled={busy}
                        items={[
                          {
                            key: "edit",
                            label: t("staff.edit"),
                            icon: <Icons.edit />,
                            onSelect: () =>
                              setEntryEdit({
                                id: e.id,
                                membershipId: e.membershipId,
                                clockIn: toLocalInput(e.clockIn),
                                clockOut: toLocalInput(e.clockOut),
                              }),
                          },
                          {
                            key: "delete",
                            label: t("staff.delete"),
                            icon: <Icons.trash />,
                            danger: true,
                            onSelect: () =>
                              void run(
                                () => client.removeAttendanceEntry(e.id),
                                t("staff.ok.entryRemoved"),
                              ),
                          },
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!loading && entries.length === 0 ? (
            <p className="staff-empty">{t("staff.noEntries")}</p>
          ) : null}
        </section>
      ) : null}

      {/* Leave log */}
      {view === "attendance" && leaves.length > 0 ? (
        <section className="staff-card">
          <div className="staff-card__head">
            <h2>{t("staff.leaveLog")}</h2>
          </div>
          <div className="staff-table-wrap">
            <table className="staff-table">
              <thead>
                <tr>
                  <th>{t("staff.col.employee")}</th>
                  <th>{t("staff.left")}</th>
                  <th>{t("staff.returned")}</th>
                  <th className="end">{t("staff.duration")}</th>
                </tr>
              </thead>
              <tbody>
                {leaves.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <strong>{displayName(l.membershipId, l.memberDisplayName)}</strong>
                    </td>
                    <td className="muted">{formatDateTime(l.leftAt, locale)}</td>
                    <td className="muted">
                      {l.returnedAt ? (
                        formatDateTime(l.returnedAt, locale)
                      ) : (
                        <span className="pill pill--warn">{t("staff.out")}</span>
                      )}
                    </td>
                    <td className="end">{fmtMinutes(l.minutes, t)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {loading && view !== "team" ? (
        <SkeletonTable rows={6} cols={5} label={t("staff.loading")} />
      ) : null}

      {/* ── Modals ── */}
      {entryEdit ? (
        <Modal
          title={entryEdit.id ? t("staff.editEntry") : t("staff.addEntry")}
          onClose={() => setEntryEdit(null)}
          onSave={saveEntry}
          busy={busy}
          draft={entryEdit.id ? entryEdit : undefined}
        >
          {!entryEdit.id ? (
            <label className="field">
              {t("staff.col.employee")}
              <Select
                ariaLabel={t("staff.col.employee")}
                value={entryEdit.membershipId}
                onChange={(membershipId) => setEntryEdit({ ...entryEdit, membershipId })}
                options={staff.map((s) => ({
                  value: s.membershipId,
                  label: s.displayName ?? t("staff.member"),
                }))}
              />
            </label>
          ) : null}
          <DateTimeField
            label={t("staff.clockIn")}
            value={entryEdit.clockIn}
            onChange={(clockIn) => setEntryEdit({ ...entryEdit, clockIn })}
          />
          <DateTimeField
            label={t("staff.clockOutBlank")}
            value={entryEdit.clockOut}
            clearable
            onChange={(clockOut) => setEntryEdit({ ...entryEdit, clockOut })}
          />
        </Modal>
      ) : null}

      {adjEdit ? (
        <Modal
          title={t("staff.adjustmentFor", { name: adjEdit.name })}
          onClose={() => setAdjEdit(null)}
          onSave={saveAdjustment}
          busy={busy}
          draft={adjEdit}
        >
          <label className="field">
            {t("staff.type")}
            <Select<"bonus" | "deduction">
              ariaLabel={t("staff.adjTypeLabel")}
              value={adjEdit.type}
              onChange={(type) => setAdjEdit({ ...adjEdit, type })}
              options={[
                { value: "deduction", label: t("staff.adjType.deduction") },
                { value: "bonus", label: t("staff.adjType.bonus") },
              ]}
            />
          </label>
          <label className="field">
            {t("staff.amountSym", { sym })}
            <input
              inputMode="decimal"
              value={adjEdit.amount}
              onChange={(e) => setAdjEdit({ ...adjEdit, amount: e.target.value })}
              placeholder="0.00"
            />
          </label>
          <label className="field">
            {t("customers.date")}
            <DatePicker
              value={adjEdit.date}
              ariaLabel={t("customers.date")}
              onChange={(date) => setAdjEdit({ ...adjEdit, date })}
            />
          </label>
          <label className="field">
            {t("staff.reason")}
            <input
              value={adjEdit.reason}
              onChange={(e) => setAdjEdit({ ...adjEdit, reason: e.target.value })}
            />
          </label>
        </Modal>
      ) : null}

      {compEdit ? (
        <Modal
          title={t("staff.compensationFor", { name: compEdit.name })}
          onClose={() => setCompEdit(null)}
          onSave={saveCompensation}
          busy={busy}
          draft={compEdit}
        >
          <label className="field">
            {t("staff.baseSalary", { sym })}
            <input
              inputMode="decimal"
              value={compEdit.base}
              onChange={(e) => setCompEdit({ ...compEdit, base: e.target.value })}
            />
          </label>
          <label className="field">
            {t("staff.overtimeRate", { sym })}
            <input
              inputMode="decimal"
              value={compEdit.overtime}
              onChange={(e) => setCompEdit({ ...compEdit, overtime: e.target.value })}
            />
          </label>
          <label className="field">
            {t("staff.normalHoursThreshold")}
            <input
              inputMode="decimal"
              value={compEdit.normalHours}
              onChange={(e) => setCompEdit({ ...compEdit, normalHours: e.target.value })}
            />
          </label>
          <label className="field">
            {t("staff.paidFrom")}
            <DatePicker
              value={compEdit.employedFrom}
              ariaLabel={t("staff.paidFrom")}
              onChange={(employedFrom) => setCompEdit({ ...compEdit, employedFrom })}
            />
            <small className="muted">{t("staff.paidFromHint")}</small>
          </label>
        </Modal>
      ) : null}

      {settingsEdit ? (
        <Modal
          title={t("staff.payrollSettings")}
          onClose={() => setSettingsEdit(null)}
          onSave={saveSettings}
          busy={busy}
          draft={settingsEdit}
        >
          <label className="field">
            {t("staff.defaultNormalHours")}
            <input
              inputMode="decimal"
              value={settingsEdit.normalHours}
              onChange={(e) => setSettingsEdit({ ...settingsEdit, normalHours: e.target.value })}
            />
          </label>
          <label className="field">
            {t("staff.shiftDuration")}
            <input
              inputMode="decimal"
              value={settingsEdit.shiftDurationHours}
              onChange={(e) =>
                setSettingsEdit({ ...settingsEdit, shiftDurationHours: e.target.value })
              }
            />
          </label>
          <label className="field">
            {t("staff.leaveGrace")}
            <input
              inputMode="numeric"
              value={settingsEdit.leaveGraceMinutes}
              onChange={(e) =>
                setSettingsEdit({ ...settingsEdit, leaveGraceMinutes: e.target.value })
              }
            />
          </label>
          <label className="field">
            {t("staff.leaveDeductionPerHour")}
            <input
              inputMode="decimal"
              value={settingsEdit.leaveDeduction}
              onChange={(e) => setSettingsEdit({ ...settingsEdit, leaveDeduction: e.target.value })}
            />
          </label>
        </Modal>
      ) : null}
    </main>
  );
}

function Modal({
  title,
  children,
  onClose,
  onSave,
  busy,
  draft,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
  onSave: () => void;
  busy: boolean;
  /** What is being edited: Save appears once it differs from how it opened (undefined: always). */
  draft: unknown;
}) {
  const { t } = useI18n();
  const dialogRef = useModalA11y<HTMLDivElement>(onClose);
  return (
    <div className="staff-modal__scrim" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="staff-modal" ref={dialogRef} onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        <div className="staff-modal__body">{children}</div>
        <div className="staff-modal__actions">
          <button className="button button--quiet" onClick={onClose} disabled={busy}>
            {t("pay.cancel")}
          </button>
          <WhenChanged value={draft}>
            <button className="button" onClick={onSave} disabled={busy}>
              {t("staff.save")}
            </button>
          </WhenChanged>
        </div>
      </div>
    </div>
  );
}
