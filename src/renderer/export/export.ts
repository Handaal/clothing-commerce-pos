// One place that turns a desk's tabular payload into a branded PDF or a styled Excel workbook, so
// every "Export" menu offers both formats from the same data (ported from shifted-cafe-v2
// `lib/export.ts`). The bytes go to the main process, which shows the save dialog.

import { buildTablePdf, type PdfBranding, type TableSection } from "./pdf";
import { buildXlsxBytes, type XlsxSheet } from "./xlsx";

export type { TableSection } from "./pdf";

export type ExportFormat = "pdf" | "excel";

/** What a desk hands to the Export menu: a title and one or more tables, built from its data. */
export interface ExportPayload {
  title: string;
  subtitle?: string;
  /** File name without extension; the date is appended. */
  filename: string;
  sections: TableSection[];
  /** PDF-only hint for wide tables. */
  landscape?: boolean;
}

export interface ExportEnvironment {
  branding: PdfBranding;
  generatedLabel: string;
  locale: string;
  rtl: boolean;
  /** Persists the bytes; resolves `saved: false` when the operator cancels. */
  save: (request: {
    fileName: string;
    kind: "pdf" | "xlsx";
    bytes: Uint8Array;
  }) => Promise<{ saved: boolean }>;
}

/** Local YYYY-MM-DD for file names. */
export function fileDate(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** One worksheet per non-empty section; a totals row is appended as the last row. */
export function toSheets(payload: ExportPayload): XlsxSheet[] {
  return payload.sections
    .filter((section) => section.body.length)
    .map((section, index) => ({
      name: section.title || payload.title || `Sheet${index + 1}`,
      head: section.head,
      rows: section.foot && section.foot.length ? [...section.body, section.foot] : section.body,
      numCols: section.alignEnd,
      title: payload.title,
      // Section title + the payload's subtitle parts, without repeating the same words twice.
      subtitle:
        [
          ...new Set([section.title, ...(payload.subtitle ?? "").split("  ·  ")].filter(Boolean)),
        ].join("  ·  ") || undefined,
    }));
}

/** Build the file in the chosen format and hand it to `env.save`. */
export async function exportAs(
  format: ExportFormat,
  payload: ExportPayload,
  env: ExportEnvironment,
): Promise<{ saved: boolean }> {
  const fileName = `${payload.filename} ${fileDate()}`;
  if (format === "excel") {
    const bytes = await buildXlsxBytes(toSheets(payload), { rtl: env.rtl });
    return env.save({ fileName, kind: "xlsx", bytes });
  }
  const bytes = await buildTablePdf({
    branding: env.branding,
    title: payload.title,
    ...(payload.subtitle ? { subtitle: payload.subtitle } : {}),
    sections: payload.sections,
    generatedLabel: env.generatedLabel,
    locale: env.locale,
    rtl: env.rtl,
    ...(payload.landscape ? { landscape: true } : {}),
  });
  return env.save({ fileName, kind: "pdf", bytes });
}
