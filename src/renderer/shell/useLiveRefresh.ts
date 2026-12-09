import { useEffect, useRef } from "react";

const LIVE_REFRESH_MS = 60_000;

/**
 * Keeps an open list in step with the website, Admin Mobile and the other tills: `reread` runs every
 * minute while the window is visible and when staff come back to it. It must update quietly (no
 * skeleton, no error) and never touch something being edited.
 */
export function useLiveRefresh(reread: () => void): void {
  const latest = useRef(reread);
  useEffect(() => {
    latest.current = reread;
  }, [reread]);
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== "hidden") latest.current();
    };
    const timer = window.setInterval(tick, LIVE_REFRESH_MS);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, []);
}
