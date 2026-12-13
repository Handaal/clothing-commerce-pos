import {
  ReceiptDesignSchema,
  type BusinessSettings,
  type ReceiptDesign,
  type TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { useCallback, useEffect, useRef, useState } from "react";

import { DEFAULT_PRINTER_CONFIG, type PrinterConfig } from "../../shared/printing";
import { classifyCommerceError } from "../commerce/errors";
import type { ReceiptIdentity } from "../pos/receipt-identity";
import { useI18n } from "../shell/i18n";
import { SaveBar } from "../shell/SaveBar";
import { SkeletonLines } from "../shell/Skeleton";
import { useToast } from "../shell/Toast";
import type { ReceiptBlock } from "./compose";
import { paperIn, printPaperElement } from "./print";
import { PrinterCard } from "./PrinterCard";
import { receiptToEscPos } from "./raster";
import { BlocksPaper } from "./ReceiptPaper";
import { composeReceipt, composeShiftReport } from "./compose";
import { sampleSale, sampleShift } from "./sample";

type ToggleKey = {
  [Key in keyof ReceiptDesign]: ReceiptDesign[Key] extends boolean ? Key : never;
}[keyof ReceiptDesign];

const TOGGLES: readonly ToggleKey[] = [
  "showLogo",
  "showBranch",
  "showAddress",
  "showPhone",
  "showTaxNumber",
  "showOrderNumber",
  "showDateTime",
  "showCashier",
  "showCustomer",
  "showItemDetails",
  "showSku",
  "showBarcode",
];

interface Draft {
  readonly design: ReceiptDesign;
  readonly taxIdentifier: string;
}

/** The design as staff should see it: a branch footer from before SDK 0.66 shows up as the footer line. */
function toDraft(settings: BusinessSettings, branchFooter: string | null): Draft {
  const design = ReceiptDesignSchema.parse(settings.receipt ?? {});
  return {
    design:
      design.footerNote === "" && design.footerNoteAr === "" && branchFooter
        ? { ...design, footerNote: branchFooter.slice(0, 300) }
        : design,
    taxIdentifier: settings.taxIdentifier ?? "",
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Settings → Receipt: the receipt's lines for every till, a live preview, and this till's printer. */
export function ReceiptPage({
  client,
  identity,
  onSaved,
}: {
  client: Pick<TenantCommerceClient, "getBusinessSettings" | "updateBusinessSettings">;
  identity: ReceiptIdentity | null;
  onSaved?: (settings: BusinessSettings) => void;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [saved, setSaved] = useState<Draft | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [savedPrinter, setSavedPrinter] = useState<PrinterConfig | null>(null);
  const [printer, setPrinter] = useState<PrinterConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // SDK 0.71: the preview shows a sale receipt or the end-of-shift report (same paper, same printer).
  const [previewKind, setPreviewKind] = useState<"sale" | "shift">("sale");
  const previewRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef(identity?.receiptFooter ?? null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [settings, config] = await Promise.all([
        client.getBusinessSettings(),
        window.printing?.getPrinter() ?? Promise.resolve(null),
      ]);
      const next = toDraft(settings, footerRef.current);
      setSaved(next);
      setDraft(next);
      setSavedPrinter(config);
      setPrinter(config);
    } catch (err) {
      setError(classifyCommerceError(err).message);
    }
  }, [client]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading transition for an external read
    void load();
  }, [load]);

  if (error)
    return (
      <div className="notice notice--error" role="alert">
        <span>{error}</span>
        <button className="button button--quiet" onClick={() => void load()}>
          {t("common.retry")}
        </button>
      </div>
    );
  if (!draft || !saved) return <SkeletonLines lines={8} label={t("receiptPage.loading")} />;

  const { design } = draft;
  const setDesign = (patch: Partial<ReceiptDesign>) =>
    setDraft((current) => current && { ...current, design: { ...current.design, ...patch } });
  const designDirty = !same(draft, saved);
  const printerDirty = !same(printer, savedPrinter);
  const sale = sampleSale(locale.startsWith("ar"));
  const previewIdentity: ReceiptIdentity | null = identity && {
    ...identity,
    receiptFooter: null,
    taxIdentifier: draft.taxIdentifier.trim() || null,
  };
  const previewBlocks =
    previewKind === "sale"
      ? composeReceipt(sale, previewIdentity, design, { t, locale })
      : composeShiftReport(sampleShift(locale.startsWith("ar")), previewIdentity, design, {
          t,
          locale,
        });

  const save = async () => {
    setBusy(true);
    try {
      if (printer && printerDirty && window.printing) {
        const stored = await window.printing.savePrinter(printer);
        setPrinter(stored);
        setSavedPrinter(stored);
      }
      if (designDirty) {
        const settings = await client.updateBusinessSettings({
          idempotencyKey: crypto.randomUUID(),
          receipt: design,
          taxIdentifier: draft.taxIdentifier.trim() || null,
        });
        const next = toDraft(settings, null);
        setSaved(next);
        setDraft(next);
        onSaved?.(settings);
      }
      toast.success(t("receiptPage.saved"));
    } catch (err) {
      toast.error(classifyCommerceError(err).message);
    } finally {
      setBusy(false);
    }
  };

  const send = async (blocks: readonly ReceiptBlock[]) => {
    if (!window.printing || !printer) return "not_configured" as const;
    const bytes = await receiptToEscPos(blocks, {
      width: printer.width,
      rtl: locale.startsWith("ar"),
    });
    const result = await window.printing.print(bytes, printer);
    return result.ok ? null : result.reason;
  };

  const printSample = async () => {
    if (!printer?.enabled) {
      const paper = paperIn(previewRef);
      if (paper) printPaperElement(paper);
      return;
    }
    try {
      const failure = await send(previewBlocks);
      if (failure) toast.error(t(`printer.fail.${failure}`));
      else toast.success(t("receiptPage.sampleSent"));
    } catch {
      toast.error(t("printer.fail.failed"));
    }
  };

  const noteField = (
    key: "headerNote" | "headerNoteAr" | "footerNote" | "footerNoteAr",
    rtl = false,
  ) => (
    <label className="field">
      {t(`receiptPage.${key}`)}
      <textarea
        className="input"
        rows={2}
        maxLength={300}
        dir={rtl ? "rtl" : "ltr"}
        data-testid={`receipt-${key}`}
        value={design[key]}
        onChange={(event) => setDesign({ [key]: event.target.value })}
      />
    </label>
  );

  return (
    <div className="receipt-settings" data-testid="receipt-settings">
      <div className="receipt-settings__head">
        <p className="muted">{t("receiptPage.intro")}</p>
        <div className="receipt-settings__actions">
          <button className="button button--quiet" onClick={() => void printSample()}>
            {t("receiptPage.printSample")}
          </button>
        </div>
      </div>

      <div className="receipt-settings__grid">
        <div>
          <section className="staff-card">
            <div className="staff-card__head">
              <h2>{t("receiptPage.design")}</h2>
            </div>
            <div className="receipt-settings__notes">
              {noteField("headerNote")}
              {noteField("headerNoteAr", true)}
              {noteField("footerNote")}
              {noteField("footerNoteAr", true)}
              <label className="field">
                {t("receiptPage.taxNumber")}
                <input
                  value={draft.taxIdentifier}
                  maxLength={100}
                  data-testid="receipt-tax"
                  onChange={(event) => setDraft({ ...draft, taxIdentifier: event.target.value })}
                />
              </label>
            </div>
            <p className="muted">{t("receiptPage.notesHint")}</p>
          </section>

          <section className="staff-card">
            <div className="staff-card__head">
              <h2>{t("receiptPage.content")}</h2>
            </div>
            <div className="receipt-settings__toggles">
              {TOGGLES.map((key) => (
                <label key={key} className="settings-check">
                  <input
                    type="checkbox"
                    checked={design[key]}
                    data-testid={`receipt-${key}`}
                    onChange={(event) => setDesign({ [key]: event.target.checked })}
                  />
                  <span>{t(`receiptPage.${key}`)}</span>
                </label>
              ))}
            </div>
            <div className="receipt-settings__tax">
              <label className="settings-check">
                <input
                  type="checkbox"
                  checked={design.showTaxLines}
                  data-testid="receipt-showTaxLines"
                  onChange={(event) => setDesign({ showTaxLines: event.target.checked })}
                />
                <span>{t("receiptPage.showTaxLines")}</span>
              </label>
              {design.showTaxLines ? (
                <label className="field">
                  {t("receiptPage.taxRate")}
                  <input
                    inputMode="decimal"
                    data-testid="receipt-taxRate"
                    value={String(design.taxRatePercent)}
                    onChange={(event) => {
                      const value = Number(event.target.value.replace(",", "."));
                      if (Number.isFinite(value) && value >= 0 && value <= 100)
                        setDesign({ taxRatePercent: value });
                    }}
                  />
                </label>
              ) : null}
              <p className="muted">{t("receiptPage.taxHint")}</p>
            </div>
            <label className="settings-check receipt-settings__auto">
              <input
                type="checkbox"
                checked={design.printOnSale}
                data-testid="receipt-printOnSale"
                onChange={(event) => setDesign({ printOnSale: event.target.checked })}
              />
              <span>{t("receiptPage.printOnSale")}</span>
            </label>
          </section>
        </div>

        <aside className="receipt-settings__preview" ref={previewRef}>
          <p className="eyebrow">{t("receiptPage.preview")}</p>
          <div className="cash-move-kind" role="radiogroup" aria-label={t("receiptPage.preview")}>
            {(["sale", "shift"] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                role="radio"
                aria-checked={previewKind === kind}
                data-testid={`receipt-preview-${kind}`}
                className={`category-chip${previewKind === kind ? " category-chip--active" : ""}`}
                onClick={() => setPreviewKind(kind)}
              >
                {kind === "sale" ? t("receiptPage.previewSale") : t("receiptPage.previewShift")}
              </button>
            ))}
          </div>
          <BlocksPaper blocks={previewBlocks} paper={printer?.width === 32 ? "58" : "80"} />
          <p className="muted">
            {previewKind === "sale"
              ? t("receiptPage.previewNote")
              : t("receiptPage.previewShiftNote")}
          </p>
        </aside>
      </div>

      {window.printing ? (
        <PrinterCard
          printer={printer ?? DEFAULT_PRINTER_CONFIG}
          onChange={(patch) =>
            setPrinter((current) => ({ ...(current ?? DEFAULT_PRINTER_CONFIG), ...patch }))
          }
          onTest={() =>
            send([
              { kind: "text", text: t("printer.testTitle"), size: "xl", bold: true },
              { kind: "text", text: identity?.businessName ?? "", size: "md" },
              { kind: "rule" },
              { kind: "text", text: t("printer.testBody"), size: "md" },
            ])
          }
        />
      ) : null}

      <SaveBar
        dirty={designDirty || printerDirty}
        busy={busy}
        testId="receipt-save"
        onSave={() => void save()}
        onDiscard={() => {
          setDraft(saved);
          setPrinter(savedPrinter);
        }}
      />
    </div>
  );
}
