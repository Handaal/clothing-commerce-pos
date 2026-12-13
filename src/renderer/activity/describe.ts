import type { ActivityItem } from "@shifted/clothing-commerce-sdk";

type T = (key: string, vars?: Record<string, string | number>) => string;

/** Keys the till has words for; anything newer falls back to a general phrase. */
const STAFF_ACTIONS = new Set([
  "create_without_login",
  "create_login",
  "create_pos_login",
  "add_pos_login",
  "update_pos_login",
  "set_pos_login_pin",
  "set_offline_pin",
  "set_pos_override_password",
  "clear_pos_override_password",
  "set_staff_profile",
  "assign",
  "unassign",
  "status",
  "delete",
]);
const SETTINGS = new Set([
  "write_business",
  "write_branch",
  "write_register",
  "write_brand",
  "write_return_settings",
  "write_storefront",
  "write_storefront_delivery",
  "write_warehouse",
  "write_inventory_location",
]);

/** One plain sentence for an event, built from the facts the server recorded. */
export function describeActivity(
  item: ActivityItem,
  t: T,
  money: (minor: number) => string,
): { title: string; detail: string } {
  const d = item.details;
  const amount = item.amountMinor === null ? "" : money(Math.abs(item.amountMinor));
  const known = (value: string | null | undefined, set: ReadonlySet<string>) => {
    const key = value?.replace(/_v\d+$/u, "") ?? "";
    return set.has(key) ? key : "other";
  };
  const vars = {
    amount,
    order: d.orderNumber ?? "",
    customer: d.customerName ?? "",
    product: d.productName ?? d.sku ?? "",
    name: d.staffName ?? "",
    number: d.shiftNumber ?? "",
  };
  const reason = d.reason?.trim() ?? "";
  switch (item.kind) {
    case "shift_closed": {
      const difference = item.amountMinor ?? 0;
      return {
        title: t(
          difference === 0
            ? "act.shift.exact"
            : difference < 0
              ? "act.shift.short"
              : "act.shift.over",
          vars,
        ),
        detail:
          d.expectedMinor === null || d.expectedMinor === undefined || d.countedMinor == null
            ? ""
            : t("act.shift.detail", {
                counted: money(d.countedMinor),
                expected: money(d.expectedMinor),
              }),
      };
    }
    case "approval_granted":
    case "approval_refused": {
      const what = t(
        d.approvalFor === "refund" || d.approvalFor === "return"
          ? "act.approval.return"
          : d.approvalFor === "discount"
            ? "act.approval.discount"
            : "act.approval.other",
      );
      return {
        title: t(`act.${item.kind}`, { what }),
        detail: [d.requestedBy ? t("act.askedBy", { name: d.requestedBy }) : "", amount]
          .filter(Boolean)
          .join(" · "),
      };
    }
    case "discount":
      return {
        title: t("act.discount", { ...vars, percent: d.percent ?? 0 }),
        detail: reason,
      };
    case "price_changed":
      return {
        title: t("act.price_changed", vars),
        detail: t("act.price.detail", {
          before: money(d.previousMinor ?? 0),
          after: amount,
        }),
      };
    case "stock_adjusted": {
      const units = d.units ?? 0;
      return {
        title: t("act.stock_adjusted", { ...vars, units: units > 0 ? `+${units}` : String(units) }),
        detail: reason,
      };
    }
    case "expense":
      return {
        title: t("act.expense", vars),
        detail: [d.category ? t(`expenses.cat.${d.category}`) : "", reason]
          .filter(Boolean)
          .join(" · "),
      };
    case "setting_changed":
      return {
        title: t("act.setting_changed"),
        detail: t(`act.setting.${known(d.setting, SETTINGS)}`),
      };
    case "staff_changed":
      return {
        title: t(`act.staff.${known(d.action, STAFF_ACTIONS)}`),
        detail: d.staffName ?? "",
      };
    case "refund_paid":
    case "customer_payment":
      return {
        title: t(`act.${item.kind}`, vars),
        detail: [d.method ? t(`act.method.${d.method}`) : "", reason].filter(Boolean).join(" · "),
      };
    default:
      return { title: t(`act.${item.kind}`, vars), detail: reason };
  }
}
