// @vitest-environment jsdom
import type { CashShift, CashShiftReportResponse } from "@shifted/clothing-commerce-sdk";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { CashDrawerBridge } from "../../shared/cash-drawer";
import { I18nProvider } from "../shell/i18n";
import { ToastProvider } from "../shell/Toast";
import { CashDrawerReport } from "./CashDrawerReport";

afterEach(cleanup);

function shift(id: string, patch: Partial<CashShift>): CashShift {
  return {
    id,
    registerId: "4b000000-0000-4000-8000-000000000001",
    registerName: "Till 1",
    branchId: "5b000000-0000-4000-8000-000000000001",
    branchName: "Main",
    currency: "EGP",
    status: "closed",
    overdue: false,
    openedAt: "2026-12-08T09:00:00.000Z",
    openedByMembershipId: "2a000012-0000-4000-8000-000000000002",
    openedByName: "Mona",
    openingCashMinor: 50_000,
    openingNote: null,
    closedAt: "2026-12-08T17:00:00.000Z",
    closedByMembershipId: null,
    closedByName: "Mona",
    countedCashMinor: 75_000,
    closingNote: null,
    cashSalesMinor: 25_000,
    cashSaleCount: 2,
    cashCustomerPaymentsMinor: 0,
    cashRefundsMinor: 0,
    expectedCashMinor: 75_000,
    differenceMinor: 0,
    cashInMinor: 0,
    cashOutMinor: 0,
    movements: [],
    ...patch,
  };
}

const data: CashShiftReportResponse = {
  period: {
    timezone: "Africa/Cairo",
    fromInclusive: "2026-11-30T22:00:00.000Z",
    toExclusive: "2026-12-08T22:00:00.000Z",
  },
  shifts: [
    shift("7c000000-0000-4000-8000-000000000001", {}),
    shift("7c000000-0000-4000-8000-000000000002", {
      countedCashMinor: 74_000,
      differenceMinor: -1_000,
    }),
    shift("7c000000-0000-4000-8000-000000000003", {
      countedCashMinor: 75_500,
      differenceMinor: 500,
    }),
    shift("7c000000-0000-4000-8000-000000000004", {
      status: "closed_without_count",
      countedCashMinor: null,
      differenceMinor: null,
    }),
    shift("7c000000-0000-4000-8000-000000000005", {
      status: "open",
      closedAt: null,
      countedCashMinor: null,
      differenceMinor: null,
    }),
  ],
};

describe("cash drawer report", () => {
  it("flags each shift and totals what was short and over", async () => {
    const bridge = { pending: async () => [{}] } as unknown as CashDrawerBridge;
    render(
      <I18nProvider>
        <ToastProvider>
          <CashDrawerReport data={data} bridge={bridge} />
        </ToastProvider>
      </I18nProvider>,
    );
    expect(screen.getAllByText("Matches")).toHaveLength(1);
    expect(screen.getAllByText(/^Short by/).length).toBe(1);
    expect(screen.getAllByText(/^Over by/).length).toBe(1);
    expect(screen.getByText("Not counted")).toBeTruthy();
    expect(screen.getByText("Still open")).toBeTruthy();
    expect(screen.getByText("2 / 3")).toBeTruthy();
    expect(screen.getByText("1 still open · 1 ended without a count")).toBeTruthy();
    expect(await screen.findByText(/waiting to be sent/)).toBeTruthy();
  });

  it("says so when no shift started in the period", () => {
    render(
      <I18nProvider>
        <ToastProvider>
          <CashDrawerReport data={{ ...data, shifts: [] }} />
        </ToastProvider>
      </I18nProvider>,
    );
    expect(screen.getByText("No shifts started in this period.")).toBeTruthy();
  });
});
