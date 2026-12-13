// @vitest-environment jsdom
import {
  type CommerceClient,
  type OrderDetailResponse,
  type ReturnDetailResponse,
  type ReturnEligibilityResponse,
  type TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReturnsBridge, ReturnWorkflow } from "../../shared/returns";
import { I18nProvider } from "../shell/i18n";
import { ReturnDesk } from "./ReturnDesk";
import { CONNECTION_REQUIRED } from "./commands.mjs";

// ReturnDesk reads language/locale from the i18n context; the test-setup pins it to English.
function render(ui: ReactElement, options?: Parameters<typeof rtlRender>[1]) {
  return rtlRender(ui, { wrapper: I18nProvider, ...options });
}

const order: OrderDetailResponse = {
  header: {
    id: "order-secret",
    orderNumber: "POS-42",
    channel: "pos",
    status: "placed",
    brandId: "brand-secret",
    branchId: "branch-secret",
    currency: "USD",
    totalMinor: 5000,
    placedAt: "2026-09-20T10:00:00Z",
  },
  lines: [
    {
      lineNumber: 1,
      variantId: "variant-secret",
      productName: "Linen shirt",
      sku: "SHIRT-M",
      quantity: 2,
      unitPriceMinor: 2500,
      lineTotalMinor: 5000,
    },
  ],
  cancellation: null,
  fulfillmentProgress: { status: "fulfilled", lines: [] },
};
const eligibility: ReturnEligibilityResponse = {
  orderId: order.header.id,
  currency: "USD",
  eligible: true,
  reason: null,
  maxRefundableMinor: 5000,
  policy: {
    allowedReasons: null,
    manualRefundsEnabled: true,
    maxManualRefundMinor: null,
    windowDays: 30,
  },
  lines: [
    {
      orderLineId: "line-secret",
      lineNumber: 1,
      variantId: "variant-secret",
      purchasedQuantity: 2,
      fulfilledQuantity: 2,
      returnedQuantity: 0,
      eligibleQuantity: 2,
      unitPriceMinor: 2500,
    },
  ],
};
const result: ReturnDetailResponse = {
  id: "return-secret",
  orderId: order.header.id,
  channel: "pos",
  source: "pos",
  actorMembershipId: "actor-secret",
  status: "accepted",
  currency: "USD",
  amountMinor: 2500,
  inventoryLocationId: null,
  inventoryOperationId: null,
  createdAt: "2026-09-20T12:00:00Z",
  lines: [
    {
      orderLineId: "line-secret",
      lineNumber: 1,
      variantId: "variant-secret",
      quantity: 1,
      reason: "Size did not fit",
      disposition: "non_restock",
      amountMinor: 2500,
    },
  ],
  refund: {
    id: "refund-secret",
    returnId: "return-secret",
    paymentId: "payment-secret",
    method: "cash",
    status: "pending",
    amountMinor: 2500,
    currency: "USD",
    settlementReference: null,
    settledAt: null,
  },
};
const register = {
  registerId: "register-secret",
  registerName: "Front",
  branchId: "branch-secret",
  branchName: "Main",
  defaultInventoryLocationId: "location-secret",
  defaultInventoryLocationName: "Sellable floor",
  sellingCurrency: "USD",
  canSell: true as const,
  branch: {
    displayName: "Main",
    addressLine1: null,
    addressLine2: null,
    city: null,
    region: null,
    postalCode: null,
    countryCode: null,
    contactEmail: null,
    contactPhone: null,
    receiptFooter: null,
  },
};
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function fixture(eligible = eligibility, returned = result) {
  const createReturn = vi.fn(async () => returned);
  const settleRefund = vi.fn(async () => ({
    ...returned,
    refund: { ...returned.refund, status: "succeeded" as const },
  }));
  const client = {
    listOrders: vi.fn(async () => ({
      items: [order.header],
      pageInfo: { hasMore: false, nextCursor: null },
    })),
    getOrder: vi.fn(async () => order),
    getReturnEligibility: vi.fn(async () => eligible),
    listReturns: vi.fn(async () => ({ items: [], pageInfo: { hasMore: false, nextCursor: null } })),
    createReturn,
    settleRefund,
    getReturn: vi.fn(async () => returned),
  } as unknown as TenantCommerceClient;
  const health = vi.fn(async () => ({})) as unknown as CommerceClient["getHealth"];
  let workflow: ReturnWorkflow | null = null;
  let saved: Parameters<TenantCommerceClient["createReturn"]>[0];
  const bridge: ReturnsBridge = {
    hasPending: async () => workflow !== null,
    inspect: async () => ({ workflow }),
    start: async (_session, intent) => {
      saved = { ...intent, idempotencyKey: "main-owned-key" };
      workflow = {
        id: "workflow",
        orderId: order.header.id,
        orderReference: "POS-42",
        stage: "prepared",
        createdAt: result.createdAt,
        result: null,
        outcome: null,
      };
      try {
        const value = await client.createReturn(saved);
        workflow = { ...workflow, stage: "return_acknowledged", result: value };
        return { workflow };
      } catch {
        return {
          workflow,
          error: { code: "UNKNOWN", message: "Recover saved return", uncertain: true },
        };
      }
    },
    recover: async () => {
      const value = await client.createReturn(saved);
      workflow = { ...workflow!, stage: "return_acknowledged", result: value };
      return { workflow };
    },
    settle: async (_session, id, reference) => {
      const value = await client.settleRefund({
        returnId: id,
        settlementReference: reference,
        idempotencyKey: "settlement-key",
      });
      workflow = { ...workflow!, stage: "completed", result: value, outcome: "acknowledged" };
      return { workflow };
    },
    finish: async () => {
      workflow = { ...workflow!, stage: "completed" };
      return { workflow };
    },
  };
  render(
    <ReturnDesk
      client={client}
      health={health}
      register={register}
      onLocked={vi.fn()}
      bridge={bridge}
      getToken={async () => "test-session"}
    />,
  );
  return { client, createReturn, settleRefund };
}
// Step 1 loads recent till sales by itself; pick the sale, then step 2 sets one unit of line 1.
async function selectLine() {
  fireEvent.click(await screen.findByText(/Order POS-42 ·/));
  const more = await screen.findByLabelText("One more of line 1");
  await waitFor(() => expect((more as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(more);
}
// With a business reason list the reasons are chips (radio buttons); otherwise a free-text input with
// quick chips beside it.
async function chooseReason(reason: string) {
  const group = screen.queryByRole("radiogroup", { name: "Reason for line 1" });
  if (group) {
    fireEvent.click(screen.getByRole("radio", { name: reason }));
  } else {
    fireEvent.change(screen.getByLabelText("Reason for line 1"), { target: { value: reason } });
  }
}
async function review() {
  await chooseReason("Size did not fit");
  fireEvent.click(screen.getByText("Review return"));
}

describe("connected return cashier", () => {
  it("shows server eligibility, limits quantities, submits no amount and settles only after cash attestation", async () => {
    const { createReturn, settleRefund } = fixture();
    await selectLine();
    expect(screen.getByText(/Bought 2 · already returned 0/)).toBeTruthy();
    // Quantities can never exceed what is still returnable.
    fireEvent.change(screen.getByLabelText("Quantity for line 1"), { target: { value: "3" } });
    expect((screen.getByLabelText("Quantity for line 1") as HTMLInputElement).value).toBe("2");
    // No reason yet: cannot review.
    expect((screen.getByText("Review return") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Quantity for line 1"), { target: { value: "1" } });
    // Back in stock is the default for a resaleable item.
    expect((screen.getByLabelText("Disposition for line 1") as HTMLInputElement).checked).toBe(
      true,
    );
    await review();
    fireEvent.click(screen.getByText("Confirm return"));
    await screen.findByText(/Refund:.*to hand back/);
    expect(createReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        inventoryLocationId: "location-secret",
        refundMode: "pending",
        lines: [
          {
            orderLineId: "line-secret",
            quantity: 1,
            disposition: "restock",
            reason: "Size did not fit",
          },
        ],
      }),
    );
    expect(JSON.stringify(createReturn.mock.calls)).not.toMatch(/amountMinor|expectedTotal/);
    expect(
      (screen.getByText("Record cash refund", { selector: "button" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.change(screen.getByLabelText("Note for this refund"), {
      target: { value: "Till log 42" },
    });
    fireEvent.click(screen.getByLabelText("I have handed back the displayed cash amount."));
    fireEvent.click(screen.getByText("Record cash refund", { selector: "button" }));
    await screen.findByText(/Refund:.*handed back/);
    expect(settleRefund).toHaveBeenCalledWith(
      expect.objectContaining({ settlementReference: "Till log 42" }),
    );
    expect(document.body.textContent).not.toContain("-secret");
  });
  it("marks a damaged item as not going back into stock", async () => {
    const { createReturn } = fixture();
    await selectLine();
    fireEvent.click(screen.getByRole("button", { name: "Damaged / faulty" }));
    expect((screen.getByLabelText("Disposition for line 1") as HTMLInputElement).checked).toBe(
      false,
    );
    fireEvent.click(screen.getByText("Review return"));
    fireEvent.click(screen.getByText("Confirm return"));
    await screen.findByText(/Refund:/);
    expect(createReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        inventoryLocationId: null,
        lines: [
          expect.objectContaining({ disposition: "non_restock", reason: "Damaged / faulty" }),
        ],
      }),
    );
  });
  it("filters recent sales by order number or customer", async () => {
    fixture();
    await screen.findByText(/Order POS-42 ·/);
    fireEvent.change(screen.getByLabelText("Search sales"), { target: { value: "nope" } });
    expect(screen.queryByText(/Order POS-42 ·/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Search sales"), { target: { value: "pos-42" } });
    expect(screen.getByText(/Order POS-42 ·/)).toBeTruthy();
  });
  it("uses policy reasons and forbids electronic settlement", async () => {
    fixture(
      {
        ...eligibility,
        policy: { ...eligibility.policy, allowedReasons: ["Size did not fit", "Damaged"] },
      },
      { ...result, refund: { ...result.refund, method: "electronic" } },
    );
    await selectLine();
    expect(screen.getByRole("radiogroup", { name: "Reason for line 1" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Size did not fit" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Damaged" })).toBeTruthy();
    await review();
    fireEvent.click(screen.getByText("Confirm return"));
    await screen.findByText(/Electronic refunds await provider processing/);
    expect(screen.queryByText("Record cash refund")).toBeNull();
  });
  it("shows and settles a refund split across the payments the customer used", async () => {
    const part = { ...result.refund, amountMinor: 1000 };
    const split: ReturnDetailResponse = {
      ...result,
      refunds: [part, { ...part, id: "refund-two", method: "instapay", amountMinor: 1500 }],
    };
    const { settleRefund } = fixture(
      {
        ...eligibility,
        payments: [
          { paymentId: "p1", method: "cash", paidMinor: 1000, refundableMinor: 1000 },
          { paymentId: "p2", method: "instapay", paidMinor: 4000, refundableMinor: 4000 },
        ],
      },
      split,
    );
    await selectLine();
    await review();
    const parts = () =>
      [...screen.getByLabelText("How the refund goes back").querySelectorAll("li")].map(
        (item) => item.textContent,
      );
    expect(parts()).toEqual([
      expect.stringMatching(/cash.*10\.00/),
      expect.stringMatching(/InstaPay.*15\.00/),
    ]);
    fireEvent.click(screen.getByText("Confirm return"));
    await screen.findByText(/Method: cash \+ InstaPay/);
    expect(parts()).toHaveLength(2);
    fireEvent.click(screen.getByLabelText("I have given back each amount shown."));
    fireEvent.click(screen.getByText("Record refund", { selector: "button" }));
    await waitFor(() => expect(settleRefund).toHaveBeenCalledTimes(1));
  });
  it("says so before confirming when the items are worth more than was paid", async () => {
    fixture({ ...eligibility, maxRefundableMinor: 1000 });
    await selectLine();
    await review();
    expect(screen.getByText(/worth more than the customer has paid/)).toBeTruthy();
  });
  it("disables submission on disconnect and sends nothing", async () => {
    const { createReturn } = fixture();
    await selectLine();
    await review();
    fireEvent(window, new Event("offline"));
    expect(screen.getByText(CONNECTION_REQUIRED)).toBeTruthy();
    expect((screen.getByText("Confirm return") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText("Confirm return"));
    expect(createReturn).not.toHaveBeenCalled();
  });
  it("locks an unknown result and retries the exact command after reconnecting", async () => {
    const { client } = fixture();
    const create = vi
      .spyOn(client, "createReturn")
      .mockRejectedValueOnce(new Error("response lost"))
      .mockResolvedValue(result);
    await selectLine();
    await review();
    fireEvent.click(screen.getByText("Confirm return"));
    await screen.findByText("Check again");
    expect((screen.getByText("Edit return") as HTMLButtonElement).disabled).toBe(true);
    fireEvent(window, new Event("online"));
    await waitFor(() =>
      expect((screen.getByText("Check again") as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(screen.getByText("Check again"));
    await screen.findByText(/Refund:.*to hand back/);
    expect(create.mock.calls[0][0]).toEqual(create.mock.calls[1][0]);
  });
});
