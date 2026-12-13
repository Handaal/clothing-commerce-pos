import type {
  PosLoginSummary,
  StaffSummary,
  TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";

import type { PosAuthBridge, PosRosterCacheEntry } from "../../shared/pos-auth";
import { isOwner, loadAllStaff } from "../staff/owners";

/** The names shown on this till's sign-in screen, from the server's accounts. Never a PIN. */
export function toRosterCache(
  logins: readonly PosLoginSummary[],
  staff: readonly StaffSummary[] = [],
): PosRosterCacheEntry[] {
  const owners = new Set(staff.filter(isOwner).map((member) => member.membershipId));
  return logins.map((login) => ({
    username: login.username,
    name: login.displayName ?? login.username,
    role: login.posRole,
    ...(owners.has(login.membershipId) ? { owner: true } : {}),
    active: login.status === "active",
  }));
}

/** Reads the accounts and refreshes the sign-in names. Without the staff list the owner reads as Manager. */
export async function refreshRosterCache(
  client: TenantCommerceClient,
  bridge: PosAuthBridge | undefined,
): Promise<void> {
  const [logins, staff] = await Promise.all([
    client.listPosLogins(),
    loadAllStaff(client).catch(() => []),
  ]);
  await bridge?.replaceRosterCache(toRosterCache(logins.items, staff));
}
