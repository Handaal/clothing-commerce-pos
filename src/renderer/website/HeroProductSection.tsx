import type {
  ProductMediaListResponse,
  TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { useEffect, useState } from "react";

import { useI18n } from "../shell/i18n";
import { Select } from "../shell/Select";
import type { ProductItem } from "./access";
import { CONTENT_LIMITS, type FieldError, type StorefrontContentForm } from "./content-form";
import { ItemPicker } from "./ItemPicker";
import { productMeta } from "./product-meta";

type Photo = ProductMediaListResponse["media"][number];

export type HeroProductClient = Pick<TenantCommerceClient, "listProductMedia">;

/**
 * The product beside the copy in the "headline + product" hero (SDK 0.60): which product (none = the
 * website picks a best seller), which of its photos, the name-tag text and whether the price shows.
 * Same fields as Admin Mobile's Home page editor.
 */
export function HeroProductSection({
  client,
  form,
  products,
  busy,
  labelError,
  update,
}: {
  client: HeroProductClient;
  form: StorefrontContentForm;
  products: readonly ProductItem[] | null;
  busy: boolean;
  labelError: FieldError | undefined;
  update: <K extends keyof StorefrontContentForm>(key: K, value: StorefrontContentForm[K]) => void;
}) {
  const { t } = useI18n();
  const [photos, setPhotos] = useState<Photo[]>([]);
  const productId = form.heroProductId;

  useEffect(() => {
    if (!productId) return;
    let cancelled = false;
    client
      .listProductMedia(productId)
      .then(({ media }) => {
        if (!cancelled) setPhotos(media);
      })
      .catch(() => {
        if (!cancelled) setPhotos([]);
      });
    return () => {
      cancelled = true;
    };
  }, [client, productId]);

  const visiblePhotos = productId ? photos : [];

  return (
    <div className="hero-product settings-grid__wide" data-testid="website-hero-product">
      <strong>{t("website.home.heroProduct")}</strong>
      <p className="muted">{t("website.home.heroProductHint")}</p>
      {products === null ? null : (
        <ItemPicker
          label={t("website.home.heroProductPick")}
          testId="website-hero-product-picker"
          items={products.map((item) => ({
            id: item.id,
            name: item.name,
            meta: productMeta(item, t),
          }))}
          selected={productId ? [productId] : []}
          onChange={(next) => {
            // Single choice: the newest tick wins; unticking returns to the automatic pick.
            update("heroProductId", next.find((id) => id !== productId) ?? "");
            update("heroProductMediaId", "");
          }}
          disabled={busy}
        />
      )}
      {!productId ? <p className="muted">{t("website.home.heroProductAuto")}</p> : null}

      {productId ? (
        <div className="settings-grid">
          <label className="field">
            {t("website.home.heroProductPhoto")}
            <Select
              ariaLabel={t("website.home.heroProductPhoto")}
              value={form.heroProductMediaId}
              disabled={busy || visiblePhotos.length === 0}
              onChange={(next) => update("heroProductMediaId", next)}
              options={[
                { value: "", label: t("website.home.heroProductMainPhoto") },
                ...visiblePhotos.slice(1).map((photo, index) => ({
                  value: photo.id,
                  label: `${t("website.home.heroProductPhotoN", { n: index + 2 })}${
                    photo.altText ? ` · ${photo.altText}` : ""
                  }`,
                })),
              ]}
            />
            {form.image ? (
              <small className="muted">{t("website.home.heroProductImageWins")}</small>
            ) : null}
          </label>
          <label className="field">
            {t("website.home.heroProductLabel")}
            <input
              value={form.heroProductLabel}
              disabled={busy}
              data-testid="website-hero-product-label"
              onChange={(event) => update("heroProductLabel", event.target.value)}
            />
            <small className="muted">
              {t("website.home.heroProductLabelHint")} · {form.heroProductLabel.trim().length}/
              {CONTENT_LIMITS.heroProductLabel}
            </small>
            {labelError ? (
              <span className="website-field-error" role="alert">
                {t(labelError.key, labelError.vars)}
              </span>
            ) : null}
          </label>
          <label className="field settings-check settings-grid__wide">
            <input
              type="checkbox"
              checked={form.heroProductShowPrice}
              disabled={busy}
              data-testid="website-hero-product-price"
              onChange={(event) => update("heroProductShowPrice", event.target.checked)}
            />
            {t("website.home.heroProductShowPrice")}
          </label>
        </div>
      ) : null}
    </div>
  );
}
