// @vitest-environment jsdom

import type { ReportInsightsResponse } from "@shifted/clothing-commerce-sdk";
import { cleanup, render as rtlRender, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { I18nProvider } from "../shell/i18n";
import { InsightsReport } from "./InsightsReport";

function render(ui: ReactElement) {
  return rtlRender(ui, { wrapper: I18nProvider });
}

afterEach(cleanup);

function insights(overrides: Partial<ReportInsightsResponse> = {}): ReportInsightsResponse {
  return {
    period: {
      timezone: "Africa/Cairo",
      fromInclusive: "2026-10-31T22:00:00.000Z",
      toExclusive: "2026-11-30T22:00:00.000Z",
    },
    sales: [
      {
        currency: "EGP",
        orderCount: 4,
        netSalesMinor: 100_000,
        deliveryFeesMinor: 5_000,
        unitsSold: 10,
        costOfGoodsMinor: 40_000,
        estimatedGrossProfitMinor: 50_000,
        netSalesWithCostMinor: 90_000,
        unitsWithoutCost: 2,
        netSalesWithoutCostMinor: 10_000,
      },
    ],
    paymentMethods: [
      { currency: "EGP", method: "cash", amountMinor: 75_000, paymentCount: 3 },
      { currency: "EGP", method: "cash_on_delivery", amountMinor: 25_000, paymentCount: 1 },
    ],
    byHour: [{ hour: 19, currency: "EGP", orderCount: 3, netSalesMinor: 80_000 }],
    byWeekday: [{ weekday: 6, currency: "EGP", orderCount: 4, netSalesMinor: 100_000 }],
    categories: [
      {
        categoryId: "3186eebb-5a91-4486-8972-7e2b45abc65e",
        categoryName: "T-Shirts",
        currency: "EGP",
        unitsSold: 6,
        netSalesMinor: 60_000,
        orderCount: 3,
      },
      {
        categoryId: null,
        categoryName: null,
        currency: "EGP",
        unitsSold: 4,
        netSalesMinor: 40_000,
        orderCount: 1,
      },
    ],
    customers: {
      identifiedCustomers: 2,
      newCustomers: 1,
      returningCustomers: 1,
      identifiedOrders: 3,
      walkInOrders: 1,
    },
    topCustomers: [
      {
        customerId: "c2ea367e-9ab3-4eac-aad7-4e37eb9ce7bc",
        customerName: "Mona Adel",
        customerPhone: "+201000000012",
        currency: "EGP",
        orderCount: 2,
        netSalesMinor: 60_000,
      },
    ],
    online: { ordersPlaced: 3, awaitingShipment: 1, shipped: 2, cashCollected: 1, cancelled: 0 },
    onlineMoney: [{ currency: "EGP", codAwaitingCollectionMinor: 25_000, orderCount: 1 }],
    cancellations: [
      { currency: "EGP", channel: "online", cancelledOrderCount: 1, cancelledValueMinor: 9_900 },
    ],
    stock: {
      itemsInStock: 80,
      outOfStockItems: 3,
      runningLowItems: 5,
      lowStockThreshold: 3,
      unitsOnHand: 2_600,
    },
    stockValue: [
      {
        currency: "EGP",
        retailValueMinor: 3_369_562,
        costValueMinor: 29_000,
        unitsWithoutCost: 12,
      },
    ],
    balances: {
      currency: "EGP",
      customersOweMinor: 15_000,
      customersWithBalance: 2,
      suppliersOwedMinor: 50_000,
      suppliersWithBalance: 1,
      supplierPurchasesMinor: 120_000,
      supplierPurchaseCount: 2,
      supplierPaymentsMinor: 70_000,
      customerPaymentsMinor: 5_000,
    },
    customerPaymentMethods: [
      { currency: "EGP", method: "card", amountMinor: 50000, paymentCount: 1 },
      { currency: "EGP", method: "not_recorded", amountMinor: 20000, paymentCount: 2 },
    ],
    inventoryAsOf: "2026-11-28T10:00:00.000Z",
    ...overrides,
  };
}

describe("InsightsReport", () => {
  it("answers the owner's questions in plain words", () => {
    render(
      <InsightsReport data={insights()} payroll={{ totals: { netPayMinor: 20_000 } } as never} />,
    );
    // Money in and profit, with the payroll comparison.
    expect(screen.getAllByText("Sales after discounts").length).toBeGreaterThan(0);
    expect(screen.getByText("Estimated profit")).toBeTruthy();
    expect(screen.getByText("Profit after staff pay")).toBeTruthy();
    expect(screen.getByText(/2 pieces sold .* have no cost price yet/)).toBeTruthy();
    // Payment mix and busy times in words, not codes.
    expect(screen.getByText("Cash on delivery")).toBeTruthy();
    expect(screen.queryByText("cash_on_delivery")).toBeNull();
    expect(screen.getByText(/Busiest day: Saturday\. Busiest hour: around 7/)).toBeTruthy();
    // Categories, customers, website, stock and money owed.
    expect(screen.getByText("T-Shirts")).toBeTruthy();
    expect(screen.getByText("No category")).toBeTruthy();
    expect(screen.getByText("Mona Adel")).toBeTruthy();
    expect(screen.getByText("Waiting to ship")).toBeTruthy();
    expect(screen.getByText("Cash still to collect")).toBeTruthy();
    expect(screen.getByText("Running low")).toBeTruthy();
    expect(screen.getByText("Customers owe you")).toBeTruthy();
    expect(screen.getByText("You owe suppliers")).toBeTruthy();
    // No raw ids leak onto the screen.
    expect(screen.queryByText(/3186eebb|c2ea367e/)).toBeNull();
  });

  it("shows an empty sales state and hides payroll lines without payroll access", () => {
    render(
      <InsightsReport
        data={insights({ sales: [], paymentMethods: [], byHour: [], byWeekday: [] })}
        payroll={null}
      />,
    );
    expect(screen.getByText("No sales were recorded in this period.")).toBeTruthy();
    expect(screen.queryByText("Profit after staff pay")).toBeNull();
    expect(screen.getByText("No sales in these dates yet.")).toBeTruthy();
  });
});
