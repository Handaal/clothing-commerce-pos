import type { DailySalesDay, DailySalesReportResponse } from "@shifted/clothing-commerce-sdk";
import { useMemo, useState } from "react";

import { formatDate } from "../format";
import { BUSINESS_CURRENCY, formatMoney } from "../money";
import { useI18n } from "../shell/i18n";

// Sales per day: one row per day of the chosen period (days without sales included), how many pieces
// left the shop, how the money came in, and the context behind each day (busiest hour, first/last
// sale, payment mix, returns, best sellers). Click a day to see its full breakdown.

const PAYMENT_LABEL_KEY: Record<string, string> = {
  cash: "pay.method.cash",
  card: "pay.method.card",
  instapay: "pay.method.instapay",
  wallet: "pay.method.wallet",
  cash_on_delivery: "website.orders.method.cash_on_delivery",
  electronic: "insights.method.electronic",
};

function weekday(date: string, locale: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1)),
  );
}

function hourLabel(hour: number | null, locale: string): string {
  if (hour === null) return "—";
  const fmt = new Intl.DateTimeFormat(locale, { hour: "numeric", timeZone: "UTC" });
  return `${fmt.format(new Date(Date.UTC(2000, 0, 1, hour)))}–${fmt.format(new Date(Date.UTC(2000, 0, 1, (hour + 1) % 24)))}`;
}

export function DailySalesReport({ data }: { data: DailySalesReportResponse }) {
  const { t, locale } = useI18n();
  const currency =
    data.days.find((day) => day.orderCount > 0)?.currency ??
    data.days[0]?.currency ??
    BUSINESS_CURRENCY;
  const days = useMemo(
    () => data.days.filter((day) => day.currency === currency),
    [data, currency],
  );
  const money = (minor: number) => formatMoney(minor, currency, locale);
  const num = (value: number, digits = 0) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value);
  const [selected, setSelected] = useState<string | null>(null);

  const totals = useMemo(() => {
    const sum = (pick: (day: DailySalesDay) => number) => days.reduce((s, d) => s + pick(d), 0);
    const selling = days.filter((day) => day.orderCount > 0);
    const best = selling.reduce<DailySalesDay | null>(
      (top, day) => (!top || day.netSalesMinor > top.netSalesMinor ? day : top),
      null,
    );
    const busiest = selling.reduce<DailySalesDay | null>(
      (top, day) => (!top || day.unitsSold > top.unitsSold ? day : top),
      null,
    );
    return {
      net: sum((d) => d.netSalesMinor),
      units: sum((d) => d.unitsSold),
      orders: sum((d) => d.orderCount),
      discounts: sum((d) => d.discountsMinor),
      refunds: sum((d) => d.refundsMinor),
      profit: sum((d) => d.estimatedGrossProfitMinor),
      sellingDays: selling.length,
      best,
      busiest,
    };
  }, [days]);
  const maxNet = Math.max(1, ...days.map((day) => day.netSalesMinor));
  const detail = days.find((day) => day.date === selected) ?? null;

  if (days.length === 0) return <p className="inline-state">{t("daily.empty")}</p>;

  return (
    <div className="daily-report">
      <div className="staff-stats">
        <div className="staff-stat staff-stat--accent">
          <span>{t("daily.netSales")}</span>
          <strong>{money(totals.net - totals.refunds)}</strong>
          <small className="insight-hint">
            {t("daily.perSellingDay", {
              amount: money(
                totals.sellingDays
                  ? Math.round((totals.net - totals.refunds) / totals.sellingDays)
                  : 0,
              ),
            })}
          </small>
        </div>
        <div className="staff-stat">
          <span>{t("daily.itemsSold")}</span>
          <strong>{num(totals.units)}</strong>
          <small className="insight-hint">
            {t("daily.itemsPerDay", {
              n: num(totals.sellingDays ? totals.units / totals.sellingDays : 0, 1),
            })}
          </small>
        </div>
        <div className="staff-stat">
          <span>{t("daily.orders")}</span>
          <strong>{num(totals.orders)}</strong>
          <small className="insight-hint">
            {t("daily.itemsPerOrder", {
              n: num(totals.orders ? totals.units / totals.orders : 0, 1),
            })}
          </small>
        </div>
        <div className="staff-stat">
          <span>{t("daily.bestDay")}</span>
          <strong>{totals.best ? formatDate(totals.best.date, locale) : "—"}</strong>
          <small className="insight-hint">
            {totals.best ? money(totals.best.netSalesMinor) : t("daily.noSales")}
          </small>
        </div>
        <div className="staff-stat">
          <span>{t("daily.sellingDays")}</span>
          <strong>
            {num(totals.sellingDays)} / {num(days.length)}
          </strong>
          <small className="insight-hint">
            {t("daily.discountsRefunds", {
              discounts: money(totals.discounts),
              refunds: money(totals.refunds),
            })}
          </small>
        </div>
      </div>

      <div className="daily-chart" role="img" aria-label={t("daily.chartLabel")}>
        {days.map((day) => (
          <button
            type="button"
            key={day.date}
            className={`daily-chart__col${day.date === selected ? " is-selected" : ""}`}
            title={`${formatDate(day.date, locale)} · ${money(day.netSalesMinor)} · ${t("daily.itemsShort", { n: day.unitsSold })}`}
            onClick={() => setSelected(day.date === selected ? null : day.date)}
          >
            <span className="daily-chart__units">{day.unitsSold || ""}</span>
            <span
              className="daily-chart__bar"
              style={{
                height: `${Math.max(day.netSalesMinor > 0 ? 4 : 0, Math.round((day.netSalesMinor / maxNet) * 100))}%`,
              }}
            />
            <span className="daily-chart__day">{day.date.slice(8)}</span>
          </button>
        ))}
      </div>
      <p className="insight-hint">{t("daily.chartHint")}</p>

      {detail ? (
        <section className="daily-detail" aria-label={t("daily.dayDetail")}>
          <header>
            <h3>
              {weekday(detail.date, locale)} {formatDate(detail.date, locale)}
            </h3>
            <button
              type="button"
              className="button button--quiet"
              onClick={() => setSelected(null)}
            >
              {t("daily.close")}
            </button>
          </header>
          <div className="staff-stats">
            <div className="staff-stat">
              <span>{t("daily.netSales")}</span>
              <strong>{money(detail.netSalesMinor - detail.refundsMinor)}</strong>
              <small className="insight-hint">
                {t("daily.grossLessDiscounts", {
                  gross: money(detail.grossSalesMinor),
                  discounts: money(detail.discountsMinor),
                })}
              </small>
            </div>
            <div className="staff-stat">
              <span>{t("daily.itemsSold")}</span>
              <strong>{num(detail.unitsSold)}</strong>
              <small className="insight-hint">
                {t("daily.ordersSplit", {
                  orders: detail.orderCount,
                  pos: detail.posOrderCount,
                  online: detail.onlineOrderCount,
                })}
              </small>
            </div>
            <div className="staff-stat">
              <span>{t("daily.averageOrder")}</span>
              <strong>{money(detail.averageOrderMinor)}</strong>
              <small className="insight-hint">
                {t("daily.customers", { n: detail.customerCount })}
              </small>
            </div>
            <div className="staff-stat">
              <span>{t("daily.estimatedProfit")}</span>
              <strong>{money(detail.estimatedGrossProfitMinor)}</strong>
              {detail.unitsWithoutCost > 0 ? (
                <small className="insight-hint">
                  {t("daily.withoutCost", { n: detail.unitsWithoutCost })}
                </small>
              ) : null}
            </div>
            <div className="staff-stat">
              <span>{t("daily.hours")}</span>
              <strong>
                {detail.firstSaleAt ?? "—"} – {detail.lastSaleAt ?? "—"}
              </strong>
              <small className="insight-hint">
                {t("daily.busiest", { hour: hourLabel(detail.peakHour, locale) })}
              </small>
            </div>
          </div>
          <div className="insights-grid">
            <div>
              <h4>{t("daily.topItems")}</h4>
              {detail.topItems.length === 0 ? (
                <p className="insight-hint">{t("daily.noSales")}</p>
              ) : (
                <ol className="insight-list">
                  {detail.topItems.map((item) => (
                    <li key={item.productId}>
                      <div className="insight-list__row">
                        <span>{item.productName}</span>
                        <strong>{t("daily.itemsShort", { n: item.unitsSold })}</strong>
                      </div>
                      <small>{money(item.netSalesMinor)}</small>
                    </li>
                  ))}
                </ol>
              )}
            </div>
            <div>
              <h4>{t("daily.howPaid")}</h4>
              {detail.paymentMethods.length === 0 ? (
                <p className="insight-hint">{t("daily.noPayments")}</p>
              ) : (
                <ul className="insight-list">
                  {detail.paymentMethods.map((method) => (
                    <li key={method.method}>
                      <div className="insight-list__row">
                        <span>
                          {PAYMENT_LABEL_KEY[method.method]
                            ? t(PAYMENT_LABEL_KEY[method.method]!)
                            : method.method}
                        </span>
                        <strong>{money(method.amountMinor)}</strong>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {detail.returnCount > 0 ? (
                <p className="insight-note">
                  {t("daily.returnsLine", {
                    count: detail.returnCount,
                    units: detail.returnedUnits,
                    amount: money(detail.refundsMinor),
                  })}
                </p>
              ) : null}
              {detail.deliveryFeesMinor > 0 ? (
                <p className="insight-hint">
                  {t("daily.deliveryFees", { amount: money(detail.deliveryFeesMinor) })}
                </p>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      <div className="table-scroll">
        <table className="staff-table daily-table">
          <thead>
            <tr>
              <th>{t("daily.col.day")}</th>
              <th>{t("daily.col.orders")}</th>
              <th>{t("daily.col.items")}</th>
              <th>{t("daily.col.net")}</th>
              <th>{t("daily.col.discounts")}</th>
              <th>{t("daily.col.average")}</th>
              <th>{t("daily.col.profit")}</th>
              <th>{t("daily.col.returns")}</th>
              <th>{t("daily.col.busiest")}</th>
              <th>{t("daily.col.topItem")}</th>
            </tr>
          </thead>
          <tbody>
            {[...days].reverse().map((day) => (
              <tr
                key={day.date}
                className={`daily-row${day.orderCount === 0 ? " daily-row--quiet" : ""}${day.date === selected ? " is-selected" : ""}`}
                onClick={() => setSelected(day.date === selected ? null : day.date)}
              >
                <td>
                  <strong>{weekday(day.date, locale)}</strong> {formatDate(day.date, locale)}
                </td>
                <td>
                  {day.orderCount}
                  {day.orderCount > 0 ? (
                    <small className="insight-hint">
                      {" "}
                      {t("daily.splitShort", {
                        pos: day.posOrderCount,
                        online: day.onlineOrderCount,
                      })}
                    </small>
                  ) : null}
                </td>
                <td>{num(day.unitsSold)}</td>
                <td>
                  <strong>{money(day.netSalesMinor - day.refundsMinor)}</strong>
                </td>
                <td>{day.discountsMinor ? `−${money(day.discountsMinor)}` : "—"}</td>
                <td>{day.orderCount ? money(day.averageOrderMinor) : "—"}</td>
                <td>{day.orderCount ? money(day.estimatedGrossProfitMinor) : "—"}</td>
                <td>
                  {day.returnCount
                    ? t("daily.returnsShort", {
                        units: day.returnedUnits,
                        amount: money(day.refundsMinor),
                      })
                    : "—"}
                </td>
                <td>{hourLabel(day.peakHour, locale)}</td>
                <td>
                  {day.topItems[0]
                    ? `${day.topItems[0].productName} × ${day.topItems[0].unitsSold}`
                    : "—"}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>{t("daily.total")}</th>
              <th>{num(totals.orders)}</th>
              <th>{num(totals.units)}</th>
              <th>{money(totals.net)}</th>
              <th>{totals.discounts ? `−${money(totals.discounts)}` : "—"}</th>
              <th>{totals.orders ? money(Math.round(totals.net / totals.orders)) : "—"}</th>
              <th>{money(totals.profit)}</th>
              <th>{totals.refunds ? money(totals.refunds) : "—"}</th>
              <th />
              <th>
                {totals.busiest
                  ? t("daily.mostItems", {
                      day: formatDate(totals.busiest.date, locale),
                      n: totals.busiest.unitsSold,
                    })
                  : ""}
              </th>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
