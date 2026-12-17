// @vitest-environment jsdom

import { ApiHttpError } from "@shifted/clothing-commerce-sdk";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PosAuthBridge, PosRosterEntry } from "../../shared/pos-auth";
import { I18nProvider } from "../shell/i18n";
import type { PinRecoveryClient } from "./ForgotPin";
import { LocalLogin } from "./LocalLogin";

// ADR-049 "Forgot your PIN?" on the sign-in screen: a manager at the till, the recovery code, or the owner rescue.

const ROSTER: PosRosterEntry[] = [
  { id: "r0", username: "sherif", name: "Sherif", role: "admin", owner: true },
  { id: "r1", username: "mariam", name: "Mariam", role: "admin" },
  { id: "r2", username: "omar", name: "Omar", role: "cashier" },
];

function rosterBridge(entries: PosRosterEntry[] = ROSTER): PosAuthBridge {
  return {
    count: vi.fn().mockResolvedValue(entries.length),
    roster: vi.fn().mockResolvedValue(entries),
    replaceRosterCache: vi.fn(),
  };
}

function recoveryClient() {
  return {
    resetPinAtSignIn: vi.fn().mockResolvedValue({ ok: true }),
    recoverPin: vi.fn().mockResolvedValue({ recoveryCode: "NEW2-CODE-3456-7890-ABCD" }),
    ownerRescueCode: vi.fn().mockResolvedValue({ requestCode: "ABCDE-FGHIJ-KLMNO-PQRST" }),
    ownerRescue: vi.fn().mockResolvedValue({ recoveryCode: "RESC-UED2-3456-7890-ABCD" }),
  } satisfies Record<keyof PinRecoveryClient, unknown>;
}

function setup(client = recoveryClient(), roster = rosterBridge()) {
  render(
    <I18nProvider>
      <LocalLogin
        rosterBridge={roster}
        onSignIn={vi.fn().mockResolvedValue({ ok: false, reason: "INVALID_CREDENTIALS" })}
        onOfflineSignedIn={vi.fn()}
        pinRecovery={client as unknown as PinRecoveryClient}
      />
    </I18nProvider>,
  );
  return client;
}

async function forgotFor(name: string) {
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(name) }));
  fireEvent.click(screen.getByRole("button", { name: "Forgot your PIN?" }));
}

const field = (label: string) => screen.getByLabelText(label);
function type(label: string, value: string) {
  fireEvent.change(field(label), { target: { value } });
}
function newPin(pin: string, confirm = pin) {
  type("New PIN", pin);
  type("Confirm PIN", confirm);
}

beforeEach(() => window.localStorage.setItem("pos.lang", "en"));
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("Forgot your PIN?", () => {
  it("a manager at the till sets the new PIN, then the person signs in as usual", async () => {
    const client = setup();
    await forgotFor("Omar");
    expect(screen.queryByRole("button", { name: /lost my recovery code/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /A manager is here/ }));
    // Managers on the roster are offered; the person who forgot is never their own helper.
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Sherif",
      "Mariam",
    ]);
    fireEvent.change(field("Manager"), { target: { value: "mariam" } });
    type("Manager's PIN", "4821");
    newPin("97531");
    fireEvent.click(screen.getByRole("button", { name: "Set new PIN" }));
    await screen.findByText("Your PIN is changed. Sign in with the new PIN.");
    expect(client.resetPinAtSignIn).toHaveBeenCalledWith({
      managerUsername: "mariam",
      managerPin: "4821",
      username: "omar",
      newPin: "97531",
    });
    expect(screen.getByText("Signing in as Omar")).toBeTruthy();
  });

  it("checks the new PIN before sending and explains the server's refusals", async () => {
    const client = setup();
    client.resetPinAtSignIn.mockRejectedValueOnce(
      new ApiHttpError("no", 403, "OWNER_REQUIRED", "req-1"),
    );
    await forgotFor("Sherif");
    fireEvent.click(screen.getByRole("button", { name: /A manager is here/ }));
    type("Manager's PIN", "4821");
    newPin("12", "12");
    fireEvent.click(screen.getByRole("button", { name: "Set new PIN" }));
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "PINs have at least 4 digits, numbers only.",
    );
    newPin("123456", "123457");
    fireEvent.click(screen.getByRole("button", { name: "Set new PIN" }));
    await screen.findByText("The two PINs are not the same.");
    expect(client.resetPinAtSignIn).not.toHaveBeenCalled();
    newPin("123456");
    fireEvent.click(screen.getByRole("button", { name: "Set new PIN" }));
    await screen.findByText("Only an owner can set an owner's PIN.");
  });

  it("the recovery code sets the PIN and the new code must be written down", async () => {
    const client = setup();
    await forgotFor("Sherif");
    fireEvent.click(screen.getByRole("button", { name: /I have my recovery code/ }));
    type("Recovery code", "OLD2-CODE-3456-7890-ABCD");
    newPin("8080");
    fireEvent.click(screen.getByRole("button", { name: "Set new PIN" }));
    expect((await screen.findByTestId("forgot-pin-recovery-code")).textContent).toBe(
      "NEW2-CODE-3456-7890-ABCD",
    );
    expect(client.recoverPin).toHaveBeenCalledWith({
      username: "sherif",
      recoveryCode: "OLD2-CODE-3456-7890-ABCD",
      newPin: "8080",
    });
    const done = screen.getByRole("button", { name: "Sign in with the new PIN" });
    expect(done).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByLabelText("I have written it down"));
    fireEvent.click(done);
    await screen.findByText("Your PIN is changed. Sign in with the new PIN.");
  });

  it("the owner rescue shows the request code and takes Shifted's key", async () => {
    const client = setup();
    await forgotFor("Sherif");
    fireEvent.click(screen.getByRole("button", { name: /lost my recovery code/ }));
    await waitFor(() =>
      expect(screen.getByTestId("forgot-pin-request-code").textContent).toBe(
        "ABCDE-FGHIJ-KLMNO-PQRST",
      ),
    );
    expect(client.ownerRescueCode).toHaveBeenCalledWith({ username: "sherif" });
    type("Rescue key from Shifted", "  signed.key  ");
    newPin("2468");
    fireEvent.click(screen.getByRole("button", { name: "Set new PIN" }));
    expect((await screen.findByTestId("forgot-pin-recovery-code")).textContent).toBe(
      "RESC-UED2-3456-7890-ABCD",
    );
    expect(client.ownerRescue).toHaveBeenCalledWith({
      username: "sherif",
      rescueKey: "signed.key",
      newPin: "2468",
    });
  });

  it("on a fresh till the name is typed first, and no connection is explained", async () => {
    const client = setup(recoveryClient(), rosterBridge([]));
    client.recoverPin.mockRejectedValueOnce(new TypeError("fetch failed"));
    fireEvent.click(await screen.findByRole("button", { name: "Forgot your PIN?" }));
    const option = screen.getByRole("button", { name: /I have my recovery code/ });
    expect(option).toHaveProperty("disabled", true);
    type("Username", " Sherif ");
    fireEvent.click(option);
    type("Recovery code", "CODE");
    newPin("4444");
    fireEvent.click(screen.getByRole("button", { name: "Set new PIN" }));
    await screen.findByText(
      "This needs a connection to the server. Check the internet and try again.",
    );
    expect(client.recoverPin).toHaveBeenCalledWith(expect.objectContaining({ username: "sherif" }));
  });

  it("is hidden when the till has no server address", async () => {
    render(
      <I18nProvider>
        <LocalLogin rosterBridge={rosterBridge()} onSignIn={vi.fn()} onOfflineSignedIn={vi.fn()} />
      </I18nProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /Omar/ }));
    expect(screen.queryByRole("button", { name: "Forgot your PIN?" })).toBeNull();
  });
});
