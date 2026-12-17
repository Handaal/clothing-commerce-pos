import { useState } from "react";

import { useT } from "../shell/i18n";
import { addName, cellKey, parseQuantity } from "./colour-size-grid";

/**
 * Colours as chips, then one quantity box per colour × size (owner request 2026-12-17). With no colours the
 * grid is one row; with no sizes it is one column. Cells the product already has show as "added".
 */
export function ColourSizeGrid({
  colours,
  onColoursChange,
  lockedColours = [],
  sizes,
  quantities,
  onQuantityChange,
  existingCells,
  disabled = false,
}: {
  colours: readonly string[];
  onColoursChange: (next: string[]) => void;
  /** Colours the product already has: listed, never removed from here. */
  lockedColours?: readonly string[];
  sizes: readonly string[];
  quantities: Readonly<Record<string, string>>;
  onQuantityChange: (key: string, value: string) => void;
  existingCells?: ReadonlySet<string>;
  disabled?: boolean;
}) {
  const t = useT();
  const [typed, setTyped] = useState("");
  const add = () => {
    onColoursChange(addName(colours, typed));
    setTyped("");
  };
  const rows: (string | null)[] = colours.length > 0 ? [...colours] : [null];
  const columns: (string | null)[] = sizes.length > 0 ? [...sizes] : [null];
  const total = rows.reduce(
    (sum, colour) =>
      sum +
      columns.reduce((inner, size) => {
        const key = cellKey(colour, size);
        return existingCells?.has(key) ? inner : inner + parseQuantity(quantities[key]);
      }, 0),
    0,
  );
  return (
    <div className="colour-grid" data-testid="colour-size-grid">
      <p className="field__label">{t("inventory.grid.colours")}</p>
      <div className="colour-grid__chips">
        {colours.map((colour) => {
          const locked = lockedColours.some((c) => c.toLowerCase() === colour.toLowerCase());
          return (
            <span className="colour-grid__chip" key={colour}>
              {colour}
              {locked ? null : (
                <button
                  type="button"
                  className="colour-grid__remove"
                  aria-label={t("inventory.grid.removeColour", { colour })}
                  disabled={disabled}
                  onClick={() => onColoursChange(colours.filter((c) => c !== colour))}
                >
                  ×
                </button>
              )}
            </span>
          );
        })}
        <span className="add-product-custom colour-grid__add">
          <input
            value={typed}
            maxLength={60}
            disabled={disabled}
            placeholder={t("inventory.grid.colourPlaceholder")}
            aria-label={t("inventory.grid.addColour")}
            onChange={(event) => setTyped(event.target.value)}
            // A colour typed but not added yet still counts (the cashier moves straight to the boxes).
            onBlur={() => typed.trim() && add()}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                add();
              }
            }}
          />
          <button
            type="button"
            className="button button--quiet"
            disabled={disabled || typed.trim() === ""}
            onClick={add}
          >
            {t("inventory.grid.addColour")}
          </button>
        </span>
      </div>
      <p className="muted colour-grid__hint">
        {colours.length > 0 ? t("inventory.grid.hint") : t("inventory.grid.noColoursHint")}
      </p>
      <div className="staff-table-wrap">
        <table className="colour-grid__table">
          <thead>
            <tr>
              <th>{colours.length > 0 ? t("inventory.grid.colour") : ""}</th>
              {columns.map((size) => (
                <th key={size ?? "-"}>{size ?? t("inventory.grid.quantity")}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((colour) => (
              <tr key={colour ?? "-"}>
                <th scope="row">
                  {colour ?? (sizes.length > 0 ? t("inventory.grid.quantity") : "")}
                </th>
                {columns.map((size) => {
                  const key = cellKey(colour, size);
                  const label = [colour, size].filter(Boolean).join(" / ");
                  return (
                    <td key={key}>
                      {existingCells?.has(key) ? (
                        <span className="colour-grid__exists">{t("inventory.grid.exists")}</span>
                      ) : (
                        <input
                          inputMode="numeric"
                          placeholder="0"
                          disabled={disabled}
                          aria-label={t("inventory.grid.qtyFor", {
                            item: label || t("inventory.grid.quantity"),
                          })}
                          value={quantities[key] ?? ""}
                          onFocus={(event) => event.target.select()}
                          onChange={(event) => onQuantityChange(key, event.target.value)}
                        />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted" data-testid="grid-total">
        {t("inventory.add.totalUnits", { count: total })}
      </p>
    </div>
  );
}
