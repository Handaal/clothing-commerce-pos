import type { ReceiptDesign } from "@shifted/clothing-commerce-sdk";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import { isPrinterAddressValid, type PrintFailure } from "../../shared/printing";
import type { ReceiptIdentity } from "../pos/receipt-identity";
import { useI18n } from "../shell/i18n";
import { useToast } from "../shell/Toast";
import { composeReceipt, type ReceiptBlock, type ReceiptSale } from "./compose";
import { receiptToEscPos } from "./raster";

/**
 * Prints one receipt element through the system print dialog: a copy goes into a page of its own, so
 * nothing else of the app takes up paper. Used when this till has no receipt printer set up.
 */
export function printPaperElement(element: HTMLElement): void {
  const root = document.createElement("div");
  root.id = "receipt-print-root";
  root.dir = document.documentElement.dir;
  root.appendChild(element.cloneNode(true));
  document.body.appendChild(root);
  document.body.classList.add("is-printing-receipt");
  try {
    window.print();
  } finally {
    document.body.classList.remove("is-printing-receipt");
    root.remove();
  }
}

const FAILURE_KEYS: Record<PrintFailure, string> = {
  not_configured: "receipt.fail.notConfigured",
  offline: "receipt.fail.offline",
  not_found: "receipt.fail.notFound",
  failed: "receipt.fail.failed",
};

export function usePrintReceipt(): {
  readonly printing: boolean;
  /** `auto` (after a sale) prints only on a set-up receipt printer and never opens a dialog. */
  readonly print: (input: {
    sale: ReceiptSale;
    identity: ReceiptIdentity | null;
    design: ReceiptDesign;
    paper?: HTMLElement | null;
    auto?: boolean;
  }) => Promise<void>;
  /** Prints already composed blocks (the end-of-shift report). */
  readonly printBlocks: (input: {
    blocks: readonly ReceiptBlock[];
    paper?: HTMLElement | null;
  }) => Promise<void>;
} {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [printing, setPrinting] = useState(false);
  const printBlocks = useCallback<ReturnType<typeof usePrintReceipt>["printBlocks"]>(
    async ({ blocks, paper }) => {
      const bridge = window.printing;
      const printer = await bridge?.getPrinter().catch(() => null);
      if (!bridge || !printer?.enabled || !isPrinterAddressValid(printer)) {
        if (paper) printPaperElement(paper);
        return;
      }
      setPrinting(true);
      try {
        const bytes = await receiptToEscPos(blocks, {
          width: printer.width,
          rtl: locale.startsWith("ar"),
        });
        const result = await bridge.print(bytes);
        if (!result.ok) toast.error(t(FAILURE_KEYS[result.reason]));
        else toast.success(t("receipt.printed"));
      } catch {
        toast.error(t("receipt.fail.failed"));
      } finally {
        setPrinting(false);
      }
    },
    [locale, t, toast],
  );
  const print = useCallback<ReturnType<typeof usePrintReceipt>["print"]>(
    async ({ sale, identity, design, paper, auto = false }) => {
      const bridge = window.printing;
      const printer = await bridge?.getPrinter().catch(() => null);
      if (!bridge || !printer?.enabled || !isPrinterAddressValid(printer)) {
        if (!auto && paper) printPaperElement(paper);
        return;
      }
      setPrinting(true);
      try {
        const bytes = await receiptToEscPos(composeReceipt(sale, identity, design, { t, locale }), {
          width: printer.width,
          rtl: locale.startsWith("ar"),
        });
        const result = await bridge.print(bytes);
        if (!result.ok) toast.error(t(FAILURE_KEYS[result.reason]));
        else if (!auto) toast.success(t("receipt.printed"));
      } catch {
        toast.error(t("receipt.fail.failed"));
      } finally {
        setPrinting(false);
      }
    },
    [locale, t, toast],
  );
  return { printing, print, printBlocks };
}

// Receipts already printed on their own this session, so re-rendering or coming back never prints twice.
const autoPrinted = new Set<string>();

/** Prints a just-finished sale once, when the design says so and this till has a receipt printer. */
export function useAutoPrint(key: string, enabled: boolean, print: () => void): void {
  const latest = useRef(print);
  useEffect(() => {
    latest.current = print;
  }, [print]);
  useEffect(() => {
    if (!enabled || autoPrinted.has(key)) return;
    autoPrinted.add(key);
    latest.current();
  }, [enabled, key]);
}

export function paperIn(ref: RefObject<HTMLElement | null>): HTMLElement | null {
  return ref.current?.querySelector<HTMLElement>(".receipt-paper") ?? null;
}
