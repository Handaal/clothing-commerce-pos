export const POS_CLIENT = { type: "pos-desktop", version: "0.1.0" } as const;

export function commerceApiBaseUrl(): string {
  const value = import.meta.env.COMMERCE_API_URL?.trim();
  if (!value) throw new Error("COMMERCE_API_URL is required.");
  return value.replace(/\/+$/, "");
}

/**
 * Optional address of the shop's photos (the API serves them, e.g. "http://localhost:3000/media") used to
 * show saved photos as thumbnails. Undefined when not configured: screens then show the stored path.
 */
export function publicMediaBaseUrl(): string | undefined {
  const value = import.meta.env.COMMERCE_MEDIA_BASE_URL?.trim();
  return value ? value.replace(/\/+$/, "") : undefined;
}

export function publicMediaUrl(media: { bucket: string; path: string }): string | null {
  const base = publicMediaBaseUrl();
  return base ? `${base}/${media.bucket}/${media.path}` : null;
}
