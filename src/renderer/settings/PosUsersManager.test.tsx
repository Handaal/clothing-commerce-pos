// @vitest-environment jsdom

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TenantCommerceClient } from "@shifted/clothing-commerce-sdk";

import { I18nProvider } from "../shell/i18n";
import { PosUsersManager } from "./PosUsersManager";

// These tests pin down the offline-PIN wiring in PosUsersManager.save(): one PIN entered in the Team
// desk must be provisioned for BOTH online sign-in and offline unlock. The screen is normally reached
// only after owner provisioning + a live API, so it is exercised here directly against a mock SDK
// client. The app defaults to Arabic, so the form is driven through stable DOM attributes and the
// assertions read the mock calls / notice classes rather than localized copy.

// A role carrying a `pos.*` permission (so pickRole selects it) and a tenant-mode scope (pickScope).
const ROLES = {
  items: [
    {
      roleId: "role_1",
      roleName: "POS",
      permissionKeys: [
        "orders.create",
        "orders.fulfill",
        "orders.read",
        "payments.capture",
        "inventory.issue",
      ],
    },
  ],
};
const SCOPES = { items: [{ accessScopeId: "scope_1", scopeName: "All", scopeMode: "tenant" }] };

function makeClient(overrides: Record<string, unknown> = {}) {
  const base = {
    listPosLogins: vi.fn().mockResolvedValue({ items: [] }),
    listAssignableStaffRoles: vi.fn().mockResolvedValue(ROLES),
    listAssignableStaffScopes: vi.fn().mockResolvedValue(SCOPES),
    createPosLogin: vi.fn().mockResolvedValue({ membershipId: "mem_new" }),
    updatePosLogin: vi.fn().mockResolvedValue({ membershipId: "mem_1" }),
    setPosLoginPin: vi.fn().mockResolvedValue({ membershipId: "mem_1" }),
    setStaffOfflinePin: vi.fn().mockResolvedValue({ membershipId: "mem_new", keyVersion: 1 }),
    updateStaffStatus: vi.fn().mockResolvedValue({ membershipId: "mem_1" }),
    setCompensation: vi.fn().mockResolvedValue({}),
    setStaffPassword: vi.fn().mockResolvedValue({ ok: true }),
    ...overrides,
  };
  return base as unknown as TenantCommerceClient & typeof base;
}

const EXISTING_USER = {
  membershipId: "mem_1",
  username: "dana",
  displayName: "Dana",
  posRole: "cashier",
  status: "active",
  posPermissions: ["inventory"],
};

function renderManager(client: TenantCommerceClient) {
  return render(
    <I18nProvider>
      <PosUsersManager client={client} currency="EGP" operator={null} />
    </I18nProvider>,
  );
}

async function openCreateForm(container: HTMLElement) {
  // Wait for the initial server read to resolve, then open the draft form via the header "add" button.
  await waitFor(() => expect(container.querySelector(".staff-card__head button")).not.toBeNull());
  fireEvent.click(container.querySelector(".staff-card__head button") as HTMLButtonElement);
  return container.querySelector("form") as HTMLFormElement;
}

function fillText(form: HTMLFormElement, name: string, username: string) {
  const textInputs = Array.from(form.querySelectorAll("input")).filter(
    (input) => input.type !== "checkbox" && input.inputMode !== "numeric",
  );
  fireEvent.change(textInputs[0], { target: { value: name } });
  if (username !== "") fireEvent.change(textInputs[1], { target: { value: username } });
}

function fillPin(form: HTMLFormElement, pin: string) {
  fireEvent.change(form.querySelector('input[inputmode="numeric"]') as HTMLInputElement, {
    target: { value: pin },
  });
}

function fillSalary(form: HTMLFormElement, salary: string) {
  fireEvent.change(form.querySelector('input[inputmode="decimal"]') as HTMLInputElement, {
    target: { value: salary },
  });
}

afterEach(cleanup);

// Offline PIN v2: server-sealed (manager-set) offline PINs are retired. Creating a POS login or changing its PIN
// must NEVER send the PIN to the offline-PIN endpoint; each person enrols their own offline PIN on the till.
describe("PosUsersManager — no server-side offline PIN provisioning (v2)", () => {
  it("never sends the PIN to the retired offline-PIN endpoint on create, and notes self-enrollment", async () => {
    const client = makeClient();
    const { container } = renderManager(client);
    const form = await openCreateForm(container);
    fillText(form, "Omar", "omar");
    fillPin(form, "1234");
    fillSalary(form, "4500");
    fireEvent.submit(form);
    await waitFor(() => expect(client.createPosLogin).toHaveBeenCalledTimes(1));
    // Every new account is created with its monthly salary so it appears in payroll.
    await waitFor(() =>
      expect(client.setCompensation).toHaveBeenCalledWith({
        membershipId: "mem_new",
        baseSalaryMinor: 450000,
        overtimeRateMinor: 0,
        normalHours: 0,
        currency: "EGP",
      }),
    );
    await waitFor(() => expect(container.querySelector(".notice--warning")).not.toBeNull());
    expect(container.querySelector(".notice--warning")!.textContent).toContain(
      "enrols their own offline PIN",
    );
    expect(container.querySelector(".notice--error")).toBeNull();
    expect(client.setStaffOfflinePin).not.toHaveBeenCalled();
  });

  it("never sends a changed PIN to the retired offline-PIN endpoint on edit", async () => {
    const client = makeClient({
      listPosLogins: vi.fn().mockResolvedValue({ items: [EXISTING_USER] }),
    });
    const { container } = renderManager(client);
    await waitFor(() => expect(container.querySelector(".staff-table button")).not.toBeNull());
    fireEvent.click(container.querySelector(".staff-table button") as HTMLButtonElement);
    const form = container.querySelector("form") as HTMLFormElement;
    fillPin(form, "5678");
    fireEvent.submit(form);
    await waitFor(() => expect(client.setPosLoginPin).toHaveBeenCalledTimes(1));
    expect(client.setStaffOfflinePin).not.toHaveBeenCalled();
  });
});

describe("PosUsersManager — salary at creation", () => {
  it("refuses to create an account without a monthly salary", async () => {
    const client = makeClient();
    const { container } = renderManager(client);
    const form = await openCreateForm(container);
    fillText(form, "Omar", "omar");
    fillPin(form, "1234");
    fireEvent.submit(form);
    await waitFor(() => expect(container.querySelector(".notice--error")).not.toBeNull());
    expect(client.createPosLogin).not.toHaveBeenCalled();
  });
});

describe("PosUsersManager — retrying after the salary fails", () => {
  it("creates the account once and only saves the salary on the second press", async () => {
    const client = makeClient({
      setCompensation: vi
        .fn()
        .mockRejectedValueOnce(new Error("network"))
        .mockResolvedValueOnce({}),
    });
    const { container } = renderManager(client);
    const form = await openCreateForm(container);
    fillText(form, "Omar", "Omar");
    fillPin(form, "1234");
    fillSalary(form, "4500");
    fireEvent.submit(form);
    await waitFor(() => expect(container.querySelector(".notice--error")).not.toBeNull());
    // The username is stored the way the server stores it.
    expect(client.createPosLogin).toHaveBeenCalledWith(
      expect.objectContaining({ username: "omar" }),
    );
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    await waitFor(() => expect(client.setCompensation).toHaveBeenCalledTimes(2));
    expect(client.createPosLogin).toHaveBeenCalledTimes(1);
    expect(client.setCompensation).toHaveBeenLastCalledWith(
      expect.objectContaining({ membershipId: "mem_new", baseSalaryMinor: 450000 }),
    );
  });

  it("refuses a username the server would refuse, before calling it", async () => {
    const client = makeClient();
    const { container } = renderManager(client);
    const form = await openCreateForm(container);
    fillText(form, "Omar", "o");
    fillPin(form, "1234");
    fillSalary(form, "4500");
    fireEvent.submit(form);
    await waitFor(() => expect(container.querySelector(".notice--error")).not.toBeNull());
    expect(client.createPosLogin).not.toHaveBeenCalled();
  });
});

describe("PosUsersManager — Staff is not a cashier section", () => {
  it("offers no Staff checkbox and drops a saved one on save", async () => {
    const client = makeClient({
      listPosLogins: vi.fn().mockResolvedValue({
        items: [{ ...EXISTING_USER, posPermissions: ["inventory", "staff"] }],
      }),
    });
    const { container } = renderManager(client);
    await waitFor(() => expect(container.querySelector(".staff-table button")).not.toBeNull());
    fireEvent.click(container.querySelector(".staff-table button") as HTMLButtonElement);
    const form = container.querySelector("form") as HTMLFormElement;
    const boxes = form.querySelectorAll('.pos-users-perms input[type="checkbox"]');
    const { SECTIONS } = await import("../shell/sections");
    expect(boxes.length).toBe(SECTIONS.filter((s) => s.id !== "pos" && s.id !== "staff").length);
    fireEvent.submit(form);
    await waitFor(() => expect(client.updatePosLogin).toHaveBeenCalledTimes(1));
    expect(client.updatePosLogin).toHaveBeenCalledWith(
      expect.objectContaining({ posPermissions: ["inventory"] }),
    );
  });
});

describe("PosUsersManager — the owner", () => {
  const OWNER = {
    membershipId: "mem_owner",
    username: "sherif",
    displayName: "Sherif",
    posRole: "admin",
    status: "active",
    posPermissions: [],
    // The owner always has an Admin app password (set during setup).
    hasAppPassword: true,
  };
  const MANAGER = {
    ...OWNER,
    membershipId: "mem_mgr",
    username: "mona",
    displayName: "Mona",
    hasAppPassword: false,
  };
  const staffList = {
    items: [
      {
        membershipId: "mem_owner",
        roles: [{ roleId: "r1", roleName: "Owner", isProtected: true }],
      },
      {
        membershipId: "mem_mgr",
        roles: [{ roleId: "r2", roleName: "Manager", isProtected: true }],
      },
    ],
    pageInfo: { nextCursor: null },
  };
  const operator = (id: string) => ({
    id,
    username: "x",
    name: "x",
    role: "admin" as const,
    permissions: null,
    active: true,
  });

  function renderAs(operatorId: string) {
    const client = makeClient({
      listPosLogins: vi.fn().mockResolvedValue({ items: [OWNER, MANAGER] }),
      listStaff: vi.fn().mockResolvedValue(staffList),
    });
    const view = render(
      <I18nProvider>
        <PosUsersManager client={client} currency="EGP" operator={operator(operatorId)} />
      </I18nProvider>,
    );
    return { client, ...view };
  }

  const ownerRow = (container: HTMLElement) =>
    Array.from(container.querySelectorAll(".staff-table tbody tr")).find((row) =>
      row.textContent?.includes("sherif"),
    ) as HTMLTableRowElement;

  it("a manager sees the owner marked, cannot deactivate them, and cannot set their PIN", async () => {
    const { container } = renderAs("mem_mgr");
    await waitFor(() => expect(ownerRow(container).textContent).toContain("Owner"));
    expect(ownerRow(container).querySelectorAll("button")).toHaveLength(1); // Edit only
    fireEvent.click(ownerRow(container).querySelector("button") as HTMLButtonElement);
    const form = container.querySelector("form") as HTMLFormElement;
    expect((form.querySelector('input[inputmode="numeric"]') as HTMLInputElement).disabled).toBe(
      true,
    );
  });

  it("the lone owner cannot be deactivated even by an owner", async () => {
    const { container } = renderAs("mem_owner");
    await waitFor(() => expect(ownerRow(container).textContent).toContain("Owner"));
    expect(ownerRow(container).querySelectorAll("button")).toHaveLength(1);
  });

  it("shows a conflict, not 'username taken', when a status change clashes", async () => {
    const { ApiHttpError } = await import("@shifted/clothing-commerce-sdk");
    const { client, container } = renderAs("mem_owner");
    client.updateStaffStatus.mockRejectedValueOnce(
      new ApiHttpError("conflict", 409, "STAFF_CONFLICT", null),
    );
    const managerRow = await waitFor(() => {
      const row = Array.from(container.querySelectorAll(".staff-table tbody tr")).find((r) =>
        r.textContent?.includes("mona"),
      );
      expect(row).toBeDefined();
      return row as HTMLTableRowElement;
    });
    // Buttons: edit, app password, deactivate.
    fireEvent.click(managerRow.querySelectorAll("button")[2] as HTMLButtonElement);
    await waitFor(() => expect(container.querySelector(".notice--error")).not.toBeNull());
    expect(container.querySelector(".notice--error")!.textContent).toContain(
      "changed somewhere else",
    );
  });
});

describe("PosUsersManager — Admin app passwords", () => {
  const OWNER = {
    membershipId: "mem_owner",
    username: "sherif",
    displayName: "Sherif",
    posRole: "admin",
    status: "active",
    posPermissions: [],
    hasAppPassword: true,
  };
  const CASHIER = { ...EXISTING_USER, hasAppPassword: false };
  const staffList = {
    items: [
      {
        membershipId: "mem_owner",
        roles: [{ roleId: "r1", roleName: "Owner", isProtected: true }],
      },
    ],
    pageInfo: { nextCursor: null },
  };
  const owner = {
    id: "mem_owner",
    username: "sherif",
    name: "Sherif",
    role: "admin" as const,
    permissions: null,
    active: true,
  };

  function renderOwner(overrides: Record<string, unknown> = {}) {
    const client = makeClient({
      listPosLogins: vi.fn().mockResolvedValue({ items: [OWNER, CASHIER] }),
      listStaff: vi.fn().mockResolvedValue(staffList),
      setStaffPassword: vi.fn().mockResolvedValue({ ok: true }),
      ...overrides,
    });
    const view = render(
      <I18nProvider>
        <PosUsersManager client={client} currency="EGP" operator={owner} />
      </I18nProvider>,
    );
    return { client, ...view };
  }

  const panel = (container: HTMLElement) =>
    container.querySelector('[data-testid="app-password-panel"]') as HTMLFormElement;

  it("gives a cashier Admin app access, checking the password first", async () => {
    const { client, container } = renderOwner();
    await waitFor(() =>
      expect(container.querySelector('[data-testid="app-password-dana"]')).not.toBeNull(),
    );
    // The owner's own password is changed under My Admin app sign-in, not from the list.
    expect(container.querySelector('[data-testid="app-password-sherif"]')).toBeNull();
    fireEvent.click(container.querySelector('[data-testid="app-password-dana"]') as HTMLElement);
    const [password, again] = Array.from(panel(container).querySelectorAll("input"));
    const attempt = (value: string) => {
      fireEvent.change(password!, { target: { value } });
      fireEvent.change(again!, { target: { value } });
      fireEvent.submit(panel(container));
    };
    attempt("short");
    await waitFor(() => expect(panel(container).querySelector(".notice--error")).not.toBeNull());
    attempt("dana-shop-2026"); // contains the username
    expect(client.setStaffPassword).not.toHaveBeenCalled();

    attempt("blue-river-77");
    await waitFor(() =>
      expect(client.setStaffPassword).toHaveBeenCalledWith({
        membershipId: "mem_1",
        password: "blue-river-77",
      }),
    );
    await waitFor(() =>
      expect(container.querySelector('[data-testid="app-password-saved"]')).not.toBeNull(),
    );
  });

  it("takes access away after a confirmation, and explains a server refusal", async () => {
    const { ApiHttpError } = await import("@shifted/clothing-commerce-sdk");
    const { client, container } = renderOwner({
      listPosLogins: vi
        .fn()
        .mockResolvedValue({ items: [OWNER, { ...CASHIER, hasAppPassword: true }] }),
    });
    client.setStaffPassword.mockRejectedValueOnce(
      new ApiHttpError("denied", 403, "ACCOUNT_ESCALATION_DENIED", null),
    );
    await waitFor(() =>
      expect(container.querySelector('[data-testid="app-password-dana"]')).not.toBeNull(),
    );
    fireEvent.click(container.querySelector('[data-testid="app-password-dana"]') as HTMLElement);
    const buttons = () => Array.from(panel(container).querySelectorAll("button"));
    fireEvent.click(buttons()[1]!); // Take app access away
    fireEvent.click(buttons()[1]!); // Yes, remove
    await waitFor(() => expect(panel(container).querySelector(".notice--error")).not.toBeNull());
    expect(client.setStaffPassword).toHaveBeenCalledWith({ membershipId: "mem_1", password: null });
    fireEvent.click(buttons()[1]!);
    await waitFor(() =>
      expect(container.querySelector('[data-testid="app-password-saved"]')).not.toBeNull(),
    );
    expect(client.setStaffPassword).toHaveBeenCalledTimes(2);
  });
});
