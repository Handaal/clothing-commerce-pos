import type { PosLoginSummary } from "@shifted/clothing-commerce-sdk";

import type { PosRosterCacheEntry } from "../../shared/pos-auth";

/** The names shown on this till's sign-in screen, from the server's accounts. Never a PIN. */
export function toRosterCache(logins: readonly PosLoginSummary[]): PosRosterCacheEntry[] {
  return logins.map((login) => ({
    username: login.username,
    name: login.displayName ?? login.username,
    role: login.posRole,
    active: login.status === "active",
  }));
}
