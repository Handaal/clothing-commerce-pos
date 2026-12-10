// @vitest-environment jsdom
import { ApiHttpError, type LicenseStatus } from "@shifted/clothing-commerce-sdk";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../shell/i18n";
import { ActivationPanel } from "./ActivationPanel";
import { LicenceBanner } from "./LicenceGate";

const show = (node: ReactNode) => render(<I18nProvider>{node}</I18nProvider>);
const status = (patch: Partial<LicenseStatus> = {}): LicenseStatus => ({
  activated: true,
  machineCode: "AB12C-DE34F-GH56I-JK78L",
  licensedTo: "Zee Store",
  expiresAt: null,
  expired: false,
  renewSoon: false,
  daysLeft: null,
  ...patch,
});

beforeEach(() => window.localStorage.setItem("pos.lang", "en"));
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("licence banner", () => {
  const client = { activateLicense: vi.fn() };
  it("stays hidden with no end date or more than a week left", () => {
    const { container } = show(
      <LicenceBanner client={client} status={status()} onActivated={vi.fn()} />,
    );
    expect(container.textContent).toBe("");
  });
  it("warns in the last week and says read-only once ended", () => {
    show(
      <LicenceBanner
        client={client}
        status={status({ expiresAt: "2026-12-14T00:00:00Z", renewSoon: true, daysLeft: 5 })}
        onActivated={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /ends in 5 day/ })).toBeTruthy();
    cleanup();
    show(
      <LicenceBanner
        client={client}
        status={status({ expiresAt: "2026-12-01T00:00:00Z", expired: true })}
        onActivated={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /read-only/ }));
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

describe("activation panel", () => {
  it("sends the pasted key and reports success", async () => {
    const next = status();
    const client = { activateLicense: vi.fn().mockResolvedValue(next) };
    const onActivated = vi.fn();
    show(
      <ActivationPanel
        client={client}
        status={status({ activated: false })}
        onActivated={onActivated}
      />,
    );
    expect(screen.getByText("AB12C-DE34F-GH56I-JK78L")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Activation key/), { target: { value: " abc.def " } });
    fireEvent.click(screen.getByRole("button", { name: "Activate" }));
    await vi.waitFor(() => expect(onActivated).toHaveBeenCalledWith(next));
    expect(client.activateLicense).toHaveBeenCalledWith({ key: "abc.def" });
  });
  it("says so when the key is not for this computer", async () => {
    const client = {
      activateLicense: vi
        .fn()
        .mockRejectedValue(new ApiHttpError("bad", 422, "LICENSE_INVALID", null, undefined)),
    };
    show(
      <ActivationPanel
        client={client}
        status={status({ activated: false })}
        onActivated={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText(/Activation key/), { target: { value: "abc.def" } });
    fireEvent.click(screen.getByRole("button", { name: "Activate" }));
    expect(await screen.findByText(/not valid for this computer/)).toBeTruthy();
  });
});
