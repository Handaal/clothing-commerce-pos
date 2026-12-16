import { app, BrowserWindow, ipcMain, session } from "electron";

import { UPDATES_IPC_CHANNELS, type UpdateState } from "../../shared/updates";
import { isAllowedRendererNavigation } from "../renderer-origin";

// The POS updates itself (ADR-048). A release puts the new installer and `latest.yml` in the server's
// /updates/pos/ folder; each till checks there on start and every few hours, downloads in the background, and
// installs when the POS is next closed, never in the middle of work, and only once every sale and change made
// offline has been sent. The local database stays where it is across updates.

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

interface UpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  setFeedURL(options: { provider: "generic"; url: string }): void;
  checkForUpdates(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
  on(event: string, listener: (...args: never[]) => void): unknown;
}

export interface UpdatesOptions {
  readonly apiOrigin: string;
  readonly rendererUrl: string;
  /** Count of offline sales and changes not yet sent to the server. */
  readonly unsentCount: () => number;
  /** Tests pass a fake; the app loads electron-updater (packaged builds only). */
  readonly updater?: UpdaterLike | null;
}

export class PosUpdates {
  private state: UpdateState = {
    status: "idle",
    version: null,
    percent: 0,
    required: false,
    waitingForSync: false,
  };

  constructor(
    private readonly options: UpdatesOptions,
    private readonly updater: UpdaterLike | null,
  ) {}

  getState(): UpdateState {
    return this.state;
  }

  private set(next: Partial<UpdateState>): void {
    this.state = { ...this.state, ...next };
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(UPDATES_IPC_CHANNELS.changed, this.state);
    }
  }

  /** The server said this POS is too old. */
  markRequired(): void {
    if (!this.state.required) this.set({ required: true });
    void this.check();
  }

  /** Install on quit only when nothing is waiting to be sent (the outbox survives an update anyway). */
  refreshInstallOnQuit(): void {
    if (!this.updater) return;
    const waiting = this.options.unsentCount() > 0;
    this.updater.autoInstallOnAppQuit = this.state.status === "ready" && !waiting;
    if (waiting !== this.state.waitingForSync) this.set({ waitingForSync: waiting });
  }

  async check(): Promise<void> {
    if (!this.updater) return;
    try {
      await this.updater.checkForUpdates();
    } catch {
      // Offline or no update published yet: try again later.
    }
  }

  installNow(): boolean {
    this.refreshInstallOnQuit();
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
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = false;
    updater.setFeedURL({ provider: "generic", url: `${this.options.apiOrigin}/updates/pos/` });
    updater.on("update-available", ((info: { version: string }) =>
      this.set({ status: "downloading", version: info.version, percent: 0 })) as never);
    updater.on("download-progress", ((progress: { percent: number }) =>
      this.set({ percent: Math.round(progress.percent) })) as never);
    updater.on("update-downloaded", ((info: { version: string }) => {
      this.set({ status: "ready", version: info.version, percent: 100 });
      this.refreshInstallOnQuit();
    }) as never);
    updater.on("error", (() => undefined) as never);
    void this.check();
    setInterval(() => void this.check(), CHECK_EVERY_MS).unref();
    setInterval(() => this.refreshInstallOnQuit(), 60_000).unref();
    app.on("before-quit", () => this.refreshInstallOnQuit());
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
    options,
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
    updates.refreshInstallOnQuit();
    return updates.getState();
  });
  ipcMain.handle(UPDATES_IPC_CHANNELS.install, (event) => {
    trusted(event);
    return updates.installNow();
  });
  // A 426 on any call from the screen means "too old": the main process's own calls are watched by the
  // fetch wrapper (see watchForUpgradeRequired).
  session.defaultSession.webRequest.onCompleted({ urls: [`${options.apiOrigin}/*`] }, (details) => {
    if (details.statusCode === 426) updates.markRequired();
  });
  updates.start();
  return updates;
}

/** Wraps fetch so a 426 from the API on the main process's calls also marks the update as required. */
export function watchForUpgradeRequired(
  apiOrigin: string,
  onRequired: () => void,
  fetchImplementation: typeof globalThis.fetch,
): typeof globalThis.fetch {
  return async (input, init) => {
    const response = await fetchImplementation(input, init);
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (response.status === 426 && url.startsWith(`${apiOrigin}/`)) onRequired();
    return response;
  };
}
