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
 * A quiet banner offering a new version, the Modar way (ADR-048 §5): updating is never required. Only a
 * manager sees it and decides: Update downloads it, "Restart and update" installs it. Later hides it until the
 * POS is next opened. Work goes on normally whatever is chosen.
 */
export function UpdateNotice({
  bridge = window.updates,
  state,
  canUpdate,
}: {
  bridge?: UpdatesBridge;
  state: UpdateState | null;
  /** Only a manager (the owner) chooses to update; cashiers never see the offer. */
  canUpdate: boolean;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (!state || !canUpdate) return null;
  const version = state.version ?? "";
  if (state.status === "idle" || state.status === "unavailable") return null;
  if (state.status === "available" && dismissed === version) return null;
  const run = (action: (bridge: UpdatesBridge) => Promise<boolean>) => {
    if (!bridge) return;
    setBusy(true);
    void action(bridge)
      .catch(() => false)
      .finally(() => setBusy(false));
  };
  const later = (
    <button type="button" className="button button--quiet" onClick={() => setDismissed(version)}>
      {t("update.later")}
    </button>
  );
  if (state.status === "available") {
    return (
      <div className="update-banner" role="status">
        <span>{state.failed ? t("update.failed") : t("update.availableBanner", { version })}</span>
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={() => run((b) => b.download())}
        >
          {state.failed ? t("update.tryAgain") : t("update.update")}
        </button>
        {later}
      </div>
    );
  }
  if (state.status === "downloading") {
    return (
      <div className="update-banner" role="status">
        <span>{t("update.downloading", { version, percent: state.percent })}</span>
      </div>
    );
  }
  return (
    <div className="update-banner" role="status">
      <span>
        {state.waitingForSync
          ? t("update.waitingBanner", { version })
          : t("update.readyBanner", { version })}
      </span>
      {state.waitingForSync ? null : (
        <button
          type="button"
          className="button button--quiet"
          disabled={busy}
          onClick={() => run((b) => b.installNow())}
        >
          {t("update.restartNow")}
        </button>
      )}
    </div>
  );
}
