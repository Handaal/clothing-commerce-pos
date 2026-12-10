import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));

import { parseMovementInput } from "../../src/main/cash-drawer/ipc";
import { CashDrawerError, CashDrawerStore } from "../../src/main/cash-drawer/store";
import { LocalDatabase } from "../../src/main/offline/database";

const REGISTER = "4b000000-0000-4000-8000-000000000001";
const MEMBER = "2a000012-0000-4000-8000-000000000002";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function makeStore() {
  const directory = mkdtempSync(path.join(os.tmpdir(), "commerce-pos-moves-test-"));
  let clock = new Date("2026-12-09T09:00:00.000Z");
  const now = () => clock;
  const database = new LocalDatabase(path.join(directory, "ledger.sqlite3"), { now });
  cleanups.push(() => {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const store = new CashDrawerStore(database, now);
  return {
    store,
    advance(minutes: number) {
      clock = new Date(clock.getTime() + minutes * 60_000);
    },
  };
}

const openInput = {
  registerId: REGISTER,
  currency: "EGP",
  openingCashMinor: 50_000,
  operatorMembershipId: MEMBER,
  operatorName: "Mona",
  note: null,
};

describe("cash in / cash out on the till", () => {
  it("saves moves on an open shift only, oldest first", () => {
    const { store, advance } = makeStore();
    const shift = store.open(openInput);
    const move = {
      shiftId: shift.id,
      registerId: REGISTER,
      operatorMembershipId: MEMBER,
      operatorName: "Mona",
    };
    store.recordMovement({ ...move, kind: "in", amountMinor: 5_000, reason: "Change" });
    advance(5);
    store.recordMovement({ ...move, kind: "out", amountMinor: 2_000, reason: "Cleaner" });
    expect(store.movements(shift.id).map((m) => [m.kind, m.amountMinor])).toEqual([
      ["in", 5_000],
      ["out", 2_000],
    ]);
    store.close({ ...openInput, shiftId: shift.id, countedCashMinor: 53_000 });
    expect(() =>
      store.recordMovement({ ...move, kind: "in", amountMinor: 1, reason: "Late" }),
    ).toThrow(CashDrawerError);
  });

  it("checks what the screen sends", () => {
    const base = {
      shiftId: "7c000000-0000-4000-8000-000000000001",
      registerId: REGISTER,
      kind: "out",
      amountMinor: 100,
      reason: "  Paid the cleaner  ",
      operatorName: "Mona",
    };
    expect(parseMovementInput(base)).toMatchObject({ reason: "Paid the cleaner", kind: "out" });
    expect(() => parseMovementInput({ ...base, kind: "sideways" })).toThrow();
    expect(() => parseMovementInput({ ...base, amountMinor: 0 })).toThrow();
    expect(() => parseMovementInput({ ...base, reason: " " })).toThrow();
  });
});
