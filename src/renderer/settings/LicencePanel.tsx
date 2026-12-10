import type { CommerceClient } from "@shifted/clothing-commerce-sdk";
import { useState } from "react";

import { createConfiguredCommerceClient } from "../commerce/client";

import { ActivationPanel, LicenceSummary } from "../licence/ActivationPanel";
import { useLicence } from "../licence/useLicence";
import { SkeletonLines } from "../shell/Skeleton";
import { useI18n } from "../shell/i18n";
import { useToast } from "../shell/Toast";

/** Settings → Licence: who the shop is licensed to, until when, and where to paste a renewal key. */
export function LicencePanel({
  client: given,
}: {
  /** Tests pass one; the app makes a plain client (the licence calls need no sign-in). */
  client?: Pick<CommerceClient, "getLicenseStatus" | "activateLicense">;
}) {
  const [client] = useState(
    () => given ?? createConfiguredCommerceClient({ getToken: async () => null }),
  );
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
          client={client}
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
