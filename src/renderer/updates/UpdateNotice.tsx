import { useEffect, useState } from "react";

import type { UpdateState, UpdatesBridge } from "../../shared/updates";
import { useI18n } from "../shell/i18n";

/** The POS's update state from the main process (ADR-048); null where there is no bridge (tests, browser). */
export function useUpdateState(bridge: UpdatesBridge | undefined = window.updates) {
  const [state, setState] = useState<UpdateState | null>(null);
  useEffect(() => {
    if (!bridge) return;
    let active = true;
    void bridge
      .getState()
      .then((next) => {
        if (active) setState(next);
      })
      .catch(() => undefined);
    const stop = bridge.onChange(setState);
    return () => {
      active = false;
      stop();
    };
  }, [bridge]);
  return state;
}

/**
 * A quiet banner when an update is ready, and a full screen when the server says this POS is too old
 * (426 CLIENT_UPGRADE_REQUIRED): then nothing else works until the update is installed.
 */
export function UpdateNotice({
  bridge = window.updates,
  state: given,
}: {
  bridge?: UpdatesBridge;
  state?: UpdateState | null;
}) {
  const { t } = useI18n();
  const live = useUpdateState(given === undefined ? bridge : undefined);
  const state = given === undefined ? live : given;
  const [busy, setBusy] = useState(false);
  if (!state) return null;
  const restart = () => {
    if (!bridge) return;
    setBusy(true);
    void bridge.installNow().finally(() => setBusy(false));
  };
  const version = state.version ?? "";
  if (state.required) {
    return (
      <main className="licence-screen" role="alertdialog" aria-labelledby="update-required-title">
        <section className="staff-card licence-screen__card">
          <h1 id="update-required-title">{t("update.requiredTitle")}</h1>
          <p className="muted">{t("update.requiredBody")}</p>
          <p>
            {state.status === "ready"
              ? state.waitingForSync
                ? t("update.requiredWaiting")
                : t("update.requiredReady")
              : state.status === "downloading"
                ? t("update.requiredDownloading", { percent: state.percent })
                : t("update.requiredManual")}
          </p>
          {state.status === "ready" && !state.waitingForSync ? (
            <button type="button" className="button" disabled={busy} onClick={restart}>
              {t("update.restartNow")}
            </button>
          ) : null}
        </section>
      </main>
    );
  }
  if (state.status !== "ready") return null;
  return (
    <div className="update-banner" role="status">
      <span>
        {state.waitingForSync
          ? t("update.waitingBanner", { version })
          : t("update.readyBanner", { version })}
      </span>
      {state.waitingForSync ? null : (
        <button type="button" className="button button--quiet" disabled={busy} onClick={restart}>
          {t("update.restartNow")}
        </button>
      )}
    </div>
  );
}
