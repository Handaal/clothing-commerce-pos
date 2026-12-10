import type { ReceiptDesign } from "@shifted/clothing-commerce-sdk";
import JsBarcode from "jsbarcode";

import logoUrl from "../assets/receipt-mark.svg";
import type { ReceiptIdentity } from "../pos/receipt-identity";
import { useI18n } from "../shell/i18n";
import { composeReceipt, type ReceiptBlock, type ReceiptSale } from "./compose";

/** The receipt as it comes out of the printer: black on white paper in every app theme. */
export function ReceiptPaper({
  sale,
  identity,
  design,
  paper = "80",
}: {
  sale: ReceiptSale;
  identity: ReceiptIdentity | null;
  design: ReceiptDesign;
  paper?: "58" | "80";
}) {
  const { t, locale } = useI18n();
  return (
    <BlocksPaper blocks={composeReceipt(sale, identity, design, { t, locale })} paper={paper} />
  );
}

/** Any composed paper (a receipt or the end-of-shift report), black on white. */
export function BlocksPaper({
  blocks,
  paper = "80",
}: {
  blocks: readonly ReceiptBlock[];
  paper?: "58" | "80";
}) {
  return (
    <div className={`receipt-paper receipt-paper--${paper}`} data-testid="receipt-paper">
      {blocks.map((block, index) => {
        switch (block.kind) {
          case "logo":
            return <img key={index} className="receipt-paper__logo" src={logoUrl} alt="" />;
          case "rule":
            return <hr key={index} />;
          case "text":
            return (
              <p
                key={index}
                className={`receipt-paper__${block.size}${block.bold ? " receipt-paper__bold" : ""}`}
                dir="auto"
              >
                {block.text}
              </p>
            );
          case "pair":
            return (
              <div
                key={index}
                className={`receipt-paper__pair receipt-paper__${block.size}${block.bold ? " receipt-paper__bold" : ""}`}
              >
                <span dir="auto">{block.label}</span>
                {block.value ? <span>{block.value}</span> : null}
              </div>
            );
          case "barcode":
            return (
              <svg
                key={index}
                className="receipt-paper__barcode"
                ref={(element) => {
                  if (!element) return;
                  try {
                    JsBarcode(element, block.value, {
                      format: "CODE128",
                      width: 2,
                      height: 46,
                      displayValue: false,
                      margin: 0,
                      background: "#ffffff",
                      lineColor: "#000000",
                    });
                  } catch {
                    element.remove();
                  }
                }}
              />
            );
        }
      })}
    </div>
  );
}
