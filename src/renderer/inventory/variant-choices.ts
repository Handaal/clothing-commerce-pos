import type { TenantCommerceClient } from "@shifted/clothing-commerce-sdk";

/** One size of one product that stock can be received or bought for. */
export interface VariantChoice {
  readonly variantId: string;
  readonly productName: string;
  readonly sku: string;
  readonly barcode: string | null;
  /** "Black / M", or null for a product without sizes. */
  readonly optionSummary: string | null;
  readonly unitCostMinor: number | null;
  /** Today's selling price, printed on barcode labels; null when none is set. */
  readonly sellingPriceMinor: number | null;
  /** Pieces at the location; null when it has never been stocked there. */
  readonly onHand: number | null;
}

/** Reading the whole list is bounded so a bad cursor can never loop for ever. */
const MAX_PAGES = 100;

type ChoiceClient = Pick<TenantCommerceClient, "listInventory" | "listUnstockedVariants">;

/**
 * Everything the shop can receive at a location: what is already stocked there, plus active products
 * that never had stock (a brand-new product is exactly what a supplier delivery brings).
 */
export async function loadVariantChoices(
  client: ChoiceClient,
  inventoryLocationId: string,
): Promise<readonly VariantChoice[]> {
  const choices: VariantChoice[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await client.listInventory({
      inventoryLocationId,
      limit: 100,
      ...(cursor ? { cursor } : {}),
    });
    for (const item of response.items)
      choices.push({
        variantId: item.variantId,
        productName: item.productName,
        sku: item.sku,
        barcode: item.barcode ?? null,
        optionSummary: item.optionSummary ?? null,
        unitCostMinor: item.unitCostMinor ?? null,
        sellingPriceMinor: item.sellingPriceMinor ?? null,
        onHand: item.onHand,
      });
    if (!response.pageInfo.hasMore || !response.pageInfo.nextCursor) break;
    cursor = response.pageInfo.nextCursor;
  }
  const known = new Set(choices.map((choice) => choice.variantId));
  const unstocked = await client.listUnstockedVariants({ inventoryLocationId });
  for (const item of unstocked.items)
    if (!known.has(item.variantId))
      choices.push({
        variantId: item.variantId,
        productName: item.productName,
        sku: item.sku,
        barcode: item.barcode ?? null,
        optionSummary: item.optionSummary,
        unitCostMinor: item.unitCostMinor,
        sellingPriceMinor: item.sellingPriceMinor,
        onHand: null,
      });
  return choices;
}

/** Every typed word must appear somewhere in the name, size, SKU or barcode. */
export function matchVariantChoices(
  choices: readonly VariantChoice[],
  query: string,
  limit = 30,
): readonly VariantChoice[] {
  const words = query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return choices.slice(0, limit);
  const found: VariantChoice[] = [];
  for (const choice of choices) {
    const text =
      `${choice.productName} ${choice.optionSummary ?? ""} ${choice.sku} ${choice.barcode ?? ""}`.toLowerCase();
    if (words.every((word) => text.includes(word))) found.push(choice);
    if (found.length === limit) break;
  }
  return found;
}

/** The size a scanner meant: its exact barcode or SKU. */
export function exactVariantChoice(
  choices: readonly VariantChoice[],
  code: string,
): VariantChoice | undefined {
  const wanted = code.trim().toLowerCase();
  if (wanted === "") return undefined;
  return choices.find(
    (choice) => choice.barcode?.toLowerCase() === wanted || choice.sku.toLowerCase() === wanted,
  );
}
