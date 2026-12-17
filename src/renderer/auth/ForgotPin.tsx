import { ApiHttpError, type CommerceClient } from "@shifted/clothing-commerce-sdk";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";

import { isPosPinFormat, type PosRosterEntry } from "../../shared/pos-auth";
import { useI18n } from "../shell/i18n";

// ADR-049: "Forgot your PIN?" on the till's sign-in screen. Three ways back in, all checked by the server:
//   • a manager at the till types their own username + PIN and sets the new PIN (cashiers and managers);
//   • the person's recovery code sets it (anyone who has one, usually the owner); a new code comes back;
//   • the owner who lost the recovery code too reads a request code to Shifted and types the signed rescue key.
// Nobody is signed in by any of them: afterwards the person signs in with the new PIN as usual.

export type PinRecoveryClient = Pick<
  CommerceClient,
  "recoverPin" | "resetPinAtSignIn" | "ownerRescueCode" | "ownerRescue"
>;

type Step = "choose" | "manager" | "code" | "rescue" | "newCode";

const ERRORS: Record<string, string> = {
  INVALID_CREDENTIALS: "forgotPin.err.manager",
  MANAGER_REQUIRED: "forgotPin.err.notManager",
  OWNER_REQUIRED: "forgotPin.err.owner",
  POS_LOGIN_NOT_FOUND: "forgotPin.err.noPerson",
  ACCOUNT_LOCKED: "login.throttled",
  INVALID_RECOVERY_CODE: "forgotPin.err.code",
  RESCUE_KEY_INVALID: "forgotPin.err.rescueKey",
};

function errorKey(error: unknown): string {
  if (!(error instanceof ApiHttpError)) return "forgotPin.err.offline";
  if (error.code && ERRORS[error.code]) return ERRORS[error.code];
  if (error.status === 400) return "login.pinTooShort";
  return "login.serverError";
}

interface ForgotPinProps {
  readonly client: PinRecoveryClient;
  /** Who forgot it; empty on a fresh till, where it is typed here. */
  readonly username: string;
  /** From the roster: true for an owner, false for others, null when unknown (typed name). */
  readonly isOwner: boolean | null;
  /** Managers on this till's roster, offered as the person helping. */
  readonly managers: readonly PosRosterEntry[];
  readonly onDone: (username: string) => void;
  readonly onCancel: () => void;
}

export function ForgotPin({
  client,
  username: initialUsername,
  isOwner,
  managers,
  onDone,
  onCancel,
}: ForgotPinProps) {
  const { t } = useI18n();
  const [step, setStep] = useState<Step>("choose");
  const [username, setUsername] = useState(initialUsername);
  const [managerUsername, setManagerUsername] = useState(managers[0]?.username ?? "");
  const [managerPin, setManagerPin] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [rescueKey, setRescueKey] = useState("");
  const [requestCode, setRequestCode] = useState<string | null>(null);
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [issuedCode, setIssuedCode] = useState("");
  const [written, setWritten] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const person = username.trim().toLowerCase();

  // The owner rescue starts by asking the server for this person's request code.
  useEffect(() => {
    if (step !== "rescue" || requestCode !== null || person === "") return;
    let live = true;
    client
      .ownerRescueCode({ username: person })
      .then((answer) => live && setRequestCode(answer.requestCode))
      .catch((error: unknown) => live && setFailure(errorKey(error)));
    return () => {
      live = false;
    };
  }, [step, requestCode, person, client]);

  const open = (next: Step) => {
    setFailure(null);
    setNewPin("");
    setConfirmPin("");
    setStep(next);
  };

  async function submit(event: FormEvent, send: () => Promise<{ recoveryCode?: string }>) {
    event.preventDefault();
    if (busy) return;
    if (!isPosPinFormat(newPin)) return setFailure("login.pinTooShort");
    if (newPin !== confirmPin) return setFailure("forgotPin.err.mismatch");
    setBusy(true);
    setFailure(null);
    try {
      const answer = await send();
      if (answer.recoveryCode) {
        setIssuedCode(answer.recoveryCode);
        setWritten(false);
        setStep("newCode");
      } else {
        onDone(person);
      }
    } catch (error) {
      setFailure(errorKey(error));
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <button
      type="button"
      className="pin-login__back"
      onClick={step === "choose" ? onCancel : () => open("choose")}
    >
      ‹ {t("login.back")}
    </button>
  );
  const alert = failure ? (
    <div className="notice notice--error" role="alert">
      {t(failure)}
    </div>
  ) : null;
  const pinFields = (
    <>
      <PinField label={t("forgotPin.newPin")} value={newPin} onChange={setNewPin} />
      <PinField label={t("login.confirmPin")} value={confirmPin} onChange={setConfirmPin} />
      <p className="pin-login__hint">{t("login.pinRule")}</p>
    </>
  );
  // A fresh till has no names yet: the person types theirs once, before choosing a way back in.
  const usernameField =
    initialUsername === "" ? (
      <Field label={t("login.username")}>
        <input
          className="pin-login__input"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={username}
          onChange={(event) => setUsername(event.target.value)}
        />
      </Field>
    ) : null;

  if (step === "newCode")
    return (
      <div className="pin-login" data-testid="forgot-pin">
        <h2 className="pin-login__title">{t("forgotPin.newCodeTitle")}</h2>
        <p className="pin-login__hint">{t("forgotPin.newCodeBody")}</p>
        <p className="setup-code forgot-pin__code" dir="ltr" data-testid="forgot-pin-recovery-code">
          {issuedCode}
        </p>
        <label className="forgot-pin__check">
          <input
            type="checkbox"
            checked={written}
            onChange={(event) => setWritten(event.target.checked)}
          />
          <span>{t("setup.recoverySaved")}</span>
        </label>
        <button
          type="button"
          className="button button--complete"
          disabled={!written}
          onClick={() => onDone(person)}
        >
          {t("forgotPin.signInNow")}
        </button>
      </div>
    );

  if (step === "manager")
    return (
      <form
        className="pin-login"
        data-testid="forgot-pin"
        onSubmit={(event) =>
          void submit(event, () =>
            client
              .resetPinAtSignIn({
                managerUsername: managerUsername.trim().toLowerCase(),
                managerPin,
                username: person,
                newPin,
              })
              .then(() => ({})),
          )
        }
      >
        {back}
        <h2 className="pin-login__title">{t("forgotPin.managerTitle")}</h2>
        <p className="pin-login__hint">{t("forgotPin.managerHint", { username: person })}</p>
        <Field label={t("forgotPin.manager")}>
          {managers.length > 0 ? (
            <select
              className="pin-login__input"
              value={managerUsername}
              onChange={(event) => setManagerUsername(event.target.value)}
            >
              {managers.map((entry) => (
                <option key={entry.id} value={entry.username}>
                  {entry.name}
                </option>
              ))}
            </select>
          ) : (
            <input
              className="pin-login__input"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={managerUsername}
              onChange={(event) => setManagerUsername(event.target.value)}
            />
          )}
        </Field>
        <PinField label={t("forgotPin.managerPin")} value={managerPin} onChange={setManagerPin} />
        {pinFields}
        {alert}
        <button
          type="submit"
          className="button button--complete"
          disabled={busy || managerUsername.trim() === "" || managerPin === ""}
        >
          {busy ? t("forgotPin.saving") : t("forgotPin.setPin")}
        </button>
      </form>
    );

  if (step === "code")
    return (
      <form
        className="pin-login"
        data-testid="forgot-pin"
        onSubmit={(event) =>
          void submit(event, () => client.recoverPin({ username: person, recoveryCode, newPin }))
        }
      >
        {back}
        <h2 className="pin-login__title">{t("forgotPin.codeTitle")}</h2>
        <p className="pin-login__hint">{t("forgotPin.codeHint", { username: person })}</p>
        <Field label={t("forgotPin.recoveryCode")}>
          <input
            className="pin-login__input"
            dir="ltr"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="XXXX-XXXX-XXXX-XXXX-XXXX"
            value={recoveryCode}
            onChange={(event) => setRecoveryCode(event.target.value)}
          />
        </Field>
        {pinFields}
        {alert}
        <button
          type="submit"
          className="button button--complete"
          disabled={busy || recoveryCode.trim() === ""}
        >
          {busy ? t("forgotPin.saving") : t("forgotPin.setPin")}
        </button>
      </form>
    );

  if (step === "rescue")
    return (
      <form
        className="pin-login"
        data-testid="forgot-pin"
        onSubmit={(event) =>
          void submit(event, () =>
            client.ownerRescue({ username: person, rescueKey: rescueKey.trim(), newPin }),
          )
        }
      >
        {back}
        <h2 className="pin-login__title">{t("forgotPin.rescueTitle")}</h2>
        <p className="pin-login__hint">{t("forgotPin.rescueHint", { username: person })}</p>
        <p className="setup-code forgot-pin__code" dir="ltr" data-testid="forgot-pin-request-code">
          {requestCode ?? "…"}
        </p>
        <Field label={t("forgotPin.rescueKey")}>
          <textarea
            className="pin-login__input forgot-pin__key"
            dir="ltr"
            rows={3}
            spellCheck={false}
            value={rescueKey}
            onChange={(event) => setRescueKey(event.target.value)}
          />
        </Field>
        {pinFields}
        {alert}
        <button
          type="submit"
          className="button button--complete"
          disabled={busy || requestCode === null || rescueKey.trim() === ""}
        >
          {busy ? t("forgotPin.saving") : t("forgotPin.setPin")}
        </button>
      </form>
    );

  return (
    <div className="pin-login" data-testid="forgot-pin">
      {back}
      <h2 className="pin-login__title">{t("forgotPin.title")}</h2>
      <p className="pin-login__hint">
        {initialUsername ? t("forgotPin.hintFor", { username: person }) : t("forgotPin.hint")}
      </p>
      {usernameField}
      <button
        type="button"
        className="forgot-pin__option"
        disabled={person === ""}
        onClick={() => open("manager")}
      >
        <strong>{t("forgotPin.optManager")}</strong>
        <span>{t("forgotPin.optManagerHint")}</span>
      </button>
      <button
        type="button"
        className="forgot-pin__option"
        disabled={person === ""}
        onClick={() => open("code")}
      >
        <strong>{t("forgotPin.optCode")}</strong>
        <span>{t("forgotPin.optCodeHint")}</span>
      </button>
      {isOwner === false ? null : (
        <button
          type="button"
          className="forgot-pin__option"
          disabled={person === ""}
          onClick={() => {
            setRequestCode(null);
            open("rescue");
          }}
        >
          <strong>{t("forgotPin.optRescue")}</strong>
          <span>{t("forgotPin.optRescueHint")}</span>
        </button>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="forgot-pin__field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function PinField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label}>
      <input
        className="pin-login__input"
        type="password"
        inputMode="numeric"
        autoComplete="off"
        dir="ltr"
        value={value}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, ""))}
      />
    </Field>
  );
}
