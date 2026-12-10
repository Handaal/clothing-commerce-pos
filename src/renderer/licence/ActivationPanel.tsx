import {
  ApiHttpError,
  type CommerceClient,
  type LicenseStatus,
} from "@shifted/clothing-commerce-sdk";
import { useState } from "react";

import { formatDate } from "../format";
import { useI18n } from "../shell/i18n";

/**
 * The machine code to send to Shifted, and the box for the activation key they send back (the Modar model).
 * Used to activate the shop, and later to renew it.
 */
export function ActivationPanel({
  client,
  status,
  onActivated,
  autoFocus = false,
}: {
  client: Pick<CommerceClient, "activateLicense">;
  status: LicenseStatus | null;
  onActivated: (next: LicenseStatus) => void;
  autoFocus?: boolean;
}) {
  const { t } = useI18n();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function activate() {
    if (!key.trim()) {
      setError(t("licence.keyMissing"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const next = await client.activateLicense({ key: key.trim() });
      setKey("");
      onActivated(next);
    } catch (err) {
      setError(
        err instanceof ApiHttpError && err.status === 422
          ? t("licence.keyInvalid")
          : t("licence.keyFailed"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="licence-panel">
      <MachineCode status={status} copied={copied} onCopied={() => setCopied(true)} />
      <label className="field">
        {t("licence.keyLabel")}
        <textarea
          className="licence-key"
          dir="ltr"
          rows={3}
          spellCheck={false}
          autoComplete="off"
          autoFocus={autoFocus}
          placeholder={t("licence.keyPlaceholder")}
          value={key}
          onChange={(event) => {
            setKey(event.target.value);
            setError(null);
          }}
        />
      </label>
      {error ? (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      ) : null}
      <button type="button" className="button" disabled={busy} onClick={() => void activate()}>
        {busy ? t("licence.activating") : t("licence.activate")}
      </button>
    </div>
  );
}

export function MachineCode({
  status,
  copied,
  onCopied,
}: {
  status: LicenseStatus | null;
  copied: boolean;
  onCopied: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="field">
      <span>{t("licence.machineCode")}</span>
      <div className="licence-code">
        <strong dir="ltr" className="licence-code__value">
          {status?.machineCode ?? "…"}
        </strong>
        <button
          type="button"
          className="button button--quiet"
          disabled={!status}
          onClick={() => {
            if (!status) return;
            void navigator.clipboard
              ?.writeText(status.machineCode)
              .then(onCopied)
              .catch(() => undefined);
          }}
        >
          {copied ? t("licence.copied") : t("licence.copy")}
        </button>
      </div>
      <small className="insight-hint">{t("licence.machineHint")}</small>
    </div>
  );
}

/** "Licensed to Zee Store · no end date" / "… · ends 31 Dec 2027". */
export function LicenceSummary({ status }: { status: LicenseStatus }) {
  const { t, locale } = useI18n();
  if (!status.activated) return <p className="muted">{t("licence.notActivated")}</p>;
  return (
    <p>
      <span className={`pill pill--${status.expired ? "bad" : status.renewSoon ? "warn" : "good"}`}>
        {status.expired
          ? t("licence.statusEnded")
          : status.renewSoon
            ? t("licence.statusEndingSoon")
            : t("licence.statusActive")}
      </span>{" "}
      {status.licensedTo ? t("licence.licensedTo", { name: status.licensedTo }) : null}
      {" · "}
      {status.expiresAt
        ? t(status.expired ? "licence.endedOn" : "licence.endsOn", {
            date: formatDate(status.expiresAt, locale),
          })
        : t("licence.noEnd")}
    </p>
  );
}
