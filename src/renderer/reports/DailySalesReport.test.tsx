// @vitest-environment jsdom
import type { DailySalesDay, DailySalesReportResponse } from "@shifted/clothing-commerce-sdk";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { I18nProvider } from "../shell/i18n";
import { DailySalesReport } from "./DailySalesReport";

const day = (date: string, extra: Partial<DailySalesDay> = {}): DailySalesDay => ({
  date,
  currency: "EGP",
  orderCount: 0,
  posOrderCount: 0,
  onlineOrderCount: 0,
  customerCount: 0,
  unitsSold: 0,
  grossSalesMinor: 0,
  discountsMinor: 0,
  netSalesMinor: 0,
  deliveryFeesMinor: 0,
  averageOrderMinor: 0,
  estimatedGrossProfitMinor: 0,
  unitsWithoutCost: 0,
  returnCount: 0,
  returnedUnits: 0,
  refundsMinor: 0,
  peakHour: null,
  firstSaleAt: null,
  lastSaleAt: null,
  paymentMethods: [],
  topItems: [],
  ...extra,
});

const data: DailySalesReportResponse = {
  period: {
    timezone: "Africa/Cairo",
    fromInclusive: "2026-11-26T22:00:00.000Z",
    toExclusive: "2026-11-28T22:00:00.000Z",
  },
  days: [
    day("2026-11-27"),
    day("2026-11-28", {
      orderCount: 3,
      posOrderCount: 2,
      onlineOrderCount: 1,
      unitsSold: 7,
      grossSalesMinor: 150000,
      discountsMinor: 10000,
      netSalesMinor: 140000,
      averageOrderMinor: 46667,
      peakHour: 19,
      firstSaleAt: "11:05",
      lastSaleAt: "21:40",
      paymentMethods: [{ method: "cash", amountMinor: 90000 }],
      topItems: [
        { productId: "p1", productName: "Slim Jeans", unitsSold: 4, netSalesMinor: 80000 },
      ],
    }),
  ],
};

afterEach(cleanup);

describe("sales per day", () => {
  it("lists every day with items sold and opens a day's breakdown", () => {
    render(<DailySalesReport data={data} />, { wrapper: I18nProvider });
    expect(screen.getByText("Slim Jeans × 4")).toBeTruthy();
    expect(screen.getAllByText("7").length).toBeGreaterThan(0);
    // The quiet day is still listed.
    expect(screen.getAllByRole("row").length).toBe(4); // header + 2 days + total
    fireEvent.click(screen.getByText("Slim Jeans × 4"));
    expect(screen.getByText("Best sellers that day")).toBeTruthy();
    expect(screen.getByText("11:05 – 21:40")).toBeTruthy();
  });
});
