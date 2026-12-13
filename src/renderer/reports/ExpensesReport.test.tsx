// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../shell/i18n";
import { ToastProvider } from "../shell/Toast";
import { ExpensesReport } from "./ExpensesReport";

afterEach(cleanup);

const rent = {
  id: "c1111111-1111-4111-8111-111111111111",
  spentOn: "2026-12-01",
  category: "rent" as const,
  amountMinor: 1_200_000,
  currency: "EGP",
  note: "December",
  byName: "Owner",
  createdAt: "2026-12-01T09:00:00.000Z",
};

function setup(recordExpense = vi.fn().mockResolvedValue(rent)) {
  const client = {
    listExpenses: vi
      .fn()
      .mockResolvedValue({ items: [rent], totalMinor: 1_200_000, currency: "EGP" }),
    recordExpense,
    removeExpense: vi.fn().mockResolvedValue(undefined),
  };
  render(
    <I18nProvider>
      <ToastProvider>
        <ExpensesReport client={client as never} startDate="2026-12-01" endDate="2026-12-31" />
      </ToastProvider>
    </I18nProvider>,
  );
  return client;
}

describe("ExpensesReport", () => {
  it("lists what was spent and adds an expense", async () => {
    const client = setup();
    expect(await screen.findByText("December")).toBeTruthy();
    fireEvent.change(screen.getByTestId("expense-amount"), { target: { value: "350.50" } });
    fireEvent.click(screen.getByRole("button", { name: "Add expense" }));
    await waitFor(() => expect(client.recordExpense).toHaveBeenCalledTimes(1));
    expect(client.recordExpense.mock.calls[0]![0]).toMatchObject({ amountMinor: 35_050 });
    await waitFor(() => expect(client.listExpenses).toHaveBeenCalledTimes(2));
  });

  it("reuses the same id after a lost answer, so it is never recorded twice", async () => {
    const client = setup(vi.fn().mockRejectedValueOnce(new Error("lost")).mockResolvedValue(rent));
    await screen.findByText("December");
    fireEvent.change(screen.getByTestId("expense-amount"), { target: { value: "10" } });
    const add = () => fireEvent.click(screen.getByRole("button", { name: "Add expense" }));
    add();
    await waitFor(() => expect(client.recordExpense).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Add expense" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    add();
    await waitFor(() => expect(client.recordExpense).toHaveBeenCalledTimes(2));
    const ids = client.recordExpense.mock.calls.map((call) => call[0].expenseId);
    expect(ids[0]).toBe(ids[1]);
  });
});
