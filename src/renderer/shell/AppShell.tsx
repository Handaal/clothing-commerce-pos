import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { ExportButton } from "../export/ExportButton";
import { ExportProvider } from "../export/ExportContext";
import { useI18n, useT } from "./i18n";
import { Icons } from "./icons";
import { SECTION_GROUPS, type SectionDef, type SectionGroup, type SectionId } from "./sections";
import { useTheme } from "./theme";

interface AppShellProps {
  sections: readonly SectionDef[];
  active: SectionId;
  onNavigate: (id: SectionId) => void;
  userName: string;
  onSignOut: () => void;
  signOutDisabled?: boolean;
  /** Section-specific context shown at the start of the header row (e.g. the POS register + status). */
  headerStart?: ReactNode;
  /** Section-specific actions shown before the theme/language/user controls. */
  headerActions?: ReactNode;
  /** Work waiting in a section (e.g. website orders to ship), shown as a count on its nav item. */
  badges?: Partial<Record<SectionId, number>>;
  /** Business / branch name at the top of an exported PDF. */
  printBrand?: string;
  children: ReactNode;
}

// ── Sidebar preferences ──────────────────────────────────────────────────────
// Like theme and language these belong to the TILL, not the business: a cramped screen keeps the
// narrow icon rail while a big one shows labels. Collapsing hides labels only — every section stays
// one tap away. The expanded menu can also be dragged wider/narrower from its edge, and each group
// (Selling, Store, …) can be folded away.
export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 360;
export const SIDEBAR_DEFAULT_WIDTH = 264;
const SIDEBAR_RAIL_WIDTH = 76;
/** Dragging the edge narrower than this folds the menu into the icon rail. */
const SIDEBAR_COLLAPSE_AT = 150;
const PREF_COLLAPSED = "pos.sidebar.collapsed";
const PREF_WIDTH = "pos.sidebar.width";
const prefGroup = (group: SectionGroup) => `pos.sidebar.group.${group}`;

function readPref(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writePref(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable (private mode / quota); the preference just won't persist.
  }
}
const clampWidth = (width: number) =>
  Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, width)));

function useSidebarPrefs() {
  const [collapsed, setCollapsedState] = useState(() => {
    const saved = readPref(PREF_COLLAPSED);
    if (saved !== null) return saved === "1";
    // No choice made yet: smaller tills (1024/1280-wide) start on the icon rail, as before.
    return window.innerWidth <= 1280;
  });
  const [width, setWidthState] = useState(() => {
    const saved = Number(readPref(PREF_WIDTH));
    return Number.isFinite(saved) && saved > 0 ? clampWidth(saved) : SIDEBAR_DEFAULT_WIDTH;
  });
  const [collapsedGroups, setCollapsedGroups] = useState<readonly SectionGroup[]>(() =>
    SECTION_GROUPS.filter((group) => readPref(prefGroup(group)) === "1"),
  );

  const setCollapsed = useCallback((next: boolean) => {
    writePref(PREF_COLLAPSED, next ? "1" : "0");
    setCollapsedState(next);
  }, []);
  const setWidth = useCallback((next: number, persist = true) => {
    const value = clampWidth(next);
    if (persist) writePref(PREF_WIDTH, String(value));
    setWidthState(value);
  }, []);
  const toggleGroup = useCallback((group: SectionGroup) => {
    setCollapsedGroups((current) => {
      const wasCollapsed = current.includes(group);
      writePref(prefGroup(group), wasCollapsed ? "0" : "1");
      return wasCollapsed ? current.filter((g) => g !== group) : [...current, group];
    });
  }, []);

  return { collapsed, setCollapsed, width, setWidth, collapsedGroups, toggleGroup };
}

export function AppShell({
  sections,
  active,
  onNavigate,
  userName,
  onSignOut,
  signOutDisabled = false,
  headerStart,
  headerActions,
  badges,
  printBrand,
  children,
}: AppShellProps) {
  const t = useT();
  const { toggleLang, dir } = useI18n();
  const { theme, toggle: toggleTheme } = useTheme();
  const rtl = dir === "rtl";
  const initial = userName.trim().slice(0, 1).toUpperCase() || "?";
  const { collapsed, setCollapsed, width, setWidth, collapsedGroups, toggleGroup } =
    useSidebarPrefs();
  const [resizing, setResizing] = useState(false);
  const dragRef = useRef<{ startX: number; startWidth: number; raw: number } | null>(null);

  // Collapsed-rail labels: a themed bubble that appears instantly beside the icon (the native
  // `title` tooltip is slow and unstyled). It is a fixed-position portal so the nav's scroll
  // container cannot clip it.
  const [tip, setTip] = useState<{ label: string; x: number; y: number } | null>(null);
  const tipProps = (label: string) => {
    if (!collapsed) return {};
    const show = (event: ReactMouseEvent<HTMLElement> | ReactFocusEvent<HTMLElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      setTip({ label, x: rtl ? rect.left - 10 : rect.right + 10, y: rect.top + rect.height / 2 });
    };
    const hide = () => setTip(null);
    return { onMouseEnter: show, onMouseLeave: hide, onFocus: show, onBlur: hide };
  };

  // Drag the sidebar's inner edge to resize it. Dragging well past the minimum folds it into the
  // rail; dragging the rail's edge outwards opens it again.
  const onResizeStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const startWidth = collapsed ? SIDEBAR_RAIL_WIDTH : width;
    dragRef.current = { startX: event.clientX, startWidth, raw: startWidth };
    setTip(null);
    setResizing(true);
  };
  const onResizeMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const delta = (event.clientX - drag.startX) * (rtl ? -1 : 1);
    drag.raw = drag.startWidth + delta;
    if (drag.raw < SIDEBAR_COLLAPSE_AT) {
      if (!collapsed) setCollapsed(true);
    } else {
      if (collapsed) setCollapsed(false);
      setWidth(drag.raw, false);
    }
  };
  const onResizeEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    dragRef.current = null;
    setResizing(false);
    if (drag.raw >= SIDEBAR_COLLAPSE_AT) setWidth(drag.raw);
    // Folded by dragging: reopening should bring back the width the drag started from, not the
    // minimum it passed through on the way to the rail.
    else if (drag.startWidth > SIDEBAR_RAIL_WIDTH) setWidth(drag.startWidth, false);
  };
  const onResizeKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 48 : 16;
    const grow = rtl ? "ArrowLeft" : "ArrowRight";
    const shrink = rtl ? "ArrowRight" : "ArrowLeft";
    if (event.key === grow) {
      if (collapsed) setCollapsed(false);
      else setWidth(width + step);
    } else if (event.key === shrink) {
      if (collapsed) return;
      if (width <= SIDEBAR_MIN_WIDTH) setCollapsed(true);
      else setWidth(width - step);
    } else if (event.key === "Home") {
      setCollapsed(false);
      setWidth(SIDEBAR_MIN_WIDTH);
    } else if (event.key === "End") {
      setCollapsed(false);
      setWidth(SIDEBAR_MAX_WIDTH);
    } else if (event.key === "Enter" || event.key === " ") {
      setCollapsed(!collapsed);
    } else {
      return;
    }
    event.preventDefault();
  };

  const toggleLabel = collapsed ? t("nav.expandMenu") : t("nav.collapseMenu");

  return (
    <ExportProvider>
      <div className="shell">
        <aside
          className={`shell-sidebar${collapsed ? " shell-sidebar--collapsed" : ""}${
            resizing ? " shell-sidebar--resizing" : ""
          }`}
          style={collapsed ? undefined : { width }}
        >
          <div className="shell-brand">
            <div className="shell-brand__mark" aria-hidden="true">
              {t("app.name").slice(0, 1)}
            </div>
            <div className="shell-brand__text">
              <strong>{t("app.name")}</strong>
              <span>{t("app.tagline")}</span>
            </div>
            <button
              type="button"
              className="shell-sidebar__toggle"
              onClick={() => setCollapsed(!collapsed)}
              aria-label={toggleLabel}
              aria-expanded={!collapsed}
              title={collapsed ? undefined : toggleLabel}
              {...tipProps(toggleLabel)}
            >
              <Icons.menu />
            </button>
          </div>

          <nav className="shell-nav" aria-label={t("app.name")}>
            {SECTION_GROUPS.map((group) => {
              const items = sections.filter((section) => section.group === group);
              if (items.length === 0) return null;
              const groupName = t(`nav.group.${group}`);
              const groupFolded = collapsedGroups.includes(group);
              // Folded groups apply to the full menu only; the icon rail always keeps every
              // destination visible.
              const hideItems = !collapsed && groupFolded;
              const groupHint = t(groupFolded ? "nav.expandGroup" : "nav.collapseGroup", {
                group: groupName,
              });
              const groupBadge = hideItems
                ? items.reduce((sum, section) => sum + (badges?.[section.id] ?? 0), 0)
                : 0;
              return (
                <div className="shell-nav__group" key={group}>
                  {collapsed ? null : (
                    <button
                      type="button"
                      className={`shell-nav__group-label${
                        groupFolded ? " shell-nav__group-label--folded" : ""
                      }`}
                      onClick={() => toggleGroup(group)}
                      aria-expanded={!groupFolded}
                      aria-controls={`shell-nav-group-${group}`}
                      aria-label={groupHint}
                      title={groupHint}
                    >
                      <span>{groupName}</span>
                      {groupBadge > 0 ? (
                        <span className="shell-nav__group-badge" aria-hidden="true">
                          {groupBadge > 99 ? "99+" : groupBadge}
                        </span>
                      ) : null}
                      <Icons.chevronDown />
                    </button>
                  )}
                  <div
                    className="shell-nav__group-items"
                    id={`shell-nav-group-${group}`}
                    hidden={hideItems}
                  >
                    {items.map((section) => {
                      const Icon = Icons[section.icon];
                      const isActive = section.id === active;
                      const label = t(section.labelKey);
                      const badge = badges?.[section.id] ?? 0;
                      const badgeLabel =
                        badge > 0 ? t("nav.waitingCount", { label, count: badge }) : label;
                      return (
                        <button
                          key={section.id}
                          type="button"
                          className={`shell-nav__item${isActive ? " shell-nav__item--active" : ""}`}
                          aria-current={isActive ? "page" : undefined}
                          aria-label={badgeLabel}
                          {...tipProps(badgeLabel)}
                          onClick={() => {
                            setTip(null);
                            onNavigate(section.id);
                          }}
                        >
                          <Icon />
                          <span>{label}</span>
                          {badge > 0 ? (
                            <span className="shell-nav__badge" aria-hidden="true">
                              {badge > 99 ? "99+" : badge}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </nav>

          <button
            type="button"
            className="shell-nav__item shell-nav__signout"
            onClick={() => {
              setTip(null);
              onSignOut();
            }}
            disabled={signOutDisabled}
            aria-label={t("nav.signOut")}
            {...tipProps(t("nav.signOut"))}
          >
            <Icons.logout />
            <span>{t("nav.signOut")}</span>
          </button>

          <div
            className="shell-sidebar__resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label={t("nav.resizeMenu")}
            aria-valuemin={SIDEBAR_MIN_WIDTH}
            aria-valuemax={SIDEBAR_MAX_WIDTH}
            aria-valuenow={collapsed ? SIDEBAR_MIN_WIDTH : width}
            tabIndex={0}
            title={t("nav.resizeMenu")}
            onPointerDown={onResizeStart}
            onPointerMove={onResizeMove}
            onPointerUp={onResizeEnd}
            onPointerCancel={onResizeEnd}
            onDoubleClick={() => {
              setCollapsed(false);
              setWidth(SIDEBAR_DEFAULT_WIDTH);
            }}
            onKeyDown={onResizeKey}
          />
        </aside>

        {tip && collapsed
          ? createPortal(
              <div
                role="tooltip"
                className={`shell-nav-tip${rtl ? " shell-nav-tip--rtl" : ""}`}
                style={{ left: tip.x, top: tip.y }}
              >
                {tip.label}
              </div>,
              document.body,
            )
          : null}

        <div className="shell-main">
          <header className="shell-header">
            {headerStart ? <div className="shell-header__start">{headerStart}</div> : null}
            <div className="shell-header__actions">
              {headerActions ? (
                <div className="shell-header__section-actions">{headerActions}</div>
              ) : null}
              {active !== "pos" ? <ExportButton brand={printBrand ?? ""} /> : null}
              <UserMenu
                userName={userName}
                initial={initial}
                themeLabel={theme === "dark" ? t("chrome.theme.toLight") : t("chrome.theme.toDark")}
                themeIcon={theme === "dark" ? <Icons.sun /> : <Icons.moon />}
                onToggleTheme={toggleTheme}
                languageLabel={t("chrome.language")}
                onToggleLanguage={toggleLang}
                signOutLabel={t("nav.signOut")}
                onSignOut={onSignOut}
                signOutDisabled={signOutDisabled}
                menuLabel={t("chrome.userMenu")}
              />
            </div>
          </header>

          <main className="shell-content">{children}</main>
        </div>
      </div>
    </ExportProvider>
  );
}

/**
 * The operator chip in the header opens a small menu with the per-machine preferences (theme,
 * language) and sign-out, so these rarely-used controls do not compete with the till's actions.
 */
function UserMenu({
  userName,
  initial,
  themeLabel,
  themeIcon,
  onToggleTheme,
  languageLabel,
  onToggleLanguage,
  signOutLabel,
  onSignOut,
  signOutDisabled,
  menuLabel,
}: {
  userName: string;
  initial: string;
  themeLabel: string;
  themeIcon: ReactNode;
  onToggleTheme: () => void;
  languageLabel: string;
  onToggleLanguage: () => void;
  signOutLabel: string;
  onSignOut: () => void;
  signOutDisabled: boolean;
  menuLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const run = (action: () => void) => () => {
    setOpen(false);
    action();
  };

  return (
    <div className={`shell-user-menu${open ? " shell-user-menu--open" : ""}`} ref={rootRef}>
      <button
        type="button"
        className="shell-user"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={menuLabel}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="shell-user__avatar" aria-hidden="true">
          {initial}
        </span>
        <span className="shell-user__name">{userName}</span>
        <Icons.chevronDown />
      </button>
      {open ? (
        <div className="shell-user-menu__list" role="menu">
          <button type="button" role="menuitem" onClick={run(onToggleTheme)}>
            {themeIcon}
            <span>{themeLabel}</span>
          </button>
          <button type="button" role="menuitem" onClick={run(onToggleLanguage)}>
            <Icons.globe />
            <span>{languageLabel}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="shell-user-menu__danger"
            disabled={signOutDisabled}
            onClick={run(onSignOut)}
          >
            <Icons.logout />
            <span>{signOutLabel}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
