// ─────────────────────────────────────────────────────────────────────────────
// PDF export (ported from shifted-cafe-v2 `lib/pdf.ts`). A branded HTML document is built from the
// desk's DATA (not the screen), rendered off-screen and rasterised with html2canvas, then placed on
// A4 pages with jsPDF. Relying on the browser's text engine means Arabic is shaped and laid out RTL
// correctly — jsPDF's own fonts have no Arabic glyphs and do no bidi shaping.
// ─────────────────────────────────────────────────────────────────────────────

import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";

// Zee forest palette (the POS light theme), so a printed report looks like the product it came from.
const ACCENT = "#26413a";
const ACCENT_DEEP = "#172a24";
const INK = "#1f2420";
const MUTE = "#6b746e";
const STRIPE = "#f2efe8";
const LINE = "#e2ddd2";
const HEAD_BG = "#26413a";

const FONT_STACK = `'Cairo Variable','Plus Jakarta Sans Variable','Segoe UI',Arial,sans-serif`;

export interface TableSection {
  title?: string;
  head: string[];
  body: (string | number)[][];
  /** Column indexes to end-align (numbers/amounts). */
  alignEnd?: number[];
  /** Optional emphasised totals row rendered under the table. */
  foot?: (string | number)[];
}

export interface PdfBranding {
  /** Business / branch name at the top of the document. */
  name: string;
  /** Optional contact line (address · phone). */
  contact?: string;
  /** Product credit in the footer. */
  credit?: string;
}

export interface TablePdfArgs {
  branding: PdfBranding;
  title: string;
  subtitle?: string;
  sections: TableSection[];
  /** "Generated" label, localised. */
  generatedLabel: string;
  /** Locale for the generated-at stamp. */
  locale?: string;
  rtl?: boolean;
  landscape?: boolean;
}

function esc(value: unknown): string {
  return String(value ?? "").replace(
    /[&<>"]/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char] as string,
  );
}

/** One themed table. Numeric columns get dir="ltr" so digits stay readable in RTL. */
export function tableHtml(
  head: string[],
  body: (string | number)[][],
  alignEnd: number[] = [],
  foot?: (string | number)[],
): string {
  const cell = (
    value: string | number,
    index: number,
    tag: "th" | "td",
    striped: boolean,
    isFoot = false,
  ) => {
    const end = alignEnd.includes(index);
    const base =
      `padding:7px 10px;border:0.5px solid ${LINE};text-align:${end ? "end" : "start"};` +
      (tag === "th"
        ? `background:${HEAD_BG};color:#fff;font-weight:700;`
        : isFoot
          ? `color:${ACCENT_DEEP};font-weight:700;background:${STRIPE};border-top:1.5px solid ${ACCENT};`
          : `color:${INK};`) +
      (tag === "td" && striped && !isFoot ? `background:${STRIPE};` : "");
    // Numbers stay left-to-right; other text takes its own direction, so an English name inside an
    // Arabic table keeps its punctuation in place. (No letter-spacing anywhere: html2canvas draws
    // spaced text one character at a time, which breaks Arabic letter joining.)
    const inner = `<span dir="${end ? "ltr" : "auto"}">${esc(value)}</span>`;
    return `<${tag} style="${base}">${inner}</${tag}>`;
  };
  const thead = `<thead><tr>${head.map((h, i) => cell(h, i, "th", false)).join("")}</tr></thead>`;
  const rows = body
    .map((row, ri) => `<tr>${row.map((c, ci) => cell(c, ci, "td", ri % 2 === 1)).join("")}</tr>`)
    .join("");
  const tfoot =
    foot && foot.length
      ? `<tfoot><tr>${foot.map((c, ci) => cell(c, ci, "td", false, true)).join("")}</tr></tfoot>`
      : "";
  return `<table style="width:100%;border-collapse:collapse;font-size:11px;table-layout:fixed;word-wrap:break-word;border-radius:8px;overflow:hidden;box-shadow:0 0 0 0.5px ${LINE};">${thead}<tbody>${rows}</tbody>${tfoot}</table>`;
}

function sectionTitleHtml(label: string): string {
  return (
    `<div style="display:flex;align-items:center;gap:7px;margin:18px 0 7px;">` +
    `<span style="width:4px;height:15px;border-radius:2px;background:${ACCENT};"></span>` +
    `<span style="color:${ACCENT_DEEP};font-weight:800;font-size:14px;">${esc(label)}</span></div>`
  );
}

/** The whole branded document: header band, sections, footer with the generated-at stamp. */
export function documentHtml(args: TablePdfArgs): string {
  const { branding, title, subtitle, generatedLabel, locale } = args;
  const inner = args.sections
    .filter((section) => section.body.length)
    .map(
      (section) =>
        (section.title ? sectionTitleHtml(section.title) : "") +
        tableHtml(section.head, section.body, section.alignEnd, section.foot),
    )
    .join("");
  const header =
    `<div style="display:flex;align-items:center;justify-content:space-between;background:linear-gradient(135deg, ${ACCENT} 0%, ${ACCENT_DEEP} 100%);color:#fff;padding:18px 22px;border-radius:14px;box-shadow:0 4px 14px rgba(23,42,36,0.25);">` +
    `<div><div style="font-size:23px;font-weight:800;">${esc(branding.name)}</div>` +
    `<div style="font-size:14px;font-weight:600;margin-top:3px;opacity:0.96;">${esc(title)}</div>` +
    (subtitle
      ? `<div style="font-size:11px;opacity:0.88;margin-top:3px;">${esc(subtitle)}</div>`
      : "") +
    (branding.contact
      ? `<div style="font-size:10px;opacity:0.8;margin-top:4px;">${esc(branding.contact)}</div>`
      : "") +
    `</div></div>`;
  const stamp = new Date().toLocaleString(locale);
  const footer =
    `<div style="margin-top:20px;padding-top:9px;border-top:1px solid ${LINE};color:${MUTE};font-size:10px;display:flex;justify-content:space-between;align-items:center;">` +
    `<span>${esc(generatedLabel)}: ${esc(stamp)}</span>` +
    (branding.credit
      ? `<span style="font-weight:600;color:${ACCENT};">${esc(branding.credit)}</span>`
      : "") +
    `</div>`;
  const body = inner || `<p style="color:${MUTE};font-size:12px;">—</p>`;
  return header + `<div style="margin-top:16px;">${body}</div>` + footer;
}

/** Render the branded document off-screen, rasterise it, and paginate into an A4 PDF. */
export async function buildTablePdf(args: TablePdfArgs): Promise<Uint8Array> {
  const container = document.createElement("div");
  container.setAttribute("dir", args.rtl ? "rtl" : "ltr");
  container.style.cssText =
    `position:fixed;left:-10000px;top:0;width:${args.landscape ? 1123 : 794}px;padding:24px;box-sizing:border-box;` +
    `background:#ffffff;color:${INK};font-family:${FONT_STACK};`;
  container.innerHTML = documentHtml(args);
  document.body.appendChild(container);
  try {
    if (document.fonts?.ready) await document.fonts.ready;
    const canvas = await html2canvas(container, {
      scale: 2,
      backgroundColor: "#ffffff",
      useCORS: true,
    });
    const doc = new jsPDF({
      orientation: args.landscape ? "landscape" : "portrait",
      unit: "pt",
      format: "a4",
    });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const imgH = (canvas.height * pageW) / canvas.width;
    const imgData = canvas.toDataURL("image/png");
    let heightLeft = imgH;
    let position = 0;
    doc.addImage(imgData, "PNG", 0, position, pageW, imgH);
    heightLeft -= pageH;
    while (heightLeft > 0) {
      position -= pageH;
      doc.addPage();
      doc.addImage(imgData, "PNG", 0, position, pageW, imgH);
      heightLeft -= pageH;
    }
    // "n / total" on multi-page reports so printed pages can be ordered (ASCII digits only: jsPDF's
    // core font has no Arabic glyphs, and these digits read the same in both languages).
    const pages = doc.getNumberOfPages();
    if (pages > 1) {
      doc.setFontSize(8);
      doc.setTextColor(120);
      for (let i = 1; i <= pages; i++) {
        doc.setPage(i);
        doc.text(`${i} / ${pages}`, pageW / 2, pageH - 10, { align: "center" });
      }
    }
    return new Uint8Array(doc.output("arraybuffer"));
  } finally {
    document.body.removeChild(container);
  }
}
