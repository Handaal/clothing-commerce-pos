import type { TVars } from "../shell/i18n";

type T = (key: string, vars?: TVars) => string;

/** "2026-11-01 → 2026-11-29", one side only, or "All dates". */
export function rangeSubtitle(from: string, to: string, t: T): string {
  if (!from && !to) return t("export.allDates");
  return t("export.range", { from: from || "…", to: to || "…" });
}

/** Join non-empty subtitle parts with a middle dot. */
export function joinSubtitle(...parts: (string | null | undefined | false)[]): string {
  return parts.filter(Boolean).join("  ·  ");
}
