import type { BackupStatus, TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import { useCallback, useEffect, useState } from "react";

import { classifyCommerceError } from "../commerce/errors";
import { formatDateTime } from "../format";
import { useI18n } from "../shell/i18n";
import { SaveBar } from "../shell/SaveBar";
import { SkeletonLines } from "../shell/Skeleton";
import { useToast } from "../shell/Toast";
import type { LocalBackupSettings } from "../../shared/local-backups";
import { copyNewestBackupToThisComputer } from "./local-backup-copy";
import { buildSupportBundle, supportBundleFileName } from "./support-bundle";

/**
 * Settings → Backups & logs (SDK 0.71, copied from the Modar cafe POS). Automatic backups: the API copies
 * the whole database into a folder on the computer it runs on, once a day, and keeps the last N copies;
 * "Back up now" makes one straight away. "Export logs" saves this till's support file.
 *
 * SDK 0.83, hosted server (`status.hosted`): the server keeps its own backups, and this computer keeps a
 * copy of the newest one, with every photo, in a folder chosen here (per computer, kept by the main
 * process). "Back up now" makes one on the server and saves it here straight away; while a manager is
 * signed in, useAutoBackupCopy checks every hour.
 */
export function BackupsPanel({
  client,
}: {
  client: Pick<
    TenantCommerceClient,
    | "getBackupStatus"
    | "runBackup"
    | "updateBusinessSettings"
    | "downloadBackupFile"
    | "listBackupPhotos"
  >;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [folder, setFolder] = useState("");
  const [keepLast, setKeepLast] = useState("14");
  const [busy, setBusy] = useState<"save" | "run" | "logs" | null>(null);
  const bridge = window.localBackups;
  const [local, setLocal] = useState<LocalBackupSettings | null>(null);
  const [localFolder, setLocalFolder] = useState("");
  const [localKeep, setLocalKeep] = useState("14");
  const [savedHere, setSavedHere] = useState<ReadonlySet<string>>(new Set());

  const applyLocal = useCallback((next: LocalBackupSettings) => {
    setLocal(next);
    setLocalFolder(next.folder ?? "");
    setLocalKeep(String(next.keepLast));
  }, []);

  /** Which of the listed backups this computer's folder holds. */
  const checkSavedHere = useCallback(
    async (next: BackupStatus) => {
      if (!next.hosted || !bridge) return;
      const names = next.runs.flatMap((run) => (run.ok && run.fileName ? [run.fileName] : []));
      const present = await Promise.all(names.map((name) => bridge.has(name)));
      setSavedHere(new Set(names.filter((_, i) => present[i])));
    },
    [bridge],
  );

  const apply = useCallback(
    (next: BackupStatus) => {
      setStatus(next);
      setEnabled(next.settings.enabled);
      setFolder(next.settings.folder ?? "");
      setKeepLast(String(next.settings.keepLast));
      void checkSavedHere(next);
    },
    [checkSavedHere],
  );

  const load = useCallback(async () => {
    setError(null);
    try {
      const [next, localSettings] = await Promise.all([
        client.getBackupStatus(),
        bridge ? bridge.settings() : Promise.resolve(null),
      ]);
      if (localSettings) applyLocal(localSettings);
      apply(next);
    } catch (err) {
      setError(classifyCommerceError(err).message);
    }
  }, [apply, applyLocal, bridge, client]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading transition for an external read
    void load();
  }, [load]);

  const hosted = status?.hosted === true;
  const keep = Number(keepLast);
  const validCount = (n: number) => Number.isInteger(n) && n >= 1 && n <= 365;
  const keepValid = validCount(keep);
  const localKeepNumber = Number(localKeep);
  const serverDirty =
    status !== null &&
    (enabled !== status.settings.enabled ||
      (!hosted && folder.trim() !== (status.settings.folder ?? "")) ||
      keep !== status.settings.keepLast);
  const localDirty =
    hosted &&
    local !== null &&
    (localFolder.trim() !== (local.folder ?? "") || localKeepNumber !== local.keepLast);
  const dirty = serverDirty || localDirty;

  async function save() {
    if (
      !keepValid ||
      (!hosted && enabled && !folder.trim()) ||
      (localDirty && !validCount(localKeepNumber))
    ) {
      toast.error(t("backups.invalid"));
      return;
    }
    setBusy("save");
    try {
      if (serverDirty)
        await client.updateBusinessSettings({
          idempotencyKey: crypto.randomUUID(),
          backup: {
            enabled,
            // On a hosted server the folder belongs to each computer, not to the business.
            folder: hosted ? (status?.settings.folder ?? null) : folder.trim() || null,
            keepLast: keep,
          },
        });
      if (localDirty && bridge)
        applyLocal(
          await bridge.saveSettings({
            folder: localFolder.trim() || null,
            keepLast: localKeepNumber,
          }),
        );
      await load();
      toast.success(t("backups.saved"));
    } catch (err) {
      toast.error(classifyCommerceError(err).message);
    } finally {
      setBusy(null);
    }
  }

  async function runNow() {
    setBusy("run");
    try {
      const next = await client.runBackup();
      apply(next);
      if (!next.hosted || !bridge) {
        toast.success(t("backups.done"));
      } else {
        try {
          const copy = await copyNewestBackupToThisComputer(client, bridge, next);
          if (copy.kind === "copied") {
            await checkSavedHere(next);
            if (copy.photos.failed > 0)
              toast.error(t("backups.copiedSome", { count: copy.photos.failed }));
            else toast.success(t("backups.copied"));
          } else
            toast.success(t(copy.kind === "no-folder" ? "backups.noLocalFolder" : "backups.done"));
        } catch {
          toast.error(t("backups.copyFailed"));
        }
      }
    } catch (err) {
      toast.error(classifyCommerceError(err).message);
      await load();
    } finally {
      setBusy(null);
    }
  }

  async function exportLogs() {
    const save = window.view?.saveExport;
    if (!save) return;
    setBusy("logs");
    try {
      const result = await save({
        fileName: supportBundleFileName(),
        kind: "json",
        bytes: await buildSupportBundle(),
      });
      if (result.saved) toast.success(t("backups.logsSaved"));
    } catch {
      toast.error(t("backups.logsFailed"));
    } finally {
      setBusy(null);
    }
  }

  const sizeLabel = (bytes: number | null) =>
    bytes === null
      ? "—"
      : bytes >= 1024 * 1024
        ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
        : `${Math.max(1, Math.round(bytes / 1024))} KB`;

  return (
    <div className="staff-grid">
      <section className="staff-card">
        <div className="staff-card__head">
          <h2>{t("backups.title")}</h2>
        </div>
        <p className="muted">{t(hosted ? "backups.hostedIntro" : "backups.intro")}</p>
        {error ? (
          <div className="notice notice--error" role="alert">
            <span>{error}</span>
            <button className="button button--quiet" onClick={() => void load()}>
              {t("common.retry")}
            </button>
          </div>
        ) : !status ? (
          <SkeletonLines lines={5} label={t("backups.loading")} />
        ) : (
          <>
            {!status.available ? (
              <p className="notice notice--warning" role="status">
                {t("backups.unavailable")}
              </p>
            ) : null}
            <label className="field settings-check">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              {t("backups.enabled")}
            </label>
            {hosted ? null : (
              <label className="field">
                {t("backups.folder")}
                <div className="backups-folder">
                  <input
                    value={folder}
                    maxLength={500}
                    placeholder="C:\\ZeeBackups"
                    onChange={(event) => setFolder(event.target.value)}
                  />
                  {window.view?.chooseFolder ? (
                    <button
                      type="button"
                      className="button button--quiet"
                      onClick={() =>
                        void window.view?.chooseFolder?.().then((chosen) => {
                          if (chosen) setFolder(chosen);
                        })
                      }
                    >
                      {t("backups.choose")}
                    </button>
                  ) : null}
                </div>
                <small className="insight-hint">{t("backups.folderHint")}</small>
              </label>
            )}
            <label className="field">
              {t(hosted ? "backups.serverKeep" : "backups.keepLast")}
              <input
                type="number"
                min={1}
                max={365}
                value={keepLast}
                onChange={(event) => setKeepLast(event.target.value)}
              />
            </label>
            {hosted && bridge ? (
              <>
                <h3>{t("backups.localTitle")}</h3>
                <label className="field">
                  {t("backups.localFolder")}
                  <div className="backups-folder">
                    <input
                      value={localFolder}
                      maxLength={500}
                      placeholder="D:\\ZeeBackups"
                      onChange={(event) => setLocalFolder(event.target.value)}
                    />
                    {window.view?.chooseFolder ? (
                      <button
                        type="button"
                        className="button button--quiet"
                        onClick={() =>
                          void window.view?.chooseFolder?.().then((chosen) => {
                            if (chosen) setLocalFolder(chosen);
                          })
                        }
                      >
                        {t("backups.choose")}
                      </button>
                    ) : null}
                  </div>
                  <small className="insight-hint">{t("backups.localHint")}</small>
                </label>
                <label className="field">
                  {t("backups.localKeep")}
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={localKeep}
                    onChange={(event) => setLocalKeep(event.target.value)}
                  />
                </label>
              </>
            ) : null}
            <div className="cash-drawer-close__actions">
              <button
                type="button"
                className="button button--quiet"
                disabled={
                  busy !== null ||
                  !status.available ||
                  (!hosted && !status.settings.folder) ||
                  dirty
                }
                title={dirty ? t("backups.saveFirst") : undefined}
                onClick={() => void runNow()}
              >
                {busy === "run" ? t("backups.running") : t("backups.runNow")}
              </button>
            </div>
            <h3>{t("backups.history")}</h3>
            {status.runs.length === 0 ? (
              <p className="muted">{t("backups.none")}</p>
            ) : (
              <ul className="cash-move-list">
                {status.runs.map((run) => (
                  <li key={run.id}>
                    <span className={`pill pill--${run.ok ? "good" : "bad"}`}>
                      {run.ok ? t("backups.ok") : t("backups.failed")}
                    </span>{" "}
                    {formatDateTime(run.startedAt, locale)} ·{" "}
                    {run.trigger === "automatic" ? t("backups.auto") : t("backups.manual")}
                    {run.ok ? (
                      <span className="muted">
                        {" "}
                        · {run.fileName} · {sizeLabel(run.sizeBytes)}
                        {run.fileName && savedHere.has(run.fileName) ? (
                          <>
                            {" "}
                            <span className="pill pill--good">{t("backups.onThisPc")}</span>
                          </>
                        ) : null}
                      </span>
                    ) : (
                      <span className="muted"> · {run.error}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      <section className="staff-card">
        <div className="staff-card__head">
          <h2>{t("backups.logsTitle")}</h2>
        </div>
        <p className="muted">{t("backups.logsIntro")}</p>
        <button
          type="button"
          className="button button--quiet"
          disabled={busy !== null || !window.view?.saveExport}
          onClick={() => void exportLogs()}
        >
          {busy === "logs" ? t("backups.logsSaving") : t("backups.logsButton")}
        </button>
      </section>
      <SaveBar
        dirty={dirty}
        busy={busy !== null}
        onSave={() => void save()}
        onDiscard={() => {
          if (status) apply(status);
          if (local) applyLocal(local);
        }}
      />
    </div>
  );
}
