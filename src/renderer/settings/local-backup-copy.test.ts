import type { BackupStatus } from "@shifted/clothing-commerce-sdk";
import { describe, expect, it, vi } from "vitest";

import type { LocalBackupsBridge } from "../../shared/local-backups";
import { copyNewestBackupToThisComputer, newestBackup } from "./local-backup-copy";

const run = (fileName: string | null, ok = true) => ({
  id: "a0000000-0000-4000-8000-000000000001",
  trigger: "automatic" as const,
  startedAt: "2026-12-16T03:00:00.000Z",
  finishedAt: "2026-12-16T03:00:05.000Z",
  ok,
  fileName,
  sizeBytes: ok ? 10 : null,
  error: ok ? null : "x",
});

function status(
  hosted: boolean,
  runs = [run(null, false), run("zee-backup-20261216-030000.dump")],
): BackupStatus {
  return { settings: { enabled: true, folder: null, keepLast: 14 }, available: true, hosted, runs };
}

function bridge(folder: string | null, has = false): LocalBackupsBridge {
  return {
    settings: vi.fn(async () => ({ folder, keepLast: 14 })),
    saveSettings: vi.fn(),
    has: vi.fn(async () => has),
    saveFile: vi.fn(async () => undefined),
    copyPhotos: vi.fn(async () => ({ copied: 2, failed: 0 })),
  };
}

function client(current: BackupStatus) {
  return {
    getBackupStatus: vi.fn(async () => current),
    downloadBackupFile: vi.fn(async () => new Uint8Array([1, 2])),
    listBackupPhotos: vi.fn(async () => ({ photos: [{ path: "p/a.webp", sizeBytes: 3 }] })),
  };
}

describe("copying the server's newest backup to this computer", () => {
  it("picks the newest good backup", () => {
    expect(newestBackup(status(true))).toBe("zee-backup-20261216-030000.dump");
    expect(newestBackup(status(true, [run(null, false)]))).toBeNull();
  });

  it("downloads the newest backup and the photos into this computer's folder", async () => {
    const c = client(status(true));
    const b = bridge("D:\\ZeeBackups");
    expect(await copyNewestBackupToThisComputer(c, b)).toEqual({
      kind: "copied",
      fileName: "zee-backup-20261216-030000.dump",
      fresh: true,
      photos: { copied: 2, failed: 0 },
    });
    expect(c.downloadBackupFile).toHaveBeenCalledWith("zee-backup-20261216-030000.dump");
    expect(b.saveFile).toHaveBeenCalledWith(
      "zee-backup-20261216-030000.dump",
      new Uint8Array([1, 2]),
    );
    expect(b.copyPhotos).toHaveBeenCalledWith([{ path: "p/a.webp", sizeBytes: 3 }]);
  });

  it("does not download a backup the folder already holds, but still brings photos up to date", async () => {
    const c = client(status(true));
    const b = bridge("D:\\ZeeBackups", true);
    expect(await copyNewestBackupToThisComputer(c, b)).toMatchObject({
      kind: "copied",
      fresh: false,
    });
    expect(c.downloadBackupFile).not.toHaveBeenCalled();
    expect(b.copyPhotos).toHaveBeenCalled();
  });

  it("does nothing when the server is on the shop's computer, no folder is chosen, or no backup exists", async () => {
    expect(await copyNewestBackupToThisComputer(client(status(false)), bridge("D:\\x"))).toEqual({
      kind: "not-hosted",
    });
    expect(await copyNewestBackupToThisComputer(client(status(true)), bridge(null))).toEqual({
      kind: "no-folder",
    });
    expect(await copyNewestBackupToThisComputer(client(status(true, [])), bridge("D:\\x"))).toEqual(
      { kind: "nothing-yet" },
    );
  });
});
