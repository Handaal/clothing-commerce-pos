import { useState } from "react";
import type { TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import type { PosAuthBridge, PosUser } from "../../shared/pos-auth";
import { useI18n } from "../shell/i18n";
import { StaffAttendance, type StaffView } from "./StaffAttendance";

// Everything about people lives here, in three tabs: the team (everyone, their sign-ins, salary,
// deactivate/delete), attendance (clock log, leave), and payroll (pay cycle, pay, bonuses/deductions).
const TABS: readonly { id: StaffView; labelKey: string }[] = [
  { id: "team", labelKey: "staff.tab.team" },
  { id: "attendance", labelKey: "staff.tab.attendance" },
  { id: "payroll", labelKey: "staff.tab.payroll" },
];

export function StaffWorkspace({
  client,
  currency,
  branchId,
  rosterBridge,
  operator,
}: {
  client: TenantCommerceClient;
  currency: string;
  branchId: string | null;
  rosterBridge?: PosAuthBridge;
  operator: PosUser | null;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<StaffView>("team");
  return (
    <>
      <div className="desk-preamble">
        <nav className="report-tabs" aria-label={t("nav.staff")}>
          {TABS.map((item) => (
            <button
              key={item.id}
              className={`report-tab${tab === item.id ? " report-tab--active" : ""}`}
              aria-pressed={tab === item.id}
              data-testid={`staff-tab-${item.id}`}
              onClick={() => setTab(item.id)}
            >
              {t(item.labelKey)}
            </button>
          ))}
        </nav>
      </div>
      <StaffAttendance
        view={tab}
        client={client}
        currency={currency}
        branchId={branchId}
        rosterBridge={rosterBridge}
        operator={operator}
      />
    </>
  );
}
