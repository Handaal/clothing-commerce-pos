import { app, BrowserWindow, net, safeStorage, screen, session, shell } from "electron";
import path from "node:path";

import { registerActivityIpc } from "./activity/ipc";
import { registerLicenceIpc, sendLicenceWithApiCalls } from "./licence/ipc";
import { TillLicence } from "./licence/licence";
import { startPosUpdates, watchForUpgradeRequired, type PosUpdates } from "./updates/updater";
import { registerCashDrawerIpc } from "./cash-drawer/ipc";
import { registerOfflineIpc } from "./offline/ipc";
import { registerPosAuthIpc } from "./local-users/ipc";
import { registerPosSessionIpc } from "./pos-session/ipc";
import { PosSessionManager } from "./pos-session/manager";
import { PosSessionStore } from "./pos-session/store";
import { registerReturnIpc } from "./returns/ipc";
import { registerSalesIpc } from "./sales/ipc";
import { OfflineRuntime } from "./offline/runtime";
import { isAllowedRendererNavigation, PRODUCTION_RENDERER_ORIGIN } from "./renderer-origin";
import { startRendererServer } from "./renderer-server";
import { resolveMainApiOrigin } from "./runtime-config";
import { secureWebPreferences } from "./security";
import { registerPrintingIpc } from "./printing/ipc";
import { registerViewIpc } from "./view-ipc";
import { registerLocalBackupsIpc } from "./backups/ipc";
import { LocalBackups } from "./backups/local-backups";
import { WindowStateStore } from "./window-state";

function createWindow(rendererUrl: string): void {
  const windowState = new WindowStateStore(app.getPath("userData"));
  const opened = windowState.read(screen.getAllDisplays().map((display) => display.workArea));
  const window = new BrowserWindow({
    ...opened.bounds,
    minWidth: 720,
    minHeight: 480,
    show: false,
    webPreferences: {
      ...secureWebPreferences,
      preload: path.join(__dirname, "../preload/preload.js"),
    },
  });

  // An installed till has no use for the developer menu (File, Edit, View, Window).
  if (app.isPackaged) window.removeMenu();

  window.once("ready-to-show", () => {
    if (opened.maximized) window.maximize();
    window.show();
  });
  window.on("close", () =>
    windowState.write({ maximized: window.isMaximized(), bounds: window.getNormalBounds() }),
  );

  // Chromium can lose renderer input focus after a native window steals OS focus — most notably the
  // receipt print dialog and shell.openExternal. When that happens text fields silently ignore
  // keystrokes and look "disabled" a moment after they were clicked, until the window is blurred and
  // refocused (the reason alt-tabbing or double-tapping the Windows key "fixes" it). Re-assert the
  // renderer's input focus whenever the window regains OS focus so the desync never persists.
  window.on("focus", () => window.webContents.focus());

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, destination) => {
    if (!isAllowedRendererNavigation(destination, rendererUrl)) event.preventDefault();
  });

  void window.loadURL(rendererUrl);
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
let offlineRuntime: OfflineRuntime | undefined;
let posSessionManager: PosSessionManager | undefined;

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  void app.whenReady().then(() => {
    void (async () => {
      const developmentServerUrl = process.env.VITE_DEV_SERVER_URL;
      const rendererUrl = developmentServerUrl ?? `${PRODUCTION_RENDERER_ORIGIN}/index.html`;
      // Single canonical Commerce API origin. In a packaged app this is read from the generated
      // dist-electron/runtime-config.json — the same value baked into the renderer — and fails
      // closed if absent/invalid, so main and renderer can never target different origins.
      const commerceApiUrl = resolveMainApiOrigin();
      // ADR-048: this computer's own licence, checked here and sent with every API call.
      const licence = new TillLicence(app.getPath("userData"));
      sendLicenceWithApiCalls(commerceApiUrl, licence);
      // ADR-048: a 426 from the server means this POS is too old; the update screen takes over.
      const updates: { current?: PosUpdates } = {};
      globalThis.fetch = watchForUpgradeRequired(
        commerceApiUrl,
        () => updates.current?.markRequired(),
        globalThis.fetch,
      );
      registerLicenceIpc(licence, rendererUrl);
      if (!developmentServerUrl) {
        await startRendererServer(path.join(__dirname, "../../dist"));
      }
      const osSecureStorage = {
        isEncryptionAvailable: () =>
          safeStorage.isEncryptionAvailable() &&
          (process.platform === "win32" ||
            process.platform === "darwin" ||
            safeStorage.getSelectedStorageBackend() !== "basic_text"),
        encryptString: (plaintext: string) => safeStorage.encryptString(plaintext),
        decryptString: (encrypted: Buffer) => safeStorage.decryptString(encrypted),
        isAsyncEncryptionAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
        encryptStringAsync: (plaintext: string) => safeStorage.encryptStringAsync(plaintext),
        decryptStringAsync: (encrypted: Buffer) => safeStorage.decryptStringAsync(encrypted),
      };
      offlineRuntime = await OfflineRuntime.initialize(
        app.getPath("userData"),
        osSecureStorage,
        commerceApiUrl,
        {
          networkOnline: () => net.isOnline(),
          secureStorageDurabilityBarrier: async () => session.defaultSession.flushStorageData(),
        },
      );
      registerOfflineIpc(offlineRuntime, rendererUrl, () => licence.allowsChanges());
      registerReturnIpc(() => offlineRuntime!.getReturns(), rendererUrl);
      registerSalesIpc(() => offlineRuntime!.getSales(), rendererUrl);
      registerActivityIpc(() => offlineRuntime!.getActivityStore(), rendererUrl);
      registerCashDrawerIpc(() => offlineRuntime!.getCashDrawerStore(), rendererUrl);
      registerPosAuthIpc(() => offlineRuntime!.getUserStore(), rendererUrl);
      registerViewIpc(rendererUrl);
      // SDK 0.83: copies of the server's backups, and the photos, in a folder on this computer.
      registerLocalBackupsIpc(
        new LocalBackups(app.getPath("userData"), commerceApiUrl),
        rendererUrl,
      );
      registerPrintingIpc(rendererUrl);
      // POS-native (pos_pin) connected session: username + PIN → server access token, cached OS-encrypted
      // in the main process. This is the connected floor login (ADR-043: the POS has no Clerk).
      posSessionManager = new PosSessionManager(
        commerceApiUrl,
        new PosSessionStore(app.getPath("userData"), osSecureStorage),
        undefined,
        // Offline PIN v2, same PIN as sign-in (shifted-cafe model). The server only records it when
        // POS_OFFLINE_PIN_V2=enabled; otherwise the refresh is refused and nothing is sealed.
        async (credential) => {
          // ADR-043 §5.1: an online sign-in takes over from any offline PIN session on this till.
          offlineRuntime?.endStaffSession();
          return offlineRuntime?.refreshOfflinePinAfterSignIn(credential);
        },
      );
      offlineRuntime.setSessionOperatorResolver(
        () => posSessionManager?.getSession()?.operator.membershipId ?? null,
      );
      registerPosSessionIpc(() => posSessionManager, rendererUrl);
      updates.current = startPosUpdates({
        apiOrigin: commerceApiUrl,
        rendererUrl,
        unsentCount: () => {
          try {
            const summary = offlineRuntime?.getPendingSyncSummary();
            return summary ? summary.pending + summary.leased + summary.retryWait : 0;
          } catch {
            return 0;
          }
        },
      });
      createWindow(rendererUrl);
    })();
    app.on("activate", () => {
      const developmentServerUrl = process.env.VITE_DEV_SERVER_URL;
      const rendererUrl = developmentServerUrl ?? `${PRODUCTION_RENDERER_ORIGIN}/index.html`;
      if (BrowserWindow.getAllWindows().length === 0) createWindow(rendererUrl);
    });
  });

  app.on("second-instance", () => {
    const window = BrowserWindow.getAllWindows()[0];
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });

  app.on("before-quit", () => {
    offlineRuntime?.close();
    offlineRuntime = undefined;
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
