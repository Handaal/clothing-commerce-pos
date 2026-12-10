import { fireEvent, within } from "@testing-library/react";

/**
 * Test helpers for `RowMenu`: a row's actions sit behind one edit icon, so tests open the menu
 * first and then pick an item. The menu renders inside the row, so `scope` is the row (or card).
 */
export function openRowMenu(scope: ParentNode): HTMLElement {
  const trigger = scope.querySelector<HTMLButtonElement>(".row-action--trigger");
  if (!trigger) throw new Error("No row menu in this row.");
  if (trigger.getAttribute("aria-expanded") !== "true") fireEvent.click(trigger);
  return scope.querySelector<HTMLElement>(".row-menu")!;
}

/** The open (or freshly opened) menu's items. */
export function rowMenuItems(scope: ParentNode): HTMLButtonElement[] {
  const menu = openRowMenu(scope);
  return Array.from(menu.querySelectorAll<HTMLButtonElement>(".row-menu__item"));
}

/** Finds a menu item by its visible text (exact, or matching a RegExp); undefined when absent. */
export function findRowMenuItem(
  scope: ParentNode,
  label: string | RegExp,
): HTMLButtonElement | undefined {
  return rowMenuItems(scope).find((item) => {
    const text = item.textContent?.trim() ?? "";
    return typeof label === "string" ? text === label : label.test(text);
  });
}

/** Opens the row's menu and clicks the item with this text (or the danger item for "danger"). */
export function pickRowMenuItem(scope: ParentNode, label: string | RegExp | "danger"): void {
  const item =
    label === "danger"
      ? openRowMenu(scope).querySelector<HTMLButtonElement>(".row-menu__item--danger")
      : findRowMenuItem(scope, label);
  if (!item) throw new Error(`No "${String(label)}" item in this row menu.`);
  fireEvent.click(item);
}

/** Opens the row's menu and returns the item with this accessible name (throws when absent). */
export function rowMenuItem(scope: HTMLElement, name: string | RegExp): HTMLElement {
  openRowMenu(scope);
  return within(scope).getByRole("menuitem", { name });
}

/** Like `rowMenuItem`, but null when the row has no menu or no such item. */
export function queryRowMenuItem(scope: HTMLElement, name: string | RegExp): HTMLElement | null {
  if (!scope.querySelector(".row-action--trigger")) return null;
  openRowMenu(scope);
  return within(scope).queryByRole("menuitem", { name });
}
