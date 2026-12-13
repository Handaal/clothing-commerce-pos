import type { TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import { useState } from "react";

import type { PosUser } from "../../shared/pos-auth";
import { useI18n } from "../shell/i18n";
import { accountErrorKey, passwordProblem } from "./AppPasswordPanel";

// "My Admin app sign-in": the signed-in person changes their own Admin Mobile password, or makes a new
// recovery code (the old one stops working). Both need the current password, checked by the server.
// Same actions as Admin Mobile's Account screen, so a business run from the till never depends on the app.

export type MyAccountClient = Pick<TenantCommerceClient, "changePassword" | "createRecoveryCode">;

export function MyAccountPanel({
  client,
  operator,
}: {
  client: MyAccountClient;
  operator: PosUser | null;
}) {
  const { t } = useI18n();
  const username = operator?.username ?? null;

  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; key: string } | null>(null);

  const [codePassword, setCodePassword] = useState("");
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [written, setWritten] = useState(false);

  async function changePassword() {
    if (busy) return;
    if (current === "") {
      setMessage({ tone: "error", key: "appPassword.err.currentMissing" });
      return;
    }
    const problem = passwordProblem(next, again, username);
    if (problem) {
      setMessage({ tone: "error", key: problem });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await client.changePassword({ currentPassword: current, newPassword: next });
      setMessage({ tone: "ok", key: "myAccount.passwordSaved" });
    } catch (caught) {
      setMessage({ tone: "error", key: accountErrorKey(caught) });
    } finally {
      setCurrent("");
      setNext("");
      setAgain("");
      setBusy(false);
    }
  }

  async function newCode() {
    if (codeBusy) return;
    if (codePassword === "") {
      setCodeError("appPassword.err.currentMissing");
      return;
    }
    setCodeBusy(true);
    setCodeError(null);
    try {
      const result = await client.createRecoveryCode({ password: codePassword });
      setCode(result.recoveryCode);
      setWritten(false);
    } catch (caught) {
      setCodeError(accountErrorKey(caught));
    } finally {
      setCodePassword("");
      setCodeBusy(false);
    }
  }

  return (
    <>
      <section className="staff-card" data-testid="my-account-password">
        <div className="staff-card__head">
          <h2>{t("myAccount.title")}</h2>
        </div>
        <p>{t("myAccount.intro", { username: username ?? "—" })}</p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void changePassword();
          }}
        >
          <div className="settings-grid">
            <label className="field">
              {t("myAccount.current")}
              <input
                type="password"
                autoComplete="current-password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
              />
            </label>
            <label className="field">
              {t("appPassword.newPassword")}
              <input
                type="password"
                autoComplete="new-password"
                value={next}
                onChange={(e) => setNext(e.target.value)}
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
          <p className="muted">
            {t("appPassword.rule")} {t("myAccount.signsOut")}
          </p>
          {message ? (
            <p
              className={`notice ${message.tone === "ok" ? "notice--success" : "notice--error"}`}
              role={message.tone === "ok" ? "status" : "alert"}
              data-testid="my-account-message"
            >
              {t(message.key)}
            </p>
          ) : null}
          {current || next || again ? (
            <div className="button-row">
              <button type="submit" className="button" disabled={busy}>
                {t("myAccount.save")}
              </button>
            </div>
          ) : null}
        </form>
        <p className="muted">{t("myAccount.noPassword")}</p>
      </section>

      <section className="staff-card" data-testid="my-account-recovery">
        <div className="staff-card__head">
          <h2>{t("myAccount.recoveryTitle")}</h2>
        </div>
        <p>{t("myAccount.recoveryIntro")}</p>
        {code ? (
          <div className="my-account-code">
            <p className="setup-code" dir="ltr" data-testid="my-account-code">
              {code}
            </p>
            <p className="muted">{t("myAccount.recoveryShownOnce")}</p>
            <label className="pos-users-perm">
              <input
                type="checkbox"
                checked={written}
                onChange={(e) => setWritten(e.target.checked)}
              />
              {t("myAccount.recoveryWritten")}
            </label>
            <div className="button-row">
              <button
                type="button"
                className="button"
                disabled={!written}
                onClick={() => setCode(null)}
              >
                {t("myAccount.recoveryHide")}
              </button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void newCode();
            }}
          >
            <div className="settings-grid">
              <label className="field">
                {t("myAccount.current")}
                <input
                  type="password"
                  autoComplete="current-password"
                  value={codePassword}
                  onChange={(e) => setCodePassword(e.target.value)}
                />
              </label>
            </div>
            {codeError ? (
              <p className="notice notice--error" role="alert">
                {t(codeError)}
              </p>
            ) : null}
            <div className="button-row">
              <button type="submit" className="button" disabled={codeBusy}>
                {t("myAccount.recoveryMake")}
              </button>
            </div>
          </form>
        )}
      </section>
    </>
  );
}
