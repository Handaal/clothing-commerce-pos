import { useI18n } from "../shell/i18n";
import { conflictNames, type Conflict } from "./conflicts";

// Warning shown when an offer or sale would overlap one that is already running (parity with Admin
// Mobile's merchandising ConflictNotice). Editing the form clears it; "Save anyway" continues.
export function ConflictNotice({
  kind,
  conflicts,
  onProceed,
  disabled,
  testId,
}: {
  kind: "offer" | "sale";
  conflicts: Conflict[];
  onProceed: () => void;
  disabled?: boolean;
  testId?: string;
}) {
  const { t } = useI18n();
  if (conflicts.length === 0) return null;
  const names = conflictNames(conflicts, t("website.conflict.and"), (count) =>
    t("website.conflict.more", { count }),
  );
  const certain = conflicts.some((conflict) => conflict.certain);
  return (
    <div
      className="notice notice--warning website-conflict settings-grid__wide"
      role="alert"
      data-testid={testId}
    >
      <strong>
        {kind === "offer" ? t("website.conflict.offerTitle") : t("website.conflict.saleTitle")}
      </strong>
      <span>
        {kind === "offer"
          ? t("website.conflict.offerBody", { names })
          : certain
            ? t("website.conflict.saleBody", { names })
            : t("website.conflict.saleMaybeBody", { names })}
      </span>
      <button
        type="button"
        className="button button--quiet"
        disabled={disabled}
        data-testid={testId ? `${testId}-proceed` : undefined}
        onClick={onProceed}
      >
        {t("website.conflict.saveAnyway")}
      </button>
    </div>
  );
}
