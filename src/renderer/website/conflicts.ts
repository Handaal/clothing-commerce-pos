import {
  promotionEffectiveState,
  saleLiveState,
  type PromotionDetail,
  type PromotionSummary,
  type Sale,
} from "@shifted/clothing-commerce-sdk";

/**
 * Overlap checks run before an offer or sale goes live, so a manager learns *before* saving that it
 * will compete with one already running:
 *
 * - Offers/promotions: the API applies exactly one promotion per order (greatest saving wins), and the
 *   website lists live offers oldest first with limited badge room, so a new overlapping offer can be
 *   silently out-ranked and never appear on the product.
 * - Sales: never stacked; each product shows the lowest live sale price only.
 *
 * Pure rules here; the fetch helpers below read only through existing SDK list/detail methods.
 */

type Window = { startsAt?: string | null; endsAt?: string | null };

export type OfferTarget = { productId?: string | null; variantId?: string | null };

/** The parts of an offer that decide whether it competes with another one. */
export type OfferScope = Window & {
  id?: string;
  channel: "pos" | "online" | null;
  brandId: string | null;
  branchId: string | null;
  targetType: "order" | "variant_scope";
  targets: OfferTarget[];
};

export type SaleScopeShape = Window & {
  id?: string;
  scope: "all" | "collection" | "products";
  collectionId?: string | null;
  productIds?: string[];
};

export type Conflict = { id: string; name: string; certain: boolean };

function time(value: string | null | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? fallback : parsed;
}

/** Half-open windows [start, end) overlap; a missing bound is open-ended. */
export function windowsOverlap(a: Window, b: Window): boolean {
  const aStart = time(a.startsAt, -Infinity);
  const aEnd = time(a.endsAt, Infinity);
  const bStart = time(b.startsAt, -Infinity);
  const bEnd = time(b.endsAt, Infinity);
  return aStart < bEnd && bStart < aEnd;
}

function sameOrOpen(a: string | null, b: string | null): boolean {
  return a === null || b === null || a === b;
}

function targetsOverlap(a: OfferScope, b: OfferScope): boolean {
  if (a.targetType === "order" || b.targetType === "order") return true;
  const keys = new Set<string>();
  for (const target of a.targets) {
    if (target.productId) keys.add(`p:${target.productId}`);
    if (target.variantId) keys.add(`v:${target.variantId}`);
  }
  return b.targets.some(
    (target) =>
      (target.productId && keys.has(`p:${target.productId}`)) ||
      (target.variantId && keys.has(`v:${target.variantId}`)),
  );
}

/** True when both offers could be eligible for the same basket at the same time. */
export function offersOverlap(a: OfferScope, b: OfferScope): boolean {
  return (
    sameOrOpen(a.channel, b.channel) &&
    sameOrOpen(a.brandId, b.brandId) &&
    sameOrOpen(a.branchId, b.branchId) &&
    windowsOverlap(a, b) &&
    targetsOverlap(a, b)
  );
}

/**
 * `"certain"` when the sales definitely share products, `"maybe"` when they might (a collection
 * against a product list or another collection — membership is not checked), `null` when not.
 */
export function salesOverlap(a: SaleScopeShape, b: SaleScopeShape): "certain" | "maybe" | null {
  if (!windowsOverlap(a, b)) return null;
  if (a.scope === "all" || b.scope === "all") return "certain";
  if (a.scope === "products" && b.scope === "products") {
    const ids = new Set(a.productIds ?? []);
    return (b.productIds ?? []).some((id) => ids.has(id)) ? "certain" : null;
  }
  if (a.scope === "collection" && b.scope === "collection" && a.collectionId === b.collectionId) {
    return "certain";
  }
  return "maybe";
}

export function offerScopeFromDetail(detail: PromotionDetail): OfferScope {
  return {
    id: detail.id,
    channel: detail.channel,
    brandId: detail.brandId,
    branchId: detail.branchId,
    startsAt: detail.startsAt,
    endsAt: detail.endsAt,
    targetType: detail.targetType,
    targets: detail.targets,
  };
}

/** Whether a listed promotion is one that could compete right now or later (live or scheduled). */
function isRunningSummary(summary: PromotionSummary): boolean {
  if (summary.status !== "active") return false;
  return (
    summary.globalRedemptionLimit === null ||
    summary.redemptionCount < summary.globalRedemptionLimit
  );
}

type OfferConflictClient = {
  listPromotions: (query?: { limit?: number; offset?: number }) => Promise<{
    total: number;
    items: PromotionSummary[];
  }>;
  getPromotion: (promotionId: string) => Promise<PromotionDetail>;
};

/**
 * Other active automatic promotions that overlap `candidate`. Code-only promotions are skipped: they
 * apply only when a shopper types the code and never show on the website. Throws on network errors;
 * callers treat a failed check as "no warning" so it never blocks a save.
 */
export async function findOfferConflicts(
  client: OfferConflictClient,
  candidate: OfferScope,
  now: Date = new Date(),
): Promise<Conflict[]> {
  const summaries: PromotionSummary[] = [];
  for (let offset = 0; offset < 1000; offset += 100) {
    const page = await client.listPromotions({ limit: 100, offset });
    summaries.push(...page.items);
    if (page.items.length < 100 || summaries.length >= page.total) break;
  }
  const others = summaries.filter(
    (summary) =>
      summary.id !== candidate.id &&
      summary.activationType === "automatic" &&
      isRunningSummary(summary),
  );
  const details = await Promise.all(others.map((summary) => client.getPromotion(summary.id)));
  return details
    .filter((detail) => {
      const state = promotionEffectiveState(detail, now);
      return state === "active" || state === "scheduled";
    })
    .filter((detail) => offersOverlap(candidate, offerScopeFromDetail(detail)))
    .map((detail) => ({ id: detail.id, name: detail.name, certain: true }));
}

/** Other live or scheduled sales that overlap `candidate`. */
export async function findSaleConflicts(
  client: { listSales: () => Promise<{ items: Sale[] }> },
  candidate: SaleScopeShape,
  now: Date = new Date(),
): Promise<Conflict[]> {
  const { items } = await client.listSales();
  const conflicts: Conflict[] = [];
  for (const sale of items) {
    if (sale.id === candidate.id) continue;
    const state = saleLiveState(sale, now);
    if (state !== "live" && state !== "scheduled") continue;
    const overlap = salesOverlap(candidate, sale);
    if (overlap) conflicts.push({ id: sale.id, name: sale.name, certain: overlap === "certain" });
  }
  return conflicts;
}

/** “A”, “A” and “B”, “A”, “B” and 2 more — names quoted for the warning copy. */
export function conflictNames(conflicts: Conflict[], and: string, more: (n: number) => string) {
  const names = conflicts.map((conflict) => `“${conflict.name}”`);
  if (names.length <= 2) return names.join(` ${and} `);
  return `${names.slice(0, 2).join(", ")} ${and} ${more(names.length - 2)}`;
}
