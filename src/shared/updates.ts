/** The POS's own updates (ADR-048): downloaded in the background from the shop's server. */
export interface UpdateState {
  /** idle: nothing waiting; downloading: a new version is coming; ready: installs at the next restart. */
  readonly status: "idle" | "downloading" | "ready" | "unavailable";
  readonly version: string | null;
  /** 0–100 while downloading. */
  readonly percent: number;
  /** The server refused this POS as too old (426 CLIENT_UPGRADE_REQUIRED): it must update to go on. */
  readonly required: boolean;
  /** Sales or other changes not yet sent: the update waits for them. */
  readonly waitingForSync: boolean;
}

export interface UpdatesBridge {
  getState(): Promise<UpdateState>;
  /** Restarts and installs the waiting update (only once nothing is waiting to be sent). */
  installNow(): Promise<boolean>;
  onChange(listener: (state: UpdateState) => void): () => void;
}

export const UPDATES_IPC_CHANNELS = Object.freeze({
  state: "updates:get-state",
  install: "updates:install",
  changed: "updates:changed",
});
