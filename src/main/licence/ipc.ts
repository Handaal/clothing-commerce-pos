import { ipcMain, session } from "electron";

import { LICENCE_IPC_CHANNELS } from "../../shared/licence";
import { isAllowedRendererNavigation } from "../renderer-origin";
import type { TillLicence } from "./licence";

export const LICENCE_HEADER = "X-Device-Licence";

export function registerLicenceIpc(licence: TillLicence, rendererUrl: string): void {
  const trusted = (event: Electron.IpcMainInvokeEvent) => {
    if (!event.senderFrame || !isAllowedRendererNavigation(event.senderFrame.url, rendererUrl)) {
      throw new Error("Untrusted sender.");
    }
  };
  ipcMain.handle(LICENCE_IPC_CHANNELS.status, (event) => {
    trusted(event);
    return licence.status();
  });
  ipcMain.handle(LICENCE_IPC_CHANNELS.key, (event) => {
    trusted(event);
    return licence.key();
  });
  ipcMain.handle(LICENCE_IPC_CHANNELS.activate, (event, key: unknown) => {
    trusted(event);
    if (typeof key !== "string" || key.length > 4000) throw new Error("LICENSE_INVALID");
    try {
      return licence.activate(key);
    } catch {
      // Electron passes only the message across; the renderer reads this code.
      throw new Error("LICENSE_INVALID");
    }
  });
}

/** Adds this till's key to a request bound for the Commerce API. */
export function withLicenceHeader(
  apiOrigin: string,
  licence: Pick<TillLicence, "key">,
  fetchImplementation: typeof globalThis.fetch,
): typeof globalThis.fetch {
  return (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const key = licence.key();
    if (!key || !url.startsWith(`${apiOrigin}/`)) return fetchImplementation(input, init);
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    headers.set(LICENCE_HEADER, key);
    return fetchImplementation(input, { ...init, headers });
  };
}

/**
 * Every call this till makes to the API carries its key: the main process's calls (sales, sync, sign-in) by
 * wrapping fetch, the screen's calls by the session. One place, so no call can miss it.
 */
export function sendLicenceWithApiCalls(apiOrigin: string, licence: TillLicence): void {
  globalThis.fetch = withLicenceHeader(apiOrigin, licence, globalThis.fetch.bind(globalThis));
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: [`${apiOrigin}/*`] },
    (details, callback) => {
      const key = licence.key();
      if (key) details.requestHeaders[LICENCE_HEADER] = key;
      callback({ requestHeaders: details.requestHeaders });
    },
  );
}
