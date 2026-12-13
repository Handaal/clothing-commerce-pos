import { useMemo, useState } from "react";

import { useT } from "../shell/i18n";
import { exactVariantChoice, matchVariantChoices, type VariantChoice } from "./variant-choices";

/** Type a name, or scan a barcode, and press a result to add it. The box stays ready for the next. */
export function VariantSearch({
  choices,
  loading,
  onPick,
}: {
  choices: readonly VariantChoice[];
  loading: boolean;
  onPick: (choice: VariantChoice) => void;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [missed, setMissed] = useState<string | null>(null);
  const found = useMemo(
    () => (query.trim() === "" ? [] : matchVariantChoices(choices, query)),
    [choices, query],
  );
  const pick = (choice: VariantChoice) => {
    setQuery("");
    setMissed(null);
    onPick(choice);
  };
  const nothing = missed ?? (query.trim() !== "" && found.length === 0 ? query.trim() : null);
  return (
    <div className="variant-search">
      <label className="field">
        {t("delivery.addProduct")}
        <input
          value={query}
          disabled={loading}
          placeholder={loading ? t("suppliers.loadingProducts") : t("delivery.searchPlaceholder")}
          data-testid="variant-search"
          onChange={(event) => {
            setQuery(event.target.value);
            setMissed(null);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            const choice =
              exactVariantChoice(choices, query) ?? (found.length === 1 ? found[0] : undefined);
            if (choice) pick(choice);
            else if (nothing !== null) {
              // A scanner types the next code straight away: do not let it join this one.
              setMissed(nothing);
              setQuery("");
            }
          }}
        />
      </label>
      {nothing !== null ? (
        <p className="muted" role="status">
          {t("inventory.noMatch", { query: nothing })}
        </p>
      ) : null}
      {found.length > 0 ? (
        <ul className="variant-search__results">
          {found.map((choice) => (
            <li key={choice.variantId}>
              <button type="button" onClick={() => pick(choice)}>
                <span>
                  <strong>{choice.productName}</strong>
                  <small className="muted">
                    {choice.optionSummary ? `${choice.optionSummary} · ` : ""}
                    {choice.sku}
                  </small>
                </span>
                <small className="muted">
                  {choice.onHand === null
                    ? t("delivery.neverStocked")
                    : t("delivery.inStock", { count: choice.onHand })}
                </small>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
