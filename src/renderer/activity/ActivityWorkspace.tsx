import type { TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import { useState } from "react";

import { useT } from "../shell/i18n";
import { ActivityDesk } from "./ActivityDesk";
import { ShopActivity } from "./ShopActivity";

/** "What happened" in the whole shop, and the detailed log kept on this till only. */
export function ActivityWorkspace({
  client,
  online,
}: {
  client: TenantCommerceClient;
  online: boolean;
}) {
  const t = useT();
  const [tab, setTab] = useState<"shop" | "till">("shop");
  const shown = online ? tab : "till";
  return (
    <>
      <div className="desk-preamble">
        <nav className="report-tabs" aria-label={t("nav.activity")}>
          {(["shop", "till"] as const).map((id) => (
            <button
              key={id}
              className={`report-tab${shown === id ? " report-tab--active" : ""}`}
              aria-pressed={shown === id}
              disabled={id === "shop" && !online}
              data-testid={`activity-tab-${id}`}
              onClick={() => setTab(id)}
            >
              {t(`act.tab.${id}`)}
            </button>
          ))}
        </nav>
      </div>
      {shown === "shop" ? <ShopActivity client={client} /> : <ActivityDesk />}
    </>
  );
}
