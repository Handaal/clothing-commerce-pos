import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { on: vi.fn(), isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn() },
  session: {},
}));

import { PosUpdates, watchForUpgradeRequired } from "./updater";

function fakeUpdater() {
  const listeners = new Map<string, (...args: unknown[]) => void>();
  return {
    autoDownload: false,
    autoInstallOnAppQuit: true,
    feed: "",
    installed: 0,
    setFeedURL(options: { url: string }) {
      this.feed = options.url;
    },
    checkForUpdates: vi.fn(async () => undefined),
    quitAndInstall() {
      this.installed += 1;
    },
    on(event: string, listener: (...args: never[]) => void) {
      listeners.set(event, listener as (...args: unknown[]) => void);
    },
    emit(event: string, value: unknown) {
      listeners.get(event)?.(value);
    },
  };
}

describe("POS updates", () => {
  it("downloads from the shop's server and installs only once nothing is waiting to be sent", () => {
    let unsent = 2;
    const updater = fakeUpdater();
    const updates = new PosUpdates(
      { apiOrigin: "https://shop.test", rendererUrl: "x", unsentCount: () => unsent },
      updater,
    );
    updates.start();
    expect(updater.feed).toBe("https://shop.test/updates/pos/");
    expect(updater.autoDownload).toBe(true);
    expect(updater.autoInstallOnAppQuit).toBe(false);
    updater.emit("update-available", { version: "0.2.0" });
    expect(updates.getState()).toMatchObject({ status: "downloading", version: "0.2.0" });
    updater.emit("update-downloaded", { version: "0.2.0" });
    expect(updates.getState()).toMatchObject({ status: "ready", waitingForSync: true });
    expect(updater.autoInstallOnAppQuit).toBe(false);
    expect(updates.installNow()).toBe(false);
    unsent = 0;
    updates.refreshInstallOnQuit();
    expect(updater.autoInstallOnAppQuit).toBe(true);
    expect(updates.installNow()).toBe(true);
    expect(updater.installed).toBe(1);
  });

  it("is unavailable in development, and remembers when the server says it is too old", () => {
    const updates = new PosUpdates(
      { apiOrigin: "https://shop.test", rendererUrl: "x", unsentCount: () => 0 },
      null,
    );
    updates.start();
    updates.markRequired();
    expect(updates.getState()).toMatchObject({ status: "unavailable", required: true });
    expect(updates.installNow()).toBe(false);
  });

  it("spots a 426 on the main process's own API calls", async () => {
    const onRequired = vi.fn();
    const fake = (async () => new Response("{}", { status: 426 })) as typeof fetch;
    await watchForUpgradeRequired(
      "https://shop.test",
      onRequired,
      fake,
    )("https://shop.test/api/v1/x");
    await watchForUpgradeRequired("https://shop.test", onRequired, fake)("https://other.test/api");
    expect(onRequired).toHaveBeenCalledTimes(1);
  });
});
