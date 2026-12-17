import type { TenantCommerceClient } from "@shifted/clothing-commerce-sdk";

/** A staff member who can get an advance (سلفة) from the drawer. */
export interface AdvanceStaff {
  readonly membershipId: string;
  readonly name: string;
}

const cacheKey = (registerId: string) => `zee.cashDrawer.advanceStaff.${registerId}`;

function cached(registerId: string): AdvanceStaff[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(cacheKey(registerId)) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.filter(
      (item): item is AdvanceStaff =>
        item !== null &&
        typeof item === "object" &&
        typeof (item as AdvanceStaff).membershipId === "string" &&
        typeof (item as AdvanceStaff).name === "string",
    );
  } catch {
    return [];
  }
}

/**
 * SDK 0.86: every active staff member (with or without a sign-in), from the till's own list so a cashier
 * without the Staff permission can choose. The last list is kept on this till, so an advance can still be
 * given while offline (the server deducts it when the move is sent).
 */
export async function loadAdvanceStaff(
  client: Pick<TenantCommerceClient, "listAdvanceStaff"> | null,
  registerId: string,
  online: boolean,
): Promise<{ staff: AdvanceStaff[]; fromCache: boolean }> {
  if (client && online) {
    try {
      const { items } = await client.listAdvanceStaff(registerId);
      const staff = items.map((item) => ({
        membershipId: item.membershipId,
        name: item.displayName?.trim() || item.membershipId.slice(0, 8),
      }));
      try {
        localStorage.setItem(cacheKey(registerId), JSON.stringify(staff));
      } catch {
        // A full or blocked storage only loses the offline copy.
      }
      return { staff, fromCache: false };
    } catch {
      // Fall back to the copy kept on this till.
    }
  }
  return { staff: cached(registerId), fromCache: true };
}
