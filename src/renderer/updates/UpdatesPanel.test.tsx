// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { UpdateCheckOutcome, UpdateState, UpdatesBridge } from "../../shared/updates";
import { I18nProvider } from "../shell/i18n";
import { UpdatesPanel } from "./UpdatesPanel";

afterEach(() => cleanup());

const base: UpdateState = {
  status: "idle",
  version: null,
  percent: 0,
  waitingForSync: false,
  failed: false,
  currentVersion: "1.0.2",
  lastCheckedAt: null,
};

function fakeBridge(outcome: UpdateCheckOutcome, after: Partial<UpdateState> = {}) {
  let listener: ((state: UpdateState) => void) | null = null;
  const bridge: UpdatesBridge = {
    getState: vi.fn(async () => base),
    checkNow: vi.fn(async () => {
      listener?.({ ...base, lastCheckedAt: "2026-12-17T20:15:00.000Z", ...after });
      return outcome;
    }),
    download: vi.fn(async () => true),
    installNow: vi.fn(async () => true),
    onChange: (next) => {
      listener = next;
      return () => {
        listener = null;
      };
    },
  };
  return bridge;
}

const show = (bridge: UpdatesBridge) =>
  render(
    <I18nProvider>
      <UpdatesPanel bridge={bridge} />
    </I18nProvider>,
  );

describe("Settings → Updates", () => {
  it("shows this till's version and says when it is the latest", async () => {
    const bridge = fakeBridge("latest");
    show(bridge);
    expect((await screen.findByTestId("updates-current-version")).textContent).toBe("1.0.2");
    expect(screen.getByTestId("updates-last-checked").textContent).toBe("Not yet");
    fireEvent.click(screen.getByTestId("updates-check"));
    expect((await screen.findByTestId("updates-outcome")).textContent).toBe(
      "You have the latest version.",
    );
    expect(screen.getByTestId("updates-last-checked").textContent).not.toBe("Not yet");
    expect(bridge.download).not.toHaveBeenCalled();
  });

  it("offers Update when a new version is found, and only downloads when pressed", async () => {
    const bridge = fakeBridge("available", { status: "available", version: "1.0.3" });
    show(bridge);
    fireEvent.click(await screen.findByTestId("updates-check"));
    expect((await screen.findByTestId("updates-outcome")).textContent).toContain("1.0.3");
    expect(bridge.download).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("updates-download"));
    await waitFor(() => expect(bridge.download).toHaveBeenCalledTimes(1));
  });

  it("says when the server cannot be reached", async () => {
    show(fakeBridge("offline"));
    fireEvent.click(await screen.findByTestId("updates-check"));
    expect((await screen.findByTestId("updates-outcome")).textContent).toContain("Couldn't reach");
  });
});
