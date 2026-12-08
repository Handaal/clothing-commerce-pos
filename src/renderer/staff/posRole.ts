import type { AssignableStaffRole } from "@shifted/clothing-commerce-sdk";

import type { PosRole } from "../../shared/pos-auth";

/** The smallest server role that can sell, and manage staff only when asked. Same rule as Admin Mobile. */
export function pickPosRole(posRole: PosRole, roles: readonly AssignableStaffRole[]) {
  const selling = [
    "orders.create",
    "orders.fulfill",
    "orders.read",
    "payments.capture",
    "inventory.issue",
  ];
  return (
    [...roles]
      .filter(
        (role) =>
          selling.every((key) => role.permissionKeys.includes(key)) &&
          role.permissionKeys.includes("staff.manage") === (posRole === "admin"),
      )
      .sort(
        (a, b) =>
          a.permissionKeys.length - b.permissionKeys.length || a.roleName.localeCompare(b.roleName),
      )[0] ?? null
  );
}
