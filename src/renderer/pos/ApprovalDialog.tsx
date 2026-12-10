import {
  ApiHttpError,
  ApiNetworkError,
  type PosApprovalKind,
  type PosApprovalResponse,
  type TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { useState, type FormEvent } from "react";

import { useI18n } from "../shell/i18n";
import { useModalA11y } from "../shell/useModalA11y";

/**
 * Manager approval at the till (SDK 0.71, like the Modar cafe POS). Shown when a cashier gives an instant
 * discount over the business's limit, or makes a return when the business asks for approval. A manager types
 * their POS username and override password; the API checks it and gives a one-use approval for this sale or
 * return. The password is sent once over the connection and never kept on the till.
 */
export function ApprovalDialog({
  client,
  registerId,
  kind,
  detail,
  onApproved,
  onCancel,
}: {
  client: TenantCommerceClient;
  registerId: string;
  kind: PosApprovalKind;
  /** What is being approved, e.g. "20% off 1,250.00". */
  detail: string;
  onApproved: (approval: PosApprovalResponse) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useModalA11y<HTMLFormElement>(() => (busy ? undefined : onCancel()));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!username.trim() || !password) return;
    setBusy(true);
    setError(null);
    try {
      const approval = await client.requestPosApproval({
        registerId,
        kind,
        username: username.trim(),
        password,
      });
      setPassword("");
      onApproved(approval);
    } catch (caught) {
      setPassword("");
      setError(
        caught instanceof ApiNetworkError
          ? t("mgrApproval.offline")
          : caught instanceof ApiHttpError && caught.status === 429
            ? t("mgrApproval.locked")
            : caught instanceof ApiHttpError && caught.status === 403
              ? t("mgrApproval.refused")
              : t("mgrApproval.failed"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t("mgrApproval.title")}
    >
      <form
        className="modal-card cash-drawer-close"
        ref={dialogRef}
        onSubmit={(event) => void submit(event)}
      >
        <div className="variant-dialog__head">
          <h3>{t("mgrApproval.title")}</h3>
        </div>
        <p className="muted">
          {kind === "discount" ? t("mgrApproval.discountBody") : t("mgrApproval.refundBody")}
        </p>
        <p>
          <strong>{detail}</strong>
        </p>
        <label className="field">
          <span>{t("mgrApproval.username")}</span>
          <input
            autoFocus
            autoComplete="off"
            value={username}
            disabled={busy}
            onChange={(event) => setUsername(event.target.value)}
          />
        </label>
        <label className="field">
          <span>{t("mgrApproval.password")}</span>
          <input
            type="password"
            autoComplete="off"
            value={password}
            disabled={busy}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        {error ? (
          <p className="notice notice--error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="cash-drawer-close__actions">
          <button type="button" className="button button--quiet" disabled={busy} onClick={onCancel}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="button" disabled={busy || !username.trim() || !password}>
            {busy ? t("mgrApproval.checking") : t("mgrApproval.approve")}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Whether a cashier's instant discount needs a manager (owners and managers never do). */
export function discountNeedsApproval(input: {
  readonly isAdmin: boolean;
  readonly limitPercent: number;
  readonly discount:
    | { readonly kind: "percentage"; readonly percentBp: number }
    | { readonly kind: "fixed_amount"; readonly amountMinor: number };
  /** What is left to pay before the instant discount. */
  readonly basisMinor: number;
}): boolean {
  if (input.isAdmin || input.limitPercent >= 100) return false;
  const shareBp =
    input.discount.kind === "percentage"
      ? input.discount.percentBp
      : input.basisMinor <= 0
        ? 10_000
        : Math.ceil((input.discount.amountMinor * 10_000) / input.basisMinor);
  return shareBp > input.limitPercent * 100;
}
