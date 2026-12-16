import type { TenantCommerceClient } from "@shifted/clothing-commerce-sdk";
import { useEffect } from "react";

import { copyNewestBackupToThisComputer, type BackupCopyClient } from "./local-backup-copy";

const FIRST_CHECK_MS = 60 * 1000;
const EVERY_MS = 60 * 60 * 1000;

/**
 * SDK 0.83, hosted server (like Modar's automatic backup, which checks at start and then hourly): while
 * someone who may manage settings is signed in, this computer's backup folder is kept up to date with the
 * newest server backup and the photos. Quiet: a refusal, no folder or no network simply waits for the
 * next check; Settings → Backups shows what was copied.
 */
export function useAutoBackupCopy(
  client: (BackupCopyClient & Pick<TenantCommerceClient, "tenantId">) | null,
  enabled: boolean,
): void {
  useEffect(() => {
    const bridge = window.localBackups;
    if (!client || !enabled || !bridge) return;
    let running = false;
    const check = () => {
      if (running) return;
      running = true;
      void copyNewestBackupToThisComputer(client, bridge)
        .catch(() => undefined)
        .finally(() => {
          running = false;
        });
    };
    const first = window.setTimeout(check, FIRST_CHECK_MS);
    const every = window.setInterval(check, EVERY_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [client, enabled]);
}
