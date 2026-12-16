import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import type {
  LocalBackupPhoto,
  LocalBackupSettings,
  LocalPhotoResult,
} from "../../shared/local-backups";

/** The server's backup file names; only these are ever written or deleted here. */
export const BACKUP_FILE_PATTERN = /^zee-backup-\d{8}-\d{6}\.dump$/;
/** Beside the backup files: one copy of every photo, as the API does for a backup on the shop's computer. */
export const PHOTO_FOLDER = "zee-photos";
const DEFAULTS: LocalBackupSettings = { folder: null, keepLast: 14 };

function cleanSettings(input: unknown): LocalBackupSettings {
  const value = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const folder =
    typeof value.folder === "string" && value.folder.trim() !== "" ? value.folder.trim() : null;
  if (folder !== null && !path.isAbsolute(folder)) throw new Error("Choose a full folder path.");
  const keep = Number(value.keepLast);
  const keepLast = Number.isInteger(keep) && keep >= 1 && keep <= 365 ? keep : DEFAULTS.keepLast;
  return { folder, keepLast };
}

/** A photo path from the server, accepted only if it stays inside the photo folder. */
export function safePhotoPath(relative: string): string | null {
  if (relative === "" || relative.includes("\\") || relative.includes("\0")) return null;
  const parts = relative.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
  if (path.isAbsolute(relative) || /^[a-zA-Z]:/.test(relative)) return null;
  return path.join(...parts);
}

/** The backup files to delete so only the newest `keepLast` remain (names sort by time). */
export function filesToPrune(names: readonly string[], keepLast: number): string[] {
  return names
    .filter((name) => BACKUP_FILE_PATTERN.test(name))
    .sort()
    .reverse()
    .slice(keepLast);
}

export class LocalBackups {
  private readonly settingsFile: string;

  constructor(
    dataDir: string,
    /** The API's origin: photos are downloaded only from its /media/ path. */
    private readonly apiOrigin: string,
    private readonly fetchImpl: typeof fetch = globalThis.fetch,
  ) {
    this.settingsFile = path.join(dataDir, "local-backups.json");
  }

  async settings(): Promise<LocalBackupSettings> {
    try {
      return cleanSettings(JSON.parse(await readFile(this.settingsFile, "utf8")));
    } catch {
      return DEFAULTS;
    }
  }

  async saveSettings(input: unknown): Promise<LocalBackupSettings> {
    const settings = cleanSettings(input);
    if (settings.folder) await mkdir(settings.folder, { recursive: true });
    await mkdir(path.dirname(this.settingsFile), { recursive: true });
    await writeFile(this.settingsFile, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
    return settings;
  }

  private async folder(): Promise<string> {
    const { folder } = await this.settings();
    if (!folder) throw new Error("Choose a backup folder on this computer first.");
    return folder;
  }

  async has(fileName: string): Promise<boolean> {
    if (!BACKUP_FILE_PATTERN.test(fileName)) return false;
    const { folder } = await this.settings();
    if (!folder) return false;
    return (await stat(path.join(folder, fileName)).catch(() => null))?.isFile() ?? false;
  }

  async saveFile(fileName: string, bytes: Uint8Array): Promise<void> {
    if (!BACKUP_FILE_PATTERN.test(fileName)) throw new Error("Not a backup file name.");
    if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0)
      throw new Error("The backup file is empty.");
    const folder = await this.folder();
    const { keepLast } = await this.settings();
    await mkdir(folder, { recursive: true });
    const target = path.join(folder, fileName);
    // Written under another name first, so a cut-off copy never looks like a whole backup.
    await writeFile(`${target}.partial`, bytes);
    await rename(`${target}.partial`, target);
    for (const old of filesToPrune(await readdir(folder), keepLast))
      await rm(path.join(folder, old), { force: true });
  }

  async copyPhotos(photos: readonly LocalBackupPhoto[]): Promise<LocalPhotoResult> {
    const root = path.join(await this.folder(), PHOTO_FOLDER);
    let copied = 0;
    let failed = 0;
    for (const photo of Array.isArray(photos) ? photos : []) {
      const relative = typeof photo?.path === "string" ? safePhotoPath(photo.path) : null;
      if (!relative) {
        failed += 1;
        continue;
      }
      const target = path.join(root, relative);
      const existing = await stat(target).catch(() => null);
      if (existing?.size === photo.sizeBytes) continue;
      try {
        const url = `${this.apiOrigin.replace(/\/$/, "")}/media/${photo.path
          .split("/")
          .map(encodeURIComponent)
          .join("/")}`;
        const response = await this.fetchImpl(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const bytes = new Uint8Array(await response.arrayBuffer());
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(`${target}.partial`, bytes);
        await rename(`${target}.partial`, target);
        copied += 1;
      } catch {
        failed += 1;
      }
    }
    return { copied, failed };
  }
}
