import type { CommerceClient } from "@shifted/clothing-commerce-sdk";
import { useState } from "react";

import { ActivationPanel, LicenceSummary } from "../licence/ActivationPanel";
import { createLocalLicenceClient } from "../licence/local-licence";
import { useLicence } from "../licence/useLicence";
import { SkeletonLines } from "../shell/Skeleton";
import { useI18n } from "../shell/i18n";
import { useToast } from "../shell/Toast";

/** Settings → Licence: who this till is licensed to, until when, and where to paste a renewal key. */
export function LicencePanel({
  client: given,
}: {
  /** Tests pass one; the app reads this computer's licence (ADR-048). */
  client?: Pick<CommerceClient, "getLicenseStatus" | "activateLicense">;
}) {
  const [client] = useState(() => given ?? createLocalLicenceClient());
  const { t } = useI18n();
  const toast = useToast();
  const { status, setStatus } = useLicence(client);
  return (
    <div className="staff-grid">
      <section className="staff-card">
        <div className="staff-card__head">
          <h2>{t("licence.title")}</h2>
        </div>
        {status ? (
          <LicenceSummary status={status} />
        ) : (
          <SkeletonLines lines={2} label={t("licence.title")} />
        )}
        <p className="muted">{t("licence.renewHint")}</p>
        <ActivationPanel
          client={client ?? unavailable}
          status={status}
          onActivated={(next) => {
            setStatus(next);
            toast.success(t("licence.done"));
          }}
        />
      </section>
    </div>
  );
}

const unavailable: Pick<CommerceClient, "activateLicense"> = {
  activateLicense: () => Promise.reject(new Error("No licence bridge.")),
};
