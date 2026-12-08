import { useCallback, useEffect, useState } from "react";

import {
  isPrinterAddressValid,
  MAX_RECEIPT_COPIES,
  type PrinterConfig,
  type PrintFailure,
  type PrinterTransport,
} from "../../shared/printing";
import { useI18n } from "../shell/i18n";

const TRANSPORTS: readonly PrinterTransport[] = ["windows", "network", "serial"];
type TestState = "idle" | "testing" | "ok" | PrintFailure;

/** This till's receipt printer (from Modar): on/off, connection, address, paper, copies and a test. */
export function PrinterCard({
  printer,
  onChange,
  onTest,
}: {
  printer: PrinterConfig;
  onChange: (patch: Partial<PrinterConfig>) => void;
  /** Prints a short test with the settings on screen; null means it worked. */
  onTest: () => Promise<PrintFailure | null>;
}) {
  const { t } = useI18n();
  const [found, setFound] = useState<{
    windows: readonly string[];
    serial: readonly string[];
  } | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [test, setTest] = useState<TestState>("idle");

  const detect = useCallback(async () => {
    setDetecting(true);
    try {
      setFound((await window.printing?.detectPrinters()) ?? { windows: [], serial: [] });
    } catch {
      setFound({ windows: [], serial: [] });
    } finally {
      setDetecting(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading transition for a device read
    if (printer.enabled && found === null) void detect();
  }, [printer.enabled, found, detect]);

  const change = (patch: Partial<PrinterConfig>) => {
    setTest("idle");
    onChange(patch);
  };
  const names =
    printer.transport === "windows"
      ? (found?.windows ?? [])
      : printer.transport === "serial"
        ? (found?.serial ?? [])
        : [];
  const addressValid = isPrinterAddressValid(printer);

  return (
    <section className="staff-card printer-card" data-testid="printer-card">
      <div className="staff-card__head">
        <div>
          <h2>{t("printer.title")}</h2>
          <p className="muted">{t("printer.intro")}</p>
        </div>
        <label className="settings-check">
          <input
            type="checkbox"
            checked={printer.enabled}
            data-testid="printer-enabled"
            onChange={(event) => change({ enabled: event.target.checked })}
          />
          <span>{t("printer.enabled")}</span>
        </label>
      </div>

      {!printer.enabled ? (
        <p className="muted">{t("printer.offHint")}</p>
      ) : (
        <div className="printer-card__body">
          <div
            className="printer-card__connections"
            role="group"
            aria-label={t("printer.connection")}
          >
            {TRANSPORTS.map((transport) => (
              <button
                key={transport}
                type="button"
                className={`pay-mode${printer.transport === transport ? " pay-mode--active" : ""}`}
                aria-pressed={printer.transport === transport}
                data-testid={`printer-${transport}`}
                onClick={() =>
                  transport === printer.transport ? undefined : change({ transport, address: "" })
                }
              >
                <strong>{t(`printer.${transport}`)}</strong>
                <small>{t(`printer.${transport}.hint`)}</small>
              </button>
            ))}
          </div>

          <div className="printer-card__fields">
            <label className="field">
              {t(`printer.${printer.transport}.address`)}
              <input
                dir="ltr"
                value={printer.address}
                placeholder={t(`printer.${printer.transport}.example`)}
                data-testid="printer-address"
                onChange={(event) => change({ address: event.target.value })}
              />
              {printer.address.trim() !== "" && !addressValid ? (
                <span className="website-field-error" role="alert">
                  {t("printer.addressInvalid")}
                </span>
              ) : null}
            </label>
            <div className="field">
              {t("printer.paper")}
              <div className="printer-card__paper" role="group" aria-label={t("printer.paper")}>
                {([48, 32] as const).map((width) => (
                  <button
                    key={width}
                    type="button"
                    className={`pay-method${printer.width === width ? " pay-method--active" : ""}`}
                    aria-pressed={printer.width === width}
                    onClick={() => change({ width })}
                  >
                    {t(width === 48 ? "printer.paper80" : "printer.paper58")}
                  </button>
                ))}
              </div>
            </div>
            <label className="field">
              {t("printer.copies")}
              <input
                type="number"
                min={1}
                max={MAX_RECEIPT_COPIES}
                value={printer.copies}
                onChange={(event) =>
                  change({
                    copies: Math.min(
                      MAX_RECEIPT_COPIES,
                      Math.max(1, Math.trunc(Number(event.target.value)) || 1),
                    ),
                  })
                }
              />
            </label>
          </div>

          {printer.transport !== "network" ? (
            <div className="printer-card__found">
              <span className="muted">
                {detecting
                  ? t("printer.detecting")
                  : names.length > 0
                    ? t("printer.found")
                    : t("printer.foundNone")}
              </span>
              {names.map((name) => (
                <button
                  key={name}
                  type="button"
                  className={`category-chip${printer.address === name ? " category-chip--active" : ""}`}
                  onClick={() => change({ address: name })}
                >
                  {name}
                </button>
              ))}
              <button
                type="button"
                className="link"
                disabled={detecting}
                onClick={() => void detect()}
              >
                {t("printer.detect")}
              </button>
            </div>
          ) : null}

          <div className="printer-card__test">
            <button
              type="button"
              className="button button--quiet"
              data-testid="printer-test"
              disabled={!addressValid || test === "testing"}
              onClick={() => {
                setTest("testing");
                void onTest()
                  .then((failure) => setTest(failure ?? "ok"))
                  .catch(() => setTest("failed"));
              }}
            >
              {t(test === "testing" ? "printer.testing" : "printer.test")}
            </button>
            {test === "ok" ? (
              <span className="printer-card__ok" role="status">
                {t("printer.testOk")}
              </span>
            ) : test !== "idle" && test !== "testing" ? (
              <span className="website-field-error" role="alert">
                {t(`printer.fail.${test}`)}
              </span>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}
