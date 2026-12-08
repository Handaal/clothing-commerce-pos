// @vitest-environment jsdom

import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  LocalReceipt,
  OfflineBridge,
  OfflineReadiness,
  OfflineSyncStatus,
} from "../../shared/offline";
import { I18nProvider } from "../shell/i18n";
import { ToastProvider } from "../shell/Toast";
import { OfflineCashier, syncLabel, waitingSyncCount } from "./cashier";

// OfflineCashier reads language/locale from the i18n context; the test-setup pins it to English.
function Wrapper({ children }: { children: ReactNode }) {
  return (
    <I18nProvider>
      <ToastProvider>{children}</ToastProvider>
    </I18nProvider>
  );
}

function render(ui: ReactElement, options?: Parameters<typeof rtlRender>[1]) {
  return rtlRender(ui, { wrapper: Wrapper, ...options });
}

afterEach(cleanup);

const status: OfflineSyncStatus = {
  pending: 1,
  leased: 0,
  retryWait: 0,
  blocked: 0,
  synced: 0,
  needsReconciliation: 0,
  networkOnline: false,
  synchronizing: false,
  lastAttemptAt: null,
  lastError: null,
};

// A ready grant with far-future windows so the runway note renders without being "low" in tests.
const readiness: Extract<OfflineReadiness, { ready: true }> = {
  ready: true,
  deviceId: "device-1",
  registerId: "register-1",
  inventoryLocationId: "location-1",
  currency: "USD",
  acceptedUntil: "2099-01-01T00:00:00.000Z",
  catalogValidUntil: "2099-01-01T00:00:00.000Z",
  offlineLoginAvailable: true,
  offlineInstallmentsAvailable: false,
  offlineCreditRemainingMinor: 0,
};

const receipt: LocalReceipt = {
  localSaleId: "local-sale-1",
  localReceiptId: "A123-000001",
  lifecycle: "accepted_pending_sync",
  acceptedAt: "2026-09-08T12:00:00.000Z",
  acknowledgedAt: null,
  currency: "USD",
  totalMinor: 2_599,
  cashReceivedMinor: 3_000,
  changeMinor: 401,
  customerId: null,
  customerName: null,
  amountPaidMinor: 2_599,
  outstandingMinor: 0,
  tenders: [{ method: "cash", amountMinor: 2_599, confirmation: "recorded_locally" }],
  reconciliationHold: null,
  lines: [
    {
      lineNumber: 1,
      productName: "Foundation Tee",
      variantName: "Black / M",
      variantId: "variant-1",
      sku: "TEE-BLK-M",
      optionSummary: "Black / M",
      quantity: 1,
      unitPriceMinor: 2_599,
      lineTotalMinor: 2_599,
    },
  ],
};

function bridge(): OfflineBridge {
  return {
    getReadiness: vi.fn(),
    getCachedCatalog: vi.fn(),
    getProjectedInventory: vi.fn(),
    getOfflineCustomers: vi.fn(async () => []),
    previewOfflineVoucher: vi.fn(),
    addOfflineCustomer: vi.fn(async () => ({
      localCustomerId: "lc-1",
      name: "Omar",
      phone: "+201005550101",
      acceptedAt: "2026-11-14T00:00:00.000Z",
    })),
    recordCustomerPayment: vi.fn(),
    acceptCashSale: vi.fn(async () => ({
      lifecycle: "accepted_pending_sync" as const,
      localSaleId: receipt.localSaleId,
      localReceiptId: receipt.localReceiptId,
      syncCommandId: "sync-1",
      acceptedAt: receipt.acceptedAt,
      currency: receipt.currency,
      totalMinor: receipt.totalMinor,
      cashReceivedMinor: receipt.cashReceivedMinor,
      changeMinor: receipt.changeMinor,
      amountPaidMinor: receipt.totalMinor,
      outstandingMinor: 0,
    })),
    recordAttendanceEvent: vi.fn(),
    getLocalAttendance: vi.fn(async () => ({ lastEvent: null, pending: 0, recent: [] })),
    prepareReturnGrant: vi.fn(),
    getReturnGrants: vi.fn(async () => []),
    recordReturn: vi.fn(),
    getLocalReturns: vi.fn(async () => ({ pending: 0, recent: [] })),
    getLocalReceipt: vi.fn(async () => receipt),
    getUnacknowledgedSales: vi.fn(async () => []),
    acknowledgeSale: vi.fn(async () => ({
      ...receipt,
      acknowledgedAt: "2026-09-08T12:05:00.000Z",
    })),
    getPendingSyncSummary: vi.fn(),
    getLocalReport: vi.fn(),
    getSyncStatus: vi.fn(),
    requestSync: vi.fn(async () => status),
    bootstrap: vi.fn(),
    verifyStaffPin: vi.fn(async () => ({ ok: false as const, reason: "UNAVAILABLE" as const })),
    endStaffSession: vi.fn(async () => undefined),
    recordIntent: vi.fn(),
    getLocalIntents: vi.fn(async () => ({ enabledOperations: [], pending: 0, recent: [] })),
    getReviewItems: vi.fn(async () => []),
    reviewRetry: vi.fn(),
    reviewRequestResolution: vi.fn(),
  };
}

describe("offline cashier", () => {
  it("accepts cash through the main bridge and immediately shows the durable local receipt", async () => {
    const offline = bridge();
    render(
      <OfflineCashier
        bridge={offline}
        readiness={readiness}
        catalog={[
          {
            productId: "product-1",
            productName: "Foundation Tee",
            brandId: "brand-1",
            brandName: "Foundation",
            categories: ["Tees"],
            variantId: "variant-1",
            sku: "TEE-BLK-M",
            optionSummary: "Black / M",
            currency: "USD",
            unitPriceMinor: 2_599,
            priceId: "price-1",
            priceVersion: "2026-09-08T10:00:00.000Z",
          },
        ]}
        inventory={[
          {
            variantId: "variant-1",
            sku: "TEE-BLK-M",
            snapshotOnHand: 10,
            pendingQuantity: 0,
            projectedAvailable: 10,
            version: 1,
            asOf: "2026-09-08T10:00:00.000Z",
            advisory: true,
          },
        ]}
        syncStatus={status}
        onRefresh={vi.fn(async () => undefined)}
        onUseConnected={vi.fn()}
        onSignOut={vi.fn(async () => undefined)}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Tees/ }));
    fireEvent.click(screen.getByRole("button", { name: /Foundation Tee/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "Take payment" }));
    fireEvent.change(screen.getByLabelText(/Cash received/), { target: { value: "30.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));
    expect(await screen.findByRole("heading", { name: "Receipt A123-000001" })).toBeTruthy();
    expect(screen.getByText("Saved locally · Pending synchronization")).toBeTruthy();
    await waitFor(() =>
      expect(offline.acceptCashSale).toHaveBeenCalledWith({
        lines: [{ variantId: "variant-1", quantity: 1 }],
        cashReceivedMinor: 0,
        tenders: [{ method: "cash", amountMinor: 2_599, cashReceivedMinor: 3_000 }],
      }),
    );
  });

  it("recovers an unacknowledged sale on restart and requires acknowledgement before new selling", async () => {
    const offline = bridge();
    offline.getUnacknowledgedSales = vi.fn(async () => [receipt]);
    render(
      <OfflineCashier
        bridge={offline}
        readiness={readiness}
        catalog={[]}
        inventory={[]}
        syncStatus={status}
        onRefresh={vi.fn(async () => undefined)}
        onUseConnected={vi.fn()}
        onSignOut={vi.fn(async () => undefined)}
      />,
    );
    // The specific committed receipt is surfaced, not an aggregate "N waiting" count, and the normal
    // selling surface (with its "Accept offline cash sale" button) is not reachable until resolved.
    expect(await screen.findByRole("heading", { name: "Receipt A123-000001" })).toBeTruthy();
    expect(screen.getByText(/interrupted before it was acknowledged/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Take payment" })).toBeNull();

    (offline.getUnacknowledgedSales as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    fireEvent.click(screen.getByRole("button", { name: "Acknowledge recovered sale" }));
    await waitFor(() => expect(offline.acknowledgeSale).toHaveBeenCalledWith("local-sale-1"));
    // Once acknowledged, ordinary selling resumes.
    expect(await screen.findByRole("button", { name: "Take payment" })).toBeTruthy();
  });

  it("prioritizes reconciliation and blocked statuses for cashier attention", () => {
    // syncLabel returns a stable i18n key; the component resolves it through `t`.
    expect(syncLabel({ ...status, needsReconciliation: 1 })).toBe("cashier.sync.needsAttention");
    expect(syncLabel({ ...status, pending: 0, blocked: 1 })).toBe("cashier.sync.blocked");
    expect(syncLabel({ ...status, pending: 0, synchronizing: true })).toBe(
      "cashier.sync.synchronizing",
    );
    expect(waitingSyncCount({ ...status, pending: 2, leased: 1, retryWait: 3 })).toBe(6);
  });
});
