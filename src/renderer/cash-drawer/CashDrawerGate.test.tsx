// @vitest-environment jsdom
import type { CashShift, TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CashDrawerBridge, LocalCashShift } from "../../shared/cash-drawer";
import { I18nProvider } from "../shell/i18n";
import { CashDrawerGate } from "./CashDrawerGate";

const REGISTER = "4b000000-0000-4000-8000-000000000001";
const MEMBER = "2a000012-0000-4000-8000-000000000002";

afterEach(cleanup);

// In-memory stand-in for the till's saved shifts (the real one is SQLite in the main process).
function memoryBridge(): CashDrawerBridge & { rows: LocalCashShift[] } {
  const rows: LocalCashShift[] = [];
  let tick = 0;
  const at = () => new Date(Date.UTC(2026, 11, 8, 9, tick++)).toISOString();
  const update = (id: string, patch: Partial<LocalCashShift>) => {
    const index = rows.findIndex((row) => row.id === id);
    rows[index] = { ...rows[index]!, ...patch };
    return rows[index]!;
  };
  return {
    rows,
    current: async (registerId) =>
      rows.find((row) => row.registerId === registerId && row.closedAt === null) ?? null,
    open: async (input) => {
      const row: LocalCashShift = {
        id: `7c000000-0000-4000-8000-00000000000${rows.length}`,
        registerId: input.registerId,
        currency: input.currency,
        openedAt: at(),
        openedByMembershipId: input.operatorMembershipId,
        openedByName: input.operatorName,
        openingCashMinor: input.openingCashMinor,
        openingNote: input.note,
        closedAt: null,
        closedByMembershipId: null,
        closedByName: null,
        countedCashMinor: null,
        closingNote: null,
        openSyncedAt: null,
        closeSyncedAt: null,
        lastSyncError: null,
        serverJson: null,
      };
      rows.push(row);
      return row;
    },
    close: async (input) =>
      update(input.shiftId, {
        closedAt: at(),
        closedByMembershipId: input.operatorMembershipId,
        closedByName: input.operatorName,
        countedCashMinor: input.countedCashMinor,
        closingNote: input.note,
      }),
    adopt: async () => {
      throw new Error("not used");
    },
    pending: async () =>
      rows.filter((row) => !row.openSyncedAt || (row.closedAt !== null && !row.closeSyncedAt)),
    recent: async (registerId) =>
      [...rows].reverse().filter((row) => row.registerId === registerId),
    markSynced: async (id, phase, serverJson) =>
      update(
        id,
        phase === "open" ? { openSyncedAt: at(), serverJson } : { closeSyncedAt: at(), serverJson },
      ),
    recordSyncError: async (id, message) => {
      update(id, { lastSyncError: message });
    },
  };
}

function serverShift(local: LocalCashShift, counted: number | null): CashShift {
  return {
    id: local.id,
    registerId: local.registerId,
    registerName: "Till 1",
    branchId: "5b000000-0000-4000-8000-000000000001",
    branchName: "Main",
    currency: "EGP",
    status: counted === null ? "open" : "closed",
    openedAt: local.openedAt,
    openedByMembershipId: MEMBER,
    openedByName: "Mona",
    openingCashMinor: local.openingCashMinor,
    openingNote: null,
    closedAt: counted === null ? null : "2026-12-08T17:00:00.000Z",
    closedByMembershipId: counted === null ? null : MEMBER,
    closedByName: counted === null ? null : "Mona",
    countedCashMinor: counted,
    closingNote: null,
    cashSalesMinor: 30_000,
    cashSaleCount: 3,
    cashCustomerPaymentsMinor: 0,
    cashRefundsMinor: 5_000,
    expectedCashMinor: local.openingCashMinor + 25_000,
    differenceMinor: counted === null ? null : counted - (local.openingCashMinor + 25_000),
  };
}

function renderGate(
  bridge: CashDrawerBridge,
  client: TenantCommerceClient | null,
  online: boolean,
) {
  return render(
    <I18nProvider>
      <CashDrawerGate
        bridge={bridge}
        registerId={REGISTER}
        currency="EGP"
        operator={{ membershipId: MEMBER, name: "Mona" }}
        client={client}
        online={online}
      >
        {(drawer) => (
          <div>
            {drawer.openScreen ?? <p>selling screen</p>}
            {drawer.endShiftButton}
          </div>
        )}
      </CashDrawerGate>
    </I18nProvider>,
  );
}

describe("cash drawer gate", () => {
  it("asks for the drawer count before selling and keeps the count on the till while offline", async () => {
    const bridge = memoryBridge();
    renderGate(bridge, null, false);

    expect(await screen.findByText("Count the cash drawer")).toBeTruthy();
    expect(screen.queryByText("selling screen")).toBeNull();
    fireEvent.change(screen.getByLabelText(/Cash in the drawer/), { target: { value: "500" } });
    fireEvent.click(screen.getByRole("button", { name: "Start selling" }));

    expect(await screen.findByText("selling screen")).toBeTruthy();
    expect(bridge.rows[0]).toMatchObject({ openingCashMinor: 50_000, openedByName: "Mona" });

    fireEvent.click(screen.getByRole("button", { name: /End the shift/ }));
    const dialog = await screen.findByRole("dialog");
    // Blind count: the expected amount is not shown before the cashier enters the count.
    expect(dialog.textContent).not.toContain("Should be in the drawer");
    fireEvent.change(screen.getByLabelText(/Cash in the drawer/), { target: { value: "740.50" } });
    fireEvent.click(screen.getByRole("button", { name: /End shift with/ }));

    expect(await screen.findByText(/Saved on this till/)).toBeTruthy();
    expect(bridge.rows[0]).toMatchObject({ countedCashMinor: 74_050 });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText("Count the cash drawer")).toBeTruthy();
  });

  it("sends the counts when online and shows how far the drawer is off", async () => {
    const bridge = memoryBridge();
    const openCashShift = vi.fn(async (id: string, input: { openingCashMinor: number }) =>
      serverShift({ ...bridge.rows.find((row) => row.id === id)!, ...input }, null),
    );
    const closeCashShift = vi.fn(async (id: string, input: { countedCashMinor: number }) =>
      serverShift(
        bridge.rows.find((row) => row.id === id)!,
        input.countedCashMinor,
      ),
    );
    const client = {
      openCashShift,
      closeCashShift,
      getCurrentCashShift: vi.fn(async () => ({ shift: null })),
    } as unknown as TenantCommerceClient;
    renderGate(bridge, client, true);

    fireEvent.change(await screen.findByLabelText(/Cash in the drawer/), {
      target: { value: "500" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start selling" }));
    await waitFor(() => expect(openCashShift).toHaveBeenCalledTimes(1));
    expect(openCashShift.mock.calls[0]![1]).toMatchObject({
      registerId: REGISTER,
      openingCashMinor: 50_000,
      operatorMembershipId: MEMBER,
    });

    fireEvent.click(await screen.findByRole("button", { name: /End the shift/ }));
    // Expected = 500 + 300 sales − 50 refunds = 750; counted 740 → short by 10.
    fireEvent.change(screen.getByLabelText(/Cash in the drawer/), { target: { value: "740" } });
    fireEvent.click(screen.getByRole("button", { name: /End shift with/ }));

    expect(await screen.findByText(/Short by/)).toBeTruthy();
    expect(screen.getByText("Should be in the drawer")).toBeTruthy();
    expect(closeCashShift).toHaveBeenCalledTimes(1);
    expect(bridge.rows[0]?.closeSyncedAt).not.toBeNull();
  });

  it("passes straight through on a till with no local drawer storage", () => {
    render(
      <I18nProvider>
        <CashDrawerGate
          bridge={undefined}
          registerId={REGISTER}
          currency="EGP"
          operator={{ membershipId: null, name: "Mona" }}
          client={null}
          online={false}
        >
          {(drawer) => drawer.openScreen ?? <p>selling screen</p>}
        </CashDrawerGate>
      </I18nProvider>,
    );
    expect(screen.getByText("selling screen")).toBeTruthy();
  });
});
