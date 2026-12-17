import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useT } from "./i18n";
import { Icons } from "./icons";

export type RowMenuItem = {
  /** Stable key within the menu. */
  key: string;
  label: ReactNode;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** Tooltip, e.g. why the item is disabled. */
  title?: string;
  testId?: string;
};

/** Space kept between the menu and the window's edges. */
const EDGE = 8;

type Anchor = { top: number; bottom: number; left: number; right: number };
type Placement = { top: number; left: number; maxHeight?: number };

/**
 * Where the menu goes so it is always fully on screen (owner report 2026-12-17: on the shop PC menus at the
 * right or left end of a table were cut off). It lines up with the trigger's end edge (right in English, left
 * in Arabic), opens below it, or above when there is no room below, and is pushed back inside the window.
 */
export function placeRowMenu(
  anchor: Anchor,
  size: { width: number; height: number },
  view: { width: number; height: number },
  rtl: boolean,
): Placement {
  const maxLeft = Math.max(EDGE, view.width - size.width - EDGE);
  const left = Math.min(Math.max(rtl ? anchor.left : anchor.right - size.width, EDGE), maxLeft);
  const below = anchor.bottom + 4;
  const above = anchor.top - 4 - size.height;
  if (below + size.height <= view.height - EDGE) return { top: below, left };
  if (above >= EDGE) return { top: above, left };
  // Taller than the room on either side: fill the window and scroll inside the menu.
  const room = view.height - 2 * EDGE;
  return size.height > room
    ? { top: EDGE, left, maxHeight: room }
    : { top: view.height - EDGE - size.height, left };
}

/** The open menu of a trigger: menus render at the end of the page, so find it through the trigger. */
export function rowMenuOf(trigger: Element): HTMLElement | null {
  const id = trigger.getAttribute("aria-controls");
  return id ? trigger.ownerDocument.getElementById(id) : null;
}

/**
 * A row's actions behind one edit icon: pressing it opens a small menu with every action, instead of
 * a run of text buttons beside each other. The menu is drawn at the end of the page (so no table, card or
 * animated panel can clip it), kept inside the window, and closes on an outside click, Escape, scroll or
 * resize. Hidden items are simply left out of `items` by the caller; with no items the trigger is not shown.
 */
export function RowMenu({
  items,
  disabled = false,
  label,
  testId,
}: {
  items: (RowMenuItem | null | false | undefined)[];
  disabled?: boolean;
  /** Accessible name for the trigger; defaults to "Actions". */
  label?: string;
  testId?: string;
}) {
  const t = useT();
  const menuId = useId();
  const menuRef = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<{ rect: Anchor; rtl: boolean } | null>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const open = anchor !== null;
  const shown = items.filter((item): item is RowMenuItem => Boolean(item));
  const close = () => {
    setAnchor(null);
    setPlacement(null);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    // Scrolling inside the menu itself (a very long menu) must not close it.
    const onScroll = (event: Event) => {
      if (menuRef.current && event.target instanceof Node && menuRef.current.contains(event.target))
        return;
      close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  // Measure the drawn menu, then move it fully on screen before the browser paints it.
  useLayoutEffect(() => {
    if (!anchor || !menuRef.current) return;
    const { offsetWidth, offsetHeight } = menuRef.current;
    setPlacement(
      placeRowMenu(
        anchor.rect,
        { width: offsetWidth, height: offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
        anchor.rtl,
      ),
    );
  }, [anchor]);

  if (shown.length === 0) return null;
  const name = label ?? t("rowMenu.label");

  return (
    <div className="row-menu-wrap">
      <button
        type="button"
        className="row-action row-action--trigger"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title={name}
        aria-label={name}
        data-testid={testId}
        onClick={(event) => {
          if (open) {
            close();
            return;
          }
          const rect = event.currentTarget.getBoundingClientRect();
          setAnchor({
            rect: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right },
            rtl: document.documentElement.dir === "rtl",
          });
        }}
      >
        <Icons.edit />
      </button>
      {anchor
        ? createPortal(
            <>
              <button
                type="button"
                className="row-menu__scrim"
                aria-hidden="true"
                tabIndex={-1}
                onClick={close}
              />
              <div
                ref={menuRef}
                id={menuId}
                className="row-menu"
                role="menu"
                aria-label={name}
                style={
                  placement
                    ? {
                        top: placement.top,
                        left: placement.left,
                        maxHeight: placement.maxHeight,
                        overflowY: placement.maxHeight ? "auto" : undefined,
                      }
                    : // First draw, before measuring: out of sight.
                      { top: 0, left: 0, visibility: "hidden" }
                }
              >
                {shown.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    role="menuitem"
                    className={`row-menu__item${item.danger ? " row-menu__item--danger" : ""}`}
                    disabled={item.disabled}
                    title={item.title}
                    data-testid={item.testId}
                    onClick={() => {
                      close();
                      item.onSelect();
                    }}
                  >
                    {item.icon}
                    {item.label}
                  </button>
                ))}
              </div>
            </>,
            document.body,
          )
        : null}
    </div>
  );
}
