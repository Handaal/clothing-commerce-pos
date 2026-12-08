import type { RefObject } from "react";

import { useT } from "../shell/i18n";
import { sectionsFromDom } from "./dom-sections";
import { useExportSource } from "./ExportContext";

/**
 * Offers a desk's on-screen tables, summary cards and lists for export (PDF / Excel) as text-only
 * branded tables. For desks whose data is spread over several panels (Website, sync review).
 */
export function useDomExportSource(
  ref: RefObject<HTMLElement | null>,
  meta: () => { title: string; subtitle?: string; filename: string },
): void {
  const t = useT();
  useExportSource(() => {
    const { title, subtitle, filename } = meta();
    return {
      title,
      ...(subtitle ? { subtitle } : {}),
      filename,
      sections: sectionsFromDom(ref.current, {
        item: t("export.col.item"),
        value: t("export.col.value"),
      }),
    };
  });
}
