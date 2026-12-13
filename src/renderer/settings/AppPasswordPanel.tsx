import {
  AccountPasswordSchema,
  ApiHttpError,
  type PosLoginSummary,
  type TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { useState } from "react";

import { useI18n } from "../shell/i18n";

// Admin Mobile sign-in for a team member, from the till (same rules as Admin Mobile's Team screen): give
// someone a password (they never had one, or forgot theirs) or take their app access away. The server
// requires staff.manage, refuses a manager touching an owner (OWNER_REQUIRED) and refuses replacing your
// own existing password here (CURRENT_PASSWORD_REQUIRED: use "My Admin app sign-in" instead).

export type AppPasswordClient = Pick<TenantCommerceClient, "setStaffPassword">;

/** Message key for a failed account-password write. */
export function accountErrorKey(caught: unknown): string {
  const code = caught instanceof ApiHttpError ? caught.code : undefined;
  switch (code) {
    case "WEAK_PASSWORD":
      return "appPassword.err.containsUsername";
    case "PASSWORD_INCORRECT":
      return "appPassword.err.currentWrong";
    case "ACCOUNT_LOCKED":
      return "appPassword.err.locked";
    case "CURRENT_PASSWORD_REQUIRED":
      return "appPassword.err.ownPassword";
    case "OWNER_REQUIRED":
      return "appPassword.err.ownerOnly";
    case "ACCOUNT_ESCALATION_DENIED":
      return "appPassword.err.denied";
    case "ACCOUNT_NOT_FOUND":
      return "appPassword.err.notFound";
    default:
      return "appPassword.err.failed";
  }
}

/** Client-side checks shared by every password form: length, not containing the username, typed twice. */
export function passwordProblem(
  password: string,
  again: string,
  username: string | null,
): string | null {
  if (!AccountPasswordSchema.safeParse(password).success) return "appPassword.err.short";
  if (username && password.toLowerCase().includes(username.trim().toLowerCase()))
    return "appPassword.err.containsUsername";
  if (password !== again) return "appPassword.err.match";
  return null;
}

export function AppPasswordPanel({
  client,
  user,
  onDone,
  onCancel,
}: {
  client: AppPasswordClient;
  user: PosLoginSummary;
  /** Saved: the message to show and a refresh of the list. */
  onDone: (messageKey: string) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const name = user.displayName ?? user.username;

  async function write(next: string | null) {
    if (busy) return;
    if (next !== null) {
      const problem = passwordProblem(next, again, user.username);
      if (problem) {
        setError(t(problem));
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      await client.setStaffPassword({ membershipId: user.membershipId, password: next });
      setPassword("");
      setAgain("");
      onDone(
        next === null
          ? "appPassword.removed"
          : user.hasAppPassword
            ? "appPassword.reset"
            : "appPassword.given",
      );
    } catch (caught) {
      setError(t(accountErrorKey(caught)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="pos-users-form"
      data-testid="app-password-panel"
      onSubmit={(event) => {
        event.preventDefault();
        void write(password);
      }}
    >
      <h3>{t("appPassword.title", { name })}</h3>
      <p className="muted">
        {user.hasAppPassword
          ? t("appPassword.hasOne", { name, username: user.username })
          : t("appPassword.hasNone", { name, username: user.username })}
      </p>
      <div className="suppliers-field-row">
        <label className="field">
          {user.hasAppPassword ? t("appPassword.newPassword") : t("appPassword.password")}
          <input
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <label className="field">
          {t("appPassword.again")}
          <input
            type="password"
            autoComplete="new-password"
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
        </label>
      </div>
      <p className="muted">{t("appPassword.rule")}</p>
      {error ? (
        <div className="notice notice--error" role="alert">
          {error}
        </div>
      ) : null}
      <div className="button-row">
        {password || again ? (
          <button type="submit" className="button button--complete" disabled={busy}>
            {user.hasAppPassword ? t("appPassword.saveReset") : t("appPassword.saveGive")}
          </button>
        ) : null}
        {user.hasAppPassword ? (
          confirmRemove ? (
            <button
              type="button"
              className="button button--danger"
              disabled={busy}
              onClick={() => void write(null)}
            >
              {t("appPassword.removeConfirm", { name })}
            </button>
          ) : (
            <button
              type="button"
              className="button button--quiet"
              disabled={busy}
              onClick={() => setConfirmRemove(true)}
            >
              {t("appPassword.remove")}
            </button>
          )
        ) : null}
        <button type="button" className="button button--quiet" disabled={busy} onClick={onCancel}>
          {t("common.cancel")}
        </button>
      </div>
    </form>
  );
}
