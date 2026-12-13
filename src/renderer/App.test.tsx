// @vitest-environment jsdom

import type {
  CommerceClient,
  CreatePosSaleResponse,
  PosQuoteResponse,
  TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { ApiHttpError, ApiNetworkError, ReceiptDesignSchema } from "@shifted/clothing-commerce-sdk";
import {
  act,
  cleanup,
  fireEvent,
  render as rtlRender,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { OfflineBridge } from "../shared/offline";
import { PosApplication, type PosAuth } from "./App";
import { announceCatalogChanged } from "./catalog/catalog-events";
import type { CommerceClientFactory } from "./commerce/client";
import { I18nProvider } from "./shell/i18n";
import { ToastProvider } from "./shell/Toast";
import { ThemeProvider } from "./shell/theme";

// The navigation shell relies on the theme + i18n providers that main.tsx installs in production.
function AllProviders({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <I18nProvider>
        <ToastProvider>{children}</ToastProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}

function render(ui: ReactElement, options?: Parameters<typeof rtlRender>[1]) {
  return rtlRender(ui, { wrapper: AllProviders, ...options });
}

afterEach(cleanup);

const signedOutAuth: PosAuth = {
  isLoaded: true,
  isSignedIn: false,
  userId: null,
  sessionId: null,
  getToken: vi.fn(async () => null),
  signOut: vi.fn(async () => undefined),
};

const receipt: CreatePosSaleResponse = {
  saleStatus: "completed",
  order: {
    id: "order-1",
    orderNumber: "POS-0001",
    channel: "pos",
    status: "placed",
    brandId: "brand-1",
    branchId: "branch-1",
    registerId: "register-1",
    currency: "USD",
    totalMinor: 5198,
    actorMembershipId: "member-1",
    placedAt: "2026-09-04T12:00:00.000Z",
    cancelledAt: null,
    cancelledByMembershipId: null,
    cancellationReason: null,
    notes: null,
    createdAt: "2026-09-04T12:00:00.000Z",
    updatedAt: "2026-09-04T12:00:00.000Z",
    lines: [
      {
        id: "line-1",
        lineNumber: 1,
        variantId: "variant-1",
        quantity: 2,
        unitPriceMinor: 2599,
        lineTotalMinor: 5198,
        productName: "Linen Shirt",
        variantName: "Medium",
        sku: "LS-M",
        optionSummary: "Size: M",
      },
    ],
  },
  payment: {
    id: "payment-1",
    orderId: "order-1",
    method: "cash",
    status: "captured",
    currency: "USD",
    amountMinor: 5198,
    cashReceivedMinor: 6000,
    changeMinor: 802,
    capturedByMembershipId: "member-1",
    capturedAt: "2026-09-04T12:00:00.000Z",
    createdAt: "2026-09-04T12:00:00.000Z",
    updatedAt: "2026-09-04T12:00:00.000Z",
  },
  payments: [
    {
      id: "payment-1",
      orderId: "order-1",
      method: "cash",
      status: "captured",
      currency: "USD",
      amountMinor: 5198,
      cashReceivedMinor: 6000,
      changeMinor: 802,
      capturedByMembershipId: "member-1",
      capturedAt: "2026-09-04T12:00:00.000Z",
      createdAt: "2026-09-04T12:00:00.000Z",
      updatedAt: "2026-09-04T12:00:00.000Z",
    },
  ],
  fulfillment: {
    id: "fulfillment-1",
    orderId: "order-1",
    inventoryLocationId: "location-1",
    inventoryOperationId: "operation-1",
    actorMembershipId: "member-1",
    fulfilledAt: "2026-09-04T12:00:00.000Z",
    createdAt: "2026-09-04T12:00:00.000Z",
    lines: [
      {
        id: "fulfillment-line-1",
        lineNumber: 1,
        orderLineId: "line-1",
        variantId: "variant-1",
        quantity: 2,
      },
    ],
  },
};

function connectedFixture(
  options: {
    prices?: number[];
    createPosSale?: TenantCommerceClient["createPosSale"];
    posQuote?: TenantCommerceClient["posQuote"];
    keys?: string[];
  } = {},
) {
  const prices = options.prices ?? [2599];
  let priceIndex = 0;
  // Track the price of the most recent catalog load so the default quote mirrors the displayed gross.
  let lastLoadedPrice = prices[0];
  const createPosSale = options.createPosSale
    ? vi.fn<TenantCommerceClient["createPosSale"]>(options.createPosSale)
    : vi.fn<TenantCommerceClient["createPosSale"]>(async () => receipt);
  const posQuote =
    options.posQuote ??
    (async (body) => {
      const gross = body.lines.reduce((sum, line) => sum + line.quantity * lastLoadedPrice, 0);
      return {
        currency: "USD",
        grossSubtotalMinor: gross,
        discountTotalMinor: 0,
        totalMinor: gross,
        codeStatus: "none" as const,
        manualDiscountMinor: 0,
        promotion: null,
      };
    });
  const posQuoteFn = vi.fn<TenantCommerceClient["posQuote"]>(posQuote);
  const tenantClient = {
    getPosAvailability: vi.fn(async () => ({
      registerId: "register-1",
      items: [{ variantId: "variant-1", onHand: 5 }],
    })),
    tenantId: "tenant-1",
    getPosContext: vi.fn(async () => ({
      business: {
        tenant: {
          displayName: "Dev Store",
          legalName: "Dev Store LLC",
          taxIdentifier: "EG-123456789",
          receipt: ReceiptDesignSchema.parse({}),
        },
      },
      registers: [
        {
          registerId: "register-1",
          registerName: "Front register",
          branchId: "branch-1",
          branchName: "Flagship",
          defaultInventoryLocationId: "location-1",
          defaultInventoryLocationName: "Stockroom",
          sellingCurrency: "USD",
          canSell: true as const,
          branch: {
            displayName: "Flagship Store",
            addressLine1: "12 Nile Corniche",
            addressLine2: null,
            city: "Cairo",
            region: null,
            postalCode: null,
            countryCode: "EG",
            contactEmail: null,
            contactPhone: "+20 2 1234 5678",
            receiptFooter: "Thank you for shopping with us!",
          },
        },
      ],
    })),
    listProducts: vi.fn(async () => ({
      items: [
        {
          id: "product-1",
          name: "Linen Shirt",
          styleCode: "LS-1",
          status: "active" as const,
          brandId: "brand-1",
        },
      ],
      pageInfo: { nextCursor: null, hasMore: false },
    })),
    getProduct: vi.fn(async () => ({
      product: {
        id: "product-1",
        name: "Linen Shirt",
        styleCode: "LS-1",
        status: "active" as const,
        brandId: "brand-1",
      },
      variants: [
        {
          id: "variant-1",
          sku: "LS-M",
          displayName: "Medium",
          status: "active" as const,
        },
      ],
      options: [],
      prices: [
        {
          variantId: "variant-1",
          currency: "USD",
          amountMinor: (lastLoadedPrice = prices[Math.min(priceIndex++, prices.length - 1)]),
        },
      ],
    })),
    // Whole products in one read: built from the list and the single reads above, so a test only changes those.
    listProductDetails: vi.fn(async () => {
      const list = await tenantClient.listProducts();
      return {
        ...list,
        items: await Promise.all(list.items.map((item) => tenantClient.getProduct(item.id))),
      };
    }),
    posQuote: posQuoteFn,
    createPosSale,
  } as unknown as TenantCommerceClient;
  const rootClient = {
    getMyTenants: vi.fn(async () => [
      { tenantId: "tenant-1", tenantName: "Dev Store", membershipId: "member-1" },
    ]),
    withTenant: vi.fn(() => tenantClient),
  } as unknown as CommerceClient;
  const clientFactory: CommerceClientFactory = vi.fn(() => rootClient);
  const auth: PosAuth = {
    isLoaded: true,
    isSignedIn: true,
    userId: "user-1",
    sessionId: "session-1",
    getToken: vi.fn(async () => "token"),
    signOut: vi.fn(async () => undefined),
  };
  // A faithful stand-in for the durable main-process connected-sale journal: it mints the
  // idempotency key (renderer intent never carries one), persists the "workflow" before dispatch,
  // keeps an uncertain result unresolved for same-key replay, and closes on a definite rejection.
  const salesGateway = makeFakeSalesGateway(createPosSale, options.keys);
  return {
    auth,
    clientFactory,
    rootClient,
    tenantClient,
    createPosSale,
    posQuote: posQuoteFn,
    salesGateway,
  };
}

function classifyForFixture(error: unknown): import("../shared/sales").ConnectedSaleError {
  const base = { authoritativeTotalMinor: null as number | null };
  if (error instanceof ApiNetworkError)
    return { ...base, kind: "network", code: "NETWORK_ERROR", message: "offline", uncertain: true };
  if (error instanceof ApiHttpError) {
    if (error.status >= 500 || error.code === "IDEMPOTENCY_CONFLICT")
      return {
        ...base,
        kind: error.code === "IDEMPOTENCY_CONFLICT" ? "conflict" : "server",
        code: error.code,
        message: error.message,
        uncertain: true,
      };
    if (error.code === "PRICE_CHANGED" || error.code === "CURRENCY_CHANGED")
      return {
        kind: "price-changed",
        code: error.code,
        message: error.message,
        authoritativeTotalMinor:
          (error.details?.find((d) => d.path.includes("expectedTotalMinor"))?.value as number) ??
          null,
        uncertain: false,
      };
    if (error.code === "PROMOTION_UNAVAILABLE")
      return {
        ...base,
        kind: "promotion",
        code: error.code,
        message: error.message,
        uncertain: false,
      };
    return {
      ...base,
      kind: error.status === 400 ? "validation" : "server",
      code: error.code,
      message: error.message,
      uncertain: false,
    };
  }
  return { ...base, kind: "server", code: "UNKNOWN_ERROR", message: "unknown", uncertain: true };
}

function makeFakeSalesGateway(
  createPosSale: TenantCommerceClient["createPosSale"],
  keys?: string[],
): import("./checkout/sale-executor").SalesGateway {
  const queue = [...(keys ?? [])];
  let counter = 0;
  const nextKey = () => queue.shift() ?? `key-${++counter}`;
  let pending: {
    id: string;
    key: string;
    intent: import("../shared/sales").ConnectedSaleIntent;
  } | null = null;

  async function dispatch(
    workflow: { id: string; key: string; intent: import("../shared/sales").ConnectedSaleIntent },
    firstAttempt: boolean,
  ): Promise<import("../shared/sales").ConnectedSaleOutcome> {
    pending = workflow;
    try {
      const receipt = await createPosSale({ ...workflow.intent, idempotencyKey: workflow.key });
      return { status: "accepted", workflowId: workflow.id, receipt };
    } catch (error) {
      const classified = classifyForFixture(error);
      if (firstAttempt && !classified.uncertain) {
        pending = null;
        return { status: "rejected", workflowId: workflow.id, error: classified };
      }
      return { status: "ambiguous", workflowId: workflow.id, error: classified };
    }
  }

  return {
    hasPending: async () => pending !== null,
    submit: async (intent) => {
      if (pending) return dispatch(pending, false);
      const key = nextKey();
      return dispatch({ id: `wf-${key}`, key, intent }, true);
    },
    recover: async () => (pending ? dispatch(pending, false) : null),
    acknowledge: async () => {
      pending = null;
    },
  };
}

function offlineEnablementFixture(): OfflineBridge {
  let ready = false;
  return {
    getReadiness: vi.fn(async () =>
      ready
        ? {
            ready: true as const,
            deviceId: "device-1",
            registerId: "register-1",
            inventoryLocationId: "location-1",
            currency: "USD",
            acceptedUntil: "2099-01-01T00:00:00.000Z",
            catalogValidUntil: "2099-01-01T00:00:00.000Z",
            offlineLoginAvailable: false,
            offlineInstallmentsAvailable: false,
            offlineCreditRemainingMinor: 0,
          }
        : {
            ready: false as const,
            reason: "DEVICE_NOT_ENROLLED" as const,
            message: "This register has not been enabled for offline sales.",
          },
    ),
    getCachedCatalog: vi.fn(async () => []),
    getProjectedInventory: vi.fn(async () => []),
    getOfflineCustomers: vi.fn(async () => []),
    recordCustomerPayment: vi.fn(),
    acceptCashSale: vi.fn(),
    previewOfflineVoucher: vi.fn(),
    addOfflineCustomer: vi.fn(),
    recordAttendanceEvent: vi.fn(),
    getLocalAttendance: vi.fn(async () => ({ lastEvent: null, pending: 0, recent: [] })),
    prepareReturnGrant: vi.fn(),
    getReturnGrants: vi.fn(async () => []),
    recordReturn: vi.fn(),
    getLocalReturns: vi.fn(async () => ({ pending: 0, recent: [] })),
    getLocalReceipt: vi.fn(),
    getUnacknowledgedSales: vi.fn(async () => []),
    acknowledgeSale: vi.fn(),
    getPendingSyncSummary: vi.fn(async () => ({ pending: 0, leased: 0, retryWait: 0, blocked: 0 })),
    getLocalReport: vi.fn(async () => ({
      generatedAt: "2026-11-11T00:00:00.000Z",
      currency: null,
      coverageFrom: null,
      coverageTo: null,
      sales: { count: 0, grossMinor: 0, collectedMinor: 0, outstandingMinor: 0 },
      lifecycle: { acceptedPendingSync: 0, synced: 0, needsReconciliation: 0 },
      customerPayments: { count: 0, totalMinor: 0 },
      unacknowledged: 0,
      pending: 0,
      blocked: 0,
    })),
    getSyncStatus: vi.fn(async () => ({
      pending: 0,
      leased: 0,
      retryWait: 0,
      blocked: 0,
      synced: 0,
      needsReconciliation: 0,
      networkOnline: true,
      synchronizing: false,
      lastAttemptAt: null,
      lastError: null,
    })),
    requestSync: vi.fn(),
    bootstrap: vi.fn(async () => {
      ready = true;
      return {
        deviceId: "device-1",
        registerId: "register-1",
        grantId: "grant-1",
        snapshotId: "snapshot-1",
        acceptedUntil: "2099-01-01T00:00:00.000Z",
        catalogValidUntil: "2099-01-01T00:00:00.000Z",
        catalogItemCount: 1,
        releasedProjectionCount: 0,
      };
    }),
    verifyStaffPin: vi.fn(async () => ({ ok: false as const, reason: "UNAVAILABLE" as const })),
    endStaffSession: vi.fn(async () => undefined),
    recordIntent: vi.fn(),
    getLocalIntents: vi.fn(async () => ({ enabledOperations: [], pending: 0, recent: [] })),
    getReviewItems: vi.fn(async () => []),
    reviewRetry: vi.fn(),
    reviewRequestResolution: vi.fn(),
  };
}

describe("connected cashier application", () => {
  it("renders a clear unauthenticated state without bootstrapping tenants", () => {
    const getMyTenants = vi.fn();
    const clientFactory: CommerceClientFactory = () =>
      ({ getMyTenants }) as unknown as CommerceClient;
    render(
      <PosApplication
        auth={signedOutAuth}
        clientFactory={clientFactory}
        signedOutContent={<div>Injected sign-in content</div>}
      />,
    );
    expect(screen.getByText("Injected sign-in content")).toBeTruthy();
    expect(getMyTenants).not.toHaveBeenCalled();
  });

  it("restores an authenticated session, resolves tenant/register, and signs out", async () => {
    const fixture = connectedFixture();
    render(<PosApplication auth={fixture.auth} clientFactory={fixture.clientFactory} />);
    expect(await screen.findByRole("heading", { name: "Products" })).toBeTruthy();
    expect(fixture.rootClient.getMyTenants).toHaveBeenCalledTimes(1);
    expect(fixture.rootClient.withTenant).toHaveBeenCalledWith("tenant-1");
    expect(fixture.tenantClient.getPosContext).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Front register")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(fixture.auth.signOut).toHaveBeenCalledTimes(1));
  });

  it("reloads the product grid in place when a product is created on this POS", async () => {
    const fixture = connectedFixture();
    render(<PosApplication auth={fixture.auth} clientFactory={fixture.clientFactory} />);
    await screen.findByRole("heading", { name: "Products" });
    expect(await screen.findByText("Linen Shirt")).toBeTruthy();
    expect(screen.queryByText("Track Jacket")).toBeNull();

    // A product is added (Inventory desk / Admin Mobile) after the register opened.
    const listProducts = vi.mocked(fixture.tenantClient.listProducts);
    const getProduct = vi.mocked(fixture.tenantClient.getProduct);
    const linen = await getProduct("product-1");
    listProducts.mockImplementation(
      async () =>
        ({
          items: [
            {
              id: "product-1",
              name: "Linen Shirt",
              styleCode: "LS-1",
              status: "active",
              brandId: "brand-1",
            },
            {
              id: "product-2",
              name: "Track Jacket",
              styleCode: "TJ-1",
              status: "active",
              brandId: "brand-1",
            },
          ],
          pageInfo: { nextCursor: null, hasMore: false },
        }) as unknown as Awaited<ReturnType<TenantCommerceClient["listProducts"]>>,
    );
    getProduct.mockImplementation(async (productId: string) =>
      productId === "product-2"
        ? ({
            product: {
              id: "product-2",
              name: "Track Jacket",
              styleCode: "TJ-1",
              status: "active",
              brandId: "brand-1",
            },
            variants: [{ id: "variant-2", sku: "TJ-M", displayName: "M", status: "active" }],
            options: [],
            prices: [{ variantId: "variant-2", currency: "USD", amountMinor: 1100 }],
          } as unknown as Awaited<ReturnType<TenantCommerceClient["getProduct"]>>)
        : linen,
    );

    act(() => announceCatalogChanged());

    expect(await screen.findByText("Track Jacket")).toBeTruthy();
    // Quiet refresh: the existing grid never blanked into a loading state.
    expect(screen.getByText("Linen Shirt")).toBeTruthy();
  });

  it("automatically prepares offline selling for an online register", async () => {
    const fixture = connectedFixture();
    const offlineBridge = offlineEnablementFixture();
    render(
      <PosApplication
        auth={fixture.auth}
        clientFactory={fixture.clientFactory}
        offlineBridge={offlineBridge}
      />,
    );
    await screen.findByRole("heading", { name: "Products" });
    expect(screen.queryByRole("button", { name: "Enable offline selling" })).toBeNull();
    await waitFor(() =>
      expect(offlineBridge.bootstrap).toHaveBeenCalledWith({
        tenantId: "tenant-1",
        registerId: "register-1",
        displayName: "Front register",
        accessToken: "token",
      }),
    );
    expect(screen.getByRole("button", { name: "Work offline" })).toBeTruthy();
  });

  it("combines cart lines, submits only sale intent, shows receipt, and resets", async () => {
    const fixture = connectedFixture({ keys: ["sale-key-1"] });
    render(
      <PosApplication
        auth={fixture.auth}
        clientFactory={fixture.clientFactory}
        salesGateway={fixture.salesGateway}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /Uncategorized/ }));
    const productButton = await screen.findByRole("button", { name: /Linen Shirt/ });
    fireEvent.click(productButton);
    const addButton = await screen.findByRole("button", { name: "Add" });
    fireEvent.click(addButton);
    fireEvent.click(addButton);
    expect((screen.getByLabelText(/Quantity for Linen Shirt/) as HTMLInputElement).value).toBe("2");
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Take payment" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    payWithCash("60.00");

    expect(await screen.findByRole("heading", { name: "Order POS-0001" })).toBeTruthy();
    // Configured business/branch identity is rendered on the receipt from POS context.
    expect(screen.getByText("Dev Store")).toBeTruthy();
    expect(screen.getByText(/^Tax no. .*EG-123456789/)).toBeTruthy();
    expect(screen.getByText("Flagship Store")).toBeTruthy();
    expect(screen.getByText("12 Nile Corniche, Cairo")).toBeTruthy();
    expect(screen.getByText(/\+20 2 1234 5678/)).toBeTruthy();
    expect(screen.getByText("Thank you for shopping with us!")).toBeTruthy();
    expect(fixture.createPosSale).toHaveBeenCalledWith({
      idempotencyKey: "sale-key-1",
      registerId: "register-1",
      expectedTotalMinor: 5198,
      tenders: [{ method: "cash", amountMinor: 5198, cashReceivedMinor: 6000 }],
      lines: [{ variantId: "variant-1", quantity: 2 }],
    });
    const submitted = fixture.createPosSale.mock.calls[0][0];
    expect(submitted).not.toHaveProperty("unitPriceMinor");
    expect(submitted).not.toHaveProperty("branchId");
    expect(submitted).not.toHaveProperty("inventoryLocationId");
    expect(submitted).not.toHaveProperty("currency");

    fireEvent.click(screen.getByRole("button", { name: "New sale" }));
    expect(await screen.findByText("Your cart is empty.")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Take payment" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(fixture.createPosSale).toHaveBeenCalledTimes(1);
  });

  it("refreshes and requires confirmation after PRICE_CHANGED before using a new key", async () => {
    const createPosSale = vi
      .fn<TenantCommerceClient["createPosSale"]>()
      .mockRejectedValueOnce(
        new ApiHttpError("Price changed", 409, "PRICE_CHANGED", "request-1", [
          { path: ["expectedTotalMinor"], message: "Refresh", value: 2799 },
        ]),
      )
      .mockResolvedValueOnce(receipt);
    const fixture = connectedFixture({
      prices: [2599, 2799],
      createPosSale,
      keys: ["stale-key", "confirmed-key"],
    });
    render(
      <PosApplication
        auth={fixture.auth}
        clientFactory={fixture.clientFactory}
        salesGateway={fixture.salesGateway}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /Uncategorized/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Linen Shirt/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    await waitFor(() => expect(completeButton().disabled).toBe(false));
    payWithCash("30.00");

    const confirm = await screen.findByRole("button", { name: "Confirm updated total" });
    expect(screen.getByText(/server reports/)).toBeTruthy();
    fireEvent.click(confirm);
    await waitFor(() => expect(completeButton().disabled).toBe(false));
    payWithCash("30.00");
    await screen.findByRole("heading", { name: "Order POS-0001" });

    expect(createPosSale.mock.calls.map(([input]) => input)).toEqual([
      expect.objectContaining({ idempotencyKey: "stale-key", expectedTotalMinor: 2599 }),
      expect.objectContaining({ idempotencyKey: "confirmed-key", expectedTotalMinor: 2799 }),
    ]);
  });
});

const UNIT = 2599;

function breakdown(
  overrides: Partial<PosQuoteResponse> & { lines?: { quantity: number }[] } = {},
): PosQuoteResponse {
  const { lines, ...rest } = overrides;
  const quantity = lines?.reduce((sum, line) => sum + line.quantity, 0) ?? 1;
  const gross = quantity * UNIT;
  const base: PosQuoteResponse = {
    currency: "USD",
    grossSubtotalMinor: gross,
    discountTotalMinor: 0,
    totalMinor: gross,
    codeStatus: "none",
    manualDiscountMinor: 0,
    promotion: null,
  };
  return { ...base, ...rest };
}

function discountedReceipt(grossLineTotal: number, netTotal: number): CreatePosSaleResponse {
  return {
    ...receipt,
    order: {
      ...receipt.order,
      totalMinor: netTotal,
      lines: [{ ...receipt.order.lines[0], quantity: 1, lineTotalMinor: grossLineTotal }],
    },
    payment: {
      ...receipt.payment,
      amountMinor: netTotal,
      cashReceivedMinor: netTotal,
      changeMinor: 0,
    },
  };
}

function readyOfflineBridge(): OfflineBridge {
  return {
    getReadiness: vi.fn(async () => ({
      ready: true as const,
      deviceId: "device-1",
      registerId: "register-1",
      inventoryLocationId: "location-1",
      currency: "USD",
      acceptedUntil: "2099-01-01T00:00:00.000Z",
      catalogValidUntil: "2099-01-01T00:00:00.000Z",
      offlineLoginAvailable: false,
      offlineInstallmentsAvailable: false,
      offlineCreditRemainingMinor: 0,
    })),
    getCachedCatalog: vi.fn(async () => []),
    getProjectedInventory: vi.fn(async () => []),
    getOfflineCustomers: vi.fn(async () => []),
    recordCustomerPayment: vi.fn(),
    acceptCashSale: vi.fn(),
    previewOfflineVoucher: vi.fn(),
    addOfflineCustomer: vi.fn(),
    recordAttendanceEvent: vi.fn(),
    getLocalAttendance: vi.fn(async () => ({ lastEvent: null, pending: 0, recent: [] })),
    prepareReturnGrant: vi.fn(),
    getReturnGrants: vi.fn(async () => []),
    recordReturn: vi.fn(),
    getLocalReturns: vi.fn(async () => ({ pending: 0, recent: [] })),
    getLocalReceipt: vi.fn(),
    getUnacknowledgedSales: vi.fn(async () => []),
    acknowledgeSale: vi.fn(),
    getPendingSyncSummary: vi.fn(async () => ({ pending: 0, leased: 0, retryWait: 0, blocked: 0 })),
    getLocalReport: vi.fn(async () => ({
      generatedAt: "2026-11-11T00:00:00.000Z",
      currency: null,
      coverageFrom: null,
      coverageTo: null,
      sales: { count: 0, grossMinor: 0, collectedMinor: 0, outstandingMinor: 0 },
      lifecycle: { acceptedPendingSync: 0, synced: 0, needsReconciliation: 0 },
      customerPayments: { count: 0, totalMinor: 0 },
      unacknowledged: 0,
      pending: 0,
      blocked: 0,
    })),
    getSyncStatus: vi.fn(async () => ({
      pending: 0,
      leased: 0,
      retryWait: 0,
      blocked: 0,
      synced: 0,
      needsReconciliation: 0,
      networkOnline: true,
      synchronizing: false,
      lastAttemptAt: null,
      lastError: null,
    })),
    requestSync: vi.fn(),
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

async function addOneAndReady() {
  fireEvent.click(await screen.findByRole("button", { name: /Uncategorized/ }));
  fireEvent.click(await screen.findByRole("button", { name: /Linen Shirt/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Add" }));
}

// The cart's primary action now opens the payment modal.
function completeButton() {
  return screen.getByRole("button", { name: "Take payment" }) as HTMLButtonElement;
}

// Settle a sale as cash through the payment modal: the cash tender pre-fills to the net total, the
// cashier enters physical cash received, then confirms.
function payWithCash(cashReceivedMajor: string) {
  fireEvent.click(screen.getByRole("button", { name: "Take payment" }));
  fireEvent.change(screen.getByLabelText(/Cash received/), {
    target: { value: cashReceivedMajor },
  });
  fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));
}

/** The voucher and instant-discount boxes stay folded until someone asks for them. */
function openDiscounts() {
  const button = screen.queryByRole("button", { name: "+ Voucher or discount" });
  if (button) fireEvent.click(button);
}

describe("connected POS promotions", () => {
  it("applies an automatic promotion, tenders net, and shows the discount on the receipt", async () => {
    const posQuote = vi.fn<TenantCommerceClient["posQuote"]>(async (body) =>
      breakdown({
        lines: body.lines,
        discountTotalMinor: 500,
        totalMinor: body.lines.reduce((s, l) => s + l.quantity * UNIT, 0) - 500,
        promotion: {
          promotionId: "promo-1",
          name: "Summer Sale",
          benefitType: "percentage",
          activation: "automatic",
          code: null,
          discountTotalMinor: 500,
        },
      }),
    );
    const createPosSale = vi
      .fn<TenantCommerceClient["createPosSale"]>()
      .mockResolvedValue(discountedReceipt(2599, 2099));
    const fixture = connectedFixture({ posQuote, createPosSale });
    render(
      <PosApplication
        auth={fixture.auth}
        clientFactory={fixture.clientFactory}
        salesGateway={fixture.salesGateway}
      />,
    );
    await addOneAndReady();
    expect(await screen.findByText("Summer Sale")).toBeTruthy();
    expect(screen.getByText(/Automatic promotion/)).toBeTruthy();
    expect(screen.getByText("Promotion discount")).toBeTruthy();

    await waitFor(() => expect(completeButton().disabled).toBe(false));
    payWithCash("30.00");

    await screen.findByRole("heading", { name: "Order POS-0001" });
    const submitted = createPosSale.mock.calls[0][0];
    expect(submitted).toMatchObject({ expectedTotalMinor: 2099 });
    expect(submitted).not.toHaveProperty("promotionCode");
    // Receipt derives discount from the immutable sale: gross 2599 − net 2099 = 500.
    expect(screen.getByText("Subtotal")).toBeTruthy();
    expect(screen.getByText("Discount")).toBeTruthy();
    expect(screen.getByText(/-5\.00/)).toBeTruthy();
    // The sale response carries no applied-promotion identity, so the quote-derived name/code is
    // never rendered on the receipt — only the canonical discount amount is shown.
    expect(screen.queryByText(/Summer Sale/)).toBeNull();
  });

  it("applies an instant discount, quotes it on the server and sends it with the sale", async () => {
    const posQuote = vi.fn<TenantCommerceClient["posQuote"]>(async (body) => {
      const gross = body.lines.reduce((s, l) => s + l.quantity * UNIT, 0);
      const off =
        body.manualDiscount?.kind === "percentage"
          ? Math.floor((gross * body.manualDiscount.percentBp) / 10000)
          : 0;
      return breakdown({ lines: body.lines, manualDiscountMinor: off, totalMinor: gross - off });
    });
    const createPosSale = vi
      .fn<TenantCommerceClient["createPosSale"]>()
      .mockResolvedValue(discountedReceipt(2599, 2340));
    const fixture = connectedFixture({ posQuote, createPosSale });
    render(
      <PosApplication
        auth={fixture.auth}
        clientFactory={fixture.clientFactory}
        salesGateway={fixture.salesGateway}
      />,
    );
    await addOneAndReady();
    fireEvent.change(await screen.findByLabelText("Instant discount"), {
      target: { value: "10" },
    });
    openDiscounts();
    fireEvent.click(screen.getByRole("button", { name: "Apply discount" }));
    await waitFor(() =>
      expect(posQuote).toHaveBeenLastCalledWith(
        expect.objectContaining({ manualDiscount: { kind: "percentage", percentBp: 1000 } }),
      ),
    );
    expect(await screen.findByText(/Instant discount \(10%\)/)).toBeTruthy();

    await waitFor(() => expect(completeButton().disabled).toBe(false));
    payWithCash("30.00");
    await screen.findByRole("heading", { name: "Order POS-0001" });
    expect(createPosSale.mock.calls[0][0]).toMatchObject({
      expectedTotalMinor: 2340,
      manualDiscount: { kind: "percentage", percentBp: 1000 },
    });
  });

  it("refuses an instant discount of zero or above 100%", async () => {
    const fixture = connectedFixture({});
    render(<PosApplication auth={fixture.auth} clientFactory={fixture.clientFactory} />);
    await addOneAndReady();
    fireEvent.change(await screen.findByLabelText("Instant discount"), {
      target: { value: "150" },
    });
    openDiscounts();
    fireEvent.click(screen.getByRole("button", { name: "Apply discount" }));
    expect(await screen.findByText(/Enter a discount above zero/)).toBeTruthy();
  });

  it("applies a valid entered code and threads it into the sale request", async () => {
    const posQuote = vi.fn<TenantCommerceClient["posQuote"]>(async (body) =>
      body.promotionCode === "SAVE10"
        ? breakdown({
            lines: body.lines,
            discountTotalMinor: 1000,
            totalMinor: body.lines.reduce((s, l) => s + l.quantity * UNIT, 0) - 1000,
            codeStatus: "valid",
            promotion: {
              promotionId: "promo-2",
              name: "Ten Off",
              benefitType: "fixed_amount",
              activation: "code",
              code: "SAVE10",
              discountTotalMinor: 1000,
            },
          })
        : breakdown({ lines: body.lines }),
    );
    const createPosSale = vi
      .fn<TenantCommerceClient["createPosSale"]>()
      .mockResolvedValue(discountedReceipt(2599, 1599));
    const fixture = connectedFixture({ posQuote, createPosSale });
    render(
      <PosApplication
        auth={fixture.auth}
        clientFactory={fixture.clientFactory}
        salesGateway={fixture.salesGateway}
      />,
    );
    await addOneAndReady();
    fireEvent.change(screen.getByLabelText("Promotion code"), { target: { value: "SAVE10" } });
    openDiscounts();
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText("Ten Off")).toBeTruthy();
    await waitFor(() =>
      expect(posQuote.mock.calls.some(([body]) => body.promotionCode === "SAVE10")).toBe(true),
    );

    await waitFor(() => expect(completeButton().disabled).toBe(false));
    payWithCash("30.00");
    await screen.findByRole("heading", { name: "Order POS-0001" });
    expect(createPosSale.mock.calls[0][0]).toMatchObject({
      expectedTotalMinor: 1599,
      promotionCode: "SAVE10",
    });
  });

  it("shows a concise error for an invalid code without blocking the undiscounted sale", async () => {
    const posQuote = vi.fn<TenantCommerceClient["posQuote"]>(async (body) =>
      body.promotionCode
        ? breakdown({ lines: body.lines, codeStatus: "invalid" })
        : breakdown({ lines: body.lines }),
    );
    const fixture = connectedFixture({ posQuote });
    render(<PosApplication auth={fixture.auth} clientFactory={fixture.clientFactory} />);
    await addOneAndReady();
    fireEvent.change(screen.getByLabelText("Promotion code"), { target: { value: "NOPE" } });
    openDiscounts();
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText(/isn.t available/)).toBeTruthy();
    await waitFor(() => expect(completeButton().disabled).toBe(false));
  });

  it("removes an applied code and requotes to the undiscounted total", async () => {
    const posQuote = vi.fn<TenantCommerceClient["posQuote"]>(async (body) =>
      body.promotionCode === "SAVE10"
        ? breakdown({
            lines: body.lines,
            discountTotalMinor: 1000,
            totalMinor: body.lines.reduce((s, l) => s + l.quantity * UNIT, 0) - 1000,
            codeStatus: "valid",
            promotion: {
              promotionId: "promo-2",
              name: "Ten Off",
              benefitType: "fixed_amount",
              activation: "code",
              code: "SAVE10",
              discountTotalMinor: 1000,
            },
          })
        : breakdown({ lines: body.lines }),
    );
    const fixture = connectedFixture({ posQuote });
    render(<PosApplication auth={fixture.auth} clientFactory={fixture.clientFactory} />);
    await addOneAndReady();
    fireEvent.change(screen.getByLabelText("Promotion code"), { target: { value: "SAVE10" } });
    openDiscounts();
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText("Ten Off")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(screen.queryByText("Ten Off")).toBeNull());
    expect(screen.queryByText("Promotion discount")).toBeNull();
    await waitFor(() =>
      expect(posQuote.mock.calls.at(-1)?.[0]).not.toHaveProperty("promotionCode"),
    );
  });

  it("keeps a better automatic promotion applied over a valid entered code", async () => {
    const posQuote = vi.fn<TenantCommerceClient["posQuote"]>(async (body) =>
      breakdown({
        lines: body.lines,
        codeStatus: body.promotionCode ? "valid" : "none",
        discountTotalMinor: 800,
        totalMinor: body.lines.reduce((s, l) => s + l.quantity * UNIT, 0) - 800,
        promotion: {
          promotionId: "promo-auto",
          name: "Members Twenty",
          benefitType: "percentage",
          activation: "automatic",
          code: null,
          discountTotalMinor: 800,
        },
      }),
    );
    const fixture = connectedFixture({ posQuote });
    render(<PosApplication auth={fixture.auth} clientFactory={fixture.clientFactory} />);
    await addOneAndReady();
    fireEvent.change(screen.getByLabelText("Promotion code"), { target: { value: "SAVE10" } });
    openDiscounts();
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText("Members Twenty")).toBeTruthy();
    expect(screen.getByText(/better automatic promotion applied/)).toBeTruthy();
  });

  it("blocks a silent finalize when the promotion changes at the final sale", async () => {
    const posQuote = vi.fn<TenantCommerceClient["posQuote"]>(async (body) =>
      body.promotionCode === "LAST1"
        ? breakdown({
            lines: body.lines,
            discountTotalMinor: 1000,
            totalMinor: body.lines.reduce((s, l) => s + l.quantity * UNIT, 0) - 1000,
            codeStatus: "valid",
            promotion: {
              promotionId: "promo-voucher",
              name: "Last Voucher",
              benefitType: "fixed_amount",
              activation: "code",
              code: "LAST1",
              discountTotalMinor: 1000,
            },
          })
        : breakdown({ lines: body.lines }),
    );
    const createPosSale = vi
      .fn<TenantCommerceClient["createPosSale"]>()
      .mockRejectedValueOnce(
        new ApiHttpError("Voucher exhausted", 409, "PROMOTION_UNAVAILABLE", "request-1"),
      )
      .mockResolvedValueOnce(receipt);
    const fixture = connectedFixture({ posQuote, createPosSale, keys: ["stale", "confirmed"] });
    render(
      <PosApplication
        auth={fixture.auth}
        clientFactory={fixture.clientFactory}
        salesGateway={fixture.salesGateway}
      />,
    );
    await addOneAndReady();
    fireEvent.change(screen.getByLabelText("Promotion code"), { target: { value: "LAST1" } });
    openDiscounts();
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText("Last Voucher")).toBeTruthy();
    await waitFor(() => expect(completeButton().disabled).toBe(false));
    payWithCash("30.00");

    expect(await screen.findByRole("button", { name: "Confirm updated total" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Order POS-0001" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Confirm updated total" }));
    await waitFor(() => expect(completeButton().disabled).toBe(false));
    payWithCash("30.00");
    await screen.findByRole("heading", { name: "Order POS-0001" });
    expect(createPosSale.mock.calls.map(([input]) => input.idempotencyKey)).toEqual([
      "stale",
      "confirmed",
    ]);
  });

  it("reports that promotions require a connection when the quote cannot be reached", async () => {
    const posQuote = vi
      .fn<TenantCommerceClient["posQuote"]>()
      .mockRejectedValue(new ApiNetworkError("offline"));
    const fixture = connectedFixture({ posQuote });
    render(<PosApplication auth={fixture.auth} clientFactory={fixture.clientFactory} />);
    await addOneAndReady();
    expect(await screen.findByText("Promotions require a connection.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reconnect" })).toBeTruthy();
    expect(completeButton().disabled).toBe(true);
  });

  it("surfaces a branch-brand conflict without offering a meaningless reconnect", async () => {
    const posQuote = vi
      .fn<TenantCommerceClient["posQuote"]>()
      .mockRejectedValue(
        new ApiHttpError(
          "The branch does not operate the sale's brand.",
          409,
          "BRAND_NOT_AVAILABLE_AT_BRANCH",
          "request-1",
        ),
      );
    const fixture = connectedFixture({ posQuote });
    render(<PosApplication auth={fixture.auth} clientFactory={fixture.clientFactory} />);
    await addOneAndReady();

    expect(
      await screen.findByText(
        "This product's brand isn't available at the selected branch. Remove it or select another till.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Pricing is unavailable right now.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Reconnect" })).toBeNull();
    expect(completeButton().disabled).toBe(true);
  });

  it("invalidates connected promotion pricing when switching to offline selling", async () => {
    const posQuote = vi.fn<TenantCommerceClient["posQuote"]>(async (body) =>
      body.promotionCode === "SAVE10"
        ? breakdown({
            lines: body.lines,
            discountTotalMinor: 1000,
            totalMinor: body.lines.reduce((s, l) => s + l.quantity * UNIT, 0) - 1000,
            codeStatus: "valid",
            promotion: {
              promotionId: "promo-2",
              name: "Ten Off",
              benefitType: "fixed_amount",
              activation: "code",
              code: "SAVE10",
              discountTotalMinor: 1000,
            },
          })
        : breakdown({ lines: body.lines }),
    );
    const fixture = connectedFixture({ posQuote });
    render(
      <PosApplication
        auth={fixture.auth}
        clientFactory={fixture.clientFactory}
        offlineBridge={readyOfflineBridge()}
      />,
    );
    await addOneAndReady();
    fireEvent.change(screen.getByLabelText("Promotion code"), { target: { value: "SAVE10" } });
    openDiscounts();
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText("Ten Off")).toBeTruthy();

    fireEvent.click(await screen.findByRole("button", { name: "Work offline" }));
    expect(await screen.findByText("Offline cashier")).toBeTruthy();
    expect(screen.queryByText("Ten Off")).toBeNull();
    expect(screen.queryByText("Promotion discount")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Use connected" }));
    const codeInput = (await screen.findByLabelText("Promotion code")) as HTMLInputElement;
    expect(codeInput.value).toBe("");
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
  });
});
