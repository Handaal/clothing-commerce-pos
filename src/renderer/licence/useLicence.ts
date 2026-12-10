import type { CommerceClient, LicenseStatus } from "@shifted/clothing-commerce-sdk";
import { useCallback, useEffect, useState } from "react";

const RECHECK_MS = 60 * 60 * 1000;

/**
 * The shop's licence as the server sees it (SDK 0.72). Null until known, and while the server can't be
 * reached: a till that is offline keeps selling offline, and the server enforces the licence anyway.
 */
export function useLicence(client: Pick<CommerceClient, "getLicenseStatus"> | null) {
  const [status, setStatus] = useState<LicenseStatus | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!client) return;
    let active = true;
    const read = () =>
      client
        .getLicenseStatus()
        .then((next) => {
          if (active) setStatus(next);
        })
        .catch(() => undefined);
    void read();
    const timer = setInterval(() => void read(), RECHECK_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [client, nonce]);
  const recheck = useCallback(() => setNonce((value) => value + 1), []);
  return { status, setStatus, recheck };
}
