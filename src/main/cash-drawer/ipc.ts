import { ipcMain, type IpcMainInvokeEvent } from "electron";

import {
  CASH_DRAWER_IPC_CHANNELS,
  type AdoptCashShiftInput,
  type CashDrawerCashier,
  type CashDrawerSyncPhase,
  type CloseCashShiftInput,
  type OpenCashShiftInput,
  type RecordCashMovementInput,
} from "../../shared/cash-drawer";
import { isAllowedRendererNavigation } from "../renderer-origin";
import { CashDrawerError, type CashDrawerStore } from "./store";

// Fixed allowlist for the till cash drawer. Every value from the renderer is validated here.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_MINOR = Number.MAX_SAFE_INTEGER;

function assertTrustedSender(event: IpcMainInvokeEvent, rendererUrl: string): void {
  if (!event.senderFrame || !isAllowedRendererNavigation(event.senderFrame.url, rendererUrl)) {
    throw new Error("Cash drawer IPC rejected an untrusted renderer origin.");
  }
}

function uuid(value: unknown, field: string): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new TypeError(`${field} is invalid.`);
  return value.toLowerCase();
}

function optionalUuid(value: unknown, field: string): string | null {
  return value === null || value === undefined ? null : uuid(value, field);
}

function amount(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > MAX_MINOR)
    throw new TypeError(`${field} is invalid.`);
  return value;
}

function text(value: unknown, field: string, maximumLength: number): string {
  if (typeof value !== "string" || value.trim().length === 0)
    throw new TypeError(`${field} is required.`);
  return value.trim().slice(0, maximumLength);
}

function note(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new TypeError("note is invalid.");
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed.slice(0, 500);
}

function currency(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Z]{3}$/.test(value))
    throw new TypeError("currency is invalid.");
  return value;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object") throw new TypeError("Cash drawer input is invalid.");
  return value as Record<string, unknown>;
}

export function parseCashier(value: unknown): CashDrawerCashier {
  const input = record(value);
  return {
    membershipId: optionalUuid(input.membershipId, "membershipId"),
    name: text(input.name, "name", 120),
  };
}

export function parseOpenInput(value: unknown): OpenCashShiftInput {
  const input = record(value);
  return {
    registerId: uuid(input.registerId, "registerId"),
    currency: currency(input.currency),
    openingCashMinor: amount(input.openingCashMinor, "openingCashMinor"),
    operatorMembershipId: optionalUuid(input.operatorMembershipId, "operatorMembershipId"),
    operatorName: text(input.operatorName, "operatorName", 120),
    note: note(input.note),
  };
}

export function parseCloseInput(value: unknown): CloseCashShiftInput {
  const input = record(value);
  return {
    registerId: uuid(input.registerId, "registerId"),
    shiftId: uuid(input.shiftId, "shiftId"),
    countedCashMinor: amount(input.countedCashMinor, "countedCashMinor"),
    operatorMembershipId: optionalUuid(input.operatorMembershipId, "operatorMembershipId"),
    operatorName: text(input.operatorName, "operatorName", 120),
    note: note(input.note),
  };
}

export function parseAdoptInput(value: unknown): AdoptCashShiftInput {
  const input = record(value);
  const openedAt = text(input.openedAt, "openedAt", 40);
  if (Number.isNaN(Date.parse(openedAt))) throw new TypeError("openedAt is invalid.");
  const serverJson = text(input.serverJson, "serverJson", 20_000);
  return {
    id: uuid(input.id, "id"),
    registerId: uuid(input.registerId, "registerId"),
    currency: currency(input.currency),
    openedAt,
    openedByMembershipId: optionalUuid(input.openedByMembershipId, "openedByMembershipId"),
    openedByName: text(input.openedByName, "openedByName", 120),
    openingCashMinor: amount(input.openingCashMinor, "openingCashMinor"),
    serverJson,
  };
}

export function parseMovementInput(value: unknown): RecordCashMovementInput {
  const input = record(value);
  if (input.kind !== "in" && input.kind !== "out") throw new TypeError("kind is invalid.");
  const amountMinor = amount(input.amountMinor, "amountMinor");
  if (amountMinor < 1) throw new TypeError("amountMinor is invalid.");
  return {
    shiftId: uuid(input.shiftId, "shiftId"),
    registerId: uuid(input.registerId, "registerId"),
    kind: input.kind,
    amountMinor,
    reason: text(input.reason, "reason", 200),
    operatorMembershipId: optionalUuid(input.operatorMembershipId, "operatorMembershipId"),
    operatorName: text(input.operatorName, "operatorName", 120),
    advanceMembershipId: optionalUuid(input.advanceMembershipId, "advanceMembershipId"),
    advanceName:
      input.advanceName === undefined || input.advanceName === null
        ? null
        : text(input.advanceName, "advanceName", 120),
  };
}

function phase(value: unknown): CashDrawerSyncPhase {
  if (value !== "open" && value !== "close") throw new TypeError("phase is invalid.");
  return value;
}

function run<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof CashDrawerError) throw new Error(`CASH_DRAWER:${error.code}`);
    throw error;
  }
}

export function registerCashDrawerIpc(
  getStore: () => CashDrawerStore | undefined,
  rendererUrl: string,
): void {
  const handle = <T extends unknown[], R>(
    channel: string,
    operation: (store: CashDrawerStore, ...arguments_: T) => R,
  ) => {
    ipcMain.handle(channel, (event, ...arguments_: T) => {
      assertTrustedSender(event, rendererUrl);
      const store = getStore();
      if (!store) throw new Error("The till's local database is unavailable.");
      return run(() => operation(store, ...arguments_));
    });
  };

  handle(CASH_DRAWER_IPC_CHANNELS.current, (store, cashier: unknown) =>
    store.current(parseCashier(cashier)),
  );
  handle(CASH_DRAWER_IPC_CHANNELS.open, (store, input: unknown) =>
    store.open(parseOpenInput(input)),
  );
  handle(CASH_DRAWER_IPC_CHANNELS.close, (store, input: unknown) =>
    store.close(parseCloseInput(input)),
  );
  handle(CASH_DRAWER_IPC_CHANNELS.adopt, (store, input: unknown) =>
    store.adopt(parseAdoptInput(input)),
  );
  handle(CASH_DRAWER_IPC_CHANNELS.pending, (store) => store.pending());
  handle(CASH_DRAWER_IPC_CHANNELS.recent, (store, registerId: unknown, limit: unknown) =>
    store.recent(uuid(registerId, "registerId"), typeof limit === "number" ? limit : 30),
  );
  handle(
    CASH_DRAWER_IPC_CHANNELS.markSynced,
    (store, id: unknown, syncPhase: unknown, serverJson: unknown) =>
      store.markSynced(uuid(id, "id"), phase(syncPhase), text(serverJson, "serverJson", 20_000)),
  );
  handle(CASH_DRAWER_IPC_CHANNELS.recordSyncError, (store, id: unknown, message: unknown) =>
    store.recordSyncError(uuid(id, "id"), text(message, "message", 500)),
  );
  handle(CASH_DRAWER_IPC_CHANNELS.recordMovement, (store, input: unknown) =>
    store.recordMovement(parseMovementInput(input)),
  );
  handle(CASH_DRAWER_IPC_CHANNELS.movements, (store, shiftId: unknown) =>
    store.movements(uuid(shiftId, "shiftId")),
  );
  handle(CASH_DRAWER_IPC_CHANNELS.markMovementSynced, (store, id: unknown, serverJson: unknown) =>
    store.markMovementSynced(uuid(id, "id"), text(serverJson, "serverJson", 50_000)),
  );
  handle(CASH_DRAWER_IPC_CHANNELS.recordMovementError, (store, id: unknown, message: unknown) =>
    store.recordMovementError(uuid(id, "id"), text(message, "message", 500)),
  );
}
