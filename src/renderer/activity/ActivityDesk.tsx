import { useCallback, useEffect, useRef, useState } from "react";

import {
  ACTIVITY_CATEGORIES,
  type ActivityBridge,
  type ActivityCategory,
  type ActivityEvent,
  type ActivitySeverity,
  type ActivitySummary,
} from "../../shared/activity";
import { useExportSource } from "../export/ExportContext";
import { joinSubtitle, rangeSubtitle } from "../export/helpers";
import { DateRangeFilter } from "../shell/DateRangeFilter";
import { useI18n } from "../shell/i18n";
import { Select } from "../shell/Select";
import { SkeletonTable } from "../shell/Skeleton";
import { formatDateTime } from "../format";
import { onActivityRecorded } from "./log";

// The client-only activity ledger. Every click, navigation and domain event recorded on this device is
// browsable here with who did it, when, and a comprehensive description. Modeled on the shifted-cafe-v2
// activity page, adapted to the connected-POS desk styling and the local SQLite-backed bridge.

function toDateInput(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function daysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return toDateInput(date);
}

// The filter dates are local calendar days; events are stored as UTC instants. Send the local day's
// exact start/end instants so an event at 1 AM local is not filed under the previous (UTC) day.
function localDayStart(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year ?? 0, (month ?? 1) - 1, date ?? 1, 0, 0, 0, 0).toISOString();
}

function localDayEnd(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year ?? 0, (month ?? 1) - 1, date ?? 1, 23, 59, 59, 999).toISOString();
}

// Coalesce bursts of new events (a click plus the navigation it causes) into one refresh.
const LIVE_REFRESH_DELAY_MS = 400;

const EMPTY_SUMMARY: ActivitySummary = { total: 0, warnings: 0, alerts: 0 };

function formatInstant(iso: string, locale: string): string {
  return formatDateTime(iso, locale);
}

const CATEGORY_LABEL_KEYS: Record<ActivityCategory, string> = {
  interaction: "activity.cat.interaction",
  navigation: "activity.cat.navigation",
  session: "activity.cat.session",
  sale: "activity.cat.sale",
  return: "activity.cat.return",
  inventory: "activity.cat.inventory",
  supplier: "activity.cat.supplier",
  offline: "activity.cat.offline",
  system: "activity.cat.system",
};

const SEVERITY_LABEL_KEYS: Record<ActivitySeverity, string> = {
  info: "activity.sev.info",
  warning: "activity.sev.warning",
  alert: "activity.sev.alert",
};

const SEVERITY_PILL: Record<ActivitySeverity, string> = {
  info: "pill",
  warning: "pill pill--warn",
  alert: "pill pill--bad",
};

export function ActivityDesk({
  bridge = typeof window === "undefined" ? undefined : window.activity,
}: {
  bridge?: ActivityBridge;
}) {
  const { t, locale } = useI18n();
  const [events, setEvents] = useState<readonly ActivityEvent[]>([]);
  const [summary, setSummary] = useState<ActivitySummary>(EMPTY_SUMMARY);
  const [from, setFrom] = useState(daysAgo(7));
  const [to, setTo] = useState(toDateInput(new Date()));
  const [severity, setSeverity] = useState<"" | ActivitySeverity>("");
  const [category, setCategory] = useState<"" | ActivityCategory>("");
  const [search, setSearch] = useState("");
  // The search actually in force. Typing alone does not filter (Apply/Enter does), and live refreshes
  // must keep using the applied text rather than a half-typed one.
  const [appliedSearch, setAppliedSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const sectionLabel = useCallback(
    (section: string | null) => (section ? t(`nav.${section}`) : "—"),
    [t],
  );

  // Drops responses from superseded requests so a slow older read never overwrites a newer one.
  const requestSeq = useRef(0);

  const load = useCallback(
    async ({ silent = false }: { silent?: boolean } = {}) => {
      if (!bridge) {
        setError(t("activity.unavailable"));
        setLoading(false);
        return;
      }
      const seq = ++requestSeq.current;
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const result = await bridge.list({
          from: localDayStart(from),
          to: localDayEnd(to),
          ...(severity ? { severity } : {}),
          ...(category ? { category } : {}),
          ...(appliedSearch ? { search: appliedSearch } : {}),
        });
        if (seq !== requestSeq.current) return;
        setEvents(result.items);
        // An older main process (not yet restarted) returns no summary; count the rows as a fallback.
        setSummary(
          result.summary ?? {
            total: result.items.length,
            warnings: result.items.filter((item) => item.severity === "warning").length,
            alerts: result.items.filter((item) => item.severity === "alert").length,
          },
        );
        setError(null);
      } catch (caught) {
        if (seq !== requestSeq.current || silent) return;
        setError(caught instanceof Error ? caught.message : t("activity.loadFailed"));
      } finally {
        if (seq === requestSeq.current && !silent) setLoading(false);
      }
    },
    [bridge, from, to, severity, category, appliedSearch, t],
  );

  // Reload whenever a filter (or the applied search) changes.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading transition for an external read
    void load();
  }, [load]);

  // Live: every newly recorded event refreshes the counts and rows quietly (no skeleton flash).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = onActivityRecorded(() => {
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        void load({ silent: true });
      }, LIVE_REFRESH_DELAY_MS);
    });
    return () => {
      unsubscribe();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [load]);

  const applySearch = () => {
    const next = search.trim();
    if (next === appliedSearch) void load();
    else setAppliedSearch(next);
  };

  // Export (PDF / Excel) from the header menu, like the shifted-cafe-v2 activity page.
  useExportSource(() => ({
    title: t("nav.activity"),
    subtitle: joinSubtitle(
      rangeSubtitle(from, to, t),
      severity ? t(SEVERITY_LABEL_KEYS[severity]) : null,
      category ? t(CATEGORY_LABEL_KEYS[category]) : null,
      appliedSearch || null,
    ),
    filename: `activity ${from}_${to}`,
    landscape: true,
    sections: [
      {
        head: [
          t("activity.col.when"),
          t("activity.col.user"),
          t("activity.col.section"),
          t("activity.col.category"),
          t("activity.col.action"),
          t("activity.col.description"),
          t("activity.col.severity"),
        ],
        body: events.map((event) => [
          formatInstant(event.occurredAt, locale),
          event.actorName ?? "—",
          sectionLabel(event.section),
          t(CATEGORY_LABEL_KEYS[event.category]) ?? event.category,
          event.action,
          event.description,
          t(SEVERITY_LABEL_KEYS[event.severity]) ?? event.severity,
        ]),
      },
    ],
  }));

  return (
    <main className="staff-shell">
      <header className="staff-topbar">
        <div>
          <p className="eyebrow">{t("activity.audit")}</p>
          <h1>{t("nav.activity")}</h1>
        </div>
        <div className="staff-filters">
          <DateRangeFilter from={from} to={to} onFromChange={setFrom} onToChange={setTo} />
          <label>
            {t("activity.col.severity")}
            <Select<"" | ActivitySeverity>
              ariaLabel={t("activity.col.severity")}
              value={severity}
              onChange={setSeverity}
              options={[
                { value: "", label: t("activity.all") },
                { value: "info", label: t("activity.sev.info") },
                { value: "warning", label: t("activity.sev.warning") },
                { value: "alert", label: t("activity.sev.alert") },
              ]}
            />
          </label>
          <label>
            {t("activity.col.category")}
            <Select<"" | ActivityCategory>
              ariaLabel={t("activity.col.category")}
              value={category}
              onChange={setCategory}
              options={[
                { value: "", label: t("activity.all") },
                ...ACTIVITY_CATEGORIES.map((value) => ({
                  value,
                  label: t(CATEGORY_LABEL_KEYS[value]),
                })),
              ]}
            />
          </label>
          <label>
            {t("activity.search")}
            <input
              className="search-input"
              value={search}
              placeholder={t("activity.searchPlaceholder")}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") applySearch();
              }}
            />
          </label>
          <button className="button button--quiet" onClick={applySearch} disabled={loading}>
            {t("activity.apply")}
          </button>
        </div>
      </header>

      {error ? (
        <div className="notice notice--error" role="alert">
          <span>{error}</span>
          <button className="button button--quiet" onClick={() => void load()}>
            {t("common.retry")}
          </button>
        </div>
      ) : null}

      <div className="staff-stats">
        <div className="staff-stat">
          <span>{t("activity.events")}</span>
          <strong>{summary.total}</strong>
        </div>
        <div className="staff-stat">
          <span>{t("activity.warnings")}</span>
          <strong>{summary.warnings}</strong>
        </div>
        <div className="staff-stat staff-stat--accent">
          <span>{t("activity.alerts")}</span>
          <strong>{summary.alerts}</strong>
        </div>
      </div>

      <section className="staff-card">
        <div className="staff-card__head">
          <h2>
            {t("nav.activity")} · {from} → {to}
          </h2>
        </div>
        <div className="staff-table-wrap">
          <table className="staff-table">
            <thead>
              <tr>
                <th>{t("activity.col.when")}</th>
                <th>{t("activity.col.user")}</th>
                <th>{t("activity.col.section")}</th>
                <th>{t("activity.col.action")}</th>
                <th>{t("activity.col.description")}</th>
                <th className="end">{t("activity.col.severity")}</th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => (
                <tr key={event.eventId}>
                  <td className="muted">{formatInstant(event.occurredAt, locale)}</td>
                  <td>{event.actorName ?? "—"}</td>
                  <td className="muted">{sectionLabel(event.section)}</td>
                  <td>
                    <strong>{t(CATEGORY_LABEL_KEYS[event.category]) ?? event.category}</strong>
                    <small>{event.action}</small>
                  </td>
                  <td>{event.description}</td>
                  <td className="end">
                    <span className={SEVERITY_PILL[event.severity] ?? "pill"}>
                      {t(SEVERITY_LABEL_KEYS[event.severity]) ?? event.severity}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {loading ? <SkeletonTable rows={6} cols={4} label={t("activity.loading")} /> : null}
        {!loading && summary.total > events.length && events.length > 0 ? (
          <p className="staff-empty">
            {t("activity.showingLatest", { shown: events.length, total: summary.total })}
          </p>
        ) : null}
        {!loading && events.length === 0 ? (
          <p className="staff-empty">{t("activity.noneRange")}</p>
        ) : null}
      </section>
    </main>
  );
}
