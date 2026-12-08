// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installTooltips } from "./tooltips";

let uninstall: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  uninstall = installTooltips();
});
afterEach(() => {
  uninstall();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

const over = (element: Element) =>
  element.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
const out = (element: Element) =>
  element.dispatchEvent(
    new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }),
  );

describe("installTooltips", () => {
  it("shows the title in the themed bubble, never the system one, and restores it", () => {
    document.body.innerHTML = `<button title="Remove item"><i></i></button>`;
    const button = document.querySelector("button")!;
    over(button.querySelector("i")!);
    expect(button.getAttribute("title")).toBe("");
    expect(button.getAttribute("aria-label")).toBe("Remove item");
    vi.advanceTimersByTime(400);
    expect(document.querySelector(".app-tooltip")?.textContent).toBe("Remove item");
    out(button);
    expect(document.querySelector(".app-tooltip")).toBeNull();
    expect(button.getAttribute("title")).toBe("Remove item");
    expect(button.hasAttribute("aria-label")).toBe(false);
  });

  it("silences the browser's own hint on a required field", () => {
    document.body.innerHTML = `<form><input required /></form>`;
    const input = document.querySelector("input")!;
    over(input);
    vi.advanceTimersByTime(400);
    expect(input.getAttribute("title")).toBe("");
    expect(document.querySelector(".app-tooltip")).toBeNull();
  });
});
