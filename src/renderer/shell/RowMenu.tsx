import { useEffect, useState, type ReactNode } from "react";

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

/**
 * A row's actions behind one edit icon: pressing it opens a small menu with every action, instead of
 * a run of text buttons beside each other. The menu is fixed-position (so a scrolling table never
 * clips it) and closes on an outside click, Escape, scroll or resize. Hidden items are simply left
 * out of `items` by the caller; with no items the trigger is not shown at all.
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
  const [pos, setPos] = useState<{ top: number; start: number; rtl: boolean } | null>(null);
  const open = pos !== null;
  const shown = items.filter((item): item is RowMenuItem => Boolean(item));

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPos(null);
    };
    const close = () => setPos(null);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);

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
        title={name}
        aria-label={name}
        data-testid={testId}
        onClick={(event) => {
          if (open) {
            setPos(null);
            return;
          }
          const rect = event.currentTarget.getBoundingClientRect();
          const rtl = document.documentElement.dir === "rtl";
          // Align the menu's end edge with the trigger's end edge (right in English, left in Arabic).
          setPos({
            top: rect.bottom + 4,
            start: rtl ? rect.left : window.innerWidth - rect.right,
            rtl,
          });
        }}
      >
        <Icons.edit />
      </button>
      {pos ? (
        <>
          <button
            type="button"
            className="row-menu__scrim"
            aria-hidden="true"
            tabIndex={-1}
            onClick={() => setPos(null)}
          />
          <div
            className="row-menu"
            role="menu"
            style={pos.rtl ? { top: pos.top, left: pos.start } : { top: pos.top, right: pos.start }}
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
                  setPos(null);
                  item.onSelect();
                }}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
