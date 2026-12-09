import { describe, expect, it } from "vitest";

import { leafCategoryIds, loadActiveCategories, newCategorySlug } from "./categories";

const category = (id: string, name: string, parentId: string | null, status = "active") => ({
  id,
  name,
  parentId,
  slug: id,
  description: null,
  position: 0,
  status,
  productCount: 0,
});

describe("catalogue categories", () => {
  it("lists active categories with their parent path, sorted", async () => {
    const client = {
      listCategories: async () => ({
        categories: [
          category("tees", "T-Shirts", "men"),
          category("men", "Men", null),
          category("old", "Dresses", null, "archived"),
          category("jackets", "Jacket", null),
        ],
      }),
    } as never;
    const result = await loadActiveCategories(client);
    expect(result.map((c) => c.label)).toEqual(["Jacket", "Men", "Men › T-Shirts"]);
  });

  it("keeps only the most specific categories a product is filed under", () => {
    const tree = new Map([
      ["men", { parentId: null }],
      ["tees", { parentId: "men" }],
      ["jackets", { parentId: null }],
    ]);
    expect(leafCategoryIds(["men", "tees", "jackets", "gone"], tree)).toEqual(["tees", "jackets"]);
    expect(leafCategoryIds([], tree)).toEqual([]);
  });

  it("makes a URL-safe slug for a new category, even from Arabic text", () => {
    expect(newCategorySlug("Track Jackets")).toMatch(/^track-jackets-[a-z0-9]+$/);
    expect(newCategorySlug("جاكيت")).toMatch(/^category-[a-z0-9]+$/);
  });
});
