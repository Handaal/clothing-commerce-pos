import {
  ApiHttpError,
  ApiNetworkError,
  type PosApprovalKind,
  type PosApprovalResponse,
  type PosApprover,
  type TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { useI18n } from "../shell/i18n";
import { useModalA11y } from "../shell/useModalA11y";

/**
 * Manager approval at the till (SDK 0.71, like the Modar cafe POS). Shown when a cashier gives a discount
 * over the business's limit, or makes a return that needs approval. Since SDK 0.79 the manager picks their
 * name and enters the PIN they already use on this till (or their approval password); the API checks it and
 * gives a one-use approval for this sale or return. Nothing typed here is kept on the till.
 */
export function ApprovalDialog({
  client,
  registerId,
  kind,
  detail,
  amountMinor,
  onApproved,
  onCancel,
}: {
  client: TenantCommerceClient;
  registerId: string;
  kind: PosApprovalKind;
  /** What is being approved, e.g. "20% off 1,250.00". */
  detail: string;
  /** The discount being approved; the sale is refused if its discount ends up bigger. */
  amountMinor?: number;
  onApproved: (approval: PosApprovalResponse) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [approvers, setApprovers] = useState<readonly PosApprover[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [usePassword, setUsePassword] = useState(false);
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const secretRef = useRef<HTMLInputElement>(null);
  const dialogRef = useModalA11y<HTMLFormElement>(() => (busy ? undefined : onCancel()));

  useEffect(() => {
    let active = true;
    client
      .listPosApprovers({ registerId })
      .then((response) => {
        if (!active) return;
        const able = response.items.filter(
          (item) => item.kinds.includes(kind) && (item.hasPin || item.hasPassword),
        );
        setApprovers(able);
        if (able.length === 1) setChosen(able[0].username);
      })
      .catch((caught) => {
        if (active)
          setError(
            t(caught instanceof ApiNetworkError ? "mgrApproval.offline" : "mgrApproval.failed"),
          );
      });
    return () => {
      active = false;
    };
  }, [client, registerId, kind, attempt, t]);

  const person = approvers?.find((item) => item.username === chosen) ?? null;
  const withPassword = person !== null && (usePassword ? person.hasPassword : !person.hasPin);
  useEffect(() => {
    if (chosen) secretRef.current?.focus();
  }, [chosen, withPassword]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!person || !secret) return;
    setBusy(true);
    setError(null);
    try {
      const approval = await client.requestPosApproval({
        registerId,
        kind,
        username: person.username,
        ...(withPassword ? { password: secret } : { pin: secret }),
        ...(amountMinor === undefined ? {} : { amountMinor }),
      });
      onApproved(approval);
    } catch (caught) {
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
      setSecret("");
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
        {approvers === null && !error ? (
          <p className="inline-state">{t("mgrApproval.loading")}</p>
        ) : null}
        {approvers?.length === 0 ? (
          <p className="notice notice--warning" role="alert">
            {t("mgrApproval.nobody")}
          </p>
        ) : null}
        {approvers && approvers.length > 0 ? (
          <>
            <p className="eyebrow">{t("mgrApproval.who")}</p>
            <div className="approver-list" role="radiogroup" aria-label={t("mgrApproval.who")}>
              {approvers.map((item) => (
                <button
                  key={item.username}
                  type="button"
                  role="radio"
                  aria-checked={item.username === chosen}
                  className={`category-chip${item.username === chosen ? " category-chip--active" : ""}`}
                  disabled={busy}
                  onClick={() => {
                    setChosen(item.username);
                    setUsePassword(false);
                    setSecret("");
                    setError(null);
                  }}
                >
                  {item.displayName}
                </button>
              ))}
            </div>
          </>
        ) : null}
        {person ? (
          <label className="field">
            <span>{t(withPassword ? "mgrApproval.password" : "mgrApproval.pin")}</span>
            <input
              ref={secretRef}
              type="password"
              inputMode={withPassword ? "text" : "numeric"}
              autoComplete="off"
              value={secret}
              disabled={busy}
              onChange={(event) =>
                setSecret(
                  withPassword ? event.target.value : event.target.value.replace(/\D/gu, ""),
                )
              }
            />
          </label>
        ) : null}
        {person && person.hasPin && person.hasPassword ? (
          <button
            type="button"
            className="button button--quiet"
            disabled={busy}
            onClick={() => {
              setUsePassword((value) => !value);
              setSecret("");
              setError(null);
            }}
          >
            {t(withPassword ? "mgrApproval.usePin" : "mgrApproval.usePassword")}
          </button>
        ) : null}
        {error ? (
          <p className="notice notice--error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="cash-drawer-close__actions">
          <button type="button" className="button button--quiet" disabled={busy} onClick={onCancel}>
            {t("common.cancel")}
          </button>
          {approvers === null && error ? (
            <button
              type="button"
              className="button"
              onClick={() => {
                setError(null);
                setAttempt((value) => value + 1);
              }}
            >
              {t("common.retry")}
            </button>
          ) : (
            <button
              type="submit"
              className="button"
              disabled={busy || !person || (withPassword ? !secret : secret.length < 4)}
            >
              {busy ? t("mgrApproval.checking") : t("mgrApproval.approve")}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

/**
 * Whether the discount on this cart needs someone's approval, by the same rule the server applies: the
 * instant discount against what was left to pay, and it together with a voucher or offer against the full
 * price, so two discounts cannot be stacked past the limit. The limit is the signed-in person's own: the
 * server sends 100 (no limit) to an owner, and the shop's limit to managers and cashiers.
 */
export function discountNeedsApproval(input: {
  readonly limitPercent: number;
  /** The full price of the cart, before any discount. */
  readonly grossMinor: number;
  /** What a voucher or automatic offer takes off. */
  readonly promotionMinor: number;
  readonly manualMinor: number;
}): boolean {
  if (input.limitPercent >= 100 || input.manualMinor <= 0) return false;
  const share = (part: number, whole: number) =>
    whole <= 0 ? 10_000 : Math.ceil((part * 10_000) / whole);
  const shareBp = Math.max(
    share(input.manualMinor, input.grossMinor - input.promotionMinor),
    share(input.manualMinor + input.promotionMinor, input.grossMinor),
  );
  return shareBp > input.limitPercent * 100;
}
