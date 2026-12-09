import { useEffect, useRef, useState } from "react";

import { useI18n, useT } from "../shell/i18n";
import { exportAs, type ExportFormat } from "./export";
import { useExportBuilder } from "./ExportContext";

/**
 * One "Export" button that opens a small menu to pick a format (PDF document or Excel spreadsheet),
 * then builds the file from the open desk's data and asks where to save it (ported from
 * shifted-cafe-v2 `components/ExportButton`). Hidden when the desk offers nothing to export or the
 * desktop save bridge is missing.
 */
export function ExportButton({ brand }: { brand: string }) {
  const t = useT();
  const { locale } = useI18n();
  const builder = useExportBuilder();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"idle" | "busy" | "saved" | "empty" | "error">("idle");
  const ref = useRef<HTMLDivElement>(null);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const save = window.view?.saveExport;
  if (!builder || !save) return null;

  function settle(next: typeof state) {
    setState(next);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), 4000);
  }

  async function run(format: ExportFormat) {
    setOpen(false);
    if (!builder || !save) return;
    const payload = builder();
    if (!payload || payload.sections.every((section) => section.body.length === 0)) {
      settle("empty");
      return;
    }
    setState("busy");
    try {
      const result = await exportAs(format, payload, {
        branding: { name: brand || t("app.name"), credit: t("export.credit") },
        generatedLabel: t("export.generated"),
        locale,
        rtl: document.documentElement.dir === "rtl",
        save,
      });
      settle(result.saved ? "saved" : "idle");
    } catch {
      settle("error");
    }
  }

  const status =
    state === "saved"
      ? t("export.saved")
      : state === "error"
        ? t("export.failed")
        : state === "empty"
          ? t("export.empty")
          : "";

  return (
    <div className="export-menu" ref={ref}>
      <button
        type="button"
        className="button button--quiet export-menu__button"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={state === "busy"}
        title={t("export.hint")}
        data-testid="export-button"
        onClick={() => setOpen((value) => !value)}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path
            d="M12 3v12m0 0l-4-4m4 4l4-4M5 21h14"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        {state === "busy" ? t("export.busy") : t("export.label")}
        <span className="export-menu__caret" aria-hidden="true">
          ▾
        </span>
      </button>
      {open ? (
        <div className="export-menu__list" role="menu">
          <button
            type="button"
            role="menuitem"
            data-testid="export-pdf"
            onClick={() => void run("pdf")}
          >
            {t("export.pdf")}
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="export-excel"
            onClick={() => void run("excel")}
          >
            {t("export.excel")}
          </button>
        </div>
      ) : null}
      <span className="export-menu__status" role="status" aria-live="polite">
        {status}
      </span>
    </div>
  );
}
