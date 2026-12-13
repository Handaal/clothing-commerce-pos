// @vitest-environment jsdom
import { ReceiptDesignSchema, type BusinessSettings } from "@shifted/clothing-commerce-sdk";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { ReceiptIdentity } from "../pos/receipt-identity";
import { I18nProvider } from "../shell/i18n";
import { ToastProvider } from "../shell/Toast";
import { ReceiptPage } from "./ReceiptPage";

afterEach(cleanup);

it("previews each change as it is made and saves the whole design", async () => {
  const settings = {
    taxIdentifier: null,
    receipt: ReceiptDesignSchema.parse({}),
  } as unknown as BusinessSettings;
  const updateBusinessSettings = vi.fn(async (input: object) => ({ ...settings, ...input }));
  const onSaved = vi.fn();
  render(
    <I18nProvider>
      <ToastProvider>
        <ReceiptPage
          client={{ getBusinessSettings: async () => settings, updateBusinessSettings } as never}
          identity={
            {
              businessName: "Zee",
              branchName: "Maadi",
              branchAddressLines: [],
              branchPhone: null,
              taxIdentifier: null,
              receiptFooter: null,
            } as unknown as ReceiptIdentity
          }
          onSaved={onSaved}
        />
      </ToastProvider>
    </I18nProvider>,
  );
  const footer = await screen.findByTestId("receipt-footerNote");
  expect(screen.queryByTestId("receipt-save")).toBeNull();
  fireEvent.change(footer, { target: { value: "Exchange within 14 days" } });
  expect(screen.getAllByText("Exchange within 14 days")).toHaveLength(2);
  expect(screen.getByText("Maadi")).toBeTruthy();
  fireEvent.click(screen.getByTestId("receipt-showBranch"));
  expect(screen.queryByText("Maadi")).toBeNull();
  fireEvent.click(screen.getByTestId("receipt-save"));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(updateBusinessSettings).toHaveBeenCalledWith(
    expect.objectContaining({
      receipt: expect.objectContaining({
        footerNote: "Exchange within 14 days",
        showBranch: false,
      }),
    }),
  );
  await waitFor(() => expect(screen.queryByTestId("receipt-save")).toBeNull());
});
