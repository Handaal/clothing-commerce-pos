// @vitest-environment jsdom
import {
  ApiHttpError,
  ApiNetworkError,
  type CommerceClient,
  type ShopSetup,
  type ShopSetupStepId,
  type TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../shell/i18n";
import { ThemeProvider } from "../shell/theme";
import { NewBusiness } from "./NewBusiness";
import { SETUP_STAGES } from "./parts";
import { ShopSetupScreen } from "./ShopSetupScreen";
import { SETUP_AR, SETUP_EN } from "./strings";
import { useInstallationPhase } from "./useInstallationPhase";

const show = (node: ReactNode) =>
  render(
    <ThemeProvider>
      <I18nProvider>{node}</I18nProvider>
    </ThemeProvider>,
  );
const type = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: RegExp | string) => fireEvent.click(screen.getByRole("button", { name }));
const http = (status: number, code: string) =>
  new ApiHttpError("refused", status, code, null, undefined);

beforeEach(() => window.localStorage.setItem("pos.lang", "en"));
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("creating the business on the POS", () => {
  function mount() {
    const createBusiness = vi.fn().mockResolvedValue({ tenantId: "t-1", tenantName: "Zee" });
    const createRecoveryCode = vi.fn().mockResolvedValue({ recoveryCode: "AAAA-BBBB" });
    const client = {
      createBusiness,
      getLicenseStatus: vi.fn().mockResolvedValue({
        activated: false,
        machineCode: "AB12C-DE34F-GH56I-JK78L",
        licensedTo: null,
        expiresAt: null,
        expired: false,
        renewSoon: false,
        daysLeft: null,
      }),
      withTenant: () => ({ createRecoveryCode }),
    } as unknown as CommerceClient;
    const onSignIn = vi.fn().mockResolvedValue({ ok: true, session: {} });
    const onReady = vi.fn();
    const onExists = vi.fn();
    show(<NewBusiness client={client} onSignIn={onSignIn} onReady={onReady} onExists={onExists} />);
    return { createBusiness, createRecoveryCode, onSignIn, onReady, onExists };
  }
  function fill() {
    type(/^Activation key/, "payload.signature");
    type(/^Business name/, "Zee");
    press("Next");
    type(/^Your name/, "Owner");
    type(/^Username/, "Owner");
    type(/^PIN for the tills/, "2468");
    type(/^PIN again/, "2468");
    type(/^Password for the Admin app/, "a good long one");
    type(/^Password again/, "a good long one");
  }

  it("shows the machine code to send for the key", async () => {
    mount();
    expect(await screen.findByText("AB12C-DE34F-GH56I-JK78L")).toBeTruthy();
  });

  it("creates it once, signs in, and continues after the recovery code is written down", async () => {
    const api = mount();
    fill();
    press("Create my business");
    expect((await screen.findByTestId("recovery-code")).textContent).toBe("AAAA-BBBB");
    expect(api.createBusiness).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        username: "owner",
        pin: "2468",
        currency: "EGP",
        activationKey: "payload.signature",
      }),
    );
    expect(api.onSignIn).toHaveBeenCalledWith("owner", "2468");
    const next = screen.getByRole("button", { name: "Continue setup" }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    press("Continue setup");
    expect(api.onReady).toHaveBeenCalledOnce();
  });

  it("repeats an uncertain request unchanged, and lets a wrong code be corrected", async () => {
    const api = mount();
    api.createBusiness
      .mockRejectedValueOnce(new ApiNetworkError("offline"))
      .mockRejectedValueOnce(http(403, "INVALID_ACTIVATION_KEY"));
    fill();
    press("Create my business");
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await screen.findByText(/not valid for this computer/);
    expect(api.createBusiness.mock.calls[1]).toEqual(api.createBusiness.mock.calls[0]);
    expect(api.onSignIn).not.toHaveBeenCalled();
    press("Change the details");
    expect((screen.getByLabelText(/^Activation key/) as HTMLInputElement).value).toBe(
      "payload.signature",
    );
  });

  it("sends the owner to sign in when another device was first", async () => {
    const api = mount();
    api.createBusiness.mockRejectedValueOnce(http(409, "BUSINESS_SETUP_COMPLETED"));
    fill();
    press("Create my business");
    fireEvent.click(await screen.findByRole("button", { name: "Go to sign in" }));
    expect(api.onExists).toHaveBeenCalledOnce();
  });
});

describe("shop stages on the POS", () => {
  function fixture(next: ShopSetupStepId, extra: Partial<ShopSetup> = {}): ShopSetup {
    return {
      version: 3,
      business: { displayName: "Zee", defaultCurrency: "EGP", lowStockThreshold: 5 },
      brand: null,
      shop: null,
      shopStock: null,
      warehouse: null,
      tills: [],
      returns: { enabled: true, windowDays: 14, manualRefundsEnabled: false },
      accounts: [
        {
          membershipId: "m-1",
          displayName: "Owner",
          username: "owner",
          role: "admin",
          isOwner: true,
          canSignInToTill: true,
          registerIds: [],
          issue: null,
        },
      ],
      steps: SETUP_STAGES.map((id, index) => ({ id, done: index < SETUP_STAGES.indexOf(next) })),
      teamReady: true,
      readyToFinish: next === "review",
      completed: false,
      completedAt: null,
      ...extra,
    } as unknown as ShopSetup;
  }
  function mount(data: ShopSetup) {
    const client = {
      getShopSetup: vi.fn().mockResolvedValue(data),
      saveShopSetupStep: vi.fn().mockResolvedValue(data),
      completeShopSetup: vi.fn().mockResolvedValue(data),
    };
    const onFinished = vi.fn();
    show(
      <ShopSetupScreen
        client={client as unknown as TenantCommerceClient}
        onFinished={onFinished}
        onSignOut={vi.fn()}
      />,
    );
    return { ...client, onFinished };
  }

  it("lists every stage with its saved value and opens only the reachable ones", async () => {
    const api = mount(fixture("tills", { shop: { displayName: "Nasr City" } as never }));
    await screen.findByLabelText(/^Till 1 name/);
    const rail = within(screen.getByRole("list"));
    const buttons = rail.getAllByRole("button") as HTMLButtonElement[];
    expect(buttons).toHaveLength(5);
    expect(buttons[1]!.textContent).toContain("Nasr City");
    expect(buttons[1]!.disabled).toBe(false);
    expect(buttons[2]!.getAttribute("aria-current")).toBe("step");
    expect(buttons[3]!.disabled).toBe(true);
    press(/Add another till/);
    api.saveShopSetupStep.mockResolvedValue(fixture("team"));
    press("Save and continue");
    await screen.findByText("The team is right, continue");
    expect(api.saveShopSetupStep).toHaveBeenCalledWith(
      expect.objectContaining({
        step: "tills",
        expectedVersion: 3,
        tills: [{ name: "Till 1" }, { name: "Till 2" }],
      }),
    );
  });

  it("repeats an uncertain save unchanged and reloads after a change on the other app", async () => {
    const api = mount(fixture("shop"));
    api.saveShopSetupStep
      .mockRejectedValueOnce(new ApiNetworkError("offline"))
      .mockRejectedValueOnce(http(409, "SHOP_SETUP_INCOMPLETE"));
    fireEvent.click(await screen.findByRole("button", { name: "Save and continue" }));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    fireEvent.click(await screen.findByRole("button", { name: "Load the latest" }));
    expect(api.saveShopSetupStep.mock.calls[1]).toEqual(api.saveShopSetupStep.mock.calls[0]);
    await waitFor(() => expect(api.getShopSetup).toHaveBeenCalledTimes(2));
  });

  it("finishes only after the server confirms", async () => {
    const api = mount(fixture("review"));
    api.completeShopSetup.mockResolvedValue(fixture("review", { completed: true }));
    fireEvent.click(await screen.findByRole("button", { name: "Finish setup" }));
    fireEvent.click(await screen.findByRole("button", { name: "Start using the POS" }));
    expect(api.onFinished).toHaveBeenCalledOnce();
  });

  it("tells staff who can't run setup that the owner must finish it", async () => {
    const api = mount(fixture("shop"));
    cleanup();
    api.getShopSetup.mockRejectedValue(http(403, "PERMISSION_DENIED"));
    show(
      <ShopSetupScreen
        client={api as unknown as TenantCommerceClient}
        onFinished={vi.fn()}
        onSignOut={vi.fn()}
      />,
    );
    await screen.findByText(/business owner needs to finish setup/);
  });
});

describe("whether to show setup", () => {
  function Probe({ client }: { client: CommerceClient }) {
    return <p>phase:{useInstallationPhase(client).phase}</p>;
  }
  const client = (answer: Promise<unknown>) =>
    ({ getInstallationSetup: () => answer }) as unknown as CommerceClient;

  it("never offers setup while the service can't be reached", async () => {
    show(<Probe client={client(Promise.reject(new Error("offline")))} />);
    await screen.findByText("phase:unknown");
  });
  it("keeps asking after the service couldn't be reached, and offers setup once it answers", async () => {
    vi.useFakeTimers();
    try {
      const getInstallationSetup = vi
        .fn()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue({ phase: "new" });
      show(<Probe client={{ getInstallationSetup } as unknown as CommerceClient} />);
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(screen.getByText("phase:unknown")).toBeTruthy();
      await act(() => vi.advanceTimersByTimeAsync(15_000));
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(screen.getByText("phase:new")).toBeTruthy();
      expect(getInstallationSetup).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it("opens straight away on a till that has seen setup finish", async () => {
    show(<Probe client={client(Promise.resolve({ phase: "completed" }))} />);
    await screen.findByText("phase:completed");
    cleanup();
    show(<Probe client={client(new Promise(() => undefined))} />);
    expect(screen.getByText("phase:completed")).toBeTruthy();
  });
});

it("has Arabic for every setup text, with the same placeholders", () => {
  const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const key of Object.keys(SETUP_EN) as (keyof typeof SETUP_EN)[])
    expect(holes(SETUP_AR[key]), key).toEqual(holes(SETUP_EN[key]));
});
