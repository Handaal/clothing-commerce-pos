import { describe, expect, it } from "vitest";

import { cashierSections, isOwner, normalizeUsername } from "../staff/owners";
import { capabilitiesForOperator } from "./posCapabilities";

const cashier = (permissions: string[]) => ({
  id: "m1",
  username: "dana",
  name: "Dana",
  role: "cashier" as const,
  permissions,
  active: true,
});

describe("cashier capabilities", () => {
  it("never opens Staff for a cashier, even when an older account has it saved", () => {
    const caps = capabilitiesForOperator(cashier(["staff", "inventory"]));
    expect(caps.staff).toBe(false);
    expect(caps.inventory).toBe(true);
  });

  it("drops Staff from saved cashier sections", () => {
    expect(cashierSections(["staff", "orders"])).toEqual(["orders"]);
  });
});

describe("owner and username helpers", () => {
  it("recognises only the protected Owner role", () => {
    expect(isOwner({ roles: [{ roleId: "r", roleName: "Owner", isProtected: true }] })).toBe(true);
    expect(isOwner({ roles: [{ roleId: "r", roleName: "Owner", isProtected: false }] })).toBe(
      false,
    );
    expect(isOwner({ roles: [{ roleId: "r", roleName: "Manager", isProtected: true }] })).toBe(
      false,
    );
  });

  it("stores usernames the way the server does", () => {
    expect(normalizeUsername("  Omar.K ")).toBe("omar.k");
    expect(normalizeUsername("o")).toBeNull();
    expect(normalizeUsername("-omar")).toBeNull();
    expect(normalizeUsername("omar k")).toBeNull();
  });
});
