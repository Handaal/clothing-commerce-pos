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

function row(n: number, name: string, barcode: string, onHand: number) {
  return {
    inventoryLocationId: LOCATION,
    variantId: `a0000000-0000-4000-8000-00000000000${n}`,
    productId: `b0000000-0000-4000-8000-00000000000${n}`,
    brandId: BRAND,
    productName: name,
    sku: `SKU-${name}`,
    barcode,
    onHand,
    unitCostMinor: null,
    sellingPriceMinor: 50000,
    version: 1,
  };
}

const page = (items: unknown[], nextCursor: string | null) => ({
  items,
  pageInfo: { nextCursor, hasMore: nextCursor !== null },
  lowStockThreshold: 2,
});

function fakeClient() {
  const setProductStatus = vi.fn(async () => ({}));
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
      items: [],
      pageInfo: { nextCursor: null, hasMore: false },
    })),
    listUnstockedVariants: vi.fn(async () => ({ items: [] })),
    // Two pages from the server, neither in barcode order: the till reads both and sorts.
    listInventory: vi.fn(async (query: { cursor?: string }) =>
      query.cursor
        ? page([row(1, "Jacket", "1000", 3), row(4, "Scarf", "1010", 0)], null)
        : page([row(3, "Shirt", "1002", 1), row(2, "Jeans", "1001", 2)], "next"),
    ),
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

describe("InventoryDesk barcode order and bulk actions", () => {
  it("lists every page of stock in barcode order: 1000, 1001, 1002, …", async () => {
    const { client } = fakeClient();
    render(<InventoryDesk client={client} />, { wrapper: Providers });
    await screen.findByText("Scarf");
    expect(productNames()).toEqual(["Jacket", "Jeans", "Shirt", "Scarf"]);
  });

  it("prints labels for the ticked items with their stock as the number of copies", async () => {
    const { client } = fakeClient();
    render(<InventoryDesk client={client} />, { wrapper: Providers });
    await screen.findByText("Scarf");
    fireEvent.click(screen.getByTestId("inventory-select-all"));
    expect(screen.getByText("4 selected")).toBeTruthy();
    fireEvent.click(screen.getByTestId("inventory-bulk-labels"));

    const dialog = screen.getByRole("dialog", { name: "Barcode labels" });
    const rows = within(dialog).getAllByTestId("label-row");
    expect(rows.map((tr) => tr.textContent)).toEqual([
      expect.stringMatching(/^Jacket.*1000.*3$/u),
      expect.stringMatching(/^Jeans.*1001.*2$/u),
      expect.stringMatching(/^Shirt.*1002.*1$/u),
    ]);
    expect(within(dialog).getByTestId("label-total").textContent).toContain("6 labels for 3 items");
    expect(within(dialog).getByText("1 items left out: nothing in stock")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Print 6 labels" })).toBeTruthy();
  });

  it("archives every ticked product at once after one confirmation", async () => {
    const { client, setProductStatus } = fakeClient();
    render(<InventoryDesk client={client} />, { wrapper: Providers });
    await screen.findByText("Scarf");
    fireEvent.click(screen.getByTestId("inventory-select-a0000000-0000-4000-8000-000000000001"));
    fireEvent.click(screen.getByTestId("inventory-select-a0000000-0000-4000-8000-000000000004"));
    fireEvent.click(screen.getByTestId("inventory-bulk-archive"));
    const confirm = screen.getByRole("alertdialog");
    fireEvent.click(within(confirm).getByRole("button", { name: "Archive products" }));
    await waitFor(() => expect(setProductStatus).toHaveBeenCalledTimes(2));
    expect(setProductStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        productId: "b0000000-0000-4000-8000-000000000001",
        status: "archived",
      }),
    );
    await waitFor(() => expect(screen.queryByText("2 selected")).toBeNull());
  });
});
