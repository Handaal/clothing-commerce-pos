// The website sells under one brand (the site link the API keeps in settings). Per-brand settings
// lists flag it with `isWebsiteBrand` (SDK 0.68); panels show that brand first and open it by default
// so an operator never edits another brand's delivery fees or checkout by mistake.

export function websiteBrandFirst<T extends { isWebsiteBrand?: boolean }>(
  items: readonly T[],
): T[] {
  return [...items].sort(
    (a, b) => Number(b.isWebsiteBrand === true) - Number(a.isWebsiteBrand === true),
  );
}

/** The id to open by default: the website brand, else the first row. */
export function defaultWebsiteBrandId<T extends { id: string; isWebsiteBrand?: boolean }>(
  rows: readonly T[],
): string | null {
  return (rows.find((row) => row.isWebsiteBrand === true) ?? rows[0])?.id ?? null;
}
