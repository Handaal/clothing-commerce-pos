import type { InventoryLocation, TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import { useEffect, useRef, useState } from "react";

import { classifyCommerceError } from "../commerce/errors";
import { useI18n } from "../shell/i18n";
import { Select } from "../shell/Select";
import { useModalA11y } from "../shell/useModalA11y";
import { VariantSearch } from "./VariantSearch";
import { loadVariantChoices, type VariantChoice } from "./variant-choices";

/** Every size of a delivery in one go. Saved all together or not at all. */
export function ReceiveDeliveryModal({
  client,
  locations,
  defaultLocationId,
  onClose,
  onReceived,
}: {
  client: TenantCommerceClient;
  locations: readonly InventoryLocation[];
  defaultLocationId: string;
  onClose: () => void;
  onReceived: (totalQuantity: number, locationId: string) => void;
}) {
  const { t } = useI18n();
  const [locationId, setLocationId] = useState(defaultLocationId);
  const [choices, setChoices] = useState<readonly VariantChoice[] | null>(null);
  const [lines, setLines] = useState<{ choice: VariantChoice; quantity: string }[]>([]);
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per content: pressing again after a lost answer never receives the delivery twice.
  const attempt = useRef<{ content: string; key: string } | null>(null);
  const close = () => {
    if (!busy && (lines.length === 0 || window.confirm(t("delivery.discard")))) onClose();
  };
  const dialogRef = useModalA11y<HTMLDivElement>(close);

  useEffect(() => {
    let active = true;
    loadVariantChoices(client, locationId)
      .then((found) => active && setChoices(found))
      .catch((caught) => active && setError(classifyCommerceError(caught).message));
    return () => {
      active = false;
    };
  }, [client, locationId]);

  const add = (choice: VariantChoice) =>
    setLines((current) =>
      current.some((line) => line.choice.variantId === choice.variantId)
        ? current.map((line) =>
            line.choice.variantId === choice.variantId
              ? { ...line, quantity: String((Number(line.quantity) || 0) + 1) }
              : line,
          )
        : [...current, { choice, quantity: "1" }],
    );
  const total = lines.reduce((sum, line) => sum + (Number(line.quantity) || 0), 0);
  const valid =
    lines.length > 0 &&
    lines.every((line) => /^\d+$/u.test(line.quantity.trim()) && Number(line.quantity) > 0);

  const save = async () => {
    if (!valid) return setError(t("delivery.err.quantities"));
    setBusy(true);
    setError(null);
    const input = {
      inventoryLocationId: locationId,
      lines: lines.map((line) => ({
        variantId: line.choice.variantId,
        quantity: Number(line.quantity),
      })),
      ...(reference.trim() ? { supplierReference: reference.trim() } : {}),
    };
    const content = JSON.stringify(input);
    if (attempt.current?.content !== content)
      attempt.current = { content, key: crypto.randomUUID() };
    try {
      const saved = await client.receiveInventoryMany({
        idempotencyKey: attempt.current.key,
        ...input,
      });
      onReceived(saved.totalQuantity, locationId);
    } catch (caught) {
      setError(classifyCommerceError(caught).message);
      setBusy(false);
    }
  };

  return (
    <div className="staff-modal__scrim" role="dialog" aria-modal="true" onClick={close}>
      <div
        className="staff-modal staff-modal--wide"
        ref={dialogRef}
        onClick={(event) => event.stopPropagation()}
      >
        <h3>{t("delivery.title")}</h3>
        <div className="staff-modal__body">
          <p className="muted">{t("delivery.help")}</p>
          <div className="suppliers-field-row">
            <label className="field">
              {t("delivery.into")}
              <Select
                ariaLabel={t("delivery.into")}
                value={locationId}
                disabled={busy}
                onChange={(next) => {
                  setChoices(null);
                  setLocationId(next);
                }}
                options={locations.map((location) => ({
                  value: location.id,
                  label: location.displayName,
                }))}
              />
            </label>
            <label className="field">
              {t("inventory.supplierRef")}
              <input value={reference} onChange={(event) => setReference(event.target.value)} />
            </label>
          </div>
          <VariantSearch choices={choices ?? []} loading={choices === null} onPick={add} />
          <ul className="delivery-lines">
            {lines.map((line) => (
              <li key={line.choice.variantId}>
                <span>
                  <strong>{line.choice.productName}</strong>
                  <small className="muted">
                    {line.choice.optionSummary ? `${line.choice.optionSummary} · ` : ""}
                    {line.choice.sku}
                  </small>
                </span>
                <input
                  inputMode="numeric"
                  aria-label={t("delivery.quantityOf", {
                    name: `${line.choice.productName} ${line.choice.optionSummary ?? ""}`.trim(),
                  })}
                  value={line.quantity}
                  onFocus={(event) => event.target.select()}
                  onChange={(event) =>
                    setLines((current) =>
                      current.map((existing) =>
                        existing.choice.variantId === line.choice.variantId
                          ? { ...existing, quantity: event.target.value }
                          : existing,
                      ),
                    )
                  }
                />
                <button
                  type="button"
                  className="link"
                  onClick={() =>
                    setLines((current) =>
                      current.filter(
                        (existing) => existing.choice.variantId !== line.choice.variantId,
                      ),
                    )
                  }
                >
                  {t("cashier.remove")}
                </button>
              </li>
            ))}
          </ul>
          {error ? (
            <div className="notice notice--error" role="alert">
              {error}
            </div>
          ) : null}
        </div>
        <div className="staff-modal__actions">
          <button className="button button--quiet" onClick={close} disabled={busy}>
            {t("pay.cancel")}
          </button>
          <button
            className="button"
            onClick={() => void save()}
            disabled={busy || !valid}
            data-testid="receive-delivery-save"
          >
            {t("delivery.save", { count: total })}
          </button>
        </div>
      </div>
    </div>
  );
}
