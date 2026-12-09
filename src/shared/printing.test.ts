import { describe, expect, it } from "vitest";

import {
  classifyPrintError,
  DEFAULT_PRINTER_CONFIG,
  isPrinterAddressValid,
  normalizePrinterConfig,
} from "./printing";

describe("printer settings", () => {
  it("falls back to safe defaults for anything unusable", () => {
    expect(normalizePrinterConfig(null)).toEqual(DEFAULT_PRINTER_CONFIG);
    expect(
      normalizePrinterConfig({
        enabled: true,
        transport: "network",
        address: " 192.168.1.50 ",
        width: 32,
        copies: 99,
      }),
    ).toEqual({
      enabled: true,
      transport: "network",
      address: "192.168.1.50",
      width: 32,
      copies: 5,
    });
  });

  it("accepts only addresses that fit the connection (they reach PowerShell)", () => {
    const ok = (transport: "network" | "serial" | "windows", address: string) =>
      isPrinterAddressValid({ transport, address });
    expect(ok("network", "192.168.1.50")).toBe(true);
    expect(ok("network", "192.168.1.50:9100")).toBe(true);
    expect(ok("network", "192.168.1.50:99999")).toBe(false);
    expect(ok("serial", "COM3:9600")).toBe(true);
    expect(ok("serial", "COM3'); calc; ('")).toBe(false);
    expect(ok("windows", "XP-80C")).toBe(true);
    expect(ok("windows", " ")).toBe(false);
  });

  it("explains failures in plain causes", () => {
    expect(classifyPrintError("PRINTER_TIMEOUT")).toBe("offline");
    expect(classifyPrintError("connect ECONNREFUSED 10.0.0.1:9100")).toBe("offline");
    expect(classifyPrintError("OPEN_PRINTER 1801")).toBe("not_found");
    expect(classifyPrintError("boom")).toBe("failed");
  });
});
