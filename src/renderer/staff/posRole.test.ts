import type { AssignableStaffRole } from "@shifted/clothing-commerce-sdk";
import { expect, it } from "vitest";

import { pickPosRole } from "./posRole";

const selling = [
  "orders.create",
  "orders.fulfill",
  "orders.read",
  "payments.capture",
  "inventory.issue",
];
const role = (roleId: string, extra: string[] = []) =>
  ({ roleId, roleName: roleId, permissionKeys: [...selling, ...extra] }) as AssignableStaffRole;

it("gives managers a managing role and cashiers one that can't manage staff", () => {
  const cashier = role("cashier");
  const manager = role("manager", ["staff.manage"]);
  expect(pickPosRole("cashier", [manager, cashier])).toBe(cashier);
  expect(pickPosRole("admin", [cashier, manager])).toBe(manager);
  expect(pickPosRole("cashier", [manager])).toBeNull();
});
