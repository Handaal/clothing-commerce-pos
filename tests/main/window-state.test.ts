import { describe, expect, it } from "vitest";

import { parseWindowState } from "../../src/main/window-state";

const screen = [{ x: 0, y: 0, width: 1920, height: 1040 }];

describe("remembering the till's window", () => {
  it("fills the screen the first time and when the file is damaged", () => {
    expect(parseWindowState(null, screen).maximized).toBe(true);
    expect(parseWindowState("{oops", screen).maximized).toBe(true);
    expect(parseWindowState("null", screen).maximized).toBe(true);
  });
  it("comes back where it was left", () => {
    const saved = { maximized: false, bounds: { x: 100, y: 50, width: 1200, height: 800 } };
    expect(parseWindowState(JSON.stringify(saved), screen)).toEqual(saved);
  });
  it("never opens on a screen that is no longer there", () => {
    const saved = { maximized: false, bounds: { x: 2500, y: 50, width: 1200, height: 800 } };
    expect(parseWindowState(JSON.stringify(saved), screen).bounds).toEqual({
      width: 1200,
      height: 800,
    });
  });
});
