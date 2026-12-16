import type { BackupStatus, TenantCommerceClient } from "@shifted/clothing-commerce-sdk";

import type { LocalBackupsBridge, LocalPhotoResult } from "../../shared/local-backups";

export type BackupCopyClient = Pick<
  TenantCommerceClient,
  "getBackupStatus" | "downloadBackupFile" | "listBackupPhotos"
>;

export type BackupCopyResult =
  | { readonly kind: "not-hosted" }
  | { readonly kind: "no-folder" }
  | { readonly kind: "nothing-yet" }
  | {
      readonly kind: "copied";
      /** The backup now in this computer's folder; `fresh` = downloaded just now. */
      readonly fileName: string;
      readonly fresh: boolean;
      readonly photos: LocalPhotoResult;
    };

/** The newest good backup the server keeps, if any. */
export function newestBackup(status: BackupStatus): string | null {
  return status.runs.find((run) => run.ok && run.fileName)?.fileName ?? null;
}

/**
 * SDK 0.83, hosted server: brings this computer's backup folder up to date with the server: the newest
 * backup (if the folder does not hold it yet) and every photo it lacks. Needs settings.manage; for anyone
 * else the server refuses and the caller ignores it.
 */
export async function copyNewestBackupToThisComputer(
  client: BackupCopyClient,
  bridge: LocalBackupsBridge,
  known?: BackupStatus,
): Promise<BackupCopyResult> {
  const status = known ?? (await client.getBackupStatus());
  if (!status.hosted) return { kind: "not-hosted" };
  if (!(await bridge.settings()).folder) return { kind: "no-folder" };
  const fileName = newestBackup(status);
  if (!fileName) return { kind: "nothing-yet" };
  const fresh = !(await bridge.has(fileName));
  if (fresh) await bridge.saveFile(fileName, await client.downloadBackupFile(fileName));
  const photos = await bridge.copyPhotos((await client.listBackupPhotos()).photos);
  return { kind: "copied", fileName, fresh, photos };
}
