import { ApiNetworkError } from "@shifted/clothing-commerce-sdk";
import { describe, expect, it, vi } from "vitest";

import type { CashDrawerBridge, LocalCashMovement, LocalCashShift } from "../../shared/cash-drawer";
import { syncCashDrawer } from "./sync";

const SHIFT = "7c000000-0000-4000-8000-000000000001";
const REGISTER = "4b000000-0000-4000-8000-000000000001";

function setup(movements: Partial<LocalCashMovement>[]) {
  const shift = {
    id: SHIFT,
    registerId: REGISTER,
    openedAt: "2026-12-09T09:00:00.000Z",
    openingCashMinor: 50_000,
    openingNote: null,
    openedByMembershipId: null,
    closedAt: "2026-12-09T17:00:00.000Z",
    countedCashMinor: 48_000,
    closingNote: null,
    closedByMembershipId: null,
    openSyncedAt: null,
    closeSyncedAt: null,
    lastSyncError: null,
  } as unknown as LocalCashShift;
  const moves = movements.map(
    (m, i) =>
      ({
        id: `7d000000-0000-4000-8000-00000000000${i + 1}`,
        shiftId: SHIFT,
        registerId: REGISTER,
        kind: "out",
        amountMinor: 2_000,
        reason: "Supplies",
        occurredAt: "2026-12-09T12:00:00.000Z",
        operatorMembershipId: null,
        syncedAt: null,
        lastSyncError: null,
        ...m,
      }) as LocalCashMovement,
  );
  const bridge = {
    pending: vi.fn(async () => [shift]),
    movements: vi.fn(async () => moves),
    markSynced: vi.fn(async () => shift),
    recordSyncError: vi.fn(async () => undefined),
    markMovementSynced: vi.fn(async () => undefined),
    recordMovementError: vi.fn(async () => undefined),
  } as unknown as CashDrawerBridge;
  return { bridge };
}

describe("sending cash in / out with the shift", () => {
  it("sends the opening, then each move, then the closing", async () => {
    const { bridge } = setup([{}, { syncedAt: "2026-12-09T12:01:00.000Z" }]);
    const calls: string[] = [];
    const client = {
      openCashShift: vi.fn(async () => (calls.push("open"), { id: SHIFT })),
      recordCashMovement: vi.fn(async () => (calls.push("move"), { id: SHIFT })),
      closeCashShift: vi.fn(async () => (calls.push("close"), { id: SHIFT })),
    } as unknown as Parameters<typeof syncCashDrawer>[1];
    const result = await syncCashDrawer(bridge, client);
    // The already-sent move is skipped.
    expect(calls).toEqual(["open", "move", "close"]);
    expect(result).toEqual({ sent: 3, refused: 0, offline: false });
    expect(bridge.markMovementSynced).toHaveBeenCalledTimes(1);
  });

  it("keeps a refused move with the reason and still sends the closing", async () => {
    const { bridge } = setup([{}]);
    const client = {
      openCashShift: vi.fn(async () => ({ id: SHIFT })),
      recordCashMovement: vi.fn(async () => {
        throw new Error("Outside the shift.");
      }),
      closeCashShift: vi.fn(async () => ({ id: SHIFT })),
    } as unknown as Parameters<typeof syncCashDrawer>[1];
    const result = await syncCashDrawer(bridge, client);
    expect(result).toEqual({ sent: 2, refused: 1, offline: false });
    expect(bridge.recordMovementError).toHaveBeenCalledWith(
      "7d000000-0000-4000-8000-000000000001",
      "Outside the shift.",
    );
  });

  it("stops without the closing when the network drops during a move", async () => {
    const { bridge } = setup([{}]);
    const client = {
      openCashShift: vi.fn(async () => ({ id: SHIFT })),
      recordCashMovement: vi.fn(async () => {
        throw new ApiNetworkError("offline");
      }),
      closeCashShift: vi.fn(async () => ({ id: SHIFT })),
    } as unknown as Parameters<typeof syncCashDrawer>[1];
    const result = await syncCashDrawer(bridge, client);
    expect(result).toEqual({ sent: 1, refused: 0, offline: true });
    expect(client.closeCashShift).not.toHaveBeenCalled();
  });
});
