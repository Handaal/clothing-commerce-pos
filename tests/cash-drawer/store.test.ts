import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));

import { parseAdoptInput, parseCloseInput, parseOpenInput } from "../../src/main/cash-drawer/ipc";
import { CashDrawerError, CashDrawerStore } from "../../src/main/cash-drawer/store";
import { LocalDatabase } from "../../src/main/offline/database";

const REGISTER = "4b000000-0000-4000-8000-000000000001";
const OTHER_REGISTER = "4b000000-0000-4000-8000-000000000002";
const MEMBER = "2a000012-0000-4000-8000-000000000002";
const OTHER_MEMBER = "2a000012-0000-4000-8000-000000000003";
const MONA = { membershipId: MEMBER, name: "Mona" };

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function makeStore(start = "2026-12-08T09:00:00.000Z") {
  const directory = mkdtempSync(path.join(os.tmpdir(), "commerce-pos-drawer-test-"));
  let clock = new Date(start);
  const now = () => clock;
  const database = new LocalDatabase(path.join(directory, "ledger.sqlite3"), { now });
  cleanups.push(() => {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return {
    store: new CashDrawerStore(database, now),
    advance(minutes: number) {
      clock = new Date(clock.getTime() + minutes * 60_000);
    },
  };
}

const open = {
  registerId: REGISTER,
  currency: "EGP",
  openingCashMinor: 50_000,
  operatorMembershipId: MEMBER,
  operatorName: "Mona",
  note: null,
};

describe("cashier cash drawer store", () => {
  it("keeps one open shift per cashier and saves the closing count", () => {
    const { store, advance } = makeStore();
    expect(store.current(MONA)).toBeNull();
    const shift = store.open(open);
    expect(shift).toMatchObject({
      registerId: REGISTER,
      openingCashMinor: 50_000,
      openedByName: "Mona",
      closedAt: null,
      openSyncedAt: null,
    });
    expect(() => store.open(open)).toThrow(CashDrawerError);
    // Mona cannot open a second shift on another till either: the shift is hers, not the till's.
    expect(() => store.open({ ...open, registerId: OTHER_REGISTER })).toThrow(/SHIFT_ALREADY_OPEN/);
    // Another cashier opens their own shift on the same till.
    const omar = store.open({ ...open, operatorMembershipId: OTHER_MEMBER, operatorName: "Omar" });
    expect(store.current({ membershipId: OTHER_MEMBER, name: "Omar" })?.id).toBe(omar.id);
    expect(store.current(MONA)?.id).toBe(shift.id);
    // A cashier without a staff id (offline unlock) is told apart by name.
    const guest = store.open({ ...open, operatorMembershipId: null, operatorName: "Sara" });
    expect(store.current({ membershipId: null, name: "Sara" })?.id).toBe(guest.id);
    expect(store.current({ membershipId: null, name: "Mona" })).toBeNull();

    advance(480);
    const closed = store.close({
      registerId: REGISTER,
      shiftId: shift.id,
      countedCashMinor: 61_500,
      operatorMembershipId: null,
      operatorName: "Omar",
      note: "short 5",
    });
    expect(closed).toMatchObject({
      countedCashMinor: 61_500,
      closedByName: "Omar",
      closingNote: "short 5",
      closedAt: "2026-12-08T17:00:00.000Z",
    });
    expect(store.current(MONA)).toBeNull();
    expect(store.current({ membershipId: OTHER_MEMBER, name: "Omar" })?.id).toBe(omar.id);
    expect(() =>
      store.close({
        registerId: REGISTER,
        shiftId: shift.id,
        countedCashMinor: 1,
        operatorMembershipId: null,
        operatorName: "Omar",
        note: null,
      }),
    ).toThrow(/NO_OPEN_SHIFT/);
  });

  it("lists what still has to be sent, oldest first, and records the server's answer", () => {
    const { store, advance } = makeStore();
    const first = store.open(open);
    advance(10);
    store.close({ ...open, shiftId: first.id, countedCashMinor: 50_000 });
    advance(10);
    const second = store.open(open);
    expect(store.pending().map((item) => item.id)).toEqual([first.id, second.id]);

    store.markSynced(first.id, "open", '{"id":"x"}');
    expect(store.pending().map((item) => item.id)).toEqual([first.id, second.id]);
    store.markSynced(first.id, "close", '{"id":"y"}');
    expect(store.pending().map((item) => item.id)).toEqual([second.id]);
    expect(() => store.markSynced(second.id, "close", "{}")).toThrow(/NO_OPEN_SHIFT/);

    store.recordSyncError(second.id, "refused");
    expect(store.pending()[0]?.lastSyncError).toBe("refused");
    store.markSynced(second.id, "open", "{}");
    expect(store.pending()).toEqual([]);
    expect(store.recent(REGISTER, 5).map((item) => item.id)).toEqual([second.id, first.id]);
  });

  it("takes in the server's open shift after the local copy was lost, once", () => {
    const { store } = makeStore();
    const input = {
      id: "7c000000-0000-4000-8000-000000000009",
      registerId: REGISTER,
      currency: "EGP",
      openedAt: "2026-12-08T08:00:00.000Z",
      openedByMembershipId: MEMBER,
      openedByName: "Mona",
      openingCashMinor: 20_000,
      serverJson: "{}",
    };
    const adopted = store.adopt(input);
    expect(adopted.openSyncedAt).not.toBeNull();
    expect(store.pending()).toEqual([]);
    expect(store.adopt(input).id).toBe(input.id);
    expect(() => store.adopt({ ...input, id: "7c000000-0000-4000-8000-00000000000a" })).toThrow(
      /SHIFT_ALREADY_OPEN/,
    );
  });
});

describe("till cash drawer input checks", () => {
  it("accepts a whole, non-negative amount and trims text", () => {
    expect(parseOpenInput({ ...open, operatorName: "  Mona ", note: "  " })).toMatchObject({
      operatorName: "Mona",
      note: null,
      openingCashMinor: 50_000,
    });
    expect(() => parseOpenInput({ ...open, openingCashMinor: -1 })).toThrow();
    expect(() => parseOpenInput({ ...open, openingCashMinor: 1.5 })).toThrow();
    expect(() => parseOpenInput({ ...open, currency: "egp" })).toThrow();
    expect(() => parseOpenInput({ ...open, registerId: "till-1" })).toThrow();
    expect(() => parseOpenInput({ ...open, operatorName: "" })).toThrow();
    expect(() => parseOpenInput(null)).toThrow();
  });

  it("checks the close and adopt inputs", () => {
    const shiftId = "7c000000-0000-4000-8000-000000000009";
    expect(parseCloseInput({ ...open, shiftId, countedCashMinor: 0 }).countedCashMinor).toBe(0);
    expect(() => parseCloseInput({ ...open, shiftId: "x", countedCashMinor: 0 })).toThrow();
    expect(() =>
      parseAdoptInput({
        id: shiftId,
        registerId: REGISTER,
        currency: "EGP",
        openedAt: "not a date",
        openedByName: "Mona",
        openingCashMinor: 0,
        serverJson: "{}",
      }),
    ).toThrow(/openedAt/);
  });
});
