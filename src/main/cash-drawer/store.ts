import { randomUUID } from "node:crypto";

import type {
  AdoptCashShiftInput,
  CashDrawerCashier,
  CashDrawerSyncPhase,
  CloseCashShiftInput,
  LocalCashMovement,
  LocalCashShift,
  OpenCashShiftInput,
  RecordCashMovementInput,
} from "../../shared/cash-drawer";
import type { LocalDatabase } from "../offline/database";

/** Thrown for a refused drawer action; `code` reaches the renderer as `CASH_DRAWER:<code>`. */
export class CashDrawerError extends Error {
  constructor(readonly code: "SHIFT_ALREADY_OPEN" | "NO_OPEN_SHIFT" | "SHIFT_NOT_FOUND") {
    super(code);
    this.name = "CashDrawerError";
  }
}

interface Row {
  id: string;
  register_id: string;
  currency: string;
  opened_at: string;
  opened_by_membership_id: string | null;
  opened_by_name: string;
  opening_cash_minor: number;
  opening_note: string | null;
  closed_at: string | null;
  closed_by_membership_id: string | null;
  closed_by_name: string | null;
  counted_cash_minor: number | null;
  closing_note: string | null;
  open_synced_at: string | null;
  close_synced_at: string | null;
  last_sync_error: string | null;
  server_json: string | null;
}

interface MovementRow {
  id: string;
  shift_id: string;
  register_id: string;
  kind: "in" | "out";
  amount_minor: number;
  reason: string;
  occurred_at: string;
  operator_membership_id: string | null;
  operator_name: string;
  advance_membership_id: string | null;
  advance_name: string | null;
  synced_at: string | null;
  last_sync_error: string | null;
}

function movementView(row: MovementRow): LocalCashMovement {
  return {
    id: row.id,
    shiftId: row.shift_id,
    registerId: row.register_id,
    kind: row.kind,
    amountMinor: Number(row.amount_minor),
    reason: row.reason,
    occurredAt: row.occurred_at,
    operatorMembershipId: row.operator_membership_id,
    operatorName: row.operator_name,
    advanceMembershipId: row.advance_membership_id ?? null,
    advanceName: row.advance_name ?? null,
    syncedAt: row.synced_at,
    lastSyncError: row.last_sync_error,
  };
}

function view(row: Row): LocalCashShift {
  return {
    id: row.id,
    registerId: row.register_id,
    currency: row.currency,
    openedAt: row.opened_at,
    openedByMembershipId: row.opened_by_membership_id,
    openedByName: row.opened_by_name,
    openingCashMinor: Number(row.opening_cash_minor),
    openingNote: row.opening_note,
    closedAt: row.closed_at,
    closedByMembershipId: row.closed_by_membership_id,
    closedByName: row.closed_by_name,
    countedCashMinor: row.counted_cash_minor === null ? null : Number(row.counted_cash_minor),
    closingNote: row.closing_note,
    openSyncedAt: row.open_synced_at,
    closeSyncedAt: row.close_synced_at,
    lastSyncError: row.last_sync_error,
    serverJson: row.server_json,
  };
}

/**
 * Device-local cashier cash drawer shifts. The opening and closing counts are written here first, so the
 * cashier can start and end a shift with or without a connection; the renderer then sends them to the API
 * in order (open, then close) and records the server's answer. One open shift per cashier: several
 * cashiers may each have their own shift on this till.
 */
export class CashDrawerStore {
  constructor(
    private readonly database: LocalDatabase,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private get connection() {
    return this.database.connection;
  }

  private find(id: string): Row | undefined {
    return this.connection.prepare("SELECT * FROM local_cash_shift WHERE id = ?").get(id) as
      Row | undefined;
  }

  private require(id: string): Row {
    const row = this.find(id);
    if (!row) throw new CashDrawerError("SHIFT_NOT_FOUND");
    return row;
  }

  current(cashier: CashDrawerCashier): LocalCashShift | null {
    // A cashier is their staff id; without one (an offline unlock that had no id) the name shown.
    const row = (
      cashier.membershipId
        ? this.connection
            .prepare(
              `SELECT * FROM local_cash_shift WHERE opened_by_membership_id = ? AND closed_at IS NULL
               ORDER BY opened_at DESC LIMIT 1`,
            )
            .get(cashier.membershipId)
        : this.connection
            .prepare(
              `SELECT * FROM local_cash_shift WHERE opened_by_membership_id IS NULL
                 AND opened_by_name = ? AND closed_at IS NULL ORDER BY opened_at DESC LIMIT 1`,
            )
            .get(cashier.name)
    ) as Row | undefined;
    return row ? view(row) : null;
  }

  private cashierOf(input: { operatorMembershipId: string | null; operatorName: string }) {
    return { membershipId: input.operatorMembershipId, name: input.operatorName };
  }

  open(input: OpenCashShiftInput): LocalCashShift {
    return this.database.transaction(() => {
      if (this.current(this.cashierOf(input))) throw new CashDrawerError("SHIFT_ALREADY_OPEN");
      const id = randomUUID();
      const at = this.now().toISOString();
      this.connection
        .prepare(
          `INSERT INTO local_cash_shift(id, register_id, currency, opened_at, opened_by_membership_id,
             opened_by_name, opening_cash_minor, opening_note, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.registerId,
          input.currency,
          at,
          input.operatorMembershipId,
          input.operatorName,
          input.openingCashMinor,
          input.note,
          at,
          at,
        );
      return view(this.require(id));
    });
  }

  close(input: CloseCashShiftInput): LocalCashShift {
    return this.database.transaction(() => {
      // The shift is the cashier's; it may be ended on this till by them or a colleague counting for them.
      const row = this.find(input.shiftId);
      if (!row || row.closed_at !== null) throw new CashDrawerError("NO_OPEN_SHIFT");
      const at = this.now().toISOString();
      this.connection
        .prepare(
          `UPDATE local_cash_shift SET closed_at = ?, closed_by_membership_id = ?, closed_by_name = ?,
             counted_cash_minor = ?, closing_note = ?, updated_at = ? WHERE id = ?`,
        )
        .run(
          at,
          input.operatorMembershipId,
          input.operatorName,
          input.countedCashMinor,
          input.note,
          at,
          input.shiftId,
        );
      return view(this.require(input.shiftId));
    });
  }

  /** Take in an open shift the server holds for this till but this database does not (lost local copy). */
  adopt(input: AdoptCashShiftInput): LocalCashShift {
    return this.database.transaction(() => {
      const known = this.find(input.id);
      if (known) return view(known);
      if (this.current({ membershipId: input.openedByMembershipId, name: input.openedByName }))
        throw new CashDrawerError("SHIFT_ALREADY_OPEN");
      const at = this.now().toISOString();
      this.connection
        .prepare(
          `INSERT INTO local_cash_shift(id, register_id, currency, opened_at, opened_by_membership_id,
             opened_by_name, opening_cash_minor, open_synced_at, server_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.id,
          input.registerId,
          input.currency,
          input.openedAt,
          input.openedByMembershipId,
          input.openedByName,
          input.openingCashMinor,
          at,
          input.serverJson,
          at,
          at,
        );
      return view(this.require(input.id));
    });
  }

  pending(): readonly LocalCashShift[] {
    return (
      this.connection
        .prepare(
          `SELECT * FROM local_cash_shift
           WHERE open_synced_at IS NULL OR (closed_at IS NOT NULL AND close_synced_at IS NULL)
              OR EXISTS (SELECT 1 FROM local_cash_movement m
                         WHERE m.shift_id = local_cash_shift.id AND m.synced_at IS NULL
                           AND m.last_sync_error IS NULL)
           ORDER BY opened_at, id`,
        )
        .all() as unknown as Row[]
    ).map(view);
  }

  recent(registerId: string, limit: number): readonly LocalCashShift[] {
    return (
      this.connection
        .prepare(
          "SELECT * FROM local_cash_shift WHERE register_id = ? ORDER BY opened_at DESC, id LIMIT ?",
        )
        .all(registerId, Math.max(1, Math.min(200, Math.trunc(limit)))) as unknown as Row[]
    ).map(view);
  }

  markSynced(id: string, phase: CashDrawerSyncPhase, serverJson: string): LocalCashShift {
    const row = this.require(id);
    const at = this.now().toISOString();
    if (phase === "close" && row.closed_at === null) throw new CashDrawerError("NO_OPEN_SHIFT");
    this.connection
      .prepare(
        `UPDATE local_cash_shift SET ${phase === "open" ? "open_synced_at" : "close_synced_at"} = ?,
           server_json = ?, last_sync_error = NULL, updated_at = ? WHERE id = ?`,
      )
      .run(at, serverJson, at, id);
    return view(this.require(id));
  }

  /** Cash in / cash out on an open shift (the shift may be anyone's; the operator is who handed it). */
  recordMovement(input: RecordCashMovementInput): LocalCashMovement {
    return this.database.transaction(() => {
      const shift = this.find(input.shiftId);
      if (!shift || shift.closed_at !== null) throw new CashDrawerError("NO_OPEN_SHIFT");
      const id = randomUUID();
      const at = this.now().toISOString();
      this.connection
        .prepare(
          `INSERT INTO local_cash_movement(id, shift_id, register_id, kind, amount_minor, reason,
             occurred_at, operator_membership_id, operator_name, created_at, advance_membership_id,
             advance_name)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.shiftId,
          input.registerId,
          input.kind,
          input.amountMinor,
          input.reason,
          at,
          input.operatorMembershipId,
          input.operatorName,
          at,
          input.advanceMembershipId ?? null,
          input.advanceMembershipId ? (input.advanceName ?? null) : null,
        );
      return movementView(
        this.connection
          .prepare("SELECT * FROM local_cash_movement WHERE id = ?")
          .get(id) as unknown as MovementRow,
      );
    });
  }

  movements(shiftId: string): readonly LocalCashMovement[] {
    return (
      this.connection
        .prepare("SELECT * FROM local_cash_movement WHERE shift_id = ? ORDER BY occurred_at, id")
        .all(shiftId) as unknown as MovementRow[]
    ).map(movementView);
  }

  /** The server took a cash move; keep its latest view of the shift. */
  markMovementSynced(id: string, serverJson: string): void {
    const row = this.connection
      .prepare("SELECT shift_id FROM local_cash_movement WHERE id = ?")
      .get(id) as { shift_id: string } | undefined;
    if (!row) throw new CashDrawerError("SHIFT_NOT_FOUND");
    const at = this.now().toISOString();
    this.database.transaction(() => {
      this.connection
        .prepare(
          "UPDATE local_cash_movement SET synced_at = ?, last_sync_error = NULL WHERE id = ?",
        )
        .run(at, id);
      this.connection
        .prepare("UPDATE local_cash_shift SET server_json = ?, updated_at = ? WHERE id = ?")
        .run(serverJson, at, row.shift_id);
    });
  }

  recordMovementError(id: string, message: string): void {
    this.connection
      .prepare("UPDATE local_cash_movement SET last_sync_error = ? WHERE id = ?")
      .run(message.slice(0, 500), id);
  }

  recordSyncError(id: string, message: string): void {
    this.require(id);
    this.connection
      .prepare("UPDATE local_cash_shift SET last_sync_error = ?, updated_at = ? WHERE id = ?")
      .run(message.slice(0, 500), this.now().toISOString(), id);
  }
}
