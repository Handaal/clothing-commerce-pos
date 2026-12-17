import { BUSINESS_CURRENCY, formatMoney } from "../money";
import { useI18n } from "../shell/i18n";
import { useModalA11y } from "../shell/useModalA11y";
import { labelSheetHtml, MAX_LABELS, printLabelSheet, totalLabels, type LabelItem } from "./labels";

/**
 * Barcode labels for one item or many (owner request 2026-12-17): nothing to type. Each item gets as many
 * labels as it has pieces (in stock, or received in a supplier purchase), one item after the other in
 * barcode order. The list shows what will print; Print sends the whole run to the printer at once.
 */
export function BarcodeLabelModal({
  labels,
  skipped = [],
  onClose,
}: {
  labels: readonly LabelItem[];
  /** Notes about items left out (for example: "3 items have nothing in stock"). */
  skipped?: readonly string[];
  onClose: () => void;
}) {
  const { t, locale, dir } = useI18n();
  const dialogRef = useModalA11y<HTMLDivElement>(onClose);
  const total = totalLabels(labels);
  const money = (minor: number) => formatMoney(minor, BUSINESS_CURRENCY, locale);
  const print = () => printLabelSheet(labelSheetHtml(labels, money, dir));
  return (
    <div
      className="modal-overlay barcode-label-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t("inventory.barcodeLabel")}
      onClick={onClose}
    >
      <div
        className="modal-card barcode-label-modal"
        ref={dialogRef}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="barcode-label-modal__head">
          <h3>{t("inventory.barcodeLabel")}</h3>
          <p className="barcode-label-modal__sub" data-testid="label-total">
            {t("inventory.labels.summary", { labels: total, items: labels.length })}
          </p>
        </div>
        {skipped.map((note) => (
          <p className="notice notice--warning" key={note}>
            {note}
          </p>
        ))}
        {total > MAX_LABELS ? (
          <p className="notice notice--warning">
            {t("inventory.labels.tooMany", { max: MAX_LABELS })}
          </p>
        ) : null}
        {labels.length > 0 ? (
          <div className="staff-table-wrap barcode-label-list">
            <table className="staff-table">
              <thead>
                <tr>
                  <th>{t("orders.product")}</th>
                  <th>{t("inventory.barcode")}</th>
                  <th className="end">{t("inventory.labels.copies")}</th>
                </tr>
              </thead>
              <tbody>
                {labels.map((item) => (
                  <tr key={item.key} data-testid="label-row">
                    <td>
                      <strong>{item.name}</strong>
                      <small>
                        {item.options ? <b>{item.options} · </b> : null}
                        {item.sku}
                        {item.priceMinor !== null ? ` · ${money(item.priceMinor)}` : ""}
                      </small>
                    </td>
                    <td className="muted">{item.barcode}</td>
                    <td className="end">
                      <strong>{item.copies}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="staff-empty">{t("inventory.labels.none")}</p>
        )}
        <div className="barcode-label-modal__actions">
          <button type="button" className="button button--quiet" onClick={onClose}>
            {t("inventory.labelClose")}
          </button>
          <button type="button" className="button" disabled={total === 0} onClick={print}>
            {t("inventory.labels.print", { count: Math.min(total, MAX_LABELS) })}
          </button>
        </div>
      </div>
    </div>
  );
}
