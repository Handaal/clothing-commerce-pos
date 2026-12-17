// Cashier cash drawer shifts (SDK 0.69; per cashier and business day since 0.70). Each signed-in cashier
// counts the cash in the drawer before their first sale of a shift and again when the shift ends; a shift
// belongs to the cashier, not the till, and must end with its business day. The count is saved on this till first (SQLite, main process) so it
// works with or without a connection, then sent to the Commerce API, which works out the cash the drawer
// should hold and the difference. Local rows are operational state only; the server is authoritative for
// expected cash and the difference.

export type CashDrawerSyncPhase = "open" | "close";

/** The signed-in cashier a shift belongs to (the staff member id when known, else the name shown). */
export interface CashDrawerCashier {
  readonly membershipId: string | null;
  readonly name: string;
}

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

export type CashMovementKind = "in" | "out";

/** Cash put into or taken out of the drawer during a shift (SDK 0.71), saved on this till first. */
export interface LocalCashMovement {
  readonly id: string;
  readonly shiftId: string;
  readonly registerId: string;
  readonly kind: CashMovementKind;
  readonly amountMinor: number;
  readonly reason: string;
  readonly occurredAt: string;
  readonly operatorMembershipId: string | null;
  readonly operatorName: string;
  /** SDK 0.86: a staff advance (سلفة) for this staff member; null for every other move. */
  readonly advanceMembershipId: string | null;
  readonly advanceName: string | null;
  readonly syncedAt: string | null;
  readonly lastSyncError: string | null;
}

export interface RecordCashMovementInput {
  readonly shiftId: string;
  readonly registerId: string;
  readonly kind: CashMovementKind;
  readonly amountMinor: number;
  readonly reason: string;
  readonly operatorMembershipId: string | null;
  readonly operatorName: string;
  /** SDK 0.86: a staff advance (سلفة): who got the cash ("out") or handed it back ("in"). */
  readonly advanceMembershipId?: string | null;
  readonly advanceName?: string | null;
}

export interface CashDrawerBridge {
  /** The cashier's open shift saved on this till, if any. */
  current(cashier: CashDrawerCashier): Promise<LocalCashShift | null>;
  open(input: OpenCashShiftInput): Promise<LocalCashShift>;
  close(input: CloseCashShiftInput): Promise<LocalCashShift>;
  adopt(input: AdoptCashShiftInput): Promise<LocalCashShift>;
  /** Shifts whose opening or closing count has not reached the server yet, oldest first. */
  pending(): Promise<readonly LocalCashShift[]>;
  /** The latest shifts on this till, newest first (the offline report). */
  recent(registerId: string, limit: number): Promise<readonly LocalCashShift[]>;
  markSynced(id: string, phase: CashDrawerSyncPhase, serverJson: string): Promise<LocalCashShift>;
  recordSyncError(id: string, message: string): Promise<void>;
  /** SDK 0.71: cash in / cash out on an open shift. */
  recordMovement(input: RecordCashMovementInput): Promise<LocalCashMovement>;
  /** The shift's cash moves, oldest first. */
  movements(shiftId: string): Promise<readonly LocalCashMovement[]>;
  markMovementSynced(id: string, serverJson: string): Promise<void>;
  recordMovementError(id: string, message: string): Promise<void>;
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
  recordMovement: "cash-drawer:record-movement",
  movements: "cash-drawer:movements",
  markMovementSynced: "cash-drawer:mark-movement-synced",
  recordMovementError: "cash-drawer:record-movement-error",
});
