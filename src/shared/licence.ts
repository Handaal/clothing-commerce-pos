import type { LicenseStatus } from "@shifted/clothing-commerce-sdk" with {
  "resolution-mode": "import",
};

/** This till computer's licence (ADR-048): its machine code, and the key Shifted made for it. */
export interface LicenceBridge {
  status(): Promise<LicenseStatus>;
  /** Checks the key on this computer and saves it. Rejects with "LICENSE_INVALID" for a wrong key. */
  activate(key: string): Promise<LicenseStatus>;
  /** The saved key, for creating the business (the server keeps it for the shop). */
  key(): Promise<string | null>;
}

export const LICENCE_IPC_CHANNELS = Object.freeze({
  status: "licence:status",
  activate: "licence:activate",
  key: "licence:key",
});
