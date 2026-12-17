import { app, BrowserWindow, ipcMain } from "electron";

import {
  UPDATES_IPC_CHANNELS,
  type UpdateCheckOutcome,
  type UpdateState,
} from "../../shared/updates";
import { isAllowedRendererNavigation } from "../renderer-origin";

// The POS's own updates (ADR-048 §5), the Modar way: offered, never forced. A release puts the new installer
// and `latest.yml` in the server's /updates/pos/ folder; each till looks there on start and every few hours
// and shows "Version X is available". Nothing is downloaded or installed until a manager presses Update, and
// the install itself waits until every sale and change made offline has been sent. The server answers every
// till version, so a till that is never updated keeps working. The local database stays across updates.
// Settings → Updates also has "Check for updates" (like Modar) for a till that stays open all day.

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

interface UpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  setFeedURL(options: { provider: "generic"; url: string }): void;
  checkForUpdates(): Promise<{ isUpdateAvailable?: boolean } | null | undefined | void>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
  on(event: string, listener: (...args: never[]) => void): unknown;
}

export interface UpdatesOptions {
  readonly apiOrigin: string;
  readonly rendererUrl: string;
  /** Count of offline sales and changes not yet sent to the server. */
  readonly unsentCount: () => number;
  /** The version this till runs (app.getVersion() in the app). */
  readonly currentVersion?: string;
  /** Tests pass a fake; the app loads electron-updater (packaged builds only). */
  readonly updater?: UpdaterLike | null;
}

export class PosUpdates {
  private state: UpdateState = {
    status: "idle",
    version: null,
    percent: 0,
    waitingForSync: false,
    failed: false,
    currentVersion: null,
    lastCheckedAt: null,
  };

  constructor(
    private readonly options: UpdatesOptions,
    private readonly updater: UpdaterLike | null,
  ) {
    this.state = { ...this.state, currentVersion: options.currentVersion ?? null };
  }

  getState(): UpdateState {
    return this.state;
  }

  private set(next: Partial<UpdateState>): void {
    this.state = { ...this.state, ...next };
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(UPDATES_IPC_CHANNELS.changed, this.state);
    }
  }

  refreshWaitingForSync(): void {
    const waiting = this.options.unsentCount() > 0;
    if (waiting !== this.state.waitingForSync) this.set({ waitingForSync: waiting });
  }

  async check(): Promise<void> {
    await this.checkNow();
  }

  /** Looks for a new version now and says what it found; never downloads anything. */
  async checkNow(): Promise<UpdateCheckOutcome> {
    if (!this.updater) return "unavailable";
    // Once a version is downloading or downloaded, keep it; a newer one is offered after that install.
    if (this.state.status === "downloading" || this.state.status === "ready") return "available";
    try {
      const result = await this.updater.checkForUpdates();
      this.set({ lastCheckedAt: new Date().toISOString() });
      if (this.state.status === "available") return "available";
      return result && result.isUpdateAvailable === true ? "available" : "latest";
    } catch {
      // Offline or nothing published yet: the periodic check looks again later.
      return "offline";
    }
  }

  /** The manager chose to update: download the available version. */
  download(): boolean {
    if (!this.updater || (this.state.status !== "available" && !this.state.failed)) return false;
    this.set({ status: "downloading", percent: 0, failed: false });
    this.updater.downloadUpdate().catch(() => this.set({ status: "available", failed: true }));
    return true;
  }

  installNow(): boolean {
    this.refreshWaitingForSync();
    if (!this.updater || this.state.status !== "ready" || this.state.waitingForSync) return false;
    this.updater.quitAndInstall(true, true);
    return true;
  }

  start(): void {
    const updater = this.updater;
    if (!updater) {
      this.set({ status: "unavailable" });
      return;
    }
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.setFeedURL({ provider: "generic", url: `${this.options.apiOrigin}/updates/pos/` });
    updater.on("update-available", ((info: { version: string }) =>
      this.set({ status: "available", version: info.version, failed: false })) as never);
    updater.on("download-progress", ((progress: { percent: number }) =>
      this.set({ percent: Math.round(progress.percent) })) as never);
    updater.on("update-downloaded", ((info: { version: string }) => {
      this.set({ status: "ready", version: info.version, percent: 100 });
      this.refreshWaitingForSync();
    }) as never);
    updater.on("error", (() => undefined) as never);
    void this.check();
    setInterval(() => void this.check(), CHECK_EVERY_MS).unref();
    setInterval(() => this.refreshWaitingForSync(), 60_000).unref();
  }
}

/** Loads electron-updater in a packaged app; null in development (nothing to update from). */
function loadUpdater(): UpdaterLike | null {
  if (!app.isPackaged) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (require("electron-updater") as { autoUpdater: UpdaterLike }).autoUpdater;
}

export function startPosUpdates(options: UpdatesOptions): PosUpdates {
  const updates = new PosUpdates(
    { ...options, currentVersion: options.currentVersion ?? app.getVersion() },
    options.updater === undefined ? loadUpdater() : options.updater,
  );
  const trusted = (event: Electron.IpcMainInvokeEvent) => {
    if (
      !event.senderFrame ||
      !isAllowedRendererNavigation(event.senderFrame.url, options.rendererUrl)
    ) {
      throw new Error("Untrusted sender.");
    }
  };
  ipcMain.handle(UPDATES_IPC_CHANNELS.state, (event) => {
    trusted(event);
    updates.refreshWaitingForSync();
    return updates.getState();
  });
  ipcMain.handle(UPDATES_IPC_CHANNELS.check, (event) => {
    trusted(event);
    return updates.checkNow();
  });
  ipcMain.handle(UPDATES_IPC_CHANNELS.download, (event) => {
    trusted(event);
    return updates.download();
  });
  ipcMain.handle(UPDATES_IPC_CHANNELS.install, (event) => {
    trusted(event);
    return updates.installNow();
  });
  updates.start();
  return updates;
}
