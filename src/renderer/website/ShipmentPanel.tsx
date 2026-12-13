import type { OrderDetailResponse, TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import { useState } from "react";

import { formatMoney } from "../money";
import { useI18n } from "../shell/i18n";
import { useModalA11y } from "../shell/useModalA11y";
import { useToast } from "../shell/Toast";
import { describeWebsiteError } from "./errors";

/** Who carries the parcel and its tracking number. The customer sees both on their order page. */
export function ShipmentPanel({
  client,
  detail,
  canEdit,
  onSaved,
}: {
  client: Pick<TenantCommerceClient, "setOrderShipment">;
  detail: OrderDetailResponse;
  canEdit: boolean;
  onSaved: (detail: OrderDetailResponse) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const saved = detail.commerce?.shipment;
  const [courier, setCourier] = useState(saved?.courierName ?? "");
  const [tracking, setTracking] = useState(saved?.trackingNumber ?? "");
  const [busy, setBusy] = useState(false);
  const changed =
    courier.trim() !== (saved?.courierName ?? "") ||
    tracking.trim() !== (saved?.trackingNumber ?? "");

  const save = async () => {
    setBusy(true);
    try {
      onSaved(
        await client.setOrderShipment({
          orderId: detail.header.id,
          courierName: courier.trim() || null,
          trackingNumber: tracking.trim() || null,
        }),
      );
      toast.success(t("website.orders.shipmentSaved"));
    } catch (err) {
      toast.error(describeWebsiteError(err, t));
    } finally {
      setBusy(false);
    }
  };

  if (!canEdit && !saved?.courierName && !saved?.trackingNumber) return null;
  return (
    <section className="website-order-shipment" data-testid="website-order-shipment">
      <h4>{t("website.orders.shipment")}</h4>
      <div className="suppliers-field-row">
        <label className="field">
          {t("website.orders.courier")}
          <input
            value={courier}
            maxLength={80}
            readOnly={!canEdit}
            disabled={busy}
            onChange={(event) => setCourier(event.target.value)}
          />
        </label>
        <label className="field">
          {t("website.orders.tracking")}
          <input
            value={tracking}
            maxLength={80}
            dir="ltr"
            readOnly={!canEdit}
            disabled={busy}
            onChange={(event) => setTracking(event.target.value)}
          />
        </label>
      </div>
      {canEdit && changed ? (
        <button
          type="button"
          className="button button--quiet"
          disabled={busy}
          data-testid="website-order-shipment-save"
          onClick={() => void save()}
        >
          {t("website.orders.shipmentSave")}
        </button>
      ) : null}
    </section>
  );
}

/** What goes in the box: the address, the items and what the courier collects. Prints on any printer. */
export function PackingSlip({
  detail,
  storeName,
  onClose,
}: {
  detail: OrderDetailResponse;
  storeName: string;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const ref = useModalA11y<HTMLDivElement>(onClose);
  const delivery = detail.commerce?.delivery;
  const payment = detail.commerce?.payment;
  const toCollect =
    payment?.method === "cash_on_delivery" &&
    (payment.status === "pending" || payment.status === "authorized")
      ? formatMoney(payment.amountMinor, payment.currency, locale)
      : null;
  return (
    <div
      className="modal-overlay barcode-label-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t("website.orders.packingSlip")}
      onClick={onClose}
    >
      <div
        className="modal-card barcode-label-modal packing-slip-modal"
        ref={ref}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="barcode-print-sheet packing-slip" data-testid="packing-slip">
          <header>
            <strong>{storeName}</strong>
            <span>{t("website.orders.detailTitle", { number: detail.header.orderNumber })}</span>
          </header>
          <section>
            <h4>{t("website.orders.delivery")}</h4>
            <p>
              <strong>{delivery?.recipientName ?? detail.commerce?.customer?.name}</strong>
              <br />
              <bdi dir="ltr">{delivery?.phone ?? detail.commerce?.customer?.phone}</bdi>
              <br />
              {[delivery?.line1, delivery?.line2, delivery?.city, delivery?.region]
                .filter(Boolean)
                .join(", ")}
              {delivery?.notes ? (
                <>
                  <br />
                  {delivery.notes}
                </>
              ) : null}
            </p>
          </section>
          <table>
            <thead>
              <tr>
                <th>{t("website.orders.item")}</th>
                <th>{t("website.orders.sku")}</th>
                <th>{t("website.orders.qty")}</th>
              </tr>
            </thead>
            <tbody>
              {detail.lines.map((line) => (
                <tr key={line.lineNumber}>
                  <td>
                    {line.productName}
                    {(line.optionSummary ?? line.variantName)
                      ? ` · ${line.optionSummary ?? line.variantName}`
                      : ""}
                  </td>
                  <td>{line.sku}</td>
                  <td>{line.quantity}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="packing-slip__money">
            {toCollect ? (
              <strong>{t("website.orders.codCollect", { amount: toCollect })}</strong>
            ) : (
              t("website.orders.slipPaid")
            )}
          </p>
          {detail.commerce?.shipment?.courierName || detail.commerce?.shipment?.trackingNumber ? (
            <p>
              {[detail.commerce?.shipment.courierName, detail.commerce?.shipment.trackingNumber]
                .filter(Boolean)
                .join(" · ")}
            </p>
          ) : null}
        </div>
        <div className="barcode-label-modal__actions">
          <button type="button" className="button button--quiet" onClick={onClose}>
            {t("website.orders.close")}
          </button>
          <button type="button" className="button" onClick={() => window.print()}>
            {t("website.orders.print")}
          </button>
        </div>
      </div>
    </div>
  );
}
