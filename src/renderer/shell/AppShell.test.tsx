// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AppShell } from "./AppShell";
import { I18nProvider } from "./i18n";
import { SECTIONS } from "./sections";
import { ThemeProvider } from "./theme";

afterEach(cleanup);
beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("pos.lang", "en");
  // Start from the full (labelled) menu; jsdom's 1024px window would otherwise default to the rail.
  window.localStorage.setItem("pos.sidebar.collapsed", "0");
});

function renderShell(onSignOut = vi.fn()) {
  render(
    <ThemeProvider>
      <I18nProvider>
        <AppShell
          sections={SECTIONS}
          active="pos"
          onNavigate={vi.fn()}
          userName="Mona"
          onSignOut={onSignOut}
        >
          <p>content</p>
        </AppShell>
      </I18nProvider>
    </ThemeProvider>,
  );
  return onSignOut;
}

describe("AppShell", () => {
  it("groups the sidebar into labelled sections", () => {
    renderShell();
    for (const label of ["Selling", "Store", "Insights", "Team & till"])
      expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getAllByRole("main")).toHaveLength(1);
  });

  it("keeps theme, language and sign-out in the account menu", () => {
    const onSignOut = renderShell();
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Account menu" }));
    const menu = screen.getByRole("menu");
    expect(menu.querySelectorAll('[role="menuitem"]')).toHaveLength(3);
    fireEvent.click(screen.getAllByRole("menuitem").at(-1)!);
    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("collapses to an icon rail with hover labels, and remembers the choice", () => {
    renderShell();
    const toggle = screen.getByRole("button", { name: "Collapse menu" });
    fireEvent.click(toggle);
    expect(window.localStorage.getItem("pos.sidebar.collapsed")).toBe("1");
    expect(document.querySelector(".shell-sidebar--collapsed")).not.toBeNull();
    // Group headings give way to dividers; every destination stays reachable.
    expect(screen.queryByText("Selling")).toBeNull();
    const orders = screen.getByRole("button", { name: "Orders" });
    fireEvent.mouseEnter(orders);
    expect(screen.getByRole("tooltip").textContent).toBe("Orders");
    fireEvent.mouseLeave(orders);
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand menu" }));
    expect(screen.getByText("Selling")).toBeTruthy();
  });

  it("folds a group of tabs and remembers it", () => {
    renderShell();
    const group = screen.getByRole("button", { name: "Hide Selling" });
    expect(group.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(group);
    expect(window.localStorage.getItem("pos.sidebar.group.sell")).toBe("1");
    expect(screen.queryByRole("button", { name: "Orders" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show Selling" }));
    expect(screen.getByRole("button", { name: "Orders" })).toBeTruthy();
  });

  it("resizes the menu from its edge with the keyboard and keeps the width", () => {
    renderShell();
    const edge = screen.getByRole("separator", { name: "Resize menu" });
    fireEvent.keyDown(edge, { key: "ArrowRight" });
    expect(window.localStorage.getItem("pos.sidebar.width")).toBe("280");
    fireEvent.keyDown(edge, { key: "End" });
    expect((document.querySelector(".shell-sidebar") as HTMLElement).style.width).toBe("360px");
  });
});
