// @vitest-environment jsdom

import { cleanup, fireEvent, render as rtlRender, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../shell/i18n";
import { partPaymentAmounts, PayModal, type PayDraft } from "./PayModal";

function render(ui: ReactElement) {
  return rtlRender(ui, { wrapper: I18nProvider });
}
afterEach(cleanup);

describe("PayModal installments", () => {
  function setup(onConfirm = vi.fn()) {
    render(
      <PayModal
        netMinor={120_000}
        currency="EGP"
        submitting={false}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Installments/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Customer phone" }), {
      target: { value: "01001234567" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Customer name" }), {
      target: { value: "Mona" },
    });
    return onConfirm;
  }
  const complete = () => screen.getByRole("button", { name: "Complete sale" }) as HTMLButtonElement;

  it("needs the amount only once: cash received defaults to what is paid now", () => {
    const onConfirm = setup();
    expect(complete().disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Paying now" }), {
      target: { value: "500" },
    });
    expect(screen.getByTestId("pay-balance").textContent).toContain("700");
    fireEvent.click(complete());
    expect(onConfirm).toHaveBeenCalledWith(
      [{ method: "cash", amountMinor: 50_000, cashReceivedMinor: 50_000 }],
      { name: "Mona", phone: "+201001234567" },
      50_000,
      undefined,
    );
  });

  it("adds up split tenders and still works out change", () => {
    const onConfirm = setup();
    fireEvent.change(screen.getByRole("textbox", { name: "Paying now" }), {
      target: { value: "300" },
    });
    fireEvent.click(screen.getByRole("button", { name: "+ Split payment" }));
    fireEvent.change(screen.getAllByRole("textbox", { name: "Paying now" })[1]!, {
      target: { value: "200" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: /Cash received/ }), {
      target: { value: "350" },
    });
    fireEvent.click(complete());
    expect(onConfirm).toHaveBeenCalledWith(
      [
        { method: "cash", amountMinor: 30_000, cashReceivedMinor: 35_000 },
        { method: "card", amountMinor: 20_000 },
      ],
      expect.anything(),
      50_000,
      undefined,
    );
  });

  it("refuses a part payment that covers the whole total", () => {
    setup();
    fireEvent.change(screen.getByRole("textbox", { name: "Paying now" }), {
      target: { value: "1200" },
    });
    expect(screen.getByText(/covers the whole total/)).toBeTruthy();
    expect(complete().disabled).toBe(true);
  });

  it("sells with nothing paid now (لم يدفع): the customer owes the whole total", () => {
    const onConfirm = setup();
    fireEvent.click(screen.getByRole("button", { name: "Not paid" }));
    expect(screen.getByTestId("pay-not-paid")).toBeTruthy();
    expect(screen.getByTestId("pay-balance").textContent).toContain("1,200");
    fireEvent.click(complete());
    expect(onConfirm).toHaveBeenCalledWith(
      [],
      { name: "Mona", phone: "+201001234567" },
      0,
      undefined,
    );
  });

  it("still needs a customer when nothing is paid, and can go back to paying something", () => {
    render(
      <PayModal
        netMinor={120_000}
        currency="EGP"
        submitting={false}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Installments/ }));
    fireEvent.click(screen.getByRole("button", { name: "Not paid" }));
    expect(complete().disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Pay something now" }));
    expect(screen.queryByTestId("pay-not-paid")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Paying now" })).toBeTruthy();
  });

  it("offers round part amounts", () => {
    expect(partPaymentAmounts(120_000)).toEqual([30_000, 40_000, 60_000]);
    expect(partPaymentAmounts(500)).toEqual([]);
  });
});

describe("PayModal offline tender truthfulness", () => {
  it("lets the cashier correct a matched name while keeping that customer's phone fixed", async () => {
    render(
      <PayModal
        netMinor={5_000}
        currency="EGP"
        submitting={false}
        lookupCustomer={async () => ({ name: "Old Name" })}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const phone = screen.getByRole("textbox", { name: "Customer phone" }) as HTMLInputElement;
    fireEvent.change(phone, { target: { value: "+201001234567" } });
    await waitFor(() => expect(phone.readOnly).toBe(true));
    const name = screen.getByRole("textbox", { name: "Customer name" }) as HTMLInputElement;
    fireEvent.change(name, { target: { value: "New Name" } });
    expect(name.value).toBe("New Name");
    expect(phone.value).toBe("+201001234567");
    fireEvent.click(screen.getByRole("button", { name: "Use another phone" }));
    expect(phone.readOnly).toBe(false);
    expect(phone.value).toBe("");
  });

  it("states that offline non-cash tenders are recorded, not captured or settled", () => {
    render(
      <PayModal
        netMinor={5_000}
        currency="USD"
        submitting={false}
        disableFreeformCustomer
        offlineTenderNotice
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    // Cash only: no notice needed.
    expect(screen.queryByRole("note")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Card" }));
    expect(screen.getByRole("note").textContent).toMatch(/recorded by the cashier/);
    expect(screen.getByRole("note").textContent).toMatch(/not connected to a payment gateway/);
  });

  it("never shows the offline notice on the connected checkout", () => {
    render(
      <PayModal
        netMinor={5_000}
        currency="USD"
        submitting={false}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Card" }));
    expect(screen.queryByRole("note")).toBeNull();
  });
});

describe("PayModal keeps the customer while the sale is open", () => {
  it("shows what was typed again after the screen is closed and opened (to add an item)", () => {
    let saved: PayDraft | undefined;
    const open = () =>
      render(
        <PayModal
          netMinor={120_000}
          currency="EGP"
          submitting={false}
          onConfirm={vi.fn()}
          onCancel={vi.fn()}
          draft={saved}
          onDraftChange={(next) => (saved = next)}
        />,
      );
    const first = open();
    fireEvent.click(screen.getByRole("button", { name: /^Installments/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Customer phone" }), {
      target: { value: "01001234567" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Customer name" }), {
      target: { value: "Mona" },
    });
    first.unmount();

    // The cart may have changed meanwhile: a new total, the same customer.
    open();
    expect(
      (screen.getByRole("textbox", { name: "Customer phone" }) as HTMLInputElement).value,
    ).toBe("01001234567");
    expect((screen.getByRole("textbox", { name: "Customer name" }) as HTMLInputElement).value).toBe(
      "Mona",
    );
    expect(screen.getByRole("button", { name: /^Installments/ }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });
});
