import type { ActivityBridge } from "../shared/activity";
import type { CashDrawerBridge } from "../shared/cash-drawer";
import type { OfflineBridge } from "../shared/offline";
import type { PosAuthBridge } from "../shared/pos-auth";
import type { LicenceBridge } from "../shared/licence";
import type { LocalBackupsBridge } from "../shared/local-backups";
import type { UpdatesBridge } from "../shared/updates";
import type { PrintingBridge } from "../shared/printing";
import type { PosSessionBridge } from "../shared/pos-session";
import type { ReturnsBridge } from "../shared/returns";
import type { SalesBridge } from "../shared/sales";

declare global {
  interface ImportMetaEnv {
    readonly COMMERCE_API_URL?: string;
    readonly COMMERCE_MEDIA_BASE_URL?: string;
  }

  interface Window {
    readonly foundation: {
      readonly platform: string;
      readonly versions: Readonly<{ electron: string; chrome: string }>;
    };
    readonly view?: {
      readonly setZoom: (factor: number) => void;
      readonly setNativeTheme?: (theme: "light" | "dark") => Promise<void>;
      readonly saveExport?: (request: {
        fileName: string;
        kind: "pdf" | "xlsx" | "json";
        bytes: Uint8Array;
      }) => Promise<{ saved: boolean; filePath?: string }>;
      readonly chooseFolder?: () => Promise<string | null>;
    };
    readonly printing?: PrintingBridge;
    readonly licence?: LicenceBridge;
    readonly localBackups?: LocalBackupsBridge;
    readonly updates?: UpdatesBridge;
    readonly offline: OfflineBridge;
    readonly returns: ReturnsBridge;
    readonly sales: SalesBridge;
    readonly activity: ActivityBridge;
    readonly cashDrawer?: CashDrawerBridge;
    readonly posAuth?: PosAuthBridge;
    readonly posSession?: PosSessionBridge;
  }
}

export {};
