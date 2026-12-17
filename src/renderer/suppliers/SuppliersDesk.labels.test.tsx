// @vitest-environment jsdom

import type { TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../shell/i18n";
import { ToastProvider } from "../shell/Toast";
import { SuppliersDesk } from "./SuppliersDesk";

afterEach(cleanup);

const now = "2026-12-17T08:00:00.000Z";
const supplierId = "11111111-1111-4111-8111-111111111111";
const purchaseId = "22222222-2222-4222-8222-222222222222";
const location = "55555555-5555-4555-8555-555555555555";
const variant = (n: number) => `a0000000-0000-4000-8000-00000000000${n}`;

function fakeClient() {
  const empty = { items: [], pageInfo: { hasMore: false, nextCursor: null } };
  return {
    listSuppliers: vi.fn().mockResolvedValue({
      items: [
        {
          id: supplierId,
          tenantId: "33333333-3333-4333-8333-333333333333",
          name: "Textile House",
          code: "TH",
          status: "active",
          createdAt: now,
          updatedAt: now,
        },
      ],
      pageInfo: { hasMore: false, nextCursor: null },
    }),
    listSupplierPurchases: vi.fn().mockResolvedValue({
      items: [
        {
          id: purchaseId,
          supplierId,
          supplierName: "Textile House",
          supplierCode: "TH",
          inventoryOperationId: "44444444-4444-4444-8444-444444444444",
          inventoryLocationId: location,
          inventoryLocationName: "Main stock",
          supplierReference: "INV-9",
          currency: "EGP",
          totalMinor: 10_000,
          initialPaidMinor: 10_000,
          effectivePaidMinor: 10_000,
          outstandingMinor: 0,
          occurredAt: now,
          notes: null,
          actorMembershipId: "66666666-6666-4666-8666-666666666666",
          createdAt: now,
        },
      ],
      pageInfo: { hasMore: false, nextCursor: null },
    }),
    supplierDues: vi.fn().mockResolvedValue({ items: [] }),
    listSupplierReminders: vi.fn().mockResolvedValue({ items: [] }),
    listSupplierPayments: vi.fn().mockResolvedValue(empty),
    listInventoryLocations: vi.fn().mockResolvedValue({
      items: [{ id: location, displayName: "Main stock", isTransferDestinationEnabled: true }],
      pageInfo: { hasMore: false, nextCursor: null },
    }),
    supplierPurchaseItems: vi.fn().mockResolvedValue({
      items: [
        {
          id: "l1",
          lineNumber: 1,
          variantId: variant(1),
          sku: "JKT-BLK-M",
          productName: "Jacket",
          quantity: 4,
          unitCostMinor: 1_500,
          lineTotalMinor: 6_000,
        },
        {
          id: "l2",
          lineNumber: 2,
          variantId: variant(2),
          sku: "JKT-RED-L",
          productName: "Jacket",
          quantity: 2,
          unitCostMinor: 2_000,
          lineTotalMinor: 4_000,
        },
      ],
    }),
    // A new item that was never in stock before the purchase still has its barcode.
    listInventory: vi.fn().mockResolvedValue({
      items: [
        {
          inventoryLocationId: location,
          variantId: variant(1),
          productId: "b1",
          brandId: "c1",
          productName: "Jacket",
          sku: "JKT-BLK-M",
          optionSummary: "Black / M",
          barcode: "1004",
          onHand: 9,
          unitCostMinor: 1_500,
          sellingPriceMinor: 90_000,
          version: 1,
        },
      ],
      pageInfo: { hasMore: false, nextCursor: null },
    }),
    listUnstockedVariants: vi.fn().mockResolvedValue({
      items: [
        {
          variantId: variant(2),
          productId: "b1",
          brandId: "c1",
          productName: "Jacket",
          sku: "JKT-RED-L",
          barcode: "1005",
          optionSummary: "Red / L",
          unitCostMinor: 2_000,
          sellingPriceMinor: 90_000,
        },
      ],
    }),
  };
}

describe("SuppliersDesk barcode labels", () => {
  it("prints a recorded purchase's labels: one per piece received, not per piece in stock", async () => {
    const client = fakeClient();
    render(
      <I18nProvider>
        <ToastProvider>
          <SuppliersDesk client={client as unknown as TenantCommerceClient} />
        </ToastProvider>
      </I18nProvider>,
    );
    fireEvent.click(await screen.findByText("INV-9 ▸"));
    fireEvent.click(await screen.findByTestId(`purchase-labels-${purchaseId}`));

    const dialog = await screen.findByRole("dialog", { name: "Barcode labels" });
    const rows = within(dialog).getAllByTestId("label-row");
    expect(rows.map((tr) => tr.textContent)).toEqual([
      expect.stringMatching(/Black \/ M.*1004.*4$/u),
      expect.stringMatching(/Red \/ L.*1005.*2$/u),
    ]);
    expect(within(dialog).getByRole("button", { name: "Print 6 labels" })).toBeTruthy();
    expect(client.listInventory).toHaveBeenCalledWith(
      expect.objectContaining({ inventoryLocationId: location }),
    );
  });
});
