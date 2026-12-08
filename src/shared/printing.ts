/**
 * The receipt printer of THIS till. The receipt's design is business-wide (server); how a till reaches its
 * printer is local, because every till has its own cable, port or network address.
 */
export type PrinterTransport = "network" | "serial" | "windows";

export interface PrinterConfig {
  readonly enabled: boolean;
  readonly transport: PrinterTransport;
  /** `host` or `host:port` | `COM3` or `COM3:9600` | the Windows printer name. */
  readonly address: string;
  /** Characters per line: 32 = 58 mm paper, 48 = 80 mm paper. */
  readonly width: 32 | 48;
  readonly copies: number;
}

export const DEFAULT_PRINTER_CONFIG: PrinterConfig = Object.freeze({
  enabled: false,
  transport: "windows",
  address: "",
  width: 48,
  copies: 1,
});

export type PrintFailure = "not_configured" | "offline" | "not_found" | "failed";
export type PrintResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: PrintFailure };

export interface PrintingBridge {
  readonly getPrinter: () => Promise<PrinterConfig>;
  readonly savePrinter: (config: PrinterConfig) => Promise<PrinterConfig>;
  readonly detectPrinters: () => Promise<{
    readonly windows: readonly string[];
    readonly serial: readonly string[];
  }>;
  /** Sends ready-made ESC/POS bytes to this till's printer (or to `config`, for a test print). */
  readonly print: (bytes: Uint8Array, config?: PrinterConfig) => Promise<PrintResult>;
}

export const MAX_RECEIPT_COPIES = 5;

/** Anything (a saved file, a renderer message) to a valid config; unusable fields take their default. */
export function normalizePrinterConfig(value: unknown): PrinterConfig {
  const input = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const transport: PrinterTransport =
    input.transport === "network" || input.transport === "serial" ? input.transport : "windows";
  const copies = Math.trunc(Number(input.copies));
  return {
    enabled: input.enabled === true,
    transport,
    address: typeof input.address === "string" ? input.address.trim().slice(0, 250) : "",
    width: input.width === 32 ? 32 : 48,
    copies: Number.isFinite(copies) ? Math.min(MAX_RECEIPT_COPIES, Math.max(1, copies)) : 1,
  };
}

/** Whether the address has the shape its connection needs; this is also what main enforces. */
export function isPrinterAddressValid(
  config: Pick<PrinterConfig, "transport" | "address">,
): boolean {
  const address = config.address.trim();
  if (config.transport === "network") {
    const match = /^([A-Za-z0-9][A-Za-z0-9.-]*)(?::(\d{1,5}))?$/u.exec(address);
    return match !== null && (match[2] === undefined || (+match[2] > 0 && +match[2] <= 65_535));
  }
  if (config.transport === "serial") return /^COM\d{1,3}(?::\d{3,6})?$/iu.test(address);
  return address.length > 0;
}

/** A raw driver/socket error in terms staff can act on. */
export function classifyPrintError(message: string): PrintFailure {
  if (
    /timeout|timed out|econnrefused|ehostunreach|enetunreach|econnreset|unreachable/iu.test(message)
  ) {
    return "offline";
  }
  if (
    /OPEN_PRINTER|enotfound|does not exist|not found|cannot find|invalid printer/iu.test(message)
  ) {
    return "not_found";
  }
  return "failed";
}
