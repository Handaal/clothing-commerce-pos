// ─────────────────────────────────────────────────────────────────────────────
// Dependency-free .xlsx (Excel) writer.
//
// An .xlsx file is just a ZIP of XML parts. We build the handful of parts Excel
// needs by hand and pack them with a tiny store-only (no-compression) ZIP, so the
// app ships a genuine, styled spreadsheet without pulling in a heavy third-party
// library. Styling follows the Modar "ocean" palette: an ocean header band, light
// zebra striping and thin ocean-tinted borders.
//
// Numbers (the columns a report right-aligns) are written as real numeric cells so
// they stay sortable and summable in Excel; everything else is an inline string so
// Arabic is preserved verbatim (no shared-string table, no bidi surprises).
// ─────────────────────────────────────────────────────────────────────────────

export interface XlsxSheet {
  /** Worksheet tab name (sanitised to Excel's rules). */
  name: string;
  head: string[];
  rows: (string | number)[][];
  /** Column indexes that hold amounts/counts — right-aligned and parsed to numbers. */
  numCols?: number[];
  /** Optional banner shown above the table (report title + date range). */
  title?: string;
  subtitle?: string;
}

// Zee forest palette (matches the POS light theme). Names kept from the shifted-cafe-v2 original.
const OCEAN = "26413A";
const STRIPE = "F2EFE8";
const LINE = "E2DDD2";
const INK = "1F2420";

const enc = new TextEncoder();

function esc(v: unknown): string {
  return String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c] as string,
  );
}

// A1-style column letter for a zero-based column index.
function colLetter(i: number): string {
  let s = "";
  let n = i;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

// Eastern/Arabic-Indic digits → Western, so numeric parsing is locale-proof even
// if a formatter ever emits them (the app's money() uses Western digits).
function westernize(s: string): string {
  return s
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

// A cell becomes a REAL number only when it is cleanly an amount: an optional sign
// (including the Unicode minus −), digits with , / ٬ grouping and . / ٫ decimals,
// and at most a trailing currency token (letters/symbols — never digits or '/').
// Composite values like "100 / 270", "45%", "1 / 4 (+2h)" or "—" stay strings so
// Excel shows them exactly as the report does (and signs are preserved).
function toNumber(v: string | number): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  // The POS formats money with the currency first ("EGP 1,399.00", non-breaking space) and a
  // discount as "−EGP 50.00", so a leading currency token is accepted as well as a trailing one.
  const s = westernize(
    String(v)
      .replace(/[\u00a0\u202f]/g, " ")
      .trim(),
  ).replace(/−/g, "-");
  const m = s.match(/^([+-]?)(?:[^\d\s/+\-.,%]+\s*)?([+-]?)([\d,٬]+(?:[.٫]\d+)?)(?:\s+[^\d/%]+)?$/);
  if (!m) return null;
  const digits = m[3].replace(/[,٬]/g, "").replace("٫", ".");
  const negative = m[1] === "-" || m[2] === "-";
  const n = Number((negative ? "-" : "") + digits);
  return Number.isFinite(n) ? n : null;
}

function sanitizeSheetName(name: string, index: number): string {
  // Excel forbids : \ / ? * [ ] and caps names at 31 chars; blanks aren't allowed.
  const clean = String(name || `Sheet${index + 1}`)
    .replace(/[:\\/?*[\]]/g, " ")
    .trim()
    .slice(0, 31);
  return clean || `Sheet${index + 1}`;
}

// Excel rejects a workbook with duplicate (case-insensitive) tab names — which 31-
// char truncation of long Arabic titles can produce — so make each name unique.
function uniqueSheetNames(sheets: XlsxSheet[]): string[] {
  const used = new Set<string>();
  return sheets.map((s, i) => {
    const base = sanitizeSheetName(s.name, i);
    let name = base;
    let n = 2;
    while (used.has(name.toLowerCase())) {
      const suffix = ` (${n++})`;
      name = base.slice(0, 31 - suffix.length) + suffix;
    }
    used.add(name.toLowerCase());
    return name;
  });
}

const CONTENT_TYPES = (count: number): string =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
  `<Default Extension="xml" ContentType="application/xml"/>` +
  `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
  `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
  Array.from(
    { length: count },
    (_, i) =>
      `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
  ).join("") +
  `</Types>`;

const ROOT_RELS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
  `</Relationships>`;

function workbookXml(sheets: XlsxSheet[]): string {
  const names = uniqueSheetNames(sheets);
  const tabs = names
    .map((name, i) => `<sheet name="${esc(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>${tabs}</sheets></workbook>`
  );
}

function workbookRels(count: number): string {
  const rels = Array.from(
    { length: count },
    (_, i) =>
      `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
  ).join("");
  const stylesId = count + 1;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    rels +
    `<Relationship Id="rId${stylesId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`
  );
}

// Style indexes used below (see cellXfs order):
// 0 default · 1 header · 2 body text · 3 body number · 4 stripe text · 5 stripe number
// 6 title band · 7 subtitle band
const STYLES_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<fonts count="4">` +
  `<font><sz val="11"/><name val="Calibri"/><color rgb="FF${INK}"/></font>` +
  `<font><sz val="11"/><b/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>` +
  `<font><sz val="16"/><b/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>` +
  `<font><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>` +
  `</fonts>` +
  `<fills count="4">` +
  `<fill><patternFill patternType="none"/></fill>` +
  `<fill><patternFill patternType="gray125"/></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FF${OCEAN}"/></patternFill></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FF${STRIPE}"/></patternFill></fill>` +
  `</fills>` +
  `<borders count="2">` +
  `<border><left/><right/><top/><bottom/><diagonal/></border>` +
  `<border>` +
  `<left style="thin"><color rgb="FF${LINE}"/></left><right style="thin"><color rgb="FF${LINE}"/></right>` +
  `<top style="thin"><color rgb="FF${LINE}"/></top><bottom style="thin"><color rgb="FF${LINE}"/></bottom><diagonal/>` +
  `</border>` +
  `</borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="8">` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
  `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
  `<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
  `<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>` +
  `<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>` +
  `<xf numFmtId="0" fontId="3" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>` +
  `</cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
  `</styleSheet>`;

function cellXml(ref: string, value: string | number, style: number, numeric: boolean): string {
  if (numeric) return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
}

function sheetXml(sheet: XlsxSheet, rtl: boolean): string {
  const numCols = new Set(sheet.numCols ?? []);
  const nCols = Math.max(sheet.head.length, ...sheet.rows.map((r) => r.length), 1);
  const lastCol = colLetter(nCols - 1);
  const hasBanner = Boolean(sheet.title);
  const titleRows = hasBanner ? (sheet.subtitle ? 2 : 1) : 0;
  const headerRow = titleRows + 1;
  const firstDataRow = headerRow + 1;

  // Column widths from the longest value in each column (character units).
  const widths: number[] = [];
  for (let c = 0; c < nCols; c++) {
    let max = String(sheet.head[c] ?? "").length;
    for (const row of sheet.rows) max = Math.max(max, String(row[c] ?? "").length);
    widths[c] = Math.min(60, Math.max(9, Math.round(max * 1.15) + 3));
  }
  const cols = `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`;

  const rowsXml: string[] = [];
  // Banner (title + optional subtitle), each merged across the table width.
  if (hasBanner) {
    rowsXml.push(
      `<row r="1" ht="26" customHeight="1">${cellXml("A1", sheet.title ?? "", 6, false)}</row>`,
    );
    if (sheet.subtitle)
      rowsXml.push(
        `<row r="2" ht="17" customHeight="1">${cellXml("A2", sheet.subtitle, 7, false)}</row>`,
      );
  }
  // Header row.
  rowsXml.push(
    `<row r="${headerRow}" ht="20" customHeight="1">` +
      sheet.head.map((h, c) => cellXml(`${colLetter(c)}${headerRow}`, h, 1, false)).join("") +
      `</row>`,
  );
  // Data rows (zebra striped).
  sheet.rows.forEach((row, ri) => {
    const r = firstDataRow + ri;
    const stripe = ri % 2 === 1;
    const cells = row
      .map((v, c) => {
        const num = numCols.has(c) ? toNumber(v) : null;
        if (num != null) return cellXml(`${colLetter(c)}${r}`, num, stripe ? 5 : 3, true);
        return cellXml(`${colLetter(c)}${r}`, v, stripe ? 4 : 2, false);
      })
      .join("");
    rowsXml.push(`<row r="${r}">${cells}</row>`);
  });

  const lastRow = firstDataRow + sheet.rows.length - 1;
  const dimension = `<dimension ref="A1:${lastCol}${Math.max(lastRow, headerRow)}"/>`;
  const sheetView =
    `<sheetViews><sheetView${rtl ? ' rightToLeft="1"' : ""} tabSelected="1" workbookViewId="0">` +
    `<pane ySplit="${headerRow}" topLeftCell="A${firstDataRow}" activePane="bottomLeft" state="frozen"/>` +
    `</sheetView></sheetViews>`;
  const merges = hasBanner
    ? `<mergeCells count="${titleRows}">` +
      `<mergeCell ref="A1:${lastCol}1"/>` +
      (sheet.subtitle ? `<mergeCell ref="A2:${lastCol}2"/>` : "") +
      `</mergeCells>`
    : "";
  const autoFilter = sheet.rows.length
    ? `<autoFilter ref="A${headerRow}:${lastCol}${lastRow}"/>`
    : "";

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    dimension +
    sheetView +
    `<sheetFormatPr defaultRowHeight="15"/>` +
    cols +
    `<sheetData>${rowsXml.join("")}</sheetData>` +
    autoFilter +
    merges +
    `<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>` +
    `</worksheet>`
  );
}

// ── Minimal store-only ZIP ───────────────────────────────────────────────────
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
  crc: number;
  offset: number;
}

function zip(files: { name: string; content: string }[]): Blob {
  const entries: ZipEntry[] = [];
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const push = (u8: Uint8Array) => {
    chunks.push(u8);
    offset += u8.length;
  };

  // Local file headers + data.
  for (const f of files) {
    const data = enc.encode(f.content);
    const nameBytes = enc.encode(f.name);
    const crc = crc32(data);
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true); // version needed
    header.setUint16(6, 0x0800, true); // flags: UTF-8 filenames
    header.setUint16(8, 0, true); // method: store
    header.setUint16(10, 0, true); // mod time
    header.setUint16(12, 0x21, true); // mod date (1980-01-01)
    header.setUint32(14, crc, true);
    header.setUint32(18, data.length, true); // compressed size
    header.setUint32(22, data.length, true); // uncompressed size
    header.setUint16(26, nameBytes.length, true);
    header.setUint16(28, 0, true); // extra length
    entries.push({ name: f.name, data, crc, offset });
    push(new Uint8Array(header.buffer));
    push(nameBytes);
    push(data);
  }

  // Central directory.
  const cdStart = offset;
  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true); // version made by
    cd.setUint16(6, 20, true); // version needed
    cd.setUint16(8, 0x0800, true); // flags: UTF-8
    cd.setUint16(10, 0, true); // method: store
    cd.setUint16(12, 0, true);
    cd.setUint16(14, 0x21, true);
    cd.setUint32(16, e.crc, true);
    cd.setUint32(20, e.data.length, true);
    cd.setUint32(24, e.data.length, true);
    cd.setUint16(28, nameBytes.length, true);
    cd.setUint16(30, 0, true); // extra
    cd.setUint16(32, 0, true); // comment
    cd.setUint16(34, 0, true); // disk number
    cd.setUint16(36, 0, true); // internal attrs
    cd.setUint32(38, 0, true); // external attrs
    cd.setUint32(42, e.offset, true); // local header offset
    push(new Uint8Array(cd.buffer));
    push(nameBytes);
  }
  const cdSize = offset - cdStart;

  // End of central directory.
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, entries.length, true);
  eocd.setUint16(10, entries.length, true);
  eocd.setUint32(12, cdSize, true);
  eocd.setUint32(16, cdStart, true);
  push(new Uint8Array(eocd.buffer));

  return new Blob(chunks as BlobPart[], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

/** Build a styled .xlsx (one worksheet per sheet) as a Blob — no DOM needed, so it
 *  is unit-testable. `buildXlsxBytes` wraps it for the save dialog. */
export function buildXlsxBlob(sheets: XlsxSheet[], opts?: { rtl?: boolean }): Blob {
  const list = sheets.length ? sheets : [{ name: "Sheet1", head: [], rows: [] }];
  const rtl = opts?.rtl ?? false;
  const files: { name: string; content: string }[] = [
    { name: "[Content_Types].xml", content: CONTENT_TYPES(list.length) },
    { name: "_rels/.rels", content: ROOT_RELS },
    { name: "xl/workbook.xml", content: workbookXml(list) },
    { name: "xl/_rels/workbook.xml.rels", content: workbookRels(list.length) },
    { name: "xl/styles.xml", content: STYLES_XML },
    ...list.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, content: sheetXml(s, rtl) })),
  ];
  return zip(files);
}

/** The workbook bytes, for the desktop save dialog. */
export async function buildXlsxBytes(
  sheets: XlsxSheet[],
  opts?: { rtl?: boolean },
): Promise<Uint8Array> {
  return new Uint8Array(await buildXlsxBlob(sheets, opts).arrayBuffer());
}
