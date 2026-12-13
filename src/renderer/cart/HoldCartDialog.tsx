import { useState, type FormEvent } from "react";

import { useI18n } from "../shell/i18n";
import { useModalA11y } from "../shell/useModalA11y";

/** Names a cart being put aside, so the cashier can tell several apart. Enter holds it at once. */
export function HoldCartDialog({
  onHold,
  onCancel,
}: {
  onHold: (name: string) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const dialogRef = useModalA11y<HTMLFormElement>(onCancel);
  function submit(event: FormEvent) {
    event.preventDefault();
    onHold(name);
  }
  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t("cashier.holdTitle")}
    >
      <form className="modal-card cash-drawer-close" ref={dialogRef} onSubmit={submit}>
        <div className="variant-dialog__head">
          <h3>{t("cashier.holdTitle")}</h3>
        </div>
        <label className="field">
          <span>{t("cashier.holdName")}</span>
          <input
            autoFocus
            maxLength={80}
            placeholder={t("cashier.holdNamePlaceholder")}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <div className="cash-drawer-close__actions">
          <button type="button" className="button button--quiet" onClick={onCancel}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="button">
            {t("cashier.holdCart")}
          </button>
        </div>
      </form>
    </div>
  );
}
