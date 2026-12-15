import {
  AccountPasswordSchema,
  AccountUsernameSchema,
  ApiHttpError,
  type CommerceClient,
  type CreateBusinessInput,
} from "@shifted/clothing-commerce-sdk";
import { useEffect, useRef, useState } from "react";

import { isPosPinFormat } from "../../shared/pos-auth";
import type { PosSessionLoginResult } from "../../shared/pos-session";
import { MachineCode } from "../licence/ActivationPanel";
import type { LicenceClient } from "../licence/local-licence";
import { useLicence } from "../licence/useLicence";
import { useI18n } from "../shell/i18n";
import { SetupCard, SetupCheck, SetupError, SetupField, SetupFrame } from "./parts";

const EMPTY = {
  activationKey: "",
  businessName: "",
  contactPhone: "",
  legalName: "",
  taxIdentifier: "",
  contactEmail: "",
  ownerName: "",
  username: "",
  password: "",
  passwordAgain: "",
  pin: "",
  pinAgain: "",
};
type Field = keyof typeof EMPTY;

const FAILURES: Record<string, string> = {
  INVALID_ACTIVATION_KEY: "setup.err.code",
  BUSINESS_SETUP_COMPLETED: "setup.err.taken",
  INVALID_BUSINESS_SETUP: "setup.err.invalid",
};

/**
 * The first stage, before anyone has an account: the activation key (SDK 0.72) and business details, then the owner's
 * sign-in, then the recovery code. The owner is signed in to this till as part of it.
 */
export function NewBusiness({
  client,
  onSignIn,
  onReady,
  onExists,
  licence = null,
}: {
  client: CommerceClient;
  /** This computer's licence (ADR-048): its saved key is sent with the business, so it is not asked again. */
  licence?: LicenceClient | null;
  /** Signs in to the till session without leaving this screen. */
  onSignIn: (username: string, pin: string) => Promise<PosSessionLoginResult>;
  /** The owner has seen the recovery code; the shop stages follow. */
  onReady: () => void;
  /** Another device created the business first. */
  onExists: () => void;
}) {
  const { t, lang } = useI18n();
  const [page, setPage] = useState<"details" | "account">("details");
  const [draft, setDraft] = useState(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ key: string; correctable: boolean } | null>(null);
  const [result, setResult] = useState<{ code: string | null } | null>(null);
  const [written, setWritten] = useState(false);
  // The machine code to send to Shifted for the activation key.
  const { status: licenceStatus } = useLicence(licence ?? client);
  const [keyOnFile, setKeyOnFile] = useState(false);
  useEffect(() => {
    if (!licence) return;
    let active = true;
    void licence
      .savedKey()
      .then((key) => {
        if (!active || !key) return;
        setDraft((current) => ({ ...current, activationKey: key }));
        setKeyOnFile(true);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [licence]);
  const [copied, setCopied] = useState(false);
  // An uncertain answer repeats exactly this request, so the business is created once.
  const request = useRef<CreateBusinessInput | null>(null);

  const field = (name: Field, label: string, required = false) => ({
    label: t(label),
    value: draft[name],
    required,
    error: errors[name] ? t(errors[name]) : null,
    onValue: (value: string) => {
      setDraft((current) => ({ ...current, [name]: value }));
      setErrors((current) => ({ ...current, [name]: undefined }));
    },
  });
  const username = draft.username.trim().toLowerCase();

  const next = () => {
    const email = draft.contactEmail.trim();
    const found: typeof errors = {
      ...(draft.activationKey.trim() ? {} : { activationKey: "setup.required" }),
      ...(draft.businessName.trim() ? {} : { businessName: "setup.required" }),
      ...(!email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        ? {}
        : { contactEmail: "setup.err.email" }),
    };
    setErrors(found);
    if (Object.keys(found).length === 0) setPage("account");
  };

  const create = () => {
    const goodPassword =
      AccountPasswordSchema.safeParse(draft.password).success &&
      !(username && draft.password.toLowerCase().includes(username));
    const found: typeof errors = {
      ...(draft.ownerName.trim() ? {} : { ownerName: "setup.required" }),
      ...(AccountUsernameSchema.safeParse(username).success
        ? {}
        : { username: "setup.err.username" }),
      ...(isPosPinFormat(draft.pin) ? {} : { pin: "setup.err.pin" }),
      ...(draft.pin === draft.pinAgain ? {} : { pinAgain: "setup.err.match" }),
      ...(goodPassword ? {} : { password: "setup.err.password" }),
      ...(draft.password === draft.passwordAgain ? {} : { passwordAgain: "setup.err.match" }),
    };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    request.current = {
      idempotencyKey: crypto.randomUUID(),
      activationKey: draft.activationKey.trim().replace(/\s+/g, ""),
      businessName: draft.businessName.trim(),
      legalName: draft.legalName.trim(),
      contactPhone: draft.contactPhone.trim(),
      contactEmail: draft.contactEmail.trim(),
      taxIdentifier: draft.taxIdentifier.trim(),
      // The platform works in Egyptian pounds only (see money.ts).
      currency: "EGP",
      countryCode: "EG",
      timezone: "Africa/Cairo",
      locale: lang,
      ownerName: draft.ownerName.trim(),
      username,
      password: draft.password,
      pin: draft.pin,
    };
    void send();
  };

  async function send() {
    const input = request.current;
    if (!input || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const { tenantId } = await client.createBusiness(input);
      const session = await onSignIn(input.username, input.pin);
      if (!session.ok) {
        setFailure({ key: "setup.err.failed", correctable: false });
        return;
      }
      const code = await client
        .withTenant(tenantId)
        .createRecoveryCode({ password: input.password })
        .then((answer) => answer.recoveryCode)
        .catch(() => null);
      request.current = null;
      setDraft(EMPTY);
      setResult({ code });
    } catch (error) {
      const http = error instanceof ApiHttpError ? error : null;
      const known = http?.code ? FAILURES[http.code] : undefined;
      const refused = http !== null && [400, 403, 422, 503].includes(http.status);
      setFailure({
        key: known ?? (http?.status === 400 ? "setup.err.invalid" : "setup.err.failed"),
        correctable: refused,
      });
    } finally {
      setBusy(false);
    }
  }

  if (result)
    return (
      <SetupFrame
        active="business"
        done={["business"]}
        title={t("setup.recoveryTitle")}
        description={t(result.code ? "setup.recoveryBody" : "setup.recoveryMissing")}
      >
        {result.code ? (
          <>
            <p className="setup-code" dir="ltr" data-testid="recovery-code">
              {result.code}
            </p>
            <SetupCheck label={t("setup.recoverySaved")} checked={written} onChange={setWritten} />
          </>
        ) : null}
        <button
          type="button"
          className="button"
          disabled={result.code !== null && !written}
          onClick={onReady}
        >
          {t("setup.recoveryContinue")}
        </button>
      </SetupFrame>
    );

  if (failure)
    return (
      <SetupFrame active="business" done={[]}>
        <SetupError message={t(failure.key)} />
        <div className="button-row">
          {failure.key === "setup.err.taken" ? (
            <button type="button" className="button" onClick={onExists}>
              {t("setup.goSignIn")}
            </button>
          ) : failure.correctable ? (
            <button
              type="button"
              className="button"
              onClick={() => {
                setFailure(null);
                setPage("details");
              }}
            >
              {t("setup.edit")}
            </button>
          ) : (
            <button type="button" className="button" disabled={busy} onClick={() => void send()}>
              {t("setup.retry")}
            </button>
          )}
        </div>
      </SetupFrame>
    );

  if (busy)
    return (
      <SetupFrame active="business" done={[]}>
        <p className="inline-state" role="status">
          {t("setup.creating")}
        </p>
      </SetupFrame>
    );

  const secret = show ? "text" : "password";
  return page === "details" ? (
    <SetupFrame key="details" active="business" done={[]}>
      <form
        className="setup-form"
        onSubmit={(event) => {
          event.preventDefault();
          next();
        }}
      >
        {keyOnFile ? null : (
          <SetupCard title={t("setup.codeTitle")}>
            <MachineCode status={licenceStatus} copied={copied} onCopied={() => setCopied(true)} />
            <SetupField
              {...field("activationKey", "setup.codeTitle", true)}
              hint={t("setup.codeHint")}
              dir="ltr"
              autoFocus
            />
          </SetupCard>
        )}
        <SetupCard title={t("setup.title.business")}>
          <div className="setup-grid">
            <SetupField {...field("businessName", "setup.businessName", true)} maxLength={200} />
            <SetupField {...field("contactPhone", "setup.phone")} maxLength={50} dir="ltr" />
            <SetupField {...field("legalName", "setup.legalName")} maxLength={200} />
            <SetupField {...field("taxIdentifier", "setup.tax")} maxLength={100} />
            <SetupField {...field("contactEmail", "setup.email")} maxLength={254} dir="ltr" />
            <div className="field setup-field">
              <span>{t("setup.regionTitle")}</span>
              <strong className="setup-fixed">{t("setup.regionValue")}</strong>
            </div>
          </div>
        </SetupCard>
        <button className="button" type="submit">
          {t("setup.next")}
        </button>
      </form>
    </SetupFrame>
  ) : (
    <SetupFrame
      key="account"
      active="business"
      done={[]}
      title={t("setup.accountTitle")}
      description={t("setup.accountBody")}
    >
      <form
        className="setup-form"
        onSubmit={(event) => {
          event.preventDefault();
          create();
        }}
      >
        <SetupCard title={t("setup.accountTitle")}>
          <div className="setup-grid">
            <SetupField
              {...field("ownerName", "setup.ownerName", true)}
              maxLength={120}
              autoFocus
            />
            <SetupField
              {...field("username", "setup.username", true)}
              hint={t("setup.usernameHint")}
              dir="ltr"
            />
          </div>
        </SetupCard>
        <SetupCard title={t("setup.pin")}>
          <div className="setup-grid">
            <SetupField
              {...field("pin", "setup.pin", true)}
              hint={t("setup.pinHint")}
              type={secret}
              inputMode="numeric"
              autoComplete="new-password"
            />
            <SetupField
              {...field("pinAgain", "setup.pinAgain", true)}
              type={secret}
              inputMode="numeric"
              autoComplete="new-password"
            />
          </div>
        </SetupCard>
        <SetupCard title={t("setup.password")}>
          <div className="setup-grid">
            <SetupField
              {...field("password", "setup.password", true)}
              hint={t("setup.passwordHint")}
              type={secret}
              autoComplete="new-password"
            />
            <SetupField
              {...field("passwordAgain", "setup.passwordAgain", true)}
              type={secret}
              autoComplete="new-password"
            />
          </div>
        </SetupCard>
        <SetupCheck label={t("setup.show")} checked={show} onChange={setShow} />
        <div className="button-row">
          <button className="button" type="submit">
            {t("setup.create")}
          </button>
          <button type="button" className="button button--quiet" onClick={() => setPage("details")}>
            {t("setup.back")}
          </button>
        </div>
      </form>
    </SetupFrame>
  );
}
