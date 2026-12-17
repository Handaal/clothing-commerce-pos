import {
  ApiNetworkError,
  CashShiftSchema,
  type CashShift,
  type TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";

import type { CashDrawerBridge, CashDrawerCashier, LocalCashShift } from "../../shared/cash-drawer";

// Sends the till's saved drawer counts to the API, oldest first: a shift's opening before its closing.
// The shift id and times were made on this till, so the API recognises a repeat (exact replay) and the
// order survives restarts and offline periods. A network failure stops the run (try again later); a
// refusal is recorded on that shift and the next one is still sent.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface CashDrawerSyncResult {
  readonly sent: number;
  readonly refused: number;
  readonly offline: boolean;
}

function operatorField(id: string | null): { operatorMembershipId?: string } {
  return id && UUID.test(id) ? { operatorMembershipId: id } : {};
}

function message(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "The server refused the count.";
}

export async function syncCashDrawer(
  bridge: CashDrawerBridge,
  client: TenantCommerceClient,
): Promise<CashDrawerSyncResult> {
  let sent = 0;
  let refused = 0;
  for (const shift of await bridge.pending()) {
    try {
      if (!shift.openSyncedAt) {
        const server = await client.openCashShift(shift.id, {
          registerId: shift.registerId,
          openedAt: shift.openedAt,
          openingCashMinor: shift.openingCashMinor,
          note: shift.openingNote,
          ...operatorField(shift.openedByMembershipId),
        });
        await bridge.markSynced(shift.id, "open", JSON.stringify(server));
        sent += 1;
      }
      // Cash in / out after the opening and before the closing, so the expected cash counts them.
      for (const move of await bridge.movements(shift.id)) {
        if (move.syncedAt || move.lastSyncError) continue;
        try {
          const server = await client.recordCashMovement(shift.id, move.id, {
            registerId: move.registerId,
            kind: move.kind,
            amountMinor: move.amountMinor,
            reason: move.reason,
            occurredAt: move.occurredAt,
            ...operatorField(move.operatorMembershipId),
            ...(move.advanceMembershipId
              ? { advanceForMembershipId: move.advanceMembershipId }
              : {}),
          });
          await bridge.markMovementSynced(move.id, JSON.stringify(server));
          sent += 1;
        } catch (error) {
          if (error instanceof ApiNetworkError) throw error;
          refused += 1;
          await bridge.recordMovementError(move.id, message(error)).catch(() => undefined);
        }
      }
      if (shift.closedAt !== null && shift.countedCashMinor !== null && !shift.closeSyncedAt) {
        const server = await client.closeCashShift(shift.id, {
          registerId: shift.registerId,
          closedAt: shift.closedAt,
          countedCashMinor: shift.countedCashMinor,
          note: shift.closingNote,
          ...operatorField(shift.closedByMembershipId),
        });
        await bridge.markSynced(shift.id, "close", JSON.stringify(server));
        sent += 1;
      }
    } catch (error) {
      if (error instanceof ApiNetworkError) return { sent, refused, offline: true };
      refused += 1;
      await bridge.recordSyncError(shift.id, message(error)).catch(() => undefined);
    }
  }
  return { sent, refused, offline: false };
}

export interface ServerShiftState {
  /** The cashier's open shift, now saved on this till too. */
  readonly shift: LocalCashShift | null;
  /** With no open shift: the one they already ended this business day, on any till (SDK 0.80). */
  readonly endedToday: CashShift | null;
}

/**
 * If this till has no open shift saved for the cashier but the server holds one (they started it on
 * another till, or this till's local database was replaced), take the server's shift in so the cashier is
 * not asked to count again mid-shift. Also says whether they already worked a shift today elsewhere.
 */
export async function adoptServerShift(
  bridge: CashDrawerBridge,
  client: TenantCommerceClient,
  registerId: string,
  cashier: CashDrawerCashier,
): Promise<ServerShiftState> {
  const { shift, endedToday = null } = await client.getCurrentCashShift(
    registerId,
    cashier.membershipId && UUID.test(cashier.membershipId) ? cashier.membershipId : null,
  );
  if (!shift) return { shift: null, endedToday };
  const adopted = await bridge.adopt({
    id: shift.id,
    registerId: shift.registerId,
    currency: shift.currency,
    openedAt: shift.openedAt,
    openedByMembershipId: shift.openedByMembershipId,
    openedByName: shift.openedByName ?? "—",
    openingCashMinor: shift.openingCashMinor,
    serverJson: JSON.stringify(shift),
  });
  return { shift: adopted.closedAt === null ? adopted : null, endedToday: null };
}

/** The server's latest view of a saved shift (expected cash and difference), if it has answered. */
export function serverView(shift: LocalCashShift): CashShift | null {
  if (!shift.serverJson) return null;
  try {
    const parsed = CashShiftSchema.safeParse(JSON.parse(shift.serverJson));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
