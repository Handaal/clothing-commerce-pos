// @vitest-environment jsdom
import type { TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../shell/i18n";
import { ThemeProvider } from "../shell/theme";
import { ToastProvider } from "../shell/Toast";
import { InventoryDesk } from "./InventoryDesk";

afterEach(cleanup);

const LOCATION = "11111111-1111-4111-8111-111111111111";
const BRAND = "22222222-2222-4222-8222-222222222222";

function row(variant: string, name: string, onHand: number) {
  return {
    inventoryLocationId: LOCATION,
    variantId: variant,
    productId: `${variant.slice(0, -1)}9`,
    brandId: BRAND,
    productName: name,
    sku: `SKU-${name}`,
    barcode: null,
    onHand,
    unitCostMinor: null,
    sellingPriceMinor: null,
    version: 1,
  };
}

function fakeClient(threshold: number) {
  const updateBusinessSettings = vi.fn(async (input: { lowStockThreshold?: number }) => ({
    lowStockThreshold: input.lowStockThreshold ?? threshold,
  }));
  const client = {
    listInventoryLocations: vi.fn(async () => ({
      items: [{ id: LOCATION, displayName: "Shop floor", isTransferDestinationEnabled: true }],
      pageInfo: { nextCursor: null, hasMore: false },
    })),
    listBrands: vi.fn(async () => ({
      items: [{ id: BRAND, displayName: "Nile" }],
      pageInfo: { nextCursor: null, hasMore: false },
    })),
    listCategories: vi.fn(async () => ({ categories: [] })),
    listProducts: vi.fn(async () => ({
      items: [],
      pageInfo: { nextCursor: null, hasMore: false },
    })),
    listInventory: vi.fn(async () => ({
      items: [
        row("a0000000-0000-4000-8000-000000000001", "Jeans", 0),
        row("a0000000-0000-4000-8000-000000000002", "Tee", 3),
        row("a0000000-0000-4000-8000-000000000003", "Cardigan", 4),
        row("a0000000-0000-4000-8000-000000000004", "Joggers", 46),
      ],
      pageInfo: { nextCursor: null, hasMore: false },
      lowStockThreshold: threshold,
    })),
    updateBusinessSettings,
  };
  return { client: client as unknown as TenantCommerceClient, updateBusinessSettings };
}

function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <I18nProvider>
        <ToastProvider>{children}</ToastProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}

const rowOf = (name: string) => screen.getByText(name).closest("tr")!;

describe("InventoryDesk stock levels", () => {
  it("greys out-of-stock rows and marks rows at or below the business threshold as low", async () => {
    const { client } = fakeClient(4);
    render(<InventoryDesk client={client} />, { wrapper: Providers });

    await screen.findByText("Jeans");
    expect(rowOf("Jeans").dataset.stockLevel).toBe("out");
    expect(rowOf("Jeans").className).toContain("stock-row--out");
    expect(within(rowOf("Jeans")).getByText("Out")).toBeTruthy();
    expect(rowOf("Tee").dataset.stockLevel).toBe("low");
    expect(rowOf("Cardigan").dataset.stockLevel).toBe("low");
    expect(within(rowOf("Cardigan")).getByText("Low")).toBeTruthy();
    expect(rowOf("Joggers").dataset.stockLevel).toBe("ok");
    expect(rowOf("Joggers").className).toBe("");
    expect(screen.getByText("1 out of stock · 2 running low")).toBeTruthy();
    expect(screen.getByText("Low at 4 or fewer")).toBeTruthy();
    // Without the settings capability there is no editor.
    expect(screen.queryByTestId("low-stock-threshold-change")).toBeNull();
  });

  it("lets an operator with settings access change the threshold and re-highlights rows", async () => {
    const { client, updateBusinessSettings } = fakeClient(4);
    render(<InventoryDesk client={client} canEditThreshold />, { wrapper: Providers });

    fireEvent.click(await screen.findByTestId("low-stock-threshold-change"));
    const input = screen.getByTestId("low-stock-threshold-input");
    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(updateBusinessSettings).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(updateBusinessSettings).toHaveBeenCalledWith(
        expect.objectContaining({ lowStockThreshold: 3, idempotencyKey: expect.any(String) }),
      ),
    );
  });
});
