import type { TenantCommerceClient } from "@shifted/clothing-commerce-sdk";

// Catalogue CATEGORIES (T-Shirts, Outerwear, …): the one product classification shared by the till's
// category bar, the Storefront menu and Admin Mobile. Inventory and Add product assign these — never
// collections, which are merchandising groups (Summer, New in) — so a product filed under a category
// here shows under that category on the till.

export interface CategoryOption {
  id: string;
  parentId: string | null;
  name: string;
  /** "Parent › Child" for nested categories, else the name. */
  label: string;
}

/** Active categories, labelled with their parent path and sorted by that label. */
export async function loadActiveCategories(
  client: Pick<TenantCommerceClient, "listCategories">,
): Promise<CategoryOption[]> {
  const response = await client.listCategories();
  const active = response.categories.filter((category) => category.status === "active");
  const byId = new Map(active.map((category) => [category.id, category]));
  const labelOf = (id: string): string => {
    const parts: string[] = [];
    let current = byId.get(id);
    for (let depth = 0; current && depth < 10; depth += 1) {
      parts.unshift(current.name);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    return parts.join(" › ");
  };
  return active
    .map((category) => ({
      id: category.id,
      parentId: category.parentId,
      name: category.name,
      label: labelOf(category.id),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * The most specific of a product's active categories — the ones the till groups it under. A product
 * filed under both "Men" and "Men › T-Shirts" counts as "T-Shirts" only.
 */
export function leafCategoryIds(
  categoryIds: readonly string[],
  categories: ReadonlyMap<string, { parentId: string | null }>,
): string[] {
  const assigned = categoryIds.filter((id) => categories.has(id));
  const ancestors = new Set<string>();
  for (const id of assigned) {
    let parent = categories.get(id)?.parentId ?? null;
    for (let depth = 0; parent && depth < 10; depth += 1) {
      ancestors.add(parent);
      parent = categories.get(parent)?.parentId ?? null;
    }
  }
  return [...new Set(assigned.filter((id) => !ancestors.has(id)))];
}

/** Lower-case URL slug for a new category, suffixed so similar names never collide. */
export function newCategorySlug(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${base || "category"}-${Date.now().toString(36).slice(-4)}`;
}
