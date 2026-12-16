/**
 * Backups on this computer (SDK 0.83, hosted server): the server keeps its own backups, and each till
 * copies the newest one, with any new photos, into a folder on its own computer. The folder and how
 * many copies to keep belong to this computer, not to the business.
 */
export interface LocalBackupSettings {
  /** null = not chosen yet, so nothing is copied. */
  readonly folder: string | null;
  readonly keepLast: number;
}

export interface LocalBackupPhoto {
  readonly path: string;
  readonly sizeBytes: number;
}

export interface LocalPhotoResult {
  readonly copied: number;
  readonly failed: number;
}

export interface LocalBackupsBridge {
  settings(): Promise<LocalBackupSettings>;
  saveSettings(settings: LocalBackupSettings): Promise<LocalBackupSettings>;
  /** Whether this computer's folder already holds that backup file. */
  has(fileName: string): Promise<boolean>;
  /** Saves a backup file into the folder and deletes the oldest beyond keepLast. */
  saveFile(fileName: string, bytes: Uint8Array): Promise<void>;
  /** Downloads the photos the folder's zee-photos does not hold yet. */
  copyPhotos(photos: readonly LocalBackupPhoto[]): Promise<LocalPhotoResult>;
}

export const LOCAL_BACKUPS_CHANNELS = Object.freeze({
  settings: "local-backups:settings",
  saveSettings: "local-backups:save-settings",
  has: "local-backups:has",
  saveFile: "local-backups:save-file",
  copyPhotos: "local-backups:copy-photos",
});
