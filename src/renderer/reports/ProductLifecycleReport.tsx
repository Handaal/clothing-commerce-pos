import type {
  ProductLifecycleEvent,
  ProductLifecycleEventKind,
  ProductLifecycleListItem,
  ProductLifecycleResponse,
  TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { useEffect, useMemo, useState } from "react";

import { classifyCommerceError } from "../commerce/errors";
import { formatDate, formatTime } from "../format";
import { formatMoney } from "../money";
import { useI18n, type TVars } from "../shell/i18n";
import { Select } from "../shell/Select";
import { SkeletonLines } from "../shell/Skeleton";

// Product lifecycle ("حركة المنتج"): every item in the shop, and for one item the full story of what
// happened to it — when it was added, stock received/adjusted/moved, each sale (who sold it, when, to
// whom, for how much), cancellations, shipping, returns, sales/offers, publishing and archiving.

type T = (key: string, vars?: TVars) => string;
type Status = "active" | "archived" | "all";
export type LifecycleGroup = "all" | "stock" | "sales" | "returns" | "catalogue";

const GROUP_OF: Record<ProductLifecycleEventKind, Exclude<LifecycleGroup, "all">> = {
  product_created: "catalogue",
  variant_added: "catalogue",
  price_set: "catalogue",
  added_to_sale: "catalogue",
  published_online: "catalogue",
  archived: "catalogue",
  variant_archived: "catalogue",
  opening_stock: "stock",
  stock_received: "stock",
  stock_adjusted: "stock",
  stock_corrected: "stock",
  stock_transferred: "stock",
  stock_issued: "stock",
  sold: "sales",
  sale_cancelled: "sales",
  order_shipped: "sales",
  returned: "returns",
};

const GLYPH: Record<ProductLifecycleEventKind, string> = {
  product_created: "★",
  variant_added: "+",
  price_set: "＄",
  added_to_sale: "%",
  published_online: "◎",
  archived: "▣",
  variant_archived: "▣",
  opening_stock: "▤",
  stock_received: "↓",
  stock_adjusted: "±",
  stock_corrected: "±",
  stock_transferred: "⇄",
  stock_issued: "↑",
  sold: "✓",
  sale_cancelled: "✕",
  order_shipped: "➜",
  returned: "↩",
};

export function lifecycleGroup(kind: ProductLifecycleEventKind): Exclude<LifecycleGroup, "all"> {
  return GROUP_OF[kind];
}

const signed = (n: number): string => (n > 0 ? `+${n}` : String(n));

/** The headline and the supporting facts of one event, in plain words. */
export function describeEvent(
  event: ProductLifecycleEvent,
  t: T,
  locale: string,
): { title: string; facts: string[] } {
  const money = (minor: number | null | undefined) =>
    minor === null || minor === undefined
      ? "—"
      : formatMoney(minor, event.currency ?? undefined, locale);
  const n = Math.abs(event.quantity ?? 0);
  const facts: string[] = [];
  const add = (key: string, value: string | null | undefined, vars: TVars = {}) => {
    if (value) facts.push(t(key, { value, ...vars }));
  };
  let title: string;
  switch (event.kind) {
    case "product_created":
      title = t("lifecycle.ev.product_created");
      break;
    case "variant_added":
      title = t("lifecycle.ev.variant_added");
      break;
    case "price_set":
      title = t("lifecycle.ev.price_set", { amount: money(event.amountMinor) });
      break;
    case "opening_stock":
      title = t("lifecycle.ev.opening_stock", { n: signed(event.quantity ?? 0) });
      add("lifecycle.fact.at", event.toLocation);
      break;
    case "stock_received":
      title = t("lifecycle.ev.stock_received", { n });
      add("lifecycle.fact.supplier", event.supplierName);
      add("lifecycle.fact.reference", event.reference);
      if (event.unitCostMinor !== null && event.unitCostMinor !== undefined)
        facts.push(t("lifecycle.fact.costEach", { value: money(event.unitCostMinor) }));
      add("lifecycle.fact.at", event.toLocation);
      break;
    case "stock_adjusted":
      title = t("lifecycle.ev.stock_adjusted", { n: signed(event.quantity ?? 0) });
      add("lifecycle.fact.at", event.toLocation ?? event.fromLocation);
      break;
    case "stock_corrected":
      title = t("lifecycle.ev.stock_corrected", { n: signed(event.quantity ?? 0) });
      add("lifecycle.fact.at", event.toLocation ?? event.fromLocation);
      break;
    case "stock_transferred":
      title = t("lifecycle.ev.stock_transferred", { n });
      if (event.fromLocation || event.toLocation)
        facts.push(
          t("lifecycle.fact.fromTo", {
            from: event.fromLocation ?? "—",
            to: event.toLocation ?? "—",
          }),
        );
      break;
    case "stock_issued":
      title = t("lifecycle.ev.stock_issued", { n });
      add("lifecycle.fact.at", event.fromLocation);
      break;
    case "sold":
      title = t("lifecycle.ev.sold", { n, amount: money(event.amountMinor) });
      if (event.unitPriceMinor !== null && event.unitPriceMinor !== undefined)
        facts.push(t("lifecycle.fact.priceEach", { value: money(event.unitPriceMinor) }));
      add("lifecycle.fact.customer", event.customerName);
      break;
    case "sale_cancelled":
      title = t("lifecycle.ev.sale_cancelled", { n });
      add("lifecycle.fact.reason", event.reason);
      break;
    case "order_shipped":
      title = t("lifecycle.ev.order_shipped", { n });
      add("lifecycle.fact.from", event.fromLocation);
      break;
    case "returned":
      title = t("lifecycle.ev.returned", { n, amount: money(event.amountMinor) });
      facts.push(t(event.restocked ? "lifecycle.fact.restocked" : "lifecycle.fact.notRestocked"));
      if (event.restocked) add("lifecycle.fact.at", event.toLocation);
      add("lifecycle.fact.reason", event.reason);
      break;
    case "added_to_sale": {
      const off =
        event.percentBp !== null && event.percentBp !== undefined
          ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(event.percentBp / 100)}%`
          : money(event.amountMinor);
      title = t("lifecycle.ev.added_to_sale", { name: event.saleName ?? "", off });
      if (event.startsAt || event.endsAt)
        facts.push(
          t("lifecycle.fact.runs", {
            from: formatDate(event.startsAt, locale),
            to: event.endsAt ? formatDate(event.endsAt, locale) : t("lifecycle.noEnd"),
          }),
        );
      break;
    }
    case "published_online":
      title = t("lifecycle.ev.published_online");
      break;
    case "archived":
      title = t("lifecycle.ev.archived");
      add("lifecycle.fact.reason", event.reason);
      break;
    case "variant_archived":
      title = t("lifecycle.ev.variant_archived");
      add("lifecycle.fact.reason", event.reason);
      break;
  }
  add("lifecycle.fact.note", event.note);
  return { title, facts };
}

/** Local calendar day of an instant, used to group the timeline. */
function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function ProductLifecycleReport({ client }: { client: TenantCommerceClient }) {
  const [selected, setSelected] = useState<string | null>(null);
  return selected ? (
    <LifecycleDetail client={client} productId={selected} onBack={() => setSelected(null)} />
  ) : (
    <LifecycleList client={client} onOpen={setSelected} />
  );
}

function LifecycleList({
  client,
  onOpen,
}: {
  client: TenantCommerceClient;
  onOpen: (productId: string) => void;
}) {
  const { t, locale } = useI18n();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status>("active");
  const [items, setItems] = useState<ProductLifecycleListItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Wait for a short pause in typing before searching.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let active = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading transition for an external read
    setLoading(true);
    setError(null);
    client
      .listProductLifecycle({ status, limit: 50, ...(query ? { search: query } : {}) })
      .then((page) => {
        if (!active) return;
        setItems(page.items);
        setCursor(page.pageInfo.hasMore ? page.pageInfo.nextCursor : null);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(classifyCommerceError(err).message);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [client, query, status]);

  const loadMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await client.listProductLifecycle({
        status,
        limit: 50,
        cursor,
        ...(query ? { search: query } : {}),
      });
      setItems((current) => [...current, ...page.items]);
      setCursor(page.pageInfo.hasMore ? page.pageInfo.nextCursor : null);
    } catch (err) {
      setError(classifyCommerceError(err).message);
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="lifecycle">
      <p className="insight-hint">{t("lifecycle.intro")}</p>
      <div className="staff-filters lifecycle-filters">
        <input
          className="search-input"
          type="search"
          placeholder={t("lifecycle.searchPlaceholder")}
          aria-label={t("lifecycle.searchPlaceholder")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <label>
          {t("lifecycle.show")}
          <Select<Status>
            ariaLabel={t("lifecycle.show")}
            value={status}
            onChange={setStatus}
            options={[
              { value: "active", label: t("lifecycle.status.active") },
              { value: "archived", label: t("lifecycle.status.archived") },
              { value: "all", label: t("lifecycle.status.all") },
            ]}
          />
        </label>
      </div>
      {error ? (
        <div className="notice notice--error" role="alert">
          <span>{error}</span>
        </div>
      ) : null}
      {loading ? (
        <SkeletonLines lines={6} label={t("reports.loading")} />
      ) : items.length === 0 ? (
        <p className="inline-state">{query ? t("lifecycle.noMatch") : t("lifecycle.empty")}</p>
      ) : (
        <div className="table-scroll">
          <table className="staff-table lifecycle-table">
            <thead>
              <tr>
                <th>{t("lifecycle.col.item")}</th>
                <th>{t("lifecycle.col.sizes")}</th>
                <th>{t("lifecycle.col.inStock")}</th>
                <th>{t("lifecycle.col.sold")}</th>
                <th>{t("lifecycle.col.lastSold")}</th>
                <th>{t("lifecycle.col.lastActivity")}</th>
                <th>{t("lifecycle.col.added")}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr
                  key={item.productId}
                  className="lifecycle-row"
                  tabIndex={0}
                  onClick={() => onOpen(item.productId)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onOpen(item.productId);
                    }
                  }}
                >
                  <td>
                    <strong>{item.name}</strong>
                    {item.archived ? (
                      <span className="pill pill--warn lifecycle-pill">
                        {t("lifecycle.archived")}
                      </span>
                    ) : null}
                    <small className="lifecycle-sub">
                      {[item.brandName, item.styleCode].filter(Boolean).join(" · ") || "—"}
                    </small>
                  </td>
                  <td>{item.variantCount}</td>
                  <td>
                    <strong className={item.onHandQuantity <= 0 ? "profit-loss" : undefined}>
                      {item.onHandQuantity}
                    </strong>
                  </td>
                  <td>{item.unitsSold}</td>
                  <td>
                    {item.lastSoldAt ? formatDate(item.lastSoldAt, locale) : t("lifecycle.never")}
                  </td>
                  <td>{formatDate(item.lastActivityAt, locale)}</td>
                  <td>{formatDate(item.createdAt, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!loading && cursor ? (
        <div className="operation-message">
          <button
            className="button button--quiet"
            disabled={loadingMore}
            onClick={() => void loadMore()}
          >
            {loadingMore ? t("reports.loadingMore") : t("inventory.loadMore")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function LifecycleDetail({
  client,
  productId,
  onBack,
}: {
  client: TenantCommerceClient;
  productId: string;
  onBack: () => void;
}) {
  const { t, locale } = useI18n();
  const [data, setData] = useState<ProductLifecycleResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [group, setGroup] = useState<LifecycleGroup>("all");
  const [variant, setVariant] = useState<string>("all");

  useEffect(() => {
    let active = true;
    client
      .getProductLifecycle(productId, { limit: 1000 })
      .then((result) => {
        if (active) setData(result);
      })
      .catch((err: unknown) => {
        if (active) setError(classifyCommerceError(err).message);
      });
    return () => {
      active = false;
    };
  }, [client, productId]);

  const days = useMemo(() => {
    if (!data) return [];
    const shown = data.events.filter(
      (event) =>
        (group === "all" || GROUP_OF[event.kind] === group) &&
        (variant === "all" || !event.variantId || event.variantId === variant),
    );
    const byDay: { day: string; events: ProductLifecycleEvent[] }[] = [];
    for (const event of shown) {
      const day = dayKey(event.at);
      const last = byDay[byDay.length - 1];
      if (last && last.day === day) last.events.push(event);
      else byDay.push({ day, events: [event] });
    }
    return byDay;
  }, [data, group, variant]);

  const back = (
    <button type="button" className="button button--quiet" onClick={onBack}>
      ← {t("lifecycle.back")}
    </button>
  );

  if (error)
    return (
      <div className="lifecycle">
        {back}
        <div className="notice notice--error" role="alert">
          <span>{error}</span>
        </div>
      </div>
    );
  if (!data)
    return (
      <div className="lifecycle">
        {back}
        <SkeletonLines lines={8} label={t("reports.loading")} />
      </div>
    );

  const { product, summary, variants } = data;
  const sales = summary.salesByCurrency[0] ?? null;
  const money = (minor: number) => formatMoney(minor, sales?.currency, locale);
  const counts = data.events.reduce<Record<string, number>>((acc, event) => {
    const g = GROUP_OF[event.kind];
    acc[g] = (acc[g] ?? 0) + 1;
    return acc;
  }, {});
  const groups: LifecycleGroup[] = ["all", "sales", "stock", "returns", "catalogue"];

  return (
    <div className="lifecycle">
      <div className="lifecycle-head">
        {back}
        <div>
          <h2>{product.name}</h2>
          <p className="lifecycle-sub">
            {[product.brandName, product.styleCode, product.categoryNames.join(", ")]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <div className="lifecycle-badges">
            <span className="pill">
              {t("lifecycle.addedOn", { date: formatDate(product.createdAt, locale) })}
            </span>
            {product.onWebsite ? (
              <span className="pill pill--channel-online">{t("lifecycle.onWebsite")}</span>
            ) : null}
            {product.archived ? (
              <span className="pill pill--warn">
                {t("lifecycle.archivedOn", { date: formatDate(product.archivedAt, locale) })}
              </span>
            ) : (
              <span className="pill pill--good">{t("lifecycle.status.active")}</span>
            )}
          </div>
        </div>
      </div>

      <div className="staff-stats">
        <div className="staff-stat staff-stat--accent">
          <span>{t("lifecycle.stat.inStock")}</span>
          <strong>{summary.onHandQuantity}</strong>
          <small className="insight-hint">
            {t("lifecycle.stat.sizes", { n: variants.filter((v) => !v.archived).length })}
          </small>
        </div>
        <div className="staff-stat">
          <span>{t("lifecycle.stat.received")}</span>
          <strong>{summary.unitsReceived}</strong>
          <small className="insight-hint">
            {summary.lastReceivedAt
              ? t("lifecycle.stat.lastOn", { date: formatDate(summary.lastReceivedAt, locale) })
              : t("lifecycle.never")}
          </small>
        </div>
        <div className="staff-stat">
          <span>{t("lifecycle.stat.sold")}</span>
          <strong>{summary.unitsSold}</strong>
          <small className="insight-hint">
            {summary.lastSoldAt
              ? t("lifecycle.stat.firstLast", {
                  first: formatDate(summary.firstSoldAt, locale),
                  last: formatDate(summary.lastSoldAt, locale),
                })
              : t("lifecycle.notSoldYet")}
          </small>
        </div>
        <div className="staff-stat">
          <span>{t("lifecycle.stat.returned")}</span>
          <strong>{summary.unitsReturned}</strong>
          <small className="insight-hint">
            {summary.unitsSold
              ? t("lifecycle.stat.returnRate", {
                  rate: new Intl.NumberFormat(locale, {
                    style: "percent",
                    maximumFractionDigits: 1,
                  }).format(summary.unitsReturned / summary.unitsSold),
                })
              : "—"}
          </small>
        </div>
        <div className="staff-stat">
          <span>{t("lifecycle.stat.sales")}</span>
          <strong>{sales ? money(sales.netSalesMinor) : "—"}</strong>
          <small className="insight-hint">
            {sales
              ? t("lifecycle.stat.orders", { n: sales.orderCount }) +
                (sales.estimatedProfitMinor !== null
                  ? ` · ${t("lifecycle.stat.profit", { amount: money(sales.estimatedProfitMinor) })}`
                  : "")
              : t("lifecycle.notSoldYet")}
          </small>
        </div>
      </div>

      <section>
        <h3 className="lifecycle-h3">{t("lifecycle.sizes")}</h3>
        <div className="table-scroll">
          <table className="staff-table">
            <thead>
              <tr>
                <th>{t("lifecycle.col.size")}</th>
                <th>{t("lifecycle.col.sku")}</th>
                <th>{t("lifecycle.col.price")}</th>
                <th>{t("lifecycle.col.cost")}</th>
                <th>{t("lifecycle.col.inStock")}</th>
                <th>{t("lifecycle.col.sold")}</th>
                <th>{t("lifecycle.col.added")}</th>
              </tr>
            </thead>
            <tbody>
              {variants.map((v) => (
                <tr key={v.variantId} className={v.archived ? "daily-row--quiet" : undefined}>
                  <td>
                    {v.label ?? v.sku}
                    {v.archived ? (
                      <span className="pill lifecycle-pill">{t("lifecycle.archived")}</span>
                    ) : null}
                  </td>
                  <td>{v.sku}</td>
                  <td>
                    {v.priceMinor !== null
                      ? formatMoney(v.priceMinor, v.currency ?? undefined, locale)
                      : "—"}
                  </td>
                  <td>
                    {v.unitCostMinor !== null
                      ? formatMoney(v.unitCostMinor, v.currency ?? undefined, locale)
                      : t("lifecycle.noCost")}
                  </td>
                  <td>
                    <strong className={v.onHandQuantity <= 0 ? "profit-loss" : undefined}>
                      {v.onHandQuantity}
                    </strong>
                  </td>
                  <td>{v.unitsSold}</td>
                  <td>{formatDate(v.createdAt, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="lifecycle-timeline-section">
        <div className="lifecycle-timeline-head">
          <h3 className="lifecycle-h3">{t("lifecycle.timeline")}</h3>
          <div className="lifecycle-chips" role="group" aria-label={t("lifecycle.filterType")}>
            {groups.map((g) => (
              <button
                key={g}
                type="button"
                className={`report-tab${group === g ? " report-tab--active" : ""}`}
                aria-pressed={group === g}
                onClick={() => setGroup(g)}
              >
                {t(`lifecycle.group.${g}`)}{" "}
                <small>{g === "all" ? data.events.length : (counts[g] ?? 0)}</small>
              </button>
            ))}
          </div>
          {variants.length > 1 ? (
            <label>
              {t("lifecycle.col.size")}
              <Select<string>
                ariaLabel={t("lifecycle.filterSize")}
                value={variant}
                onChange={setVariant}
                options={[
                  { value: "all", label: t("lifecycle.allSizes") },
                  ...variants.map((v) => ({ value: v.variantId, label: v.label ?? v.sku })),
                ]}
              />
            </label>
          ) : null}
        </div>
        {days.length === 0 ? (
          <p className="inline-state">{t("lifecycle.noEvents")}</p>
        ) : (
          <ol className="lifecycle-timeline">
            {days.map(({ day, events }) => (
              <li key={day} className="lifecycle-day">
                <h4 className="lifecycle-day__label">{formatDate(day, locale)}</h4>
                <ol>
                  {events.map((event, index) => {
                    const { title, facts } = describeEvent(event, t, locale);
                    const g = GROUP_OF[event.kind];
                    return (
                      <li
                        key={`${event.kind}-${event.at}-${index}`}
                        className={`lifecycle-event lifecycle-event--${g}`}
                      >
                        <span className="lifecycle-event__dot" aria-hidden="true">
                          {GLYPH[event.kind]}
                        </span>
                        <div className="lifecycle-event__body">
                          <div className="lifecycle-event__title">
                            <strong>{title}</strong>
                            {event.cancelledLater ? (
                              <span className="pill pill--bad">
                                {t("lifecycle.cancelledLater")}
                              </span>
                            ) : null}
                          </div>
                          <div className="lifecycle-event__meta">
                            <span>{formatTime(event.at, locale)}</span>
                            {event.variantLabel ? (
                              <span className="pill">{event.variantLabel}</span>
                            ) : null}
                            {event.channel ? (
                              <span
                                className={`pill pill--channel-${event.channel === "online" ? "online" : "pos"}`}
                              >
                                {t(
                                  event.channel === "online"
                                    ? "lifecycle.channel.online"
                                    : "lifecycle.channel.pos",
                                )}
                              </span>
                            ) : null}
                            {event.orderNumber ? (
                              <span>{t("lifecycle.order", { number: event.orderNumber })}</span>
                            ) : null}
                            {event.actorName ? (
                              <span>{t("lifecycle.by", { name: event.actorName })}</span>
                            ) : event.kind === "sold" && event.channel === "online" ? (
                              <span>{t("lifecycle.byWebsite")}</span>
                            ) : null}
                          </div>
                          {facts.length ? (
                            <ul className="lifecycle-event__facts">
                              {facts.map((fact) => (
                                <li key={fact}>{fact}</li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </li>
            ))}
          </ol>
        )}
        {data.truncated ? (
          <p className="insight-hint">
            {t("lifecycle.truncated", { shown: data.events.length, total: data.eventCount })}
          </p>
        ) : null}
      </section>
    </div>
  );
}
