import { randomUUID } from "node:crypto";

import type {
  AdoptCashShiftInput,
  CashDrawerSyncPhase,
  CloseCashShiftInput,
  LocalCashShift,
  OpenCashShiftInput,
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
 * Device-local till cash drawer shifts. The opening and closing counts are written here first, so the
 * cashier can start and end a shift with or without a connection; the renderer then sends them to the API
 * in order (open, then close) and records the server's answer. One open shift per till.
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

  current(registerId: string): LocalCashShift | null {
    const row = this.connection
      .prepare(
        "SELECT * FROM local_cash_shift WHERE register_id = ? AND closed_at IS NULL ORDER BY opened_at DESC LIMIT 1",
      )
      .get(registerId) as Row | undefined;
    return row ? view(row) : null;
  }

  open(input: OpenCashShiftInput): LocalCashShift {
    return this.database.transaction(() => {
      if (this.current(input.registerId)) throw new CashDrawerError("SHIFT_ALREADY_OPEN");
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
      const row = this.find(input.shiftId);
      if (!row || row.register_id !== input.registerId || row.closed_at !== null)
        throw new CashDrawerError("NO_OPEN_SHIFT");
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
      if (this.current(input.registerId)) throw new CashDrawerError("SHIFT_ALREADY_OPEN");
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

  recordSyncError(id: string, message: string): void {
    this.require(id);
    this.connection
      .prepare("UPDATE local_cash_shift SET last_sync_error = ?, updated_at = ? WHERE id = ?")
      .run(message.slice(0, 500), this.now().toISOString(), id);
  }
}
