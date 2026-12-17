import JsBarcode from "jsbarcode";

/** One item's labels: the same label printed `copies` times. */
export interface LabelItem {
  readonly key: string;
  readonly name: string;
  readonly sku: string;
  /** The size and colour, printed on the label so a pile can be sorted without scanning. */
  readonly options: string | null;
  readonly barcode: string;
  readonly priceMinor: number | null;
  readonly copies: number;
}

/** No run of labels can ask the printer for more than this by mistake. */
export const MAX_LABELS = 5000;

/**
 * Barcode numbers in counting order (1000, 1001, … 1010), not text order (1000, 1010, 1001). Items
 * without a barcode go last; numbers of different lengths still sort by value.
 */
export function compareBarcodes(
  a: string | null | undefined,
  b: string | null | undefined,
): number {
  if (!a) return b ? 1 : 0;
  if (!b) return -1;
  return a.localeCompare(b, "en", { numeric: true });
}

/** Labels for stock on hand: one per piece, items with nothing in stock left out (owner request 2026-12-17). */
export function labelsForStock(
  rows: readonly {
    variantId: string;
    productName: string;
    sku: string;
    optionSummary?: string | null;
    barcode?: string | null;
    sellingPriceMinor: number | null;
    onHand: number;
  }[],
): { labels: LabelItem[]; withoutStock: number; withoutBarcode: number } {
  const labels: LabelItem[] = [];
  let withoutStock = 0;
  let withoutBarcode = 0;
  for (const row of [...rows].sort((a, b) => compareBarcodes(a.barcode, b.barcode))) {
    if (!row.barcode) withoutBarcode += 1;
    else if (row.onHand <= 0) withoutStock += 1;
    else
      labels.push({
        key: row.variantId,
        name: row.productName,
        sku: row.sku,
        options: row.optionSummary ?? null,
        barcode: row.barcode,
        priceMinor: row.sellingPriceMinor,
        copies: row.onHand,
      });
  }
  return { labels, withoutStock, withoutBarcode };
}

/**
 * Labels for what was just received (a supplier purchase): one per piece received, in the order the lines
 * were entered. Lines without a barcode or a whole positive quantity are counted and left out.
 */
export function labelsForReceived(
  lines: readonly {
    choice: {
      variantId: string;
      productName: string;
      sku: string;
      optionSummary: string | null;
      barcode: string | null;
      sellingPriceMinor: number | null;
    };
    quantity: number;
  }[],
): { labels: LabelItem[]; withoutBarcode: number } {
  const labels: LabelItem[] = [];
  let withoutBarcode = 0;
  for (const { choice, quantity } of lines) {
    if (!Number.isInteger(quantity) || quantity <= 0) continue;
    if (!choice.barcode) {
      withoutBarcode += 1;
      continue;
    }
    labels.push({
      key: choice.variantId,
      name: choice.productName,
      sku: choice.sku,
      options: choice.optionSummary,
      barcode: choice.barcode,
      priceMinor: choice.sellingPriceMinor,
      copies: quantity,
    });
  }
  return { labels, withoutBarcode };
}

export function totalLabels(labels: readonly LabelItem[]): number {
  return labels.reduce((sum, item) => sum + item.copies, 0);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** The barcode drawn once as SVG markup; every copy of the label reuses it. */
export function barcodeSvg(barcode: string): string {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  JsBarcode(svg, barcode, {
    format: "CODE128",
    width: 2,
    height: 54,
    displayValue: true,
    fontSize: 12,
    margin: 4,
  });
  return new XMLSerializer().serializeToString(svg);
}

const SHEET_CSS = `
  @page { margin: 6mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, "Segoe UI", Tahoma, sans-serif; color: #111; }
  .sheet { display: flex; flex-wrap: wrap; gap: 4mm; }
  .label { width: 52mm; min-height: 32mm; border: 1px solid #222; padding: 2mm; display: flex;
    flex-direction: column; align-items: center; justify-content: center; gap: 1mm; text-align: center;
    break-inside: avoid; page-break-inside: avoid; }
  .label strong, .label small { max-width: 100%; overflow-wrap: anywhere; }
  .label .options { font-size: 0.85rem; }
  .label svg { max-width: 100%; height: auto; }
`;

/** The whole run as one printable page: each item's labels in turn, in the order given. */
export function labelSheetHtml(
  labels: readonly LabelItem[],
  money: (minor: number) => string,
  direction: "ltr" | "rtl",
): string {
  const parts: string[] = [];
  let printed = 0;
  for (const item of labels) {
    const code = barcodeSvg(item.barcode);
    const one =
      `<section class="label"><strong>${escapeHtml(item.name)}</strong>` +
      (item.options ? `<strong class="options">${escapeHtml(item.options)}</strong>` : "") +
      `<small>${escapeHtml(item.sku)}</small>${code}` +
      (item.priceMinor !== null ? `<strong>${escapeHtml(money(item.priceMinor))}</strong>` : "") +
      `</section>`;
    for (let copy = 0; copy < item.copies && printed < MAX_LABELS; copy += 1, printed += 1)
      parts.push(one);
  }
  return (
    `<!doctype html><html dir="${direction}"><head><meta charset="utf-8"><title>Labels</title>` +
    `<style>${SHEET_CSS}</style></head><body><main class="sheet">${parts.join("")}</main></body></html>`
  );
}

/**
 * Prints the sheet from a hidden frame, so a run of any length flows over as many pages as it needs
 * and the screen behind is never printed.
 */
export function printLabelSheet(html: string): void {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.position = "fixed";
  frame.style.width = "0";
  frame.style.height = "0";
  frame.style.border = "0";
  document.body.appendChild(frame);
  const view = frame.contentWindow;
  if (!view) {
    frame.remove();
    return;
  }
  view.document.open();
  view.document.write(html);
  view.document.close();
  const cleanUp = () => window.setTimeout(() => frame.remove(), 1000);
  view.addEventListener("afterprint", cleanUp, { once: true });
  window.setTimeout(() => {
    view.focus();
    view.print();
  }, 50);
}
