import { mkdtemp, readFile, readdir, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { LocalBackups, filesToPrune, safePhotoPath } from "./local-backups";

async function setup(fetchImpl?: typeof fetch) {
  const data = await mkdtemp(path.join(os.tmpdir(), "zee-pos-data-"));
  const folder = await mkdtemp(path.join(os.tmpdir(), "zee-pos-backups-"));
  const backups = new LocalBackups(data, "https://shop.example", fetchImpl);
  return { backups, folder, data };
}

describe("backups on this computer", () => {
  it("starts with no folder and remembers this computer's own settings", async () => {
    const { backups, folder } = await setup();
    expect(await backups.settings()).toEqual({ folder: null, keepLast: 14 });
    expect(await backups.saveSettings({ folder, keepLast: 3 })).toEqual({ folder, keepLast: 3 });
    expect(await backups.settings()).toEqual({ folder, keepLast: 3 });
    await expect(backups.saveSettings({ folder: "relative\\path", keepLast: 3 })).rejects.toThrow();
  });

  it("saves a backup file, keeps only the newest N and never touches other files", async () => {
    const { backups, folder } = await setup();
    await backups.saveSettings({ folder, keepLast: 2 });
    await writeFile(path.join(folder, "zee-backup-20261201-030000.dump"), "old");
    await writeFile(path.join(folder, "zee-backup-20261202-030000.dump"), "old");
    await writeFile(path.join(folder, "notes.txt"), "mine");
    await backups.saveFile("zee-backup-20261216-030000.dump", new Uint8Array([1, 2, 3]));
    expect((await readdir(folder)).sort()).toEqual([
      "notes.txt",
      "zee-backup-20261202-030000.dump",
      "zee-backup-20261216-030000.dump",
    ]);
    expect(await backups.has("zee-backup-20261216-030000.dump")).toBe(true);
    expect(await backups.has("zee-backup-20261201-030000.dump")).toBe(false);
    await expect(backups.saveFile("../evil.dump", new Uint8Array([1]))).rejects.toThrow();
    await expect(
      backups.saveFile("zee-backup-20261217-030000.dump", new Uint8Array()),
    ).rejects.toThrow();
  });

  it("refuses to save before a folder is chosen", async () => {
    const { backups } = await setup();
    await expect(
      backups.saveFile("zee-backup-20261216-030000.dump", new Uint8Array([1])),
    ).rejects.toThrow("Choose a backup folder");
    expect(await backups.has("zee-backup-20261216-030000.dump")).toBe(false);
  });

  it("downloads only missing photos from the server's /media/ path and refuses unsafe paths", async () => {
    const asked: string[] = [];
    const fetchImpl = (async (url: string) => {
      asked.push(url);
      return url.endsWith("broken.webp")
        ? new Response("no", { status: 404 })
        : new Response(new Uint8Array([9, 9, 9]));
    }) as unknown as typeof fetch;
    const { backups, folder } = await setup(fetchImpl);
    await backups.saveSettings({ folder, keepLast: 2 });
    await mkdir(path.join(folder, "zee-photos", "p"), { recursive: true });
    await writeFile(path.join(folder, "zee-photos", "p", "have.webp"), "123");
    const result = await backups.copyPhotos([
      { path: "p/have.webp", sizeBytes: 3 },
      { path: "p/new photo.webp", sizeBytes: 3 },
      { path: "p/broken.webp", sizeBytes: 3 },
      { path: "../outside.webp", sizeBytes: 3 },
    ]);
    expect(result).toEqual({ copied: 1, failed: 2 });
    expect(asked).toEqual([
      "https://shop.example/media/p/new%20photo.webp",
      "https://shop.example/media/p/broken.webp",
    ]);
    expect(await readFile(path.join(folder, "zee-photos", "p", "new photo.webp"))).toEqual(
      Buffer.from([9, 9, 9]),
    );
  });

  it("checks paths and pruning on their own", () => {
    expect(safePhotoPath("a/b.webp")).toBe(path.join("a", "b.webp"));
    for (const bad of ["", "/a", "a/../b", "C:/x", "a\\b", "a//b"])
      expect(safePhotoPath(bad)).toBeNull();
    expect(
      filesToPrune(
        ["zee-backup-20261201-010000.dump", "x.dump", "zee-backup-20261202-010000.dump"],
        1,
      ),
    ).toEqual(["zee-backup-20261201-010000.dump"]);
  });
});
