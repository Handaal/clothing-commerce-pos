import type { ProductItem } from "./access";

/**
 * Picker hint for a product: the website skips products that are not active or not published, so the
 * picker says so instead of letting an operator feature something customers never see.
 */
export function productMeta(
  item: Pick<ProductItem, "status" | "styleCode" | "storefrontStatus">,
  t: (key: string) => string,
): string | null {
  if (item.status !== "active") return `${item.status} · ${t("website.home.hiddenOnSite")}`;
  if (item.storefrontStatus === "unpublished") return t("website.home.hiddenOnSite");
  return item.styleCode;
}
