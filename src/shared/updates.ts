/**
 * The POS's own updates (ADR-048 §5): offered, never forced. The till looks for a new version on the shop's
 * server; nothing is downloaded or installed until a manager chooses to.
 */
export interface UpdateState {
  /**
   * idle: nothing new; available: a new version can be downloaded; downloading: the manager chose to update;
   * ready: downloaded, installs on "Restart and update"; unavailable: development build.
   */
  readonly status: "idle" | "available" | "downloading" | "ready" | "unavailable";
  readonly version: string | null;
  /** 0–100 while downloading. */
  readonly percent: number;
  /** Sales or other changes not yet sent: installing waits for them. */
  readonly waitingForSync: boolean;
  /** The last download failed (for example the connection dropped); pressing Update tries again. */
  readonly failed: boolean;
  /** The version this till runs now (Settings → Updates). */
  readonly currentVersion?: string | null;
  /** When the till last reached the update server (ISO time), or null when it has not yet. */
  readonly lastCheckedAt?: string | null;
}

/**
 * The answer to "Check for updates": latest (nothing newer), available (a newer version is offered, or one
 * is already downloading/downloaded), offline (the server could not be reached), unavailable (development).
 */
export type UpdateCheckOutcome = "latest" | "available" | "offline" | "unavailable";

export interface UpdatesBridge {
  getState(): Promise<UpdateState>;
  /** Looks for a new version now (the manager pressed "Check for updates"); never downloads it. */
  checkNow(): Promise<UpdateCheckOutcome>;
  /** Starts downloading the available version (only when someone chose to update). */
  download(): Promise<boolean>;
  /** Restarts and installs the downloaded update (only once nothing is waiting to be sent). */
  installNow(): Promise<boolean>;
  onChange(listener: (state: UpdateState) => void): () => void;
}

export const UPDATES_IPC_CHANNELS = Object.freeze({
  state: "updates:get-state",
  check: "updates:check",
  download: "updates:download",
  install: "updates:install",
  changed: "updates:changed",
});
