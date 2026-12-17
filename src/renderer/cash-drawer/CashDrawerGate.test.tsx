// @vitest-environment jsdom
import type { CashShift, TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CashDrawerBridge, LocalCashMovement, LocalCashShift } from "../../shared/cash-drawer";
import { businessDayEnd, setBusinessDay } from "../business-day";
import { I18nProvider } from "../shell/i18n";
import { ToastProvider } from "../shell/Toast";
import { CashDrawerGate } from "./CashDrawerGate";

const REGISTER = "4b000000-0000-4000-8000-000000000001";
const MEMBER = "2a000012-0000-4000-8000-000000000002";
const OTHER_MEMBER = "2a000012-0000-4000-8000-000000000003";

beforeEach(() => setBusinessDay({ startHour: 0 }));
afterEach(cleanup);

// In-memory stand-in for the till's saved shifts (the real one is SQLite in the main process).
function memoryBridge(): CashDrawerBridge & { rows: LocalCashShift[] } {
  const rows: LocalCashShift[] = [];
  const moves: LocalCashMovement[] = [];
  let tick = 0;
  // Shifts open "now" (the gate checks the real clock for the end of the business day).
  const at = () => new Date(Date.now() + tick++ * 1000).toISOString();
  const update = (id: string, patch: Partial<LocalCashShift>) => {
    const index = rows.findIndex((row) => row.id === id);
    rows[index] = { ...rows[index]!, ...patch };
    return rows[index]!;
  };
  return {
    rows,
    current: async (cashier) =>
      rows.find(
        (row) =>
          row.closedAt === null &&
          (cashier.membershipId
            ? row.openedByMembershipId === cashier.membershipId
            : row.openedByMembershipId === null && row.openedByName === cashier.name),
      ) ?? null,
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
      rows.filter(
        (row) =>
          !row.openSyncedAt ||
          (row.closedAt !== null && !row.closeSyncedAt) ||
          moves.some((move) => move.shiftId === row.id && !move.syncedAt && !move.lastSyncError),
      ),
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
    recordMovement: async (input) => {
      const move = {
        ...input,
        advanceMembershipId: input.advanceMembershipId ?? null,
        advanceName: input.advanceName ?? null,
        id: `7d000000-0000-4000-8000-00000000000${moves.length}`,
        occurredAt: at(),
        syncedAt: null,
        lastSyncError: null,
      };
      moves.push(move);
      return move;
    },
    movements: async (shiftId) => moves.filter((move) => move.shiftId === shiftId),
    markMovementSynced: async (id) => {
      const move = moves.find((m) => m.id === id);
      if (move) Object.assign(move, { syncedAt: at() });
    },
    recordMovementError: async () => undefined,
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
    overdue: false,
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
    cashInMinor: 0,
    cashOutMinor: 0,
    movements: [],
  };
}

function renderGate(
  bridge: CashDrawerBridge,
  client: TenantCommerceClient | null,
  online: boolean,
  operator: { membershipId: string | null; name: string } = { membershipId: MEMBER, name: "Mona" },
  disabled = false,
) {
  return render(
    <I18nProvider>
      <ToastProvider>
        <CashDrawerGate
          bridge={bridge}
          registerId={REGISTER}
          currency="EGP"
          operator={operator}
          client={client}
          online={online}
          disabled={disabled}
        >
          {(drawer) => (
            <div>
              {drawer.openScreen ?? <p>selling screen</p>}
              {drawer.endShiftButton}
            </div>
          )}
        </CashDrawerGate>
      </ToastProvider>
    </I18nProvider>,
  );
}

describe("cash drawer gate", () => {
  it("asks for the drawer count before selling and keeps the count on the till while offline", async () => {
    const bridge = memoryBridge();
    renderGate(bridge, null, false);

    expect(await screen.findByText("Mona, count the cash drawer")).toBeTruthy();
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
    expect(await screen.findByText("Mona, count the cash drawer")).toBeTruthy();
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

  it("gives a staff advance (سلفة) from the drawer and sends it for that person's pay (SDK 0.86)", async () => {
    localStorage.removeItem(`zee.cashDrawer.advanceStaff.${REGISTER}`);
    const bridge = memoryBridge();
    const recordCashMovement = vi.fn<
      (id: string, movementId: string, body: object) => Promise<CashShift>
    >(async (id) =>
      serverShift(
        bridge.rows.find((row) => row.id === id)!,
        null,
      ),
    );
    const client = {
      openCashShift: vi.fn(async (id: string) =>
        serverShift(
          bridge.rows.find((row) => row.id === id)!,
          null,
        ),
      ),
      getCurrentCashShift: vi.fn(async () => ({ shift: null })),
      listAdvanceStaff: vi.fn(async () => ({
        items: [
          { membershipId: OTHER_MEMBER, displayName: "Karim (no sign-in)" },
          { membershipId: MEMBER, displayName: "Mona" },
        ],
      })),
      recordCashMovement,
    } as unknown as TenantCommerceClient;
    renderGate(bridge, client, true);
    fireEvent.change(await screen.findByLabelText(/Cash in the drawer/), {
      target: { value: "500" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start selling" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cash in / out" }));

    // Common reasons are themed chips, not the browser's suggestion list.
    fireEvent.click(screen.getByRole("radio", { name: "Cash out" }));
    fireEvent.click(screen.getByRole("button", { name: "Shop expense" }));
    expect((screen.getByTestId("cash-move-reason") as HTMLInputElement).value).toBe("Shop expense");
    expect(document.querySelector("datalist")).toBeNull();

    fireEvent.click(screen.getByTestId("cash-move-advance"));
    fireEvent.change(screen.getByLabelText(/Amount/), { target: { value: "200" } });
    const give = () => screen.getByRole("button", { name: /Give|Take out|Save/ });
    expect((give() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(await screen.findByRole("radio", { name: "Karim (no sign-in)" }));
    fireEvent.change(screen.getByTestId("cash-move-reason"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /Give Karim/ }));

    await waitFor(() => expect(recordCashMovement).toHaveBeenCalledTimes(1));
    expect(recordCashMovement.mock.calls[0]![1]).toBeTruthy();
    expect(recordCashMovement.mock.calls[0]![2]).toMatchObject({
      kind: "out",
      amountMinor: 20_000,
      reason: "Advance: Karim (no sign-in)",
      advanceForMembershipId: OTHER_MEMBER,
    });
    // The list is kept on the till for offline use.
    expect(localStorage.getItem(`zee.cashDrawer.advanceStaff.${REGISTER}`)).toContain("Karim");
  });

  it("keeps the shift open when the cashier signs out, and continues it when they sign back in", async () => {
    const bridge = memoryBridge();
    const first = renderGate(bridge, null, false);
    fireEvent.change(await screen.findByLabelText(/Cash in the drawer/), {
      target: { value: "500" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start selling" }));
    expect(await screen.findByText("selling screen")).toBeTruthy();

    // Signing out removes the selling screen; the shift is not ended or counted.
    first.unmount();
    expect(bridge.rows).toHaveLength(1);
    expect(bridge.rows[0]).toMatchObject({ closedAt: null, countedCashMinor: null });

    // Someone else signs in on the same till meanwhile.
    const other = renderGate(bridge, null, false, { membershipId: OTHER_MEMBER, name: "Omar" });
    expect(await screen.findByText("Omar, count the cash drawer")).toBeTruthy();
    other.unmount();

    // Mona signs back in: straight back to selling in the same shift, no new count.
    renderGate(bridge, null, false);
    expect(await screen.findByText("selling screen")).toBeTruthy();
    expect(screen.queryByText("Mona, count the cash drawer")).toBeNull();
    expect(bridge.rows).toHaveLength(1);
    expect(bridge.rows[0]).toMatchObject({ openingCashMinor: 50_000, closedAt: null });
  });

  it("gives each cashier their own shift on the same till", async () => {
    const bridge = memoryBridge();
    await bridge.open({
      registerId: REGISTER,
      currency: "EGP",
      openingCashMinor: 10_000,
      operatorMembershipId: MEMBER,
      operatorName: "Mona",
      note: null,
    });
    renderGate(bridge, null, false, { membershipId: OTHER_MEMBER, name: "Omar" });
    // Mona's open shift does not let Omar sell: he counts and starts his own.
    expect(await screen.findByText("Omar, count the cash drawer")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Cash in the drawer/), { target: { value: "200" } });
    fireEvent.click(screen.getByRole("button", { name: "Start selling" }));
    expect(await screen.findByText("selling screen")).toBeTruthy();
    expect(bridge.rows.filter((row) => row.closedAt === null)).toHaveLength(2);
  });

  it("stops selling once the shift's business day is over until the drawer is counted", async () => {
    const bridge = memoryBridge();
    const opened = await bridge.open({
      registerId: REGISTER,
      currency: "EGP",
      openingCashMinor: 10_000,
      operatorMembershipId: MEMBER,
      operatorName: "Mona",
      note: null,
    });
    // Opened two days ago: its business day ended long since.
    bridge.rows[0] = { ...opened, openedAt: new Date(Date.now() - 2 * 86_400_000).toISOString() };
    renderGate(bridge, null, false);

    expect(await screen.findByText("The business day is over")).toBeTruthy();
    expect(screen.queryByText("selling screen")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Count and end shift" }));
    fireEvent.change(await screen.findByLabelText(/Cash in the drawer/), {
      target: { value: "100" },
    });
    fireEvent.click(screen.getByRole("button", { name: /End shift with/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Done" }));
    // A new day: the cashier counts the drawer for a new shift.
    expect(await screen.findByText("Mona, count the cash drawer")).toBeTruthy();
    expect(bridge.rows[0]).toMatchObject({ countedCashMinor: 10_000 });
  });

  describe("shift length and shifts per day (SDK 0.80)", () => {
    const HOUR = 3_600_000;
    // A business day that started 12 hours ago, whatever time the tests run.
    const midDay = () => ({
      startHour: new Date(Date.now() - 12 * HOUR).getUTCHours(),
      timeZone: "UTC",
    });
    async function shiftOpenedAgo(bridge: ReturnType<typeof memoryBridge>, hours: number) {
      const opened = await bridge.open({
        registerId: REGISTER,
        currency: "EGP",
        openingCashMinor: 10_000,
        operatorMembershipId: MEMBER,
        operatorName: "Mona",
        note: null,
      });
      bridge.rows[0] = {
        ...opened,
        openedAt: new Date(Date.now() - hours * HOUR).toISOString(),
      };
    }

    it("stops selling when the shift's length is up", async () => {
      setBusinessDay({ ...midDay(), shiftHours: 4 });
      const bridge = memoryBridge();
      await shiftOpenedAgo(bridge, 5);
      renderGate(bridge, null, false);
      expect(await screen.findByText("Your shift time is over")).toBeTruthy();
      expect(screen.queryByText("selling screen")).toBeNull();
      expect(screen.getByRole("button", { name: "Count and end shift" })).toBeTruthy();
    });

    it("keeps selling inside the shift's length", async () => {
      setBusinessDay({ ...midDay(), shiftHours: 8 });
      const bridge = memoryBridge();
      await shiftOpenedAgo(bridge, 5);
      renderGate(bridge, null, false);
      expect(await screen.findByText("selling screen")).toBeTruthy();
    });

    it("lets a sale in progress finish before asking for the count", async () => {
      setBusinessDay({ ...midDay(), shiftHours: 4 });
      const bridge = memoryBridge();
      await shiftOpenedAgo(bridge, 5);
      renderGate(bridge, null, false, undefined, true);
      expect(await screen.findByText("selling screen")).toBeTruthy();
      cleanup();
      renderGate(bridge, null, false, undefined, false);
      expect(await screen.findByText("Your shift time is over")).toBeTruthy();
    });

    it("does not start a second shift the same day when the shop works one a day", async () => {
      setBusinessDay({ ...midDay(), oneShiftPerDay: true });
      const bridge = memoryBridge();
      await shiftOpenedAgo(bridge, 5);
      renderGate(bridge, null, false);
      fireEvent.click(await screen.findByRole("button", { name: /End the shift/ }));
      expect(screen.getByText(/After ending this shift, Mona can’t sell again until/)).toBeTruthy();
      fireEvent.change(screen.getByLabelText(/Cash in the drawer/), { target: { value: "100" } });
      fireEvent.click(screen.getByRole("button", { name: /End shift with/ }));
      fireEvent.click(await screen.findByRole("button", { name: "Done" }));
      expect(await screen.findByText("Mona, your shift for today is done")).toBeTruthy();
      expect(screen.queryByText("selling screen")).toBeNull();

      // A colleague still starts their own shift.
      cleanup();
      renderGate(bridge, null, false, { membershipId: OTHER_MEMBER, name: "Omar" });
      expect(await screen.findByText("Omar, count the cash drawer")).toBeTruthy();

      // Yesterday's shift does not count.
      cleanup();
      const before = businessDayEnd(new Date(Date.now() - 24 * HOUR)).getTime() - 2 * HOUR;
      bridge.rows[0] = {
        ...bridge.rows[0]!,
        openedAt: new Date(before).toISOString(),
        closedAt: new Date(before + HOUR).toISOString(),
      };
      renderGate(bridge, null, false);
      expect(await screen.findByText("Mona, count the cash drawer")).toBeTruthy();
    });

    it("counts a shift ended today on another till, and allows it again when the owner changes the setting", async () => {
      setBusinessDay({ ...midDay(), oneShiftPerDay: true });
      const at = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
      const client = {
        getCurrentCashShift: vi.fn(async () => ({
          shift: null,
          endedToday: { openedAt: at(6), closedAt: at(1) },
        })),
      } as unknown as TenantCommerceClient;
      renderGate(memoryBridge(), client, true);
      expect(await screen.findByText("Mona, your shift for today is done")).toBeTruthy();
      cleanup();
      setBusinessDay(midDay());
      renderGate(memoryBridge(), client, true);
      expect(await screen.findByText("Mona, count the cash drawer")).toBeTruthy();
    });
  });

  it("passes straight through on a till with no local drawer storage", () => {
    render(
      <I18nProvider>
        <ToastProvider>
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
        </ToastProvider>
      </I18nProvider>,
    );
    expect(screen.getByText("selling screen")).toBeTruthy();
  });
});
