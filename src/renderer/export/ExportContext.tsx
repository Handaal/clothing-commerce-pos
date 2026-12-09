import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import type { ExportPayload } from "./export";

/** Builds the open desk's export from its current data (filters, tab, period); null = nothing to export. */
export type ExportBuilder = () => ExportPayload | null;

interface ExportRegistry {
  builder: ExportBuilder | null;
  register: (builder: ExportBuilder | null) => void;
}

const ExportContext = createContext<ExportRegistry>({ builder: null, register: () => {} });

/**
 * Holds the export builder of the desk on screen, so the shell header can show one "Export" menu
 * (PDF / Excel) for whichever desk registered — like shifted-cafe-v2's per-page Export button.
 */
export function ExportProvider({ children }: { children: ReactNode }) {
  const [builder, setBuilder] = useState<ExportBuilder | null>(null);
  const register = useCallback((next: ExportBuilder | null) => setBuilder(() => next), []);
  return <ExportContext.Provider value={{ builder, register }}>{children}</ExportContext.Provider>;
}

export function useExportBuilder(): ExportBuilder | null {
  return useContext(ExportContext).builder;
}

/**
 * A desk offers its data for export while mounted. The latest `build` is always used (it reads the
 * desk's current state at click time), without re-registering on every render.
 */
export function useExportSource(build: ExportBuilder | null): void {
  const { register } = useContext(ExportContext);
  const latest = useRef(build);
  useLayoutEffect(() => {
    latest.current = build;
  });
  const enabled = build !== null;
  useEffect(() => {
    if (!enabled) {
      register(null);
      return;
    }
    register(() => latest.current?.() ?? null);
    return () => register(null);
  }, [enabled, register]);
}
