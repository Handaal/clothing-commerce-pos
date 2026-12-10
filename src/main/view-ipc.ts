import { app, BrowserWindow, dialog, ipcMain, nativeTheme } from "electron";
import { writeFile } from "node:fs/promises";
import path from "node:path";

import { safeExportFileName, type ExportFileKind } from "../shared/pdf-file-name";
import { isAllowedRendererNavigation } from "./renderer-origin";

// The window keeps the native OS frame, which follows the OS light/dark setting rather than the
// in-page theme — so a dark POS on a light Windows shows a bright title bar/border strip above the
// app. The renderer reports its chosen theme here and the native frame is switched to match.
export const VIEW_IPC_CHANNELS = Object.freeze({
  setNativeTheme: "view:set-native-theme",
  saveExport: "view:save-export",
  chooseFolder: "view:choose-folder",
});

export interface SaveExportResult {
  readonly saved: boolean;
  readonly filePath?: string;
}

/** Generous cap for one exported report (a rasterised multi-page PDF of a long list). */
const MAX_EXPORT_BYTES = 80 * 1024 * 1024;

export function registerViewIpc(rendererUrl: string): void {
  const assertTrusted = (event: Electron.IpcMainInvokeEvent) => {
    if (!event.senderFrame || !isAllowedRendererNavigation(event.senderFrame.url, rendererUrl)) {
      throw new Error("View IPC rejected an untrusted renderer origin.");
    }
  };

  // Settings → Backups: pick the folder backups go to. Only the chosen path comes back; the renderer
  // never reads or writes the disk.
  ipcMain.handle(VIEW_IPC_CHANNELS.chooseFolder, async (event): Promise<string | null> => {
    assertTrusted(event);
    const owner = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: "Choose a folder",
      properties: ["openDirectory", "createDirectory"],
    };
    const choice = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options);
    return choice.canceled ? null : (choice.filePaths[0] ?? null);
  });

  ipcMain.handle(VIEW_IPC_CHANNELS.setNativeTheme, (event, theme: unknown) => {
    assertTrusted(event);
    if (theme !== "light" && theme !== "dark") return;
    nativeTheme.themeSource = theme;
  });

  // "Export" (PDF / Excel) on the data desks: the renderer builds the file from the desk's data (a
  // branded table document, or a styled workbook) and hands the bytes here; the main process owns the
  // save dialog and the disk write, so the renderer never touches the file system.
  ipcMain.handle(
    VIEW_IPC_CHANNELS.saveExport,
    async (event, request: unknown): Promise<SaveExportResult> => {
      assertTrusted(event);
      const input = (request && typeof request === "object" ? request : {}) as Record<
        string,
        unknown
      >;
      const kind: ExportFileKind =
        input.kind === "xlsx" ? "xlsx" : input.kind === "json" ? "json" : "pdf";
      const bytes = input.bytes;
      if (
        !(bytes instanceof Uint8Array) ||
        bytes.byteLength === 0 ||
        bytes.byteLength > MAX_EXPORT_BYTES
      ) {
        throw new Error("Export rejected: the file is empty or too large.");
      }
      const fileName = safeExportFileName(input.fileName, kind);
      const owner = BrowserWindow.fromWebContents(event.sender);
      const options: Electron.SaveDialogOptions = {
        title: kind === "pdf" ? "Save PDF" : kind === "json" ? "Save logs" : "Save Excel file",
        defaultPath: path.join(app.getPath("documents"), fileName),
        filters:
          kind === "pdf"
            ? [{ name: "PDF", extensions: ["pdf"] }]
            : kind === "json"
              ? [{ name: "Logs (JSON)", extensions: ["json"] }]
              : [{ name: "Excel workbook", extensions: ["xlsx"] }],
      };
      const choice = owner
        ? await dialog.showSaveDialog(owner, options)
        : await dialog.showSaveDialog(options);
      if (choice.canceled || !choice.filePath) return { saved: false };
      await writeFile(choice.filePath, bytes);
      return { saved: true, filePath: choice.filePath };
    },
  );
}
