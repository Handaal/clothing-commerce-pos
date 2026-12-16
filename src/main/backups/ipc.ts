import { ipcMain } from "electron";

import { LOCAL_BACKUPS_CHANNELS } from "../../shared/local-backups";
import { isAllowedRendererNavigation } from "../renderer-origin";
import type { LocalBackups } from "./local-backups";

/** Settings → Backups on a hosted server: the renderer hands over bytes; only this process writes the disk. */
export function registerLocalBackupsIpc(backups: LocalBackups, rendererUrl: string): void {
  const trusted = (event: Electron.IpcMainInvokeEvent) => {
    if (!event.senderFrame || !isAllowedRendererNavigation(event.senderFrame.url, rendererUrl))
      throw new Error("Backup IPC rejected an untrusted renderer origin.");
  };
  ipcMain.handle(LOCAL_BACKUPS_CHANNELS.settings, (event) => {
    trusted(event);
    return backups.settings();
  });
  ipcMain.handle(LOCAL_BACKUPS_CHANNELS.saveSettings, (event, settings: unknown) => {
    trusted(event);
    return backups.saveSettings(settings);
  });
  ipcMain.handle(LOCAL_BACKUPS_CHANNELS.has, (event, fileName: unknown) => {
    trusted(event);
    return backups.has(String(fileName));
  });
  ipcMain.handle(LOCAL_BACKUPS_CHANNELS.saveFile, (event, fileName: unknown, bytes: unknown) => {
    trusted(event);
    return backups.saveFile(String(fileName), bytes as Uint8Array);
  });
  ipcMain.handle(LOCAL_BACKUPS_CHANNELS.copyPhotos, (event, photos: unknown) => {
    trusted(event);
    return backups.copyPhotos(Array.isArray(photos) ? photos : []);
  });
}
