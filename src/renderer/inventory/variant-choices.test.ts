import type { TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import { describe, expect, it, vi } from "vitest";

import { exactVariantChoice, loadVariantChoices, matchVariantChoices } from "./variant-choices";

const stocked = (id: string, name: string) => ({
  variantId: id,
  productName: name,
  sku: `SKU-${id}`,
  barcode: `62${id}`,
  optionSummary: "Black / M",
  unitCostMinor: 100,
  sellingPriceMinor: 250,
  onHand: 3,
});

function fakeClient() {
  const listInventory = vi
    .fn()
    .mockResolvedValueOnce({
      items: [stocked("1", "Linen shirt")],
      pageInfo: { hasMore: true, nextCursor: "next" },
    })
    .mockResolvedValueOnce({
      items: [stocked("2", "Jeans")],
      pageInfo: { hasMore: false, nextCursor: null },
    });
  const listUnstockedVariants = vi.fn().mockResolvedValue({
    items: [{ ...stocked("3", "New jacket"), optionSummary: null }, stocked("2", "Jeans")],
  });
  return { listInventory, listUnstockedVariants };
}
const load = (client: ReturnType<typeof fakeClient>) =>
  loadVariantChoices(client as unknown as TenantCommerceClient, "loc");

describe("what a delivery can contain", () => {
  it("reads every page within the server's limit and adds products never stocked", async () => {
    const client = fakeClient();
    const choices = await load(client);
    expect(choices.map((choice) => choice.productName)).toEqual([
      "Linen shirt",
      "Jeans",
      "New jacket",
    ]);
    expect(choices[2]?.onHand).toBeNull();
    for (const [input] of client.listInventory.mock.calls)
      expect((input as { limit: number }).limit).toBeLessThanOrEqual(100);
  });

  it("finds by any words in any order, and by exact barcode", async () => {
    const choices = await load(fakeClient());
    expect(matchVariantChoices(choices, "black shirt").map((c) => c.variantId)).toEqual(["1"]);
    expect(exactVariantChoice(choices, " 622 ")?.productName).toBe("Jeans");
    expect(exactVariantChoice(choices, "62")).toBeUndefined();
  });
});
