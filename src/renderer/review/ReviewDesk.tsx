import type { TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import { useRef, type ComponentProps } from "react";

import { useDomExportSource } from "../export/useDomExport";
import { useT } from "../shell/i18n";
import { ReviewCenter } from "./ReviewCenter";
import { ServerSyncConflicts } from "./ServerSyncConflicts";

/**
 * The till's sync review section: the server's conflict report first, then this till's local outbox
 * review (ADR-042 §13.5). Its tables can be exported (PDF / Excel) from the header menu.
 */
export function ReviewDesk({
  client,
  registerId,
  syncStatus,
  bridge,
}: {
  client: TenantCommerceClient;
  registerId: ComponentProps<typeof ServerSyncConflicts>["registerId"];
  syncStatus: ComponentProps<typeof ServerSyncConflicts>["syncStatus"];
  bridge: ComponentProps<typeof ReviewCenter>["bridge"];
}) {
  const t = useT();
  const ref = useRef<HTMLElement>(null);
  useDomExportSource(ref, () => ({ title: t("review.title"), filename: t("review.title") }));
  return (
    <main className="staff-shell" ref={ref}>
      <ServerSyncConflicts client={client} registerId={registerId} syncStatus={syncStatus} />
      <ReviewCenter bridge={bridge} />
    </main>
  );
}
