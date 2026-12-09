// Till cash drawer shifts (SDK 0.69). The cashier counts the cash in the drawer before the first sale of a
// shift and again when the shift ends. The count is saved on this till first (SQLite, main process) so it
// works with or without a connection, then sent to the Commerce API, which works out the cash the drawer
// should hold and the difference. Local rows are operational state only; the server is authoritative for
// expected cash and the difference.

export type CashDrawerSyncPhase = "open" | "close";

export interface LocalCashShift {
  readonly id: string;
  readonly registerId: string;
  readonly currency: string;
  readonly openedAt: string;
  readonly openedByMembershipId: string | null;
  readonly openedByName: string;
  readonly openingCashMinor: number;
  readonly openingNote: string | null;
  readonly closedAt: string | null;
  readonly closedByMembershipId: string | null;
  readonly closedByName: string | null;
  readonly countedCashMinor: number | null;
  readonly closingNote: string | null;
  /** Set once the server accepted the opening / the closing count. */
  readonly openSyncedAt: string | null;
  readonly closeSyncedAt: string | null;
  /** Last refusal from the server (kept so the cashier and owner can see a count that did not go). */
  readonly lastSyncError: string | null;
  /** The server's latest view of the shift (expected cash and difference), as JSON. */
  readonly serverJson: string | null;
}

export interface OpenCashShiftInput {
  readonly registerId: string;
  readonly currency: string;
  readonly openingCashMinor: number;
  readonly operatorMembershipId: string | null;
  readonly operatorName: string;
  readonly note: string | null;
}

export interface CloseCashShiftInput {
  readonly registerId: string;
  readonly shiftId: string;
  readonly countedCashMinor: number;
  readonly operatorMembershipId: string | null;
  readonly operatorName: string;
  readonly note: string | null;
}

/** A shift the server already holds (picked up when this till lost its local copy). */
export interface AdoptCashShiftInput {
  readonly id: string;
  readonly registerId: string;
  readonly currency: string;
  readonly openedAt: string;
  readonly openedByMembershipId: string | null;
  readonly openedByName: string;
  readonly openingCashMinor: number;
  readonly serverJson: string;
}

export interface CashDrawerBridge {
  current(registerId: string): Promise<LocalCashShift | null>;
  open(input: OpenCashShiftInput): Promise<LocalCashShift>;
  close(input: CloseCashShiftInput): Promise<LocalCashShift>;
  adopt(input: AdoptCashShiftInput): Promise<LocalCashShift>;
  /** Shifts whose opening or closing count has not reached the server yet, oldest first. */
  pending(): Promise<readonly LocalCashShift[]>;
  /** The latest shifts on this till, newest first (the offline report). */
  recent(registerId: string, limit: number): Promise<readonly LocalCashShift[]>;
  markSynced(id: string, phase: CashDrawerSyncPhase, serverJson: string): Promise<LocalCashShift>;
  recordSyncError(id: string, message: string): Promise<void>;
}

export const CASH_DRAWER_IPC_CHANNELS = Object.freeze({
  current: "cash-drawer:current",
  open: "cash-drawer:open",
  close: "cash-drawer:close",
  adopt: "cash-drawer:adopt",
  pending: "cash-drawer:pending",
  recent: "cash-drawer:recent",
  markSynced: "cash-drawer:mark-synced",
  recordSyncError: "cash-drawer:record-sync-error",
});
