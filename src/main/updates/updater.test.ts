import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { on: vi.fn(), isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn() },
}));

import { PosUpdates } from "./updater";

function fakeUpdater(download: () => Promise<unknown> = async () => undefined) {
  const listeners = new Map<string, (...args: unknown[]) => void>();
  return {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    feed: "",
    installed: 0,
    downloads: 0,
    setFeedURL(options: { url: string }) {
      this.feed = options.url;
    },
    checkForUpdates: vi.fn(async () => undefined),
    downloadUpdate() {
      this.downloads += 1;
      return download();
    },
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

describe("POS updates (offered, never forced)", () => {
  it("only offers a new version; downloads and installs when chosen, after every sale is sent", () => {
    let unsent = 2;
    const updater = fakeUpdater();
    const updates = new PosUpdates(
      { apiOrigin: "https://shop.test", rendererUrl: "x", unsentCount: () => unsent },
      updater,
    );
    updates.start();
    expect(updater.feed).toBe("https://shop.test/updates/pos/");
    expect(updater.autoDownload).toBe(false);
    expect(updater.autoInstallOnAppQuit).toBe(false);

    updater.emit("update-available", { version: "1.0.3" });
    expect(updates.getState()).toMatchObject({ status: "available", version: "1.0.3" });
    expect(updater.downloads).toBe(0);

    expect(updates.download()).toBe(true);
    expect(updater.downloads).toBe(1);
    expect(updates.getState().status).toBe("downloading");

    updater.emit("update-downloaded", { version: "1.0.3" });
    expect(updates.getState()).toMatchObject({ status: "ready", waitingForSync: true });
    expect(updater.autoInstallOnAppQuit).toBe(false);
    expect(updates.installNow()).toBe(false);
    unsent = 0;
    expect(updates.installNow()).toBe(true);
    expect(updater.installed).toBe(1);
  });

  it("lets the manager try again when a download fails", async () => {
    const updater = fakeUpdater(async () => {
      throw new Error("offline");
    });
    const updates = new PosUpdates(
      { apiOrigin: "https://shop.test", rendererUrl: "x", unsentCount: () => 0 },
      updater,
    );
    updates.start();
    updater.emit("update-available", { version: "1.0.3" });
    updates.download();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(updates.getState()).toMatchObject({ status: "available", failed: true });
    expect(updates.download()).toBe(true);
  });

  it("answers Check for updates without downloading anything", async () => {
    const updater = fakeUpdater();
    const updates = new PosUpdates(
      {
        apiOrigin: "https://shop.test",
        rendererUrl: "x",
        unsentCount: () => 0,
        currentVersion: "1.0.2",
      },
      updater,
    );
    updates.start();
    expect(updates.getState().currentVersion).toBe("1.0.2");

    expect(await updates.checkNow()).toBe("latest");
    expect(updates.getState().lastCheckedAt).not.toBeNull();

    updater.checkForUpdates.mockImplementationOnce(async () => {
      updater.emit("update-available", { version: "1.0.3" });
      return undefined;
    });
    expect(await updates.checkNow()).toBe("available");
    expect(updates.getState()).toMatchObject({ status: "available", version: "1.0.3" });
    expect(updater.downloads).toBe(0);

    updater.checkForUpdates.mockRejectedValueOnce(new Error("offline"));
    const offline = new PosUpdates(
      { apiOrigin: "https://shop.test", rendererUrl: "x", unsentCount: () => 0 },
      updater,
    );
    expect(await offline.checkNow()).toBe("offline");
    expect(offline.getState().lastCheckedAt).toBeNull();
  });

  it("is unavailable in development and never installs there", () => {
    const updates = new PosUpdates(
      { apiOrigin: "https://shop.test", rendererUrl: "x", unsentCount: () => 0 },
      null,
    );
    updates.start();
    expect(updates.getState().status).toBe("unavailable");
    expect(updates.download()).toBe(false);
    expect(updates.installNow()).toBe(false);
  });

  it("says Check for updates is unavailable in development", async () => {
    const updates = new PosUpdates(
      { apiOrigin: "https://shop.test", rendererUrl: "x", unsentCount: () => 0 },
      null,
    );
    expect(await updates.checkNow()).toBe("unavailable");
  });
});
