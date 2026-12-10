/** File types the export bridge may save. */
export type ExportFileKind = "pdf" | "xlsx" | "json";

/**
 * A safe file name: no path separators or reserved characters, always ending in the kind's
 * extension (`.pdf`, `.xlsx` or `.json`).
 */
export function safeExportFileName(value: unknown, kind: ExportFileKind): string {
  const raw = typeof value === "string" ? value : "";
  // Control characters (char codes below 32) are dropped, then reserved characters replaced.
  const printable = Array.from(raw)
    .filter((char) => char.charCodeAt(0) >= 32)
    .join("");
  const cleaned = printable
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  const base = cleaned.replace(new RegExp(`\\.${kind}$`, "i"), "") || "export";
  return `${base}.${kind}`;
}

/** A safe file name ending in .pdf. */
export function safePdfFileName(value: unknown): string {
  return safeExportFileName(value, "pdf");
}
