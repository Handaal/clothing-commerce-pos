// @vitest-environment jsdom

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TenantCommerceClient } from "@shifted/clothing-commerce-sdk";

import { I18nProvider } from "../shell/i18n";
import { AddStaffModal } from "./AddStaffModal";

// Two kinds of staff, neither with an email: "staff" (no sign-in, attendance + payroll only) and "pos"
// (username + PIN). Both are created with a monthly salary. The app defaults to Arabic, so the form is
// driven through DOM attributes and assertions read the mock calls.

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
    listAssignableStaffRoles: vi.fn().mockResolvedValue(ROLES),
    listAssignableStaffScopes: vi.fn().mockResolvedValue(SCOPES),
    createStaffWithoutLogin: vi.fn().mockResolvedValue({ membershipId: "mem_staff" }),
    createPosLogin: vi.fn().mockResolvedValue({ membershipId: "mem_pos" }),
    updateStaffProfile: vi.fn().mockResolvedValue({ membershipId: "mem_staff" }),
    setCompensation: vi.fn().mockResolvedValue({}),
    listPosLogins: vi.fn().mockResolvedValue({ items: [] }),
    ...overrides,
  };
  return base as unknown as TenantCommerceClient & typeof base;
}

function renderModal(client: TenantCommerceClient, onCreated = vi.fn()) {
  const view = render(
    <I18nProvider>
      <AddStaffModal client={client} currency="EGP" onClose={() => {}} onCreated={onCreated} />
    </I18nProvider>,
  );
  return { ...view, onCreated };
}

const form = (c: HTMLElement) => c.querySelector("#add-staff-form") as HTMLFormElement;
const textInputs = (c: HTMLElement) =>
  Array.from(form(c).querySelectorAll("input")).filter((i) => !i.inputMode);
const decimalInputs = (c: HTMLElement) =>
  Array.from(form(c).querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]'));
const set = (input: Element, value: string) => fireEvent.change(input, { target: { value } });

async function chooseKind(c: HTMLElement, optionIndex: number) {
  // The custom Select opens a listbox; pick the option by position (0 = staff, 1 = POS account).
  fireEvent.click(form(c).querySelector("button") as HTMLButtonElement);
  await waitFor(() => expect(document.querySelectorAll('[role="option"]').length).toBe(2));
  fireEvent.mouseDown(document.querySelectorAll('[role="option"]')[optionIndex]);
}

afterEach(cleanup);

describe("AddStaffModal", () => {
  it("has no email field in either staff type", async () => {
    const { container } = renderModal(makeClient());
    expect(container.querySelector('input[type="email"]')).toBeNull();
    await chooseKind(container, 1);
    expect(container.querySelector('input[type="email"]')).toBeNull();
    expect(container.querySelector('input[type="password"]')).not.toBeNull();
  });

  it("creates staff without a sign-in and sets their monthly salary", async () => {
    const client = makeClient();
    const { container, onCreated } = renderModal(client);
    set(textInputs(container)[0], "Hassan");
    set(decimalInputs(container)[0], "6000");
    fireEvent.submit(form(container));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("Hassan"));
    expect(client.createStaffWithoutLogin).toHaveBeenCalledWith(
      expect.objectContaining({ displayName: "Hassan" }),
    );
    expect(client.setCompensation).toHaveBeenCalledWith({
      membershipId: "mem_staff",
      baseSalaryMinor: 600000,
      overtimeRateMinor: 0,
      normalHours: 0,
      currency: "EGP",
    });
    expect(client.createPosLogin).not.toHaveBeenCalled();
    // No position/phone typed → no profile write.
    expect(client.updateStaffProfile).not.toHaveBeenCalled();
  });

  it("creates a POS sign-in account with username + PIN and a salary", async () => {
    const client = makeClient();
    const { container, onCreated } = renderModal(client);
    await chooseKind(container, 1);
    const inputs = textInputs(container);
    set(inputs[0], "Mariam"); // name
    set(inputs[1], "mariam"); // username
    set(container.querySelector('input[type="password"]') as HTMLInputElement, "246810");
    set(decimalInputs(container)[0], "7000");
    set(decimalInputs(container)[1], "35.5");
    fireEvent.submit(form(container));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("Mariam"));
    expect(client.createPosLogin).toHaveBeenCalledWith(
      expect.objectContaining({
        username: "mariam",
        pin: "246810",
        displayName: "Mariam",
        roleId: "role_1",
        accessScopeId: "scope_1",
        posRole: "cashier",
      }),
    );
    expect(client.setCompensation).toHaveBeenCalledWith(
      expect.objectContaining({
        membershipId: "mem_pos",
        baseSalaryMinor: 700000,
        overtimeRateMinor: 3550,
      }),
    );
    expect(client.createStaffWithoutLogin).not.toHaveBeenCalled();
  });

  it("does not create anyone until a salary is entered", () => {
    const client = makeClient();
    const { container } = renderModal(client);
    set(textInputs(container)[0], "Hassan");
    fireEvent.submit(form(container));
    expect(client.createStaffWithoutLogin).not.toHaveBeenCalled();
  });
});
