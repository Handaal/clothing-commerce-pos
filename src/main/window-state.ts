import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/** How the till's window was left, so it opens the same way next time. */
export interface WindowState {
  readonly maximized: boolean;
  readonly bounds: {
    readonly x?: number;
    readonly y?: number;
    readonly width: number;
    readonly height: number;
  };
}

export interface ScreenArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A till fills the screen until someone chooses otherwise. */
const FIRST_RUN: WindowState = { maximized: true, bounds: { width: 1080, height: 720 } };

const whole = (value: unknown): value is number => Number.isSafeInteger(value);

/** Reads a saved state; anything damaged, or on a screen that is gone, falls back to a safe one. */
export function parseWindowState(text: string | null, screens: readonly ScreenArea[]): WindowState {
  if (text === null) return FIRST_RUN;
  try {
    const saved = JSON.parse(text) as Partial<WindowState> | null;
    const bounds = saved?.bounds;
    if (!bounds || !whole(bounds.width) || !whole(bounds.height)) return FIRST_RUN;
    const size = { width: Math.max(720, bounds.width), height: Math.max(480, bounds.height) };
    const { x, y } = bounds;
    const visible =
      whole(x) &&
      whole(y) &&
      screens.some(
        (area) =>
          x + size.width > area.x + 80 &&
          x < area.x + area.width - 80 &&
          y >= area.y - 10 &&
          y < area.y + area.height - 80,
      );
    return {
      maximized: saved.maximized === true,
      bounds: visible ? { ...size, x, y } : size,
    };
  } catch {
    return FIRST_RUN;
  }
}

export class WindowStateStore {
  private readonly file: string;
  constructor(directory: string) {
    this.file = path.join(directory, "window-state.json");
  }
  read(screens: readonly ScreenArea[]): WindowState {
    let text: string | null = null;
    try {
      text = readFileSync(this.file, "utf8");
    } catch {
      // No saved state yet.
    }
    return parseWindowState(text, screens);
  }
  write(state: WindowState): void {
    try {
      writeFileSync(this.file, JSON.stringify(state));
    } catch {
      // Remembering the window is a convenience; never let it stop the till from closing.
    }
  }
}
