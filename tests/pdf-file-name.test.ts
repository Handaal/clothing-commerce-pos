import { describe, expect, it } from "vitest";

import { safeExportFileName, safePdfFileName } from "../src/shared/pdf-file-name";

describe("Export PDF file names", () => {
  it("keeps readable names and always ends in .pdf", () => {
    expect(safePdfFileName("Reports 2026-11-29")).toBe("Reports 2026-11-29.pdf");
    expect(safePdfFileName("Orders.PDF")).toBe("Orders.pdf");
    expect(safePdfFileName("التقارير 2026-11-29")).toBe("التقارير 2026-11-29.pdf");
  });

  it("strips path separators and reserved characters", () => {
    expect(safePdfFileName("../../etc/passwd")).toBe("..-..-etc-passwd.pdf");
    expect(safePdfFileName('a:b*c?"d<e>f|g')).toBe("a-b-c-d-e-f-g.pdf");
  });

  it("falls back for empty or non-string input", () => {
    expect(safePdfFileName("")).toBe("export.pdf");
    expect(safePdfFileName(undefined)).toBe("export.pdf");
    expect(safePdfFileName(42)).toBe("export.pdf");
  });
});

describe("Export file names (PDF / Excel)", () => {
  it("ends Excel exports in .xlsx and never doubles the extension", () => {
    expect(safeExportFileName("Orders 2026-11-29", "xlsx")).toBe("Orders 2026-11-29.xlsx");
    expect(safeExportFileName("Orders.XLSX", "xlsx")).toBe("Orders.xlsx");
    expect(safeExportFileName("a/b", "xlsx")).toBe("a-b.xlsx");
    expect(safeExportFileName(null, "pdf")).toBe("export.pdf");
  });
});
