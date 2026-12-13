import type { PayrollReportResponse, ReportInsightsResponse } from "@shifted/clothing-commerce-sdk";

import { BUSINESS_CURRENCY, formatMoney } from "../money";
import { useI18n } from "../shell/i18n";

// The business overview: one screen that answers the owner's everyday questions in plain words —
// how much came in and what was kept, how people paid, when the shop is busy, what sells, who buys,
// how website orders are moving, what the stock is worth, and who owes whom.

const pct = (part: number, whole: number, locale: string): string =>
  whole
    ? new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(
        part / whole,
      )
    : "—";

const num = (value: number, locale: string, digits = 0): string =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value);

const PAYMENT_LABEL_KEY: Record<string, string> = {
  cash: "pay.method.cash",
  card: "pay.method.card",
  instapay: "pay.method.instapay",
  wallet: "pay.method.wallet",
  cash_on_delivery: "website.orders.method.cash_on_delivery",
  electronic: "insights.method.electronic",
};

function Bar({ value, max }: { value: number; max: number }) {
  const width = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <span className="insight-bar" aria-hidden="true">
      <span className="insight-bar__fill" style={{ width: `${width}%` }} />
    </span>
  );
}

function Stat(props: { label: string; value: string; hint?: string; accent?: boolean }) {
  return (
    <div className={`staff-stat${props.accent ? " staff-stat--accent" : ""}`}>
      <span>{props.label}</span>
      <strong>{props.value}</strong>
      {props.hint ? <small className="insight-hint">{props.hint}</small> : null}
    </div>
  );
}

export function InsightsReport({
  data,
  payroll,
  expensesMinor = null,
}: {
  data: ReportInsightsResponse;
  payroll: PayrollReportResponse | null;
  /** Rent, electricity…; null when this account may not read them. */
  expensesMinor?: number | null;
}) {
  const { t, locale } = useI18n();
  const currency = data.sales[0]?.currency ?? BUSINESS_CURRENCY;
  const money = (minor: number) => formatMoney(minor, currency, locale);
  const sales = data.sales.find((row) => row.currency === currency);
  const net = sales?.netSalesMinor ?? 0;
  const orders = sales?.orderCount ?? 0;
  const units = sales?.unitsSold ?? 0;
  // Goods that came back are not sales, and their profit is gone with them.
  const returned = sales?.returnedValueMinor ?? 0;
  const profit = (sales?.estimatedGrossProfitMinor ?? 0) - (sales?.returnedProfitMinor ?? 0);
  const costedNet = sales?.netSalesWithCostMinor ?? 0;
  const payrollCost = payroll?.totals.netPayMinor ?? null;

  const payments = data.paymentMethods.filter((row) => row.currency === currency);
  const paymentsTotal = payments.reduce((sum, row) => sum + row.amountMinor, 0);
  // Balance payments (installment paydowns) in the period by method, so till cash can be reconciled.
  const balanceMethods = (data.customerPaymentMethods ?? []).filter(
    (row) => row.currency === currency,
  );

  const hours = Array.from({ length: 24 }, (_, hour) => {
    const row = data.byHour.find((h) => h.hour === hour && h.currency === currency);
    return { hour, orders: row?.orderCount ?? 0, net: row?.netSalesMinor ?? 0 };
  });
  const maxHourOrders = Math.max(0, ...hours.map((h) => h.orders));
  const busiestHour = maxHourOrders > 0 ? hours.find((h) => h.orders === maxHourOrders) : null;

  const days = Array.from({ length: 7 }, (_, index) => {
    const weekday = index + 1;
    const row = data.byWeekday.find((d) => d.weekday === weekday && d.currency === currency);
    return { weekday, orders: row?.orderCount ?? 0, net: row?.netSalesMinor ?? 0 };
  });
  const maxDayNet = Math.max(0, ...days.map((d) => d.net));
  const busiestDay = maxDayNet > 0 ? days.find((d) => d.net === maxDayNet) : null;

  const categories = data.categories.filter((row) => row.currency === currency);
  const maxCategory = Math.max(0, ...categories.map((row) => row.netSalesMinor));
  const topCustomers = data.topCustomers.filter((row) => row.currency === currency);
  const cancellations = data.cancellations.filter((row) => row.currency === currency);
  const cancelledCount = cancellations.reduce((sum, row) => sum + row.cancelledOrderCount, 0);
  const cancelledValue = cancellations.reduce((sum, row) => sum + row.cancelledValueMinor, 0);
  const codWaiting = data.onlineMoney.find((row) => row.currency === currency);
  const stockValue = data.stockValue.find((row) => row.currency === currency);
  const hourLabel = (hour: number) =>
    new Intl.DateTimeFormat(locale, { hour: "numeric" }).format(new Date(2026, 0, 5, hour));
  const dayLabel = (weekday: number, style: "long" | "short") =>
    // 2026-01-05 is a Monday, so weekday 1..7 maps onto 5..11 January.
    new Intl.DateTimeFormat(locale, { weekday: style }).format(new Date(2026, 0, 4 + weekday));

  return (
    <div className="insights">
      <section className="staff-card">
        <div className="staff-card__head">
          <h2>{t("insights.moneyIn")}</h2>
          <p className="muted">{t("insights.moneyInHint")}</p>
        </div>
        {orders === 0 && returned === 0 ? (
          <p className="staff-empty">{t("reports.noSalesPeriod")}</p>
        ) : (
          <div className="staff-stats">
            <Stat
              accent
              label={t(returned > 0 ? "insights.netAfterReturns" : "insights.netSales")}
              value={money(net - returned)}
              hint={
                returned > 0
                  ? t("insights.returnsTaken", { sales: money(net), returns: money(returned) })
                  : undefined
              }
            />
            <Stat label={t("insights.orders")} value={num(orders, locale)} />
            <Stat label={t("insights.itemsSold")} value={num(units, locale)} />
            <Stat
              label={t("insights.itemsPerOrder")}
              value={orders ? num(units / orders, locale, 1) : "—"}
            />
            <Stat
              label={t("insights.avgOrder")}
              value={orders ? money(Math.round(net / orders)) : "—"}
            />
            <Stat
              label={t("insights.deliveryFees")}
              value={money(sales?.deliveryFeesMinor ?? 0)}
              hint={t("insights.deliveryFeesHint")}
            />
          </div>
        )}
      </section>

      <section className="staff-card">
        <div className="staff-card__head">
          <h2>{t("insights.profit")}</h2>
          <p className="muted">{t("insights.profitHint")}</p>
        </div>
        <div className="staff-stats">
          <Stat
            accent
            label={t("insights.grossProfit")}
            value={costedNet > 0 ? money(profit) : "—"}
            hint={
              costedNet > 0
                ? t("insights.marginOf", { margin: pct(profit, costedNet, locale) })
                : undefined
            }
          />
          <Stat label={t("insights.costOfGoods")} value={money(sales?.costOfGoodsMinor ?? 0)} />
          {payrollCost !== null ? (
            <Stat label={t("insights.payroll")} value={money(payrollCost)} />
          ) : null}
          {expensesMinor !== null ? (
            <Stat
              label={t("insights.expenses")}
              value={money(expensesMinor)}
              hint={expensesMinor === 0 ? t("insights.expensesNone") : undefined}
            />
          ) : null}
          {payrollCost !== null && costedNet > 0 ? (
            <Stat
              accent
              label={t(expensesMinor === null ? "insights.afterPayroll" : "insights.kept")}
              value={money(profit - payrollCost - (expensesMinor ?? 0))}
              hint={t(expensesMinor === null ? "insights.afterPayrollHint" : "insights.keptHint")}
            />
          ) : null}
        </div>
        {sales && sales.unitsWithoutCost > 0 ? (
          <p className="muted insight-note">
            {t("insights.missingCost", {
              units: num(sales.unitsWithoutCost, locale),
              amount: money(sales.netSalesWithoutCostMinor),
            })}
          </p>
        ) : null}
      </section>

      <div className="insights-grid">
        <section className="staff-card">
          <div className="staff-card__head">
            <h2>{t("insights.howPaid")}</h2>
          </div>
          {payments.length === 0 ? (
            <p className="staff-empty">{t("insights.noPayments")}</p>
          ) : (
            <ul className="insight-list">
              {payments.map((row) => (
                <li key={row.method}>
                  <div className="insight-list__row">
                    <span>
                      {PAYMENT_LABEL_KEY[row.method]
                        ? t(PAYMENT_LABEL_KEY[row.method]!)
                        : t("insights.method.other")}
                    </span>
                    <strong>{money(row.amountMinor)}</strong>
                  </div>
                  <Bar value={row.amountMinor} max={paymentsTotal} />
                  <small className="muted">
                    {t("insights.paymentShare", {
                      share: pct(row.amountMinor, paymentsTotal, locale),
                      count: num(row.paymentCount, locale),
                    })}
                  </small>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="staff-card">
          <div className="staff-card__head">
            <h2>{t("insights.customers")}</h2>
          </div>
          <div className="staff-stats">
            <Stat
              label={t("insights.newCustomers")}
              value={num(data.customers.newCustomers, locale)}
            />
            <Stat
              label={t("insights.returningCustomers")}
              value={num(data.customers.returningCustomers, locale)}
            />
            <Stat
              label={t("insights.walkIns")}
              value={num(data.customers.walkInOrders, locale)}
              hint={t("insights.walkInsHint")}
            />
          </div>
          {topCustomers.length > 0 ? (
            <div className="staff-table-wrap">
              <table className="staff-table">
                <thead>
                  <tr>
                    <th>{t("insights.topCustomers")}</th>
                    <th className="end">{t("insights.orders")}</th>
                    <th className="end">{t("insights.spent")}</th>
                  </tr>
                </thead>
                <tbody>
                  {topCustomers.map((row) => (
                    <tr key={row.customerId}>
                      <td>
                        <strong>{row.customerName ?? t("insights.unnamedCustomer")}</strong>
                        {row.customerPhone ? <small>{row.customerPhone}</small> : null}
                      </td>
                      <td className="end">{num(row.orderCount, locale)}</td>
                      <td className="end">{money(row.netSalesMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      </div>

      <section className="staff-card">
        <div className="staff-card__head">
          <h2>{t("insights.whenBusy")}</h2>
          <p className="muted">
            {busiestHour && busiestDay
              ? t("insights.busiestSummary", {
                  day: dayLabel(busiestDay.weekday, "long"),
                  hour: hourLabel(busiestHour.hour),
                })
              : t("insights.noBusyData")}
          </p>
        </div>
        <div className="insight-hours" role="img" aria-label={t("insights.ordersByHour")}>
          {hours.map((h) => (
            <div
              key={h.hour}
              className="insight-hours__col"
              title={t("insights.hourTooltip", {
                hour: hourLabel(h.hour),
                orders: num(h.orders, locale),
                amount: money(h.net),
              })}
            >
              <span
                className="insight-hours__bar"
                style={{
                  height: `${maxHourOrders ? Math.max(h.orders ? 6 : 0, (h.orders / maxHourOrders) * 100) : 0}%`,
                }}
              />
              <small>{h.hour % 3 === 0 ? hourLabel(h.hour) : ""}</small>
            </div>
          ))}
        </div>
        <ul className="insight-list insight-list--days">
          {days.map((d) => (
            <li key={d.weekday}>
              <div className="insight-list__row">
                <span>{dayLabel(d.weekday, "long")}</span>
                <strong>{money(d.net)}</strong>
              </div>
              <Bar value={d.net} max={maxDayNet} />
              <small className="muted">
                {t("insights.ordersCount", { count: num(d.orders, locale) })}
              </small>
            </li>
          ))}
        </ul>
      </section>

      <section className="staff-card">
        <div className="staff-card__head">
          <h2>{t("insights.categories")}</h2>
          <p className="muted">{t("insights.categoriesHint")}</p>
        </div>
        {categories.length === 0 ? (
          <p className="staff-empty">{t("reports.noSalesShort")}</p>
        ) : (
          <div className="staff-table-wrap">
            <table className="staff-table">
              <thead>
                <tr>
                  <th>{t("insights.category")}</th>
                  <th className="end">{t("insights.itemsSold")}</th>
                  <th className="end">{t("insights.orders")}</th>
                  <th className="end">{t("insights.netSales")}</th>
                  <th className="insight-col-bar">{t("insights.shareOfSales")}</th>
                </tr>
              </thead>
              <tbody>
                {categories.map((row) => (
                  <tr key={row.categoryId ?? "none"}>
                    <td>
                      <strong>{row.categoryName ?? t("insights.noCategory")}</strong>
                    </td>
                    <td className="end">{num(row.unitsSold, locale)}</td>
                    <td className="end">{num(row.orderCount, locale)}</td>
                    <td className="end">{money(row.netSalesMinor)}</td>
                    <td className="insight-col-bar">
                      <Bar value={row.netSalesMinor} max={maxCategory} />
                      <small className="muted">{pct(row.netSalesMinor, net, locale)}</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="insights-grid">
        <section className="staff-card">
          <div className="staff-card__head">
            <h2>{t("insights.website")}</h2>
            <p className="muted">{t("insights.websiteHint")}</p>
          </div>
          <div className="staff-stats">
            <Stat label={t("insights.webPlaced")} value={num(data.online.ordersPlaced, locale)} />
            <Stat
              label={t("insights.webToShip")}
              value={num(data.online.awaitingShipment, locale)}
            />
            <Stat label={t("insights.webShipped")} value={num(data.online.shipped, locale)} />
            <Stat
              label={t("insights.webCollected")}
              value={num(data.online.cashCollected, locale)}
            />
            <Stat label={t("insights.webCancelled")} value={num(data.online.cancelled, locale)} />
            <Stat
              accent
              label={t("insights.cashToCollect")}
              value={money(codWaiting?.codAwaitingCollectionMinor ?? 0)}
              hint={t("insights.cashToCollectHint", {
                count: num(codWaiting?.orderCount ?? 0, locale),
              })}
            />
          </div>
        </section>

        <section className="staff-card">
          <div className="staff-card__head">
            <h2>{t("insights.cancelled")}</h2>
            <p className="muted">{t("insights.cancelledHint")}</p>
          </div>
          <div className="staff-stats">
            <Stat label={t("insights.cancelledOrders")} value={num(cancelledCount, locale)} />
            <Stat label={t("insights.cancelledValue")} value={money(cancelledValue)} />
            {cancellations.map((row) => (
              <Stat
                key={row.channel}
                label={
                  row.channel === "online" ? t("insights.fromWebsite") : t("insights.fromShop")
                }
                value={num(row.cancelledOrderCount, locale)}
              />
            ))}
          </div>
        </section>
      </div>

      <div className="insights-grid">
        <section className="staff-card">
          <div className="staff-card__head">
            <h2>{t("insights.stock")}</h2>
            <p className="muted">{t("insights.stockHint")}</p>
          </div>
          <div className="staff-stats">
            <Stat label={t("insights.itemsInStock")} value={num(data.stock.itemsInStock, locale)} />
            <Stat
              label={t("insights.runningLow")}
              value={num(data.stock.runningLowItems, locale)}
              hint={t("insights.runningLowHint", { count: data.stock.lowStockThreshold })}
            />
            <Stat
              label={t("insights.outOfStock")}
              value={num(data.stock.outOfStockItems, locale)}
            />
            <Stat label={t("insights.piecesOnHand")} value={num(data.stock.unitsOnHand, locale)} />
            <Stat
              accent
              label={t("insights.stockAtPrice")}
              value={money(stockValue?.retailValueMinor ?? 0)}
            />
            <Stat
              label={t("insights.stockAtCost")}
              value={money(stockValue?.costValueMinor ?? 0)}
              hint={
                stockValue && stockValue.unitsWithoutCost > 0
                  ? t("insights.stockMissingCost", {
                      count: num(stockValue.unitsWithoutCost, locale),
                    })
                  : undefined
              }
            />
          </div>
        </section>

        <section className="staff-card">
          <div className="staff-card__head">
            <h2>{t("insights.owed")}</h2>
            <p className="muted">{t("insights.owedHint")}</p>
          </div>
          <div className="staff-stats">
            <Stat
              accent
              label={t("insights.customersOwe")}
              value={money(data.balances.customersOweMinor)}
              hint={t("insights.peopleCount", {
                count: num(data.balances.customersWithBalance, locale),
              })}
            />
            <Stat
              label={t("insights.youOweSuppliers")}
              value={money(data.balances.suppliersOwedMinor)}
              hint={t("insights.suppliersCount", {
                count: num(data.balances.suppliersWithBalance, locale),
              })}
            />
            <Stat
              label={t("insights.boughtFromSuppliers")}
              value={money(data.balances.supplierPurchasesMinor)}
              hint={t("insights.purchasesCount", {
                count: num(data.balances.supplierPurchaseCount, locale),
              })}
            />
            <Stat
              label={t("insights.paidSuppliers")}
              value={money(data.balances.supplierPaymentsMinor)}
            />
            <Stat
              label={t("insights.customerPaidBack")}
              value={money(data.balances.customerPaymentsMinor)}
            />
          </div>
          {balanceMethods.length > 0 ? (
            <div className="insights-paidback" data-testid="insights-paidback-methods">
              <p className="muted">{t("insights.paidBackHow")}</p>
              <ul>
                {balanceMethods.map((row) => (
                  <li key={row.method}>
                    <span>
                      {row.method === "not_recorded"
                        ? t("customers.notRecorded")
                        : t(`pay.method.${row.method}`)}
                    </span>
                    <strong>{money(row.amountMinor)}</strong>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
