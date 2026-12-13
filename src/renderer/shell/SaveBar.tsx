import { useState, type ReactNode } from "react";

import { useI18n } from "./i18n";

/**
 * The one way to save edits in the POS (same behaviour as Modar's save bar): nothing is shown until
 * something actually changed, then a bar offers Discard and Save.
 *
 * - On a page, render it as the LAST child of the desk, outside any `.staff-card` (a card clips its
 *   content, so the bar could not stay pinned to the bottom of the screen).
 * - `inline` is for a small form inside a card or list row: the same bar, in place, not pinned.
 * - In a dialog use `WhenChanged` around the Save button instead; Cancel is already there.
 */
export function SaveBar({
  dirty,
  busy = false,
  disabled = false,
  inline = false,
  hint,
  saveLabel,
  testId,
  onSave,
  onDiscard,
}: {
  dirty: boolean;
  busy?: boolean;
  /** The changes cannot be saved as they are (Discard still works). */
  disabled?: boolean;
  inline?: boolean;
  hint?: string;
  saveLabel?: string;
  /** Test id of the Save button. */
  testId?: string;
  onSave: () => void;
  onDiscard: () => void;
}) {
  const { t } = useI18n();
  if (!dirty) return null;
  return (
    <div className={`save-bar ${inline ? "save-bar--inline" : "save-bar--page"}`}>
      <div className="save-bar__box">
        <div className="save-bar__text" role="status">
          <span className="save-bar__dot" aria-hidden="true" />
          <div>
            <strong>{t("saveBar.title")}</strong>
            {inline ? null : <small>{hint ?? t("saveBar.hint")}</small>}
          </div>
        </div>
        <div className="save-bar__actions">
          <button
            type="button"
            className="button button--quiet"
            disabled={busy}
            onClick={onDiscard}
          >
            {t("settings.discard")}
          </button>
          <button
            type="button"
            className="button"
            disabled={busy || disabled}
            data-testid={testId}
            onClick={onSave}
          >
            {busy ? t("settings.saving") : (saveLabel ?? t("settings.saveChanges"))}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Shows its children (a dialog's Save button) only once `value` differs from what it was when the
 * dialog opened. An undefined `value` always shows them: creating something, or a plain action.
 * Change `resetKey` when the same dialog starts editing another record.
 */
export function WhenChanged({
  value,
  resetKey = "",
  children,
}: {
  value: unknown;
  resetKey?: string;
  children: ReactNode;
}) {
  const now = JSON.stringify(value);
  const [base, setBase] = useState({ resetKey, value: now });
  if (base.resetKey !== resetKey) {
    setBase({ resetKey, value: now });
    return null;
  }
  return value === undefined || now !== base.value ? <>{children}</> : null;
}
