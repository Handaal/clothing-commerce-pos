import type { StaffSummary, TenantCommerceClient } from "@shifted/clothing-commerce-sdk";

/**
 * Section ids a cashier may be given. "staff" is never one: a cashier's server role (pickPosRole) has no
 * staff, attendance or payroll permissions, so the Staff desk would open but every read would be refused.
 * Staff and pay belong to managers and owners.
 */
export const MANAGER_ONLY_SECTIONS: ReadonlySet<string> = new Set(["staff"]);

/** A cashier's saved sections without the manager-only ones (older accounts may still carry "staff"). */
export function cashierSections(sections: readonly string[]): string[] {
  return sections.filter((section) => !MANAGER_ONLY_SECTIONS.has(section));
}

/** The business owner holds the protected Owner role (ADR-045). Its name is fixed by the server. */
export function isOwner(member: Pick<StaffSummary, "roles"> | undefined): boolean {
  return (
    member?.roles.some(
      (role) => role.isProtected && role.roleName.trim().toLowerCase() === "owner",
    ) ?? false
  );
}

/** Every staff member, all pages. Throws like the SDK when the read fails. */
export async function loadAllStaff(client: TenantCommerceClient): Promise<StaffSummary[]> {
  const all: StaffSummary[] = [];
  let cursor: string | undefined;
  do {
    const page = await client.listStaff({ limit: 100, cursor });
    all.push(...page.items);
    cursor = page.pageInfo.nextCursor ?? undefined;
  } while (cursor);
  return all;
}

// Same rule as the server (AccountUsernameSchema); the server lowercases and trims before checking.
const USERNAME = /^[a-z0-9][a-z0-9._-]{1,30}$/u;

/** The username as the server will store it, or null when the server would refuse it. */
export function normalizeUsername(value: string): string | null {
  const username = value.trim().toLowerCase();
  return USERNAME.test(username) ? username : null;
}
