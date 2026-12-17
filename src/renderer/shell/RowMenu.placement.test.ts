import { describe, expect, it } from "vitest";

import { placeRowMenu } from "./RowMenu";

const view = { width: 1024, height: 600 };
const size = { width: 180, height: 200 };
const at = (left: number, top: number) => ({ left, right: left + 30, top, bottom: top + 30 });

describe("row menu placement (always fully on screen)", () => {
  it("opens below the trigger, lined up with its end edge", () => {
    expect(placeRowMenu(at(900, 100), size, view, false)).toEqual({ top: 134, left: 750 });
    expect(placeRowMenu(at(100, 100), size, view, true)).toEqual({ top: 134, left: 100 });
  });

  it("is pushed back inside the window at the far left or right", () => {
    // English, trigger at the very left: the menu would start off screen.
    expect(placeRowMenu(at(0, 100), size, view, false).left).toBe(8);
    // Arabic, trigger at the very right: the menu would end off screen.
    expect(placeRowMenu(at(1000, 100), size, view, true).left).toBe(1024 - 180 - 8);
  });

  it("opens above the trigger near the bottom of the window", () => {
    expect(placeRowMenu(at(900, 520), size, view, false).top).toBe(520 - 4 - 200);
  });

  it("scrolls inside itself when taller than the window", () => {
    const tall = placeRowMenu(at(500, 300), { width: 180, height: 900 }, view, false);
    expect(tall).toMatchObject({ top: 8, maxHeight: 600 - 16 });
  });
});
