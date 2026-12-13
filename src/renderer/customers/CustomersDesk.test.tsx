// @vitest-environment jsdom

import type { TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../shell/i18n";
import { ToastProvider } from "../shell/Toast";
import { rowMenuItem } from "../shell/rowMenuTesting";
import { CustomersDesk } from "./CustomersDesk";

afterEach(cleanup);

const now = "2026-11-28T08:00:00.000Z";
const owner = "66666666-6666-4666-8666-666666666666";
const sherif = "11111111-1111-4111-8111-111111111111";
const omar = "22222222-2222-4222-8222-222222222222";

function summary(id: string, name: string, phone: string, outstandingMinor: number) {
  return {
    id,
    name,
    phone,
    email: null,
    createdAt: now,
    orderCount: 3,
    totalSpentMinor: 300_000,
    lastOrderAt: now,
    currency: "EGP",
    outstandingMinor,
  };
}

function makeClient() {
  const reminder = {
    id: "33333333-3333-4333-8333-333333333333",
    customerId: sherif,
    customerName: "Sherif",
    phone: "+201029196012",
    dueDate: "2026-11-25",
    amountMinor: null,
    currency: "EGP",
    note: "Promised after payday",
    leadDays: 0,
    status: "pending" as const,
    isDue: true,
    isOverdue: true,
    outstandingMinor: 99_900,
    lastRemindedAt: null,
    actorMembershipId: owner,
    createdAt: now,
    updatedAt: now,
  };
  return {
    listCustomers: vi.fn().mockResolvedValue({
      items: [
        summary(sherif, "Sherif", "+201029196012", 99_900),
        summary(omar, "Omar Hassan", "+201012345678", 0),
      ],
      pageInfo: { hasMore: false, nextCursor: null },
    }),
    listCustomerDues: vi.fn().mockResolvedValue({
      items: [
        {
          customerId: sherif,
          customerName: "Sherif",
          phone: "+201029196012",
          currency: "EGP",
          purchasedMinor: 179_900,
          paidMinor: 80_000,
          outstandingMinor: 99_900,
          lastPaymentAt: null,
          nextDueDate: "2026-11-25",
          isOverdue: true,
        },
      ],
    }),
    getCustomer: vi.fn().mockResolvedValue(summary(sherif, "Sherif", "+201029196012", 99_900)),
    listCustomerOrders: vi.fn().mockResolvedValue({
      items: [],
      pageInfo: { hasMore: false, nextCursor: null },
    }),
    listCustomerPayments: vi.fn().mockResolvedValue({
      items: [
        {
          id: "44444444-4444-4444-8444-444444444444",
          customerId: sherif,
          currency: "EGP",
          amountMinor: 10_000,
          paidAt: now,
          notes: null,
          method: "instapay",
          actorMembershipId: owner,
          createdAt: now,
        },
      ],
    }),
    listCustomerReminders: vi.fn().mockResolvedValue({ items: [reminder] }),
    recordCustomerPayment: vi.fn().mockResolvedValue({}),
    createCustomerReminder: vi.fn().mockResolvedValue(reminder),
    updateCustomerReminder: vi.fn().mockResolvedValue({ ...reminder, status: "done" }),
    deleteCustomerReminder: vi.fn().mockResolvedValue({ id: reminder.id }),
  };
}

describe("CustomersDesk purchase history", () => {
  it("opens the order from its row, while the receipt button stays on the customer", async () => {
    const orderId = "55555555-5555-4555-8555-555555555555";
    const client = {
      ...makeClient(),
      listCustomerOrders: vi.fn().mockResolvedValue({
        items: [
          {
            id: orderId,
            orderNumber: "123",
            channel: "pos",
            status: "placed",
            currency: "EGP",
            totalMinor: 180_000,
            placedAt: now,
          },
        ],
        pageInfo: { hasMore: false, nextCursor: null },
      }),
      getOrder: vi.fn().mockReturnValue(new Promise(() => undefined)),
    };
    const onOpenOrder = vi.fn();
    render(
      <I18nProvider>
        <ToastProvider>
          <CustomersDesk
            client={client as unknown as TenantCommerceClient}
            currency="EGP"
            initialCustomerId={sherif}
            onOpenOrder={onOpenOrder}
          />
        </ToastProvider>
      </I18nProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "View receipt" }));
    expect(onOpenOrder).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Open order 123" }));
    expect(onOpenOrder).toHaveBeenCalledTimes(1);
    expect(onOpenOrder).toHaveBeenCalledWith(orderId, sherif);
  });
});

function renderDesk(client: ReturnType<typeof makeClient>) {
  render(
    <I18nProvider>
      <CustomersDesk client={client as unknown as TenantCommerceClient} currency="EGP" />
    </I18nProvider>,
  );
}

describe("CustomersDesk balances", () => {
  it("flags overdue customers and filters to who owes", async () => {
    const client = makeClient();
    renderDesk(client);
    const banner = await screen.findByTestId("customer-dues-banner");
    expect(banner.textContent).toContain("1 customer(s) owe you");
    expect(within(banner).getByText("1 overdue")).toBeTruthy();
    fireEvent.click(within(banner).getByRole("button", { name: "Show only who owes" }));
    expect(screen.getByText("Customers who owe")).toBeTruthy();
    expect(screen.queryByText("Omar Hassan")).toBeNull();
  });

  it("records a paydown with its method and manages reminders", async () => {
    const client = makeClient();
    renderDesk(client);
    fireEvent.click(await screen.findByText("Sherif"));
    const reminders = await screen.findByTestId("customer-reminders");
    expect(within(reminders).getByText("Overdue")).toBeTruthy();
    expect(within(reminders).getByText("Promised after payday")).toBeTruthy();
    const whatsApp = within(reminders).getByRole("link", { name: "Remind on WhatsApp" });
    expect(whatsApp.getAttribute("href")).toMatch(/^https:\/\/wa\.me\/201029196012\?text=/);
    expect(screen.getByText("Instapay")).toBeTruthy();

    fireEvent.click(
      rowMenuItem(
        Array.from(reminders.querySelectorAll("li")).find((li) =>
          li.querySelector(".row-action--trigger"),
        )!,
        "Mark done",
      ),
    );
    await waitFor(() =>
      expect(client.updateCustomerReminder).toHaveBeenCalledWith(
        expect.objectContaining({ status: "done" }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: "Card" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Record payment" }));
    await waitFor(() =>
      expect(client.recordCustomerPayment).toHaveBeenCalledWith(
        expect.objectContaining({ customerId: sherif, amountMinor: 99_900, method: "card" }),
      ),
    );
  });
});
