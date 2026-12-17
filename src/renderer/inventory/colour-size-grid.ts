import type { ProductDetailResponse } from "@shifted/clothing-commerce-sdk";

/**
 * One product, many colours and sizes (owner request 2026-12-17): a jacket in Black, Camel and Navy is ONE
 * product whose items are each colour × size (Black / M, Camel / L, …). Each item gets its own SKU, its own
 * barcode (given out by the server) and its own stock; the website shows one card with colour dots.
 */

export type OptionPair = { name: string; value: string };

export interface PlannedVariant {
  readonly colour: string | null;
  readonly size: string | null;
  readonly sku: string;
  /** "M / Black", or null for a product with neither. Size first, as the till has always written it. */
  readonly displayName: string | null;
  readonly options: OptionPair[];
  readonly quantity: number;
}

const SIZE_NAME = /^(size|sizes|مقاس|المقاس|القياس|مقاسات)$/iu;
const COLOUR_NAME = /^(colou?rs?|لون|اللون|الألوان)$/iu;

/** The quantity box key for one colour × size cell ("" stands for "no colour" / "no size"). */
export function cellKey(colour: string | null, size: string | null): string {
  return `${(colour ?? "").trim().toLowerCase()}|${(size ?? "").trim().toLowerCase()}`;
}

/** SKU-safe token: uppercase letters, digits and dashes. */
export function skuToken(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Adds a typed name to a list unless it is already there (case ignored); returns the same list if so. */
export function addName(list: readonly string[], typed: string): string[] {
  const name = typed.trim().replace(/\s+/gu, " ");
  if (!name || list.some((item) => item.toLowerCase() === name.toLowerCase())) return [...list];
  return [...list, name];
}

export function parseQuantity(value: string | number | undefined): number {
  const parsed = typeof value === "number" ? value : parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

/**
 * Every new item for the chosen colours × sizes, in colour order then size order. Cells the product already
 * has are skipped; SKUs already used get -2, -3, … so a new item never collides with an old one.
 */
export function planGridVariants(args: {
  base: string;
  colours: readonly string[];
  sizes: readonly string[];
  quantities: Readonly<Record<string, string | number>>;
  existingCells?: ReadonlySet<string>;
  takenSkus?: ReadonlySet<string>;
}): PlannedVariant[] {
  const base = skuToken(args.base) || "ITEM";
  const colours: (string | null)[] = args.colours.length > 0 ? [...args.colours] : [null];
  const sizes: (string | null)[] = args.sizes.length > 0 ? [...args.sizes] : [null];
  const taken = new Set([...(args.takenSkus ?? [])].map((sku) => sku.toUpperCase()));
  const planned: PlannedVariant[] = [];
  for (const colour of colours) {
    for (const size of sizes) {
      const key = cellKey(colour, size);
      if (args.existingCells?.has(key)) continue;
      const stem = [
        base,
        ...(colour ? [skuToken(colour) || "COLOUR"] : []),
        ...(size ? [skuToken(size) || "SIZE"] : []),
      ].join("-");
      let sku = stem;
      for (let n = 2; taken.has(sku.toUpperCase()); n += 1) sku = `${stem}-${n}`;
      taken.add(sku.toUpperCase());
      const options: OptionPair[] = [
        ...(size ? [{ name: "Size", value: size }] : []),
        ...(colour ? [{ name: "Colour", value: colour }] : []),
      ];
      planned.push({
        colour,
        size,
        sku,
        displayName: options.length > 0 ? options.map((o) => o.value).join(" / ") : null,
        options,
        quantity: parseQuantity(args.quantities[key]),
      });
    }
  }
  return planned;
}

export interface ExistingGrid {
  /** The product's colours and sizes, in the order the product lists them. */
  colours: string[];
  sizes: string[];
  /** Colour × size cells the product already has (active or not: a cell can exist only once). */
  cells: Set<string>;
  skus: Set<string>;
  /** Items that have no colour yet: offered a colour when the first colours are added. */
  withoutColour: { variantId: string; options: OptionPair[] }[];
  /** The option names the product already uses for size and colour (kept as they are). */
  sizeName: string;
  colourName: string;
}

/** Reads what a product already has, so the grid can show it and add only what is new. */
export function existingGrid(
  detail: Pick<ProductDetailResponse, "options" | "variants">,
): ExistingGrid {
  const sizeOption = detail.options.find((option) => SIZE_NAME.test(option.name.trim()));
  const colourOption = detail.options.find((option) => COLOUR_NAME.test(option.name.trim()));
  const valueById = new Map<string, { option: string; value: string }>();
  for (const option of detail.options)
    for (const value of option.values)
      valueById.set(value.id, { option: option.name, value: value.value });
  const ordered = (option: (typeof detail.options)[number] | undefined) =>
    option
      ? [...option.values]
          .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
          .map((value) => value.value)
      : [];
  const cells = new Set<string>();
  const withoutColour: ExistingGrid["withoutColour"] = [];
  for (const variant of detail.variants) {
    const chosen = (variant.optionValues ?? []).flatMap((pair) => {
      const found = valueById.get(pair.valueId);
      return found ? [{ name: found.option, value: found.value }] : [];
    });
    const size = chosen.find((pair) => pair.name === sizeOption?.name)?.value ?? null;
    const colour = chosen.find((pair) => pair.name === colourOption?.name)?.value ?? null;
    cells.add(cellKey(colour, size));
    if (colour === null && variant.status !== "archived")
      withoutColour.push({ variantId: variant.id, options: chosen });
  }
  return {
    colours: ordered(colourOption),
    sizes: ordered(sizeOption),
    cells,
    skus: new Set(detail.variants.map((variant) => variant.sku)),
    withoutColour,
    sizeName: sizeOption?.name ?? "Size",
    colourName: colourOption?.name ?? "Colour",
  };
}

export interface ColourChoice {
  colour: string;
  /** The colour's items, active ones first: a photo is tied to the first (any size shows it). */
  variantIds: string[];
}

/**
 * SDK 0.85: each colour of a product with its items, for "which colour is this photo?". A photo stores
 * one item; the website shows it for every size of that item's colour.
 */
export function colourChoices(
  detail: Pick<ProductDetailResponse, "options" | "variants">,
): ColourChoice[] {
  const colourOption = detail.options.find((option) => COLOUR_NAME.test(option.name.trim()));
  if (!colourOption) return [];
  const colourByValueId = new Map(colourOption.values.map((value) => [value.id, value.value]));
  const ordered = [...colourOption.values].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const variants = [...detail.variants].sort(
    (a, b) => Number(a.status === "archived") - Number(b.status === "archived"),
  );
  return ordered
    .map((value) => ({
      colour: value.value,
      variantIds: variants
        .filter((variant) =>
          (variant.optionValues ?? []).some(
            (pair) => colourByValueId.get(pair.valueId) === value.value,
          ),
        )
        .map((variant) => variant.id),
    }))
    .filter((choice) => choice.variantIds.length > 0);
}

/** The same plan, written with the product's own option names ("Colour" vs "Color", Arabic names, …). */
export function withOptionNames(
  variants: readonly PlannedVariant[],
  names: { sizeName: string; colourName: string },
): PlannedVariant[] {
  return variants.map((variant) => ({
    ...variant,
    options: variant.options.map((option) => ({
      name: option.name === "Size" ? names.sizeName : names.colourName,
      value: option.value,
    })),
  }));
}
