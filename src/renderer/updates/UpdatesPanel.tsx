import { useState } from "react";

import type { UpdateCheckOutcome, UpdatesBridge } from "../../shared/updates";
import { formatDateTime } from "../format";
import { useI18n } from "../shell/i18n";
import { useUpdateState } from "./UpdateNotice";

/**
 * Settings → Updates, the Modar way: this till's version and a "Check for updates" button for a till that
 * stays open all day (it also looks by itself on start and every 4 hours). Checking never downloads
 * anything; Update downloads the new version and "Restart and update" installs it once every offline sale
 * has been sent. Not updating is always fine.
 */
export function UpdatesPanel({ bridge = window.updates }: { bridge?: UpdatesBridge }) {
  const { t, locale } = useI18n();
  const state = useUpdateState(bridge);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<UpdateCheckOutcome | null>(null);

  if (!bridge) {
    return (
      <section className="staff-card">
        <div className="staff-card__head">
          <h2>{t("updates.title")}</h2>
        </div>
        <p className="muted">{t("updates.outcome.unavailable")}</p>
      </section>
    );
  }

  const check = () => {
    setChecking(true);
    setOutcome(null);
    void bridge
      .checkNow()
      .catch((): UpdateCheckOutcome => "offline")
      .then(setOutcome)
      .finally(() => setChecking(false));
  };
  const run = (action: (b: UpdatesBridge) => Promise<boolean>) => {
    setBusy(true);
    void action(bridge)
      .catch(() => false)
      .finally(() => setBusy(false));
  };

  const version = state?.version ?? "";
  const message =
    // Once the download starts, its own progress line replaces "is available".
    outcome === null || (outcome === "available" && state?.status !== "available")
      ? null
      : outcome === "available"
        ? t("updates.outcome.available", { version })
        : t(`updates.outcome.${outcome}`);

  return (
    <section className="staff-card" data-testid="updates-panel">
      <div className="staff-card__head">
        <h2>{t("updates.title")}</h2>
      </div>
      <dl className="updates-facts">
        <div>
          <dt>{t("updates.thisVersion")}</dt>
          <dd data-testid="updates-current-version">{state?.currentVersion ?? "—"}</dd>
        </div>
        <div>
          <dt>{t("updates.lastChecked")}</dt>
          <dd data-testid="updates-last-checked">
            {state?.lastCheckedAt
              ? formatDateTime(state.lastCheckedAt, locale)
              : t("updates.never")}
          </dd>
        </div>
      </dl>
      <p className="muted">{t("updates.hint")}</p>
      <div className="button-row updates-actions">
        <button
          type="button"
          className="button"
          disabled={checking || state?.status === "unavailable"}
          data-testid="updates-check"
          onClick={check}
        >
          {checking ? t("updates.checking") : t("updates.check")}
        </button>
        {state?.status === "available" ? (
          <button
            type="button"
            className="button button--complete"
            disabled={busy}
            data-testid="updates-download"
            onClick={() => run((b) => b.download())}
          >
            {state.failed ? t("update.tryAgain") : t("update.update")}
          </button>
        ) : null}
        {state?.status === "ready" && !state.waitingForSync ? (
          <button
            type="button"
            className="button button--complete"
            disabled={busy}
            data-testid="updates-install"
            onClick={() => run((b) => b.installNow())}
          >
            {t("update.restartNow")}
          </button>
        ) : null}
      </div>
      {message ? (
        <p
          className={`notice${outcome === "offline" ? " notice--error" : ""}`}
          role="status"
          data-testid="updates-outcome"
        >
          {message}
        </p>
      ) : null}
      {state?.status === "available" && state.failed ? (
        <p className="notice notice--error" role="status">
          {t("update.failed")}
        </p>
      ) : null}
      {state?.status === "downloading" ? (
        <p className="notice" role="status" data-testid="updates-progress">
          {t("update.downloading", { version, percent: state.percent })}
        </p>
      ) : null}
      {state?.status === "ready" ? (
        <p className="notice" role="status">
          {state.waitingForSync
            ? t("update.waitingBanner", { version })
            : t("update.readyBanner", { version })}
        </p>
      ) : null}
    </section>
  );
}
