// @vitest-environment jsdom

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TenantCommerceClient } from "@shifted/clothing-commerce-sdk";

import { I18nProvider } from "../shell/i18n";
import { openRowMenu, pickRowMenuItem } from "../shell/rowMenuTesting";
import { ToastProvider } from "../shell/Toast";
import { TeamPanel } from "./TeamPanel";

// The Staff → Team list: everyone (with or without a POS sign-in) in one table, deactivated people in a
// folded list where they can be deleted. Driven through stable attributes; the app defaults to Arabic.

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

const member = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  membershipId: id,
  displayName: name,
  status: "active",
  roles: [],
  position: null,
  phone: null,
  ...extra,
});

const login = (id: string, username: string, extra: Record<string, unknown> = {}) => ({
  membershipId: id,
  username,
  displayName: username,
  posRole: "cashier",
  status: "active",
  posPermissions: [],
  hasAppPassword: false,
  ...extra,
});

function makeClient(staff: unknown[], logins: unknown[]) {
  const base = {
    listStaff: vi.fn().mockResolvedValue({ items: staff, pageInfo: { nextCursor: null } }),
    listPosLogins: vi.fn().mockResolvedValue({ items: logins }),
    listAssignableStaffRoles: vi.fn().mockResolvedValue(ROLES),
    updateStaffStatus: vi.fn().mockResolvedValue({}),
    updateStaffProfile: vi.fn().mockResolvedValue({}),
    updatePosLogin: vi.fn().mockResolvedValue({}),
    setPosLoginPin: vi.fn().mockResolvedValue({}),
    deleteStaff: vi.fn().mockResolvedValue({ membershipId: "x", outcome: "deleted" }),
  };
  return base as unknown as TenantCommerceClient & typeof base;
}

const operator = (id: string) => ({
  id,
  username: "x",
  name: "x",
  role: "admin" as const,
  permissions: null,
  active: true,
});

function renderPanel(client: TenantCommerceClient, operatorId = "mem_me") {
  const onChanged = vi.fn();
  const view = render(
    <I18nProvider>
      <ToastProvider>
        <TeamPanel
          client={client}
          currency="EGP"
          operator={operator(operatorId)}
          salaried={new Set(["mem_ahmed"])}
          onSetSalary={vi.fn()}
          onChanged={onChanged}
        />
      </ToastProvider>
    </I18nProvider>,
  );
  return { ...view, onChanged };
}

const rowWith = (container: HTMLElement, text: string) =>
  Array.from(container.querySelectorAll(".staff-table tbody tr")).find((row) =>
    row.textContent?.includes(text),
  ) as HTMLTableRowElement | undefined;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("TeamPanel", () => {
  it("lists people with and without a sign-in in one table", async () => {
    const client = makeClient(
      [member("mem_dana", "Dana"), member("mem_ahmed", "Ahmed", { position: "Office" })],
      [login("mem_dana", "dana")],
    );
    const { container } = renderPanel(client);
    await waitFor(() => expect(rowWith(container, "Ahmed")).toBeDefined());
    expect(rowWith(container, "Dana")!.textContent).toContain("dana");
    expect(rowWith(container, "Ahmed")!.textContent).toContain("Office");
  });

  it("deactivates anyone except yourself, after the themed confirmation", async () => {
    const client = makeClient(
      [member("mem_me", "Me"), member("mem_ahmed", "Ahmed")],
      [login("mem_me", "me", { posRole: "admin" })],
    );
    const { container } = renderPanel(client);
    await waitFor(() => expect(rowWith(container, "Ahmed")).toBeDefined());
    expect(
      openRowMenu(rowWith(container, "Me")!).querySelector(".row-menu__item--danger"),
    ).toBeNull();
    pickRowMenuItem(rowWith(container, "Ahmed")!, "danger");
    expect(client.updateStaffStatus).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector('[data-testid="website-confirm"]') as HTMLButtonElement);
    await waitFor(() =>
      expect(client.updateStaffStatus).toHaveBeenCalledWith(
        expect.objectContaining({ membershipId: "mem_ahmed", status: "deactivated" }),
      ),
    );
  });

  it("deletes a deactivated person after confirming", async () => {
    const client = makeClient(
      [member("mem_dana", "Dana"), member("mem_old", "Old Member", { status: "deactivated" })],
      [],
    );
    const { container, onChanged } = renderPanel(client);
    const folded = await waitFor(() => {
      const el = container.querySelector('[data-testid="team-deactivated"] button');
      expect(el).not.toBeNull();
      return el as HTMLButtonElement;
    });
    // Deactivated people are not in the main list.
    expect(rowWith(container, "Old Member")).toBeUndefined();
    fireEvent.click(folded);
    pickRowMenuItem(rowWith(container, "Old Member")!, "danger");
    expect(client.deleteStaff).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector('[data-testid="website-confirm"]') as HTMLButtonElement);
    await waitFor(() =>
      expect(client.deleteStaff).toHaveBeenCalledWith(
        expect.objectContaining({ membershipId: "mem_old" }),
      ),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("does not delete when the confirmation is cancelled", async () => {
    const client = makeClient([member("mem_old", "Old", { status: "deactivated" })], []);
    const { container } = renderPanel(client);
    const folded = await waitFor(() => {
      const el = container.querySelector('[data-testid="team-deactivated"] button');
      expect(el).not.toBeNull();
      return el as HTMLButtonElement;
    });
    fireEvent.click(folded);
    pickRowMenuItem(rowWith(container, "Old")!, "danger");
    fireEvent.click(document.querySelector(".staff-modal .button--quiet") as HTMLButtonElement);
    expect(document.querySelector('[data-testid="website-confirm"]')).toBeNull();
    expect(client.deleteStaff).not.toHaveBeenCalled();
  });

  it("reactivates a deactivated person", async () => {
    const client = makeClient([member("mem_old", "Old", { status: "deactivated" })], []);
    const { container } = renderPanel(client);
    const folded = await waitFor(() => {
      const el = container.querySelector('[data-testid="team-deactivated"] button');
      expect(el).not.toBeNull();
      return el as HTMLButtonElement;
    });
    fireEvent.click(folded);
    pickRowMenuItem(rowWith(container, "Old")!, "Reactivate");
    await waitFor(() =>
      expect(client.updateStaffStatus).toHaveBeenCalledWith(
        expect.objectContaining({ membershipId: "mem_old", status: "active" }),
      ),
    );
  });

  it("edits the profile and the POS sign-in from one dialog", async () => {
    const client = makeClient([member("mem_dana", "Dana")], [login("mem_dana", "dana")]);
    const { container } = renderPanel(client);
    await waitFor(() => expect(rowWith(container, "Dana")).toBeDefined());
    pickRowMenuItem(rowWith(container, "Dana")!, "Edit");
    const form = document.querySelector(".staff-modal form") as HTMLFormElement;
    const [, position] = Array.from(form.querySelectorAll("input"));
    fireEvent.change(position, { target: { value: "Cashier" } });
    fireEvent.change(form.querySelector('input[inputmode="numeric"]')!, {
      target: { value: "123456" },
    });
    fireEvent.submit(form);
    await waitFor(() => expect(client.setPosLoginPin).toHaveBeenCalled());
    expect(client.updateStaffProfile).toHaveBeenCalledWith(
      expect.objectContaining({ membershipId: "mem_dana", position: "Cashier" }),
    );
    expect(client.updatePosLogin).toHaveBeenCalledWith(
      expect.objectContaining({ membershipId: "mem_dana", posRole: "cashier" }),
    );
  });

  it("a manager cannot deactivate the owner", async () => {
    const owner = { roles: [{ roleId: "r1", roleName: "Owner", isProtected: true }] };
    const client = makeClient(
      [member("mem_owner", "Sherif", owner), member("mem_me", "Mona")],
      [login("mem_owner", "sherif", { posRole: "admin" })],
    );
    const { container } = renderPanel(client, "mem_me");
    await waitFor(() => expect(rowWith(container, "Sherif")).toBeDefined());
    expect(
      openRowMenu(rowWith(container, "Sherif")!).querySelector(".row-menu__item--danger"),
    ).toBeNull();
  });
});
