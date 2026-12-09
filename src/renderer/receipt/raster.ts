import JsBarcode from "jsbarcode";

import logoUrl from "../assets/receipt-mark.svg";
import type { ReceiptBlock, ReceiptTextSize } from "./compose";

// Draws the receipt as a picture and turns it into ESC/POS raster bytes (from Modar). A picture is the only
// reliable way to print Arabic, and our own font, on a thermal printer, over any kind of connection.

const FONT = `"Plus Jakarta Sans Variable", "Cairo Variable", "Segoe UI", Tahoma, sans-serif`;
const PADDING = 10;
const RASTER_BAND = 128;

const SIZES: Record<32 | 48, Record<ReceiptTextSize, number>> = {
  48: { xl: 42, lg: 34, md: 25, sm: 21 },
  32: { xl: 34, lg: 28, md: 22, sm: 19 },
};

/** 80 mm printers print 576 dots across, 58 mm ones 384. */
export function dotsForWidth(width: 32 | 48): number {
  return width === 48 ? 576 : 384;
}

/** Breaks text into lines that fit; one word longer than a line is cut. */
export function wrapText(
  text: string,
  maxWidth: number,
  measure: (value: string) => number,
): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/u).filter(Boolean)) {
    const joined = line ? `${line} ${word}` : word;
    if (measure(joined) <= maxWidth) {
      line = joined;
      continue;
    }
    if (line) lines.push(line);
    line = word;
    while (measure(line) > maxWidth && line.length > 1) {
      let end = line.length - 1;
      while (end > 1 && measure(line.slice(0, end)) > maxWidth) end--;
      lines.push(line.slice(0, end));
      line = line.slice(end);
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** The text's own direction (like `dir="auto"`), so an English address keeps its order in Arabic. */
export function textDirection(value: string, rtl: boolean): "rtl" | "ltr" {
  const strong = /[A-Za-z֐-ࣿ]/u.exec(value)?.[0];
  if (!strong) return rtl ? "rtl" : "ltr";
  return strong > "֏" ? "rtl" : "ltr";
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

function barcodeCanvas(value: string, maxWidth: number): HTMLCanvasElement | null {
  // The widest bars that fit whole: a barcode squeezed to fit would not scan.
  for (const width of [3, 2, 1]) {
    const canvas = document.createElement("canvas");
    try {
      JsBarcode(canvas, value, {
        format: "CODE128",
        width,
        height: 70,
        displayValue: false,
        margin: 0,
        background: "#ffffff",
        lineColor: "#000000",
      });
    } catch {
      return null;
    }
    if (canvas.width <= maxWidth) return canvas;
  }
  return null;
}

export async function renderReceiptCanvas(
  blocks: readonly ReceiptBlock[],
  { width, rtl }: { width: 32 | 48; rtl: boolean },
): Promise<HTMLCanvasElement> {
  const dots = dotsForWidth(width);
  const inner = dots - PADDING * 2;
  const sizes = SIZES[width];
  // Without this the first receipt after start-up could be drawn before the bundled fonts are ready.
  await Promise.all(
    [`500 25px ${FONT}`, `800 25px ${FONT}`].map((font) =>
      document.fonts.load(font, "Zee زي").catch(() => []),
    ),
  );
  const logo = blocks.some((block) => block.kind === "logo") ? await loadImage(logoUrl) : null;

  const canvas = document.createElement("canvas");
  canvas.width = dots;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("The receipt could not be drawn.");
  const font = (size: ReceiptTextSize, bold = false) =>
    `${bold ? 800 : 500} ${sizes[size]}px ${FONT}`;
  const measure = (value: string) => context.measureText(value).width;

  // First pass only measures (height unknown), second pass draws on the final canvas.
  const run = (draw: boolean): number => {
    let y = PADDING;
    context.fillStyle = "#000";
    context.textBaseline = "top";
    context.direction = rtl ? "rtl" : "ltr";
    const line = (value: string, x: number, align: CanvasTextAlign) => {
      context.textAlign = align;
      context.direction = textDirection(value, rtl);
      context.fillText(value, x, y);
    };
    for (const block of blocks) {
      if (block.kind === "logo") {
        if (!logo) continue;
        const height = width === 48 ? 120 : 96;
        const drawn = Math.min(inner, (height * logo.width) / Math.max(1, logo.height));
        if (draw) context.drawImage(logo, (dots - drawn) / 2, y, drawn, height);
        y += height + 14;
      } else if (block.kind === "rule") {
        if (draw)
          for (let x = PADDING; x < dots - PADDING; x += 12) context.fillRect(x, y + 9, 7, 2);
        y += 22;
      } else if (block.kind === "barcode") {
        const code = barcodeCanvas(block.value, inner);
        if (!code) continue;
        y += 8;
        if (draw) context.drawImage(code, Math.round((dots - code.width) / 2), y);
        y += code.height + 12;
      } else {
        context.font = font(block.size, block.bold);
        const step = Math.round(sizes[block.size] * 1.36);
        if (block.kind === "text") {
          for (const value of wrapText(block.text, inner, measure)) {
            if (draw) line(value, dots / 2, "center");
            y += step;
          }
          continue;
        }
        const valueWidth = block.value ? measure(block.value) + 16 : 0;
        const start = rtl ? dots - PADDING : PADDING;
        const end = rtl ? PADDING : dots - PADDING;
        const labels = wrapText(block.label, Math.max(60, inner - valueWidth), measure);
        labels.forEach((value, index) => {
          if (draw) {
            line(value, start, rtl ? "right" : "left");
            if (index === 0 && block.value) line(block.value, end, rtl ? "left" : "right");
          }
          y += step;
        });
      }
    }
    return y + PADDING;
  };

  canvas.height = Math.ceil(run(false));
  // Resizing clears the canvas and its state, so paint the paper now.
  context.fillStyle = "#fff";
  context.fillRect(0, 0, dots, canvas.height);
  run(true);
  return canvas;
}

/** RGBA pixels to ESC/POS: reset, GS v 0 raster in bands, feed, partial cut. */
export function encodeEscPos(pixels: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const rowBytes = Math.ceil(width / 8);
  const bytes: number[] = [0x1b, 0x40, 0x1b, 0x61, 0x00];
  for (let top = 0; top < height; top += RASTER_BAND) {
    const rows = Math.min(RASTER_BAND, height - top);
    bytes.push(0x1d, 0x76, 0x30, 0x00, rowBytes & 0xff, rowBytes >> 8, rows & 0xff, rows >> 8);
    for (let y = top; y < top + rows; y++) {
      for (let column = 0; column < rowBytes; column++) {
        let byte = 0;
        for (let bit = 0; bit < 8; bit++) {
          const x = column * 8 + bit;
          if (x >= width) break;
          const at = (y * width + x) * 4;
          const light = pixels[at]! * 0.299 + pixels[at + 1]! * 0.587 + pixels[at + 2]! * 0.114;
          if (light < 150) byte |= 0x80 >> bit;
        }
        bytes.push(byte);
      }
    }
  }
  bytes.push(0x1b, 0x64, 0x03, 0x1d, 0x56, 66, 0x00);
  return Uint8Array.from(bytes);
}

export async function receiptToEscPos(
  blocks: readonly ReceiptBlock[],
  options: { width: 32 | 48; rtl: boolean },
): Promise<Uint8Array> {
  const canvas = await renderReceiptCanvas(blocks, options);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The receipt could not be drawn.");
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  return encodeEscPos(data, canvas.width, canvas.height);
}
