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
const SHIRT = "b0000000-0000-4000-8000-000000000001";
const COAT = "b0000000-0000-4000-8000-000000000002";
const TEE = "b0000000-0000-4000-8000-000000000003";

let n = 0;
function row(productId: string, name: string, size: string, onHand: number) {
  n += 1;
  return {
    inventoryLocationId: LOCATION,
    variantId: `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    productId,
    brandId: BRAND,
    productName: name,
    sku: `${name}-${size}`,
    barcode: null,
    onHand,
    unitCostMinor: null,
    sellingPriceMinor: null,
    version: 1,
  };
}

function fakeClient() {
  const statuses: Record<string, "active" | "archived"> = {
    [SHIRT]: "active",
    [COAT]: "archived",
    [TEE]: "active",
  };
  // Server order puts the archived coat first; the desk must sink it to the bottom.
  const items = [
    row(COAT, "Coat", "M", 2),
    row(SHIRT, "Shirt", "S", 5),
    row(SHIRT, "Shirt", "M", 6),
    row(SHIRT, "Shirt", "L", 7),
    row(TEE, "Tee", "M", 10),
  ];
  const setProductStatus = vi.fn(async (input: { productId: string; status: string }) => {
    statuses[input.productId] = input.status as "active" | "archived";
    return { productId: input.productId, status: input.status, storefrontStatus: "unpublished" };
  });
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
    listProductDetails: vi.fn(async () => ({
      items: Object.entries(statuses).map(([id, status]) => ({
        product: { id, name: id, status },
        categoryIds: [],
        variants: [],
        options: [],
        prices: [],
      })),
      pageInfo: { nextCursor: null, hasMore: false },
    })),
    listUnstockedVariants: vi.fn(async () => ({ items: [] })),
    listInventory: vi.fn(async () => ({
      items,
      pageInfo: { nextCursor: null, hasMore: false },
      lowStockThreshold: 1,
    })),
    setProductStatus,
  };
  return { client: client as unknown as TenantCommerceClient, setProductStatus };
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

const productNames = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((tr) => tr.querySelector("td strong")?.textContent);

describe("InventoryDesk archive", () => {
  it("counts items apart from SKUs, sinks archived products and leaves them out of totals", async () => {
    const { client } = fakeClient();
    render(<InventoryDesk client={client} />, { wrapper: Providers });

    await waitFor(() => expect(screen.getAllByText("Archived").length).toBeGreaterThan(0));
    // 2 live products (Shirt in 3 sizes + Tee) = 4 SKUs; the archived coat is noted, not counted.
    expect(within(screen.getByTestId("inventory-tracked-items")).getByText("2")).toBeTruthy();
    expect(
      within(screen.getByTestId("inventory-tracked-items")).getByText("+ 1 archived"),
    ).toBeTruthy();
    expect(within(screen.getByTestId("inventory-tracked-skus")).getByText("4")).toBeTruthy();
    expect(screen.getByText("28")).toBeTruthy(); // units on hand: 5+6+7+10, not the coat's 2
    expect(productNames()).toEqual(["Shirt", "Shirt", "Shirt", "Tee", "Coat"]);
    expect(screen.getByText("Coat").closest("tr")!.dataset.archived).toBe("true");
  });

  it("archives a product after confirming and reactivates it from its row", async () => {
    const { client, setProductStatus } = fakeClient();
    render(<InventoryDesk client={client} />, { wrapper: Providers });
    await waitFor(() => expect(screen.getAllByText("Archived").length).toBeGreaterThan(0));

    const teeRow = screen.getByText("Tee").closest("tr")!;
    fireEvent.click(within(teeRow).getByRole("button", { name: "Actions" }));
    fireEvent.click(screen.getByTestId("inventory-archive"));
    expect(setProductStatus).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("website-confirm"));
    await waitFor(() =>
      expect(setProductStatus).toHaveBeenCalledWith(
        expect.objectContaining({ productId: TEE, status: "archived" }),
      ),
    );
    await waitFor(() => expect(productNames()).toEqual(["Shirt", "Shirt", "Shirt", "Coat", "Tee"]));
    await waitFor(() =>
      expect(screen.getByText("Tee").closest("tr")!.dataset.archived).toBe("true"),
    );

    // Archived rows offer only Reactivate.
    const coatRow = screen.getByText("Coat").closest("tr")!;
    fireEvent.click(within(coatRow).getByRole("button", { name: "Actions" }));
    expect(screen.queryByTestId("inventory-archive")).toBeNull();
    fireEvent.click(screen.getByTestId("inventory-reactivate"));
    fireEvent.click(screen.getByTestId("website-confirm"));
    await waitFor(() =>
      expect(setProductStatus).toHaveBeenCalledWith(
        expect.objectContaining({ productId: COAT, status: "active" }),
      ),
    );
    await waitFor(() => expect(productNames()).toEqual(["Coat", "Shirt", "Shirt", "Shirt", "Tee"]));
  });
});
