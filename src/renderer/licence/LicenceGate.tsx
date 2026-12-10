import type { CommerceClient, LicenseStatus } from "@shifted/clothing-commerce-sdk";
import { useState } from "react";

import { useI18n } from "../shell/i18n";
import { ActivationPanel } from "./ActivationPanel";

/** The whole screen until the shop is activated: nothing else on the server answers before that. */
export function LicenceGateScreen({
  client,
  status,
  onActivated,
}: {
  client: Pick<CommerceClient, "activateLicense">;
  status: LicenseStatus;
  onActivated: (next: LicenseStatus) => void;
}) {
  const { t } = useI18n();
  return (
    <main className="licence-screen">
      <section className="staff-card licence-screen__card">
        <h1>{t("licence.gateTitle")}</h1>
        <p className="muted">{t("licence.gateBody")}</p>
        <ActivationPanel client={client} status={status} onActivated={onActivated} autoFocus />
      </section>
    </main>
  );
}

/**
 * Amber in the last 7 days before the end date, red once it has passed (the shop is then read-only, as in
 * Modar). A tap opens the renewal box. Hidden otherwise.
 */
export function LicenceBanner({
  client,
  status,
  onActivated,
}: {
  client: Pick<CommerceClient, "activateLicense">;
  status: LicenseStatus | null;
  onActivated: (next: LicenseStatus) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (!status?.activated || (!status.expired && !status.renewSoon)) return null;
  return (
    <>
      <button
        type="button"
        className={`licence-banner licence-banner--${status.expired ? "ended" : "soon"}`}
        onClick={() => setOpen(true)}
      >
        {status.expired
          ? t("licence.bannerEnded")
          : t("licence.bannerSoon", { days: status.daysLeft ?? 0 })}{" "}
        <u>{t("licence.renew")}</u>
      </button>
      {open ? (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          onClick={() => setOpen(false)}
        >
          <div className="modal-card licence-dialog" onClick={(event) => event.stopPropagation()}>
            <h2>{status.expired ? t("licence.renewTitleEnded") : t("licence.renewTitle")}</h2>
            <p className="muted">
              {status.expired ? t("licence.renewBodyEnded") : t("licence.renewBody")}
            </p>
            <ActivationPanel
              client={client}
              status={status}
              autoFocus
              onActivated={(next) => {
                setOpen(false);
                onActivated(next);
              }}
            />
            <button type="button" className="button button--quiet" onClick={() => setOpen(false)}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
