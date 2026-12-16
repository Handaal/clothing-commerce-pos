import {
  ApiHttpError,
  type CommerceClient,
  type LicenseStatus,
} from "@shifted/clothing-commerce-sdk";

/**
 * This till's licence (ADR-048), read from the main process, in the shape the licence screens already use.
 * Works offline: the key is checked on this computer. A wrong key rejects as a 422 LICENSE_INVALID, like the
 * server did before.
 */
export type LicenceClient = Pick<CommerceClient, "getLicenseStatus" | "activateLicense"> & {
  readonly savedKey: () => Promise<string | null>;
};

export function createLocalLicenceClient(
  bridge: Window["licence"] = typeof window === "undefined" ? undefined : window.licence,
): LicenceClient | null {
  if (!bridge) return null;
  return {
    getLicenseStatus: () => bridge.status(),
    activateLicense: async ({ key }): Promise<LicenseStatus> => {
      try {
        return await bridge.activate(key);
      } catch {
        throw new ApiHttpError(
          "That activation key is not valid for this computer.",
          422,
          "LICENSE_INVALID",
          null,
        );
      }
    },
    savedKey: () => bridge.key(),
  };
}
