// @vitest-environment jsdom
import type { TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../shell/i18n";
import { ThemeProvider } from "../shell/theme";
import { AddProductModal } from "./AddProductModal";
import { AddVariantsModal } from "./AddVariantsModal";

afterEach(cleanup);

const LOCATION = {
  id: "11111111-1111-4111-8111-111111111111",
  displayName: "Shop floor",
} as never;

function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <I18nProvider>{children}</I18nProvider>
    </ThemeProvider>
  );
}

function writes() {
  let n = 0;
  return {
    createProduct: vi.fn(async () => ({ productId: "p1", status: "active" })),
    setProductStatus: vi.fn(async () => ({})),
    createVariant: vi.fn(async () => ({ variantId: `v${(n += 1)}`, status: "active" })),
    setVariantPrice: vi.fn(async () => ({})),
    setVariantCost: vi.fn(async () => ({})),
    setVariantOptions: vi.fn(async () => ({})),
    receiveInventory: vi.fn(async () => ({})),
    setProductCategories: vi.fn(async () => ({})),
    listBrands: vi.fn(async () => ({
      items: [{ id: "b1", displayName: "Zee" }],
      pageInfo: { nextCursor: null, hasMore: false },
    })),
    listCategories: vi.fn(async () => ({ categories: [] })),
  };
}

const addColour = (name: string) => {
  const input = screen.getByRole("textbox", { name: "Add colour" });
  fireEvent.change(input, { target: { value: name } });
  fireEvent.keyDown(input, { key: "Enter" });
};

describe("one product in many colours", () => {
  it("Add product makes ONE product with an item per colour × size", async () => {
    const client = writes();
    const onCreated = vi.fn();
    render(
      <AddProductModal
        client={client as unknown as TenantCommerceClient}
        locations={[LOCATION]}
        defaultLocationId={(LOCATION as { id: string }).id}
        onClose={() => undefined}
        onCreated={onCreated}
      />,
      { wrapper: Providers },
    );
    fireEvent.change(screen.getAllByRole("textbox")[0]!, { target: { value: "Wool jacket" } });
    await waitFor(() => expect(client.listBrands).toHaveBeenCalled());
    fireEvent.change(screen.getAllByPlaceholderText("0.00")[0]!, { target: { value: "950" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "M" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "L" }));
    addColour("Black");
    addColour("Camel");
    addColour("Navy");
    fireEvent.change(screen.getByRole("textbox", { name: "Quantity of Black / M" }), {
      target: { value: "3" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Quantity of Navy / L" }), {
      target: { value: "2" },
    });
    expect(screen.getByTestId("grid-total").textContent).toContain("5");
    fireEvent.click(screen.getByRole("button", { name: "Create product" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(client.createProduct).toHaveBeenCalledTimes(1);
    expect(client.createVariant).toHaveBeenCalledTimes(6);
    expect(client.createVariant).toHaveBeenCalledWith(
      expect.objectContaining({
        sku: "WOOL-JACKET-NAVY-L",
        displayName: "L / Navy",
        options: [
          { name: "Size", value: "L" },
          { name: "Colour", value: "Navy" },
        ],
      }),
    );
    expect(client.receiveInventory).toHaveBeenCalledTimes(2);
  });

  it("Add colour / size adds a new colour to an existing product and names the old pieces' colour", async () => {
    const client = {
      ...writes(),
      getProduct: vi.fn(async () => ({
        product: {
          id: "p1",
          name: "Wool jacket",
          styleCode: "WJ",
          status: "active",
          brandId: "b1",
        },
        options: [{ id: "o1", name: "Size", values: [{ id: "s1", value: "M", position: 0 }] }],
        variants: [
          {
            id: "old",
            sku: "WJ-M",
            displayName: "M",
            status: "active",
            optionValues: [{ optionId: "o1", valueId: "s1" }],
          },
        ],
        prices: [],
      })),
    };
    const onAdded = vi.fn();
    render(
      <AddVariantsModal
        client={client as unknown as TenantCommerceClient}
        productId="p1"
        productName="Wool jacket"
        priceMinor={95000}
        costMinor={null}
        locations={[LOCATION]}
        defaultLocationId={(LOCATION as { id: string }).id}
        onClose={() => undefined}
        onAdded={onAdded}
      />,
      { wrapper: Providers },
    );
    fireEvent.change(await screen.findByTestId("existing-colour"), { target: { value: "Black" } });
    addColour("Camel");
    // Black / M is the old piece: marked, no box.
    expect(screen.queryByRole("textbox", { name: "Quantity of Black / M" })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Quantity of Camel / M" }), {
      target: { value: "4" },
    });
    fireEvent.click(screen.getByTestId("add-variants-save"));

    await waitFor(() => expect(onAdded).toHaveBeenCalledWith(1));
    expect(client.setVariantOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        variantId: "old",
        options: [
          { name: "Size", value: "M" },
          { name: "Colour", value: "Black" },
        ],
      }),
    );
    expect(client.createVariant).toHaveBeenCalledWith(
      expect.objectContaining({ productId: "p1", sku: "WJ-CAMEL-M", displayName: "M / Camel" }),
    );
    expect(client.setVariantPrice).toHaveBeenCalledWith(
      expect.objectContaining({ amountMinor: 95000 }),
    );
    expect(client.receiveInventory).toHaveBeenCalledWith(expect.objectContaining({ quantity: 4 }));
  });
});
