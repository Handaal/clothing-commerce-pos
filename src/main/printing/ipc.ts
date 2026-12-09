import { app, ipcMain } from "electron";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  classifyPrintError,
  DEFAULT_PRINTER_CONFIG,
  isPrinterAddressValid,
  normalizePrinterConfig,
  type PrinterConfig,
  type PrintResult,
} from "../../shared/printing";
import { isAllowedRendererNavigation } from "../renderer-origin";
import { listSerialPorts, listWindowsPrinters, sendToPrinter } from "./transports";

/** A long 80 mm receipt is about 150 KB of raster; this leaves ample room without accepting a file dump. */
const MAX_JOB_BYTES = 8 * 1024 * 1024;

const configPath = () => path.join(app.getPath("userData"), "receipt-printer.json");

async function readConfig(): Promise<PrinterConfig> {
  try {
    return normalizePrinterConfig(JSON.parse(await readFile(configPath(), "utf8")));
  } catch {
    return DEFAULT_PRINTER_CONFIG;
  }
}

export function registerPrintingIpc(rendererUrl: string): void {
  const assertTrusted = (event: Electron.IpcMainInvokeEvent) => {
    if (!event.senderFrame || !isAllowedRendererNavigation(event.senderFrame.url, rendererUrl)) {
      throw new Error("Printing IPC rejected an untrusted renderer origin.");
    }
  };
  // One receipt at a time: two jobs written to one port together would print interleaved.
  let queue: Promise<unknown> = Promise.resolve();

  ipcMain.handle("printing:get-printer", (event) => {
    assertTrusted(event);
    return readConfig();
  });

  ipcMain.handle("printing:save-printer", async (event, input: unknown) => {
    assertTrusted(event);
    const config = normalizePrinterConfig(input);
    const temporary = `${configPath()}.tmp`;
    await writeFile(temporary, JSON.stringify(config, null, 2), "utf8");
    await rename(temporary, configPath());
    return config;
  });

  ipcMain.handle("printing:detect", async (event) => {
    assertTrusted(event);
    const [windows, serial] = await Promise.all([listWindowsPrinters(), listSerialPorts()]);
    return { windows, serial };
  });

  ipcMain.handle(
    "printing:print",
    async (event, bytes: unknown, override: unknown): Promise<PrintResult> => {
      assertTrusted(event);
      if (
        !(bytes instanceof Uint8Array) ||
        bytes.byteLength === 0 ||
        bytes.byteLength > MAX_JOB_BYTES
      ) {
        throw new Error("Print rejected: the receipt is empty or too large.");
      }
      const config = override ? normalizePrinterConfig(override) : await readConfig();
      if (!config.enabled || !isPrinterAddressValid(config)) {
        return { ok: false, reason: "not_configured" };
      }
      const job = queue.then(async () => {
        for (let copy = 0; copy < config.copies; copy++) await sendToPrinter(config, bytes);
      });
      queue = job.catch(() => undefined);
      try {
        await job;
        return { ok: true };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("[printing] receipt failed", message);
        return { ok: false, reason: classifyPrintError(message) };
      }
    },
  );
}
