import type {
  InventoryLocation,
  ProductDetailResponse,
  TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { useEffect, useMemo, useState } from "react";

import { classifyCommerceError } from "../commerce/errors";
import { BUSINESS_CURRENCY, minorToMajorInput, parseMajorToMinor } from "../money";
import { useI18n } from "../shell/i18n";
import { Select } from "../shell/Select";
import { useModalA11y } from "../shell/useModalA11y";
import { ColourSizeGrid } from "./ColourSizeGrid";
import {
  addName,
  cellKey,
  existingGrid,
  planGridVariants,
  withOptionNames,
} from "./colour-size-grid";

const APPAREL_SIZES = ["XS", "S", "M", "L", "XL", "XXL", "XXXL"];
const SHOE_SIZES = ["36", "37", "38", "39", "40", "41", "42", "43", "44"];

/**
 * Add colours and sizes to a product that already exists (owner request 2026-12-17): a new colour of the
 * jacket arrives, and it joins the same product — same website card, next barcodes — instead of becoming
 * a second product. What the product already has is shown and never touched, except that pieces with no
 * colour yet can be given one when the first colours are added.
 */
export function AddVariantsModal({
  client,
  productId,
  productName,
  priceMinor,
  costMinor,
  locations,
  defaultLocationId,
  onClose,
  onAdded,
}: {
  client: TenantCommerceClient;
  productId: string;
  productName: string;
  /** Today's price and cost of the product's other items: the starting values here. */
  priceMinor: number | null;
  costMinor: number | null;
  locations: readonly InventoryLocation[];
  defaultLocationId: string | null;
  onClose: () => void;
  onAdded: (count: number) => void;
}) {
  const { t } = useI18n();
  const dialogRef = useModalA11y<HTMLDivElement>(onClose);
  const [detail, setDetail] = useState<ProductDetailResponse | null>(null);
  const [colours, setColours] = useState<string[]>([]);
  const [extraSizes, setExtraSizes] = useState<string[]>([]);
  const [customSize, setCustomSize] = useState("");
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [existingColour, setExistingColour] = useState("");
  const [price, setPrice] = useState(priceMinor === null ? "" : minorToMajorInput(priceMinor));
  const [cost, setCost] = useState(costMinor === null ? "" : minorToMajorInput(costMinor));
  const [locationId, setLocationId] = useState(defaultLocationId ?? "");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void client
      .getProduct(productId)
      .then((read) => {
        if (!active) return;
        setDetail(read);
        setColours(existingGrid(read).colours);
      })
      .catch((caught) => active && setError(classifyCommerceError(caught).message));
    return () => {
      active = false;
    };
  }, [client, productId]);

  const grid = useMemo(() => (detail ? existingGrid(detail) : null), [detail]);
  const namedExisting = existingColour.trim();
  // Pieces without a colour are offered one only while the product has no colours of its own.
  const offerExistingColour =
    grid !== null && grid.colours.length === 0 && grid.withoutColour.length > 0;
  const lockedColours = useMemo(
    () => [
      ...(grid?.colours ?? []),
      ...(offerExistingColour && namedExisting ? [namedExisting] : []),
    ],
    [grid, offerExistingColour, namedExisting],
  );
  const allColours = useMemo(
    () => lockedColours.reduce((list, colour) => addName(list, colour), colours),
    [lockedColours, colours],
  );
  // The colour named for the old pieces stands first, like the colours the product already had.
  const orderedColours = useMemo(
    () => [
      ...lockedColours,
      ...allColours.filter((c) => !lockedColours.some((l) => l.toLowerCase() === c.toLowerCase())),
    ],
    [lockedColours, allColours],
  );
  const sizes = useMemo(
    () => extraSizes.reduce((list, size) => addName(list, size), grid?.sizes ?? []),
    [grid, extraSizes],
  );
  // Cells already there; the old colourless pieces count under the colour just named for them.
  const existingCells = useMemo(() => {
    const cells = new Set(grid?.cells ?? []);
    if (offerExistingColour && namedExisting && grid) {
      for (const size of [...grid.sizes, null]) {
        if (cells.delete(cellKey(null, size))) cells.add(cellKey(namedExisting, size));
      }
    }
    return cells;
  }, [grid, offerExistingColour, namedExisting]);

  const planned =
    detail && grid
      ? withOptionNames(
          planGridVariants({
            base: detail.product.styleCode ?? detail.product.name,
            colours: orderedColours,
            sizes,
            quantities,
            existingCells,
            takenSkus: grid.skus,
          }),
          grid,
        )
      : [];
  const totalUnits = planned.reduce((sum, variant) => sum + variant.quantity, 0);

  const toggleSize = (size: string) =>
    setExtraSizes((current) =>
      current.includes(size) ? current.filter((s) => s !== size) : [...current, size],
    );
  const addCustomSize = () => {
    const size = customSize.trim().toUpperCase();
    if (size) setExtraSizes((current) => addName(current, size));
    setCustomSize("");
  };

  async function submit() {
    if (!detail || !grid) return;
    setError(null);
    if (planned.length === 0) return setError(t("inventory.addVariants.err.nothing"));
    const amountMinor = parseMajorToMinor(price);
    if (amountMinor === null || amountMinor <= 0) return setError(t("inventory.add.err.price"));
    const unitCostMinor = cost.trim() === "" ? null : parseMajorToMinor(cost);
    if (cost.trim() !== "" && (unitCostMinor === null || unitCostMinor < 0))
      return setError(t("inventory.add.err.price"));
    if (
      Object.values(quantities).some((value) => value.trim() !== "" && !/^\d+$/.test(value.trim()))
    )
      return setError(t("inventory.err.qtyPositive"));
    if (totalUnits > 0 && locationId === "") return setError(t("inventory.add.err.location"));

    setBusy(true);
    try {
      // The pieces already in the shop get the colour named for them first, so they sit under it.
      if (offerExistingColour && namedExisting) {
        for (const old of grid.withoutColour) {
          setProgress(t("inventory.addVariants.progress.recolour"));
          await client.setVariantOptions({
            idempotencyKey: crypto.randomUUID(),
            productId,
            variantId: old.variantId,
            options: [...old.options, { name: grid.colourName, value: namedExisting }],
          });
        }
      }
      for (const variant of planned) {
        setProgress(t("inventory.add.progress.variant", { sku: variant.sku }));
        const created = await client.createVariant({
          idempotencyKey: crypto.randomUUID(),
          productId,
          sku: variant.sku,
          ...(variant.options.length > 0
            ? { displayName: variant.displayName ?? variant.sku, options: variant.options }
            : {}),
        });
        await client.setVariantPrice({
          idempotencyKey: crypto.randomUUID(),
          variantId: created.variantId,
          currency: BUSINESS_CURRENCY,
          amountMinor,
        });
        if (unitCostMinor !== null)
          await client.setVariantCost({
            idempotencyKey: crypto.randomUUID(),
            variantId: created.variantId,
            unitCostMinor,
          });
        if (variant.quantity > 0)
          await client.receiveInventory({
            idempotencyKey: crypto.randomUUID(),
            variantId: created.variantId,
            inventoryLocationId: locationId,
            quantity: variant.quantity,
          });
      }
      onAdded(planned.length);
    } catch (caught) {
      console.error("[AddVariants] failed", caught);
      setError(classifyCommerceError(caught).message);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  const sizeChoices = [...APPAREL_SIZES, ...SHOE_SIZES, ...extraSizes].filter(
    (size, index, list) => list.indexOf(size) === index,
  );

  return (
    <div className="staff-modal__scrim" role="dialog" aria-modal="true" onClick={onClose}>
      <div
        className="staff-modal add-product-modal"
        ref={dialogRef}
        aria-label={t("inventory.addVariants.title", { name: productName })}
        onClick={(event) => event.stopPropagation()}
      >
        <h3>{t("inventory.addVariants.title", { name: productName })}</h3>
        <div className="staff-modal__body">
          {!detail ? (
            error ? null : (
              <p className="inline-state">{t("inventory.loading")}</p>
            )
          ) : (
            <>
              <p className="muted">{t("inventory.addVariants.help")}</p>
              {offerExistingColour ? (
                <label className="field">
                  {t("inventory.addVariants.existingColour", {
                    count: grid!.withoutColour.length,
                  })}
                  <input
                    value={existingColour}
                    maxLength={60}
                    placeholder={t("inventory.add.colourExample")}
                    disabled={busy}
                    onChange={(event) => setExistingColour(event.target.value)}
                    data-testid="existing-colour"
                  />
                  <small className="muted">{t("inventory.addVariants.existingColourHint")}</small>
                </label>
              ) : null}

              <p className="field__label">{t("inventory.add.sizes")}</p>
              <div className="colour-grid__sizes">
                {sizeChoices.map((size) => {
                  const has = grid!.sizes.some((s) => s.toLowerCase() === size.toLowerCase());
                  return (
                    <label className="colour-grid__size" key={size}>
                      <input
                        type="checkbox"
                        checked={has || extraSizes.includes(size)}
                        disabled={busy || has}
                        onChange={() => toggleSize(size)}
                      />
                      <span>{size}</span>
                    </label>
                  );
                })}
                <span className="add-product-custom">
                  <input
                    placeholder={t("inventory.add.customSize")}
                    value={customSize}
                    disabled={busy}
                    onChange={(event) => setCustomSize(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        addCustomSize();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="button button--quiet"
                    disabled={busy}
                    onClick={addCustomSize}
                  >
                    {t("cashier.add")}
                  </button>
                </span>
              </div>

              <ColourSizeGrid
                colours={orderedColours}
                onColoursChange={(next) =>
                  setColours(
                    next.filter(
                      (c) => !lockedColours.some((l) => l.toLowerCase() === c.toLowerCase()),
                    ),
                  )
                }
                lockedColours={lockedColours}
                sizes={sizes}
                quantities={quantities}
                onQuantityChange={(key, value) => setQuantities((c) => ({ ...c, [key]: value }))}
                existingCells={existingCells}
                disabled={busy}
              />

              <div className="add-product-grid2">
                <label className="field">
                  {t("inventory.add.price")}
                  <input
                    inputMode="decimal"
                    placeholder="0.00"
                    value={price}
                    disabled={busy}
                    onChange={(event) => setPrice(event.target.value)}
                  />
                </label>
                <label className="field">
                  {t("inventory.add.cost")}
                  <input
                    inputMode="decimal"
                    placeholder="0.00"
                    value={cost}
                    disabled={busy}
                    onChange={(event) => setCost(event.target.value)}
                  />
                </label>
              </div>
              <label className="field">
                {t("inventory.add.receiveInto")}
                <Select
                  ariaLabel={t("inventory.add.receiveInto")}
                  placeholder={t("inventory.chooseDestination")}
                  value={locationId}
                  onChange={setLocationId}
                  disabled={locations.length === 0 || busy}
                  options={locations.map((loc) => ({ value: loc.id, label: loc.displayName }))}
                />
              </label>
              <p className="muted" data-testid="add-variants-summary">
                {t("inventory.addVariants.summary", { items: planned.length, units: totalUnits })}
              </p>
            </>
          )}
          {progress ? (
            <p className="inline-state" role="status">
              {progress}
            </p>
          ) : null}
          {error ? (
            <div className="notice notice--error" role="alert">
              {error}
            </div>
          ) : null}
        </div>
        <div className="staff-modal__actions">
          <button className="button button--quiet" onClick={onClose} disabled={busy}>
            {t("pay.cancel")}
          </button>
          <button
            className="button"
            onClick={() => void submit()}
            disabled={busy || !detail || planned.length === 0}
            data-testid="add-variants-save"
          >
            {busy
              ? t("inventory.add.creating")
              : t("inventory.addVariants.save", { count: planned.length })}
          </button>
        </div>
      </div>
    </div>
  );
}
