import { commerceApiBaseUrl } from "../config";

// "Export logs" (like the Modar cafe POS's Support → Export logs): one JSON file the owner can send to
// whoever looks after the system when something goes wrong. It holds what this till knows about itself:
// versions, the activity log of the last 14 days, the offline sync state and drawer counts not yet sent.
// It never holds a password, PIN, token or key; those stay in the main process and are not readable here.

const DAYS = 14;

async function settle<T>(
  read: () => Promise<T> | T | undefined,
): Promise<T | { error: string } | null> {
  try {
    const value = await read();
    return value === undefined ? null : value;
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

export async function buildSupportBundle(): Promise<Uint8Array> {
  const from = new Date(Date.now() - DAYS * 24 * 60 * 60 * 1000).toISOString();
  const bundle = {
    kind: "zee-pos-support-bundle",
    createdAt: new Date().toISOString(),
    till: {
      platform: window.foundation?.platform ?? null,
      versions: window.foundation?.versions ?? null,
      apiHost: (() => {
        try {
          return new URL(commerceApiBaseUrl()).host;
        } catch {
          return null;
        }
      })(),
      language: document.documentElement.lang || null,
      online: navigator.onLine,
    },
    printer: await settle(() => window.printing?.getPrinter()),
    offlineSync: await settle(() => window.offline?.getSyncStatus()),
    cashDrawerWaiting: await settle(async () =>
      (await window.cashDrawer?.pending())?.map((shift) => ({
        id: shift.id,
        openedAt: shift.openedAt,
        closedAt: shift.closedAt,
        openSynced: Boolean(shift.openSyncedAt),
        closeSynced: Boolean(shift.closeSyncedAt),
        lastSyncError: shift.lastSyncError,
      })),
    ),
    activity: await settle(async () => (await window.activity.list({ from, limit: 5000 })).items),
  };
  return new TextEncoder().encode(JSON.stringify(bundle, null, 2));
}

export function supportBundleFileName(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `zee-pos-logs ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(
    now.getHours(),
  )}${pad(now.getMinutes())}`;
}
