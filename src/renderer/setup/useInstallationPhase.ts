import type { CommerceClient, InstallationPhase } from "@shifted/clothing-commerce-sdk";
import { useCallback, useEffect, useState } from "react";

/**
 * "unknown": the service couldn't be asked. The till then behaves normally and never offers setup, and keeps
 * asking quietly, so a till switched on before the network or the server still finds setup when it can.
 */
export type SetupPhase = InstallationPhase | "checking" | "unknown";

const COMPLETED_KEY = "pos.setupCompleted";
/** A till with no connection must reach its sign-in quickly, so a slow answer stops holding the screen. */
const CHECK_LIMIT_MS = 4_000;
const RETRY_MS = 15_000;

/**
 * Where the one-time setup stands. A till that has already seen setup finish opens straight away and only
 * double-checks in the background.
 */
export function useInstallationPhase(client: CommerceClient | null) {
  const [phase, setPhase] = useState<SetupPhase>(() =>
    window.localStorage.getItem(COMPLETED_KEY) === "1" ? "completed" : "checking",
  );
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!client) return;
    let active = true;
    const settle = () => setPhase((current) => (current === "checking" ? "unknown" : current));
    const timer = setTimeout(settle, CHECK_LIMIT_MS);
    client
      .getInstallationSetup()
      .then((answer) => {
        if (!active) return;
        if (answer.phase === "completed") window.localStorage.setItem(COMPLETED_KEY, "1");
        else window.localStorage.removeItem(COMPLETED_KEY);
        setPhase(answer.phase);
      })
      .catch(() => {
        if (active) settle();
      })
      .finally(() => clearTimeout(timer));
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [client, nonce]);
  useEffect(() => {
    if (!client || phase !== "unknown") return;
    const retry = setTimeout(() => setNonce((value) => value + 1), RETRY_MS);
    return () => clearTimeout(retry);
  }, [client, phase, nonce]);
  const recheck = useCallback(() => setNonce((value) => value + 1), []);
  return { phase, recheck };
}
