import type { ActivityItem, TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import { useCallback, useEffect, useRef, useState } from "react";

import { businessToday } from "../business-day";
import { classifyCommerceError } from "../commerce/errors";
import { useExportSource } from "../export/ExportContext";
import { rangeSubtitle } from "../export/helpers";
import { formatDateTime } from "../format";
import { BUSINESS_CURRENCY, formatMoney } from "../money";
import { DateRangeFilter } from "../shell/DateRangeFilter";
import { useI18n } from "../shell/i18n";
import { SkeletonTable } from "../shell/Skeleton";
import { describeActivity } from "./describe";

function weekBefore(day: string): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 6);
  return date.toISOString().slice(0, 10);
}

/**
 * What happened to the shop's money, stock, prices and people — on every till and phone, read from the
 * shop's own records, so nobody can clear it on a device.
 */
export function ShopActivity({
  client,
}: {
  client: Pick<TenantCommerceClient, "getActivityReport">;
}) {
  const { t, locale } = useI18n();
  const [to, setTo] = useState(businessToday());
  const [from, setFrom] = useState(weekBefore(businessToday()));
  const [attention, setAttention] = useState(false);
  const [items, setItems] = useState<readonly ActivityItem[]>([]);
  const [counts, setCounts] = useState<{ total: number; attention: number } | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const run = useRef(0);

  const load = useCallback(
    async (after?: string) => {
      const turn = ++run.current;
      setLoading(true);
      setError(null);
      try {
        const page = await client.getActivityReport({
          startDate: from,
          endDate: to,
          limit: 100,
          ...(attention ? { attention: true } : {}),
          ...(after ? { cursor: after } : {}),
        });
        if (turn !== run.current) return;
        setItems((current) => (after ? [...current, ...page.items] : page.items));
        setCounts({ total: page.totalCount, attention: page.attentionCount });
        setCursor(page.pageInfo.hasMore ? page.pageInfo.nextCursor : null);
      } catch (caught) {
        if (turn === run.current) setError(classifyCommerceError(caught).message);
      } finally {
        if (turn === run.current) setLoading(false);
      }
    },
    [client, from, to, attention],
  );
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading transition for an external read
    void load();
  }, [load]);

  const money = (minor: number) => formatMoney(minor, BUSINESS_CURRENCY, locale);

  useExportSource(() => ({
    title: t("nav.activity"),
    subtitle: rangeSubtitle(from, to, t),
    filename: `activity ${from}_${to}`,
    landscape: true,
    sections: [
      {
        head: [
          t("activity.col.when"),
          t("activity.col.user"),
          t("act.what"),
          t("activity.col.description"),
        ],
        body: items.map((item) => {
          const { title, detail } = describeActivity(item, t, money);
          return [formatDateTime(item.at, locale), item.actorName ?? "—", title, detail];
        }),
      },
    ],
  }));

  return (
    <main className="staff-shell" data-testid="shop-activity">
      <header className="staff-topbar">
        <div>
          <p className="eyebrow">{t("act.eyebrow")}</p>
          <h1>{t("nav.activity")}</h1>
        </div>
        <div className="staff-filters">
          <DateRangeFilter from={from} to={to} onFromChange={setFrom} onToChange={setTo} />
        </div>
      </header>
      <nav className="report-tabs" aria-label={t("act.show")}>
        {[false, true].map((only) => (
          <button
            key={String(only)}
            className={`report-tab${attention === only ? " report-tab--active" : ""}`}
            aria-pressed={attention === only}
            onClick={() => setAttention(only)}
          >
            {t(only ? "act.attention" : "act.everything")}
            {counts ? (
              <span className="website-count">{only ? counts.attention : counts.total}</span>
            ) : null}
          </button>
        ))}
      </nav>
      {error ? (
        <div className="notice notice--error" role="alert">
          <span>{error}</span>
          <button className="button button--quiet" onClick={() => void load()}>
            {t("common.retry")}
          </button>
        </div>
      ) : null}
      <section className="staff-card">
        <div className="staff-table-wrap">
          <table className="staff-table">
            <thead>
              <tr>
                <th>{t("activity.col.when")}</th>
                <th>{t("activity.col.user")}</th>
                <th>{t("act.what")}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const { title, detail } = describeActivity(item, t, money);
                return (
                  <tr key={item.id} data-kind={item.kind}>
                    <td className="muted">{formatDateTime(item.at, locale)}</td>
                    <td>{item.actorName ?? "—"}</td>
                    <td>
                      <strong>{title}</strong>
                      {item.attention ? (
                        <>
                          {" "}
                          <span className="pill pill--warn">{t("act.look")}</span>
                        </>
                      ) : null}
                      {detail ? <small>{detail}</small> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {loading ? <SkeletonTable rows={6} cols={3} label={t("activity.loading")} /> : null}
        {!loading && !error && items.length === 0 ? (
          <p className="staff-empty">{t("act.none")}</p>
        ) : null}
        {!loading && cursor ? (
          <div className="operation-message">
            <button className="button button--quiet" onClick={() => void load(cursor)}>
              {t("inventory.loadMore")}
            </button>
          </div>
        ) : null}
      </section>
    </main>
  );
}
