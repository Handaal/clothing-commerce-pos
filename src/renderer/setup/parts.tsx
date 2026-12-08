import type { ShopSetup, ShopSetupStepId } from "@shifted/clothing-commerce-sdk";
import { useId, type InputHTMLAttributes, type ReactNode } from "react";

import { useI18n } from "../shell/i18n";
import { useTheme } from "../shell/theme";

/** The same five stages Admin Mobile shows. */
export const SETUP_STAGES = [
  "business",
  "shop",
  "tills",
  "team",
  "review",
] as const satisfies readonly ShopSetupStepId[];

export function savedStages(data: Pick<ShopSetup, "steps">): ShopSetupStepId[] {
  return data.steps.filter((step) => step.done).map((step) => step.id);
}
export function firstUnfinishedStage(data: Pick<ShopSetup, "steps">): ShopSetupStepId {
  const saved = savedStages(data);
  return SETUP_STAGES.find((id) => !saved.includes(id)) ?? "review";
}

/** The stages down the side, with what was saved under each, and the open stage beside them. */
export function SetupFrame({
  active,
  done,
  data,
  onSelect,
  title,
  description,
  footer,
  children,
}: {
  active: ShopSetupStepId;
  done: readonly ShopSetupStepId[];
  data?: ShopSetup | null;
  /** Saved stages, and the first unsaved one, can be opened. Omit while a save is running. */
  onSelect?: (id: ShopSetupStepId) => void;
  title?: string;
  description?: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const { t, toggleLang } = useI18n();
  const { theme, toggle } = useTheme();
  const next = SETUP_STAGES.find((id) => !done.includes(id));
  const summary = (id: ShopSetupStepId): string => {
    if (!done.includes(id)) return t(id === active ? "setup.railNow" : "setup.railLater");
    if (!data) return "";
    switch (id) {
      case "business":
        return data.business.displayName;
      case "shop":
        return data.shop?.displayName ?? "";
      case "tills":
        return data.tills.length === 1
          ? data.tills[0]!.displayName
          : t("setup.railTills", { count: data.tills.length });
      case "team":
        return data.accounts.length === 1
          ? t("setup.railOwnerOnly")
          : t("setup.railPeople", { count: data.accounts.length });
      default:
        return "";
    }
  };
  return (
    <main className="setup-shell">
      <aside className="setup-rail">
        <p className="eyebrow">{t("app.name")}</p>
        <h1>{t("setup.railTitle")}</h1>
        <ol>
          {SETUP_STAGES.map((id, index) => {
            const complete = done.includes(id);
            const current = id === active;
            const open = Boolean(onSelect) && !current && (complete || id === next);
            return (
              <li
                key={id}
                className={`setup-stage${complete ? " setup-stage--done" : ""}${current ? " setup-stage--current" : ""}`}
              >
                <button
                  type="button"
                  disabled={!open}
                  aria-current={current ? "step" : undefined}
                  onClick={() => onSelect?.(id)}
                >
                  <span className="setup-stage__mark" aria-hidden="true">
                    {complete ? "✓" : index + 1}
                  </span>
                  <span className="setup-stage__text">
                    <strong>{t(`setup.stage.${id}`)}</strong>
                    <small>{summary(id)}</small>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        <div className="setup-rail__tools">
          <button type="button" onClick={toggleLang}>
            {t("chrome.language")}
          </button>
          <button type="button" onClick={toggle}>
            {t(theme === "dark" ? "chrome.theme.toLight" : "chrome.theme.toDark")}
          </button>
        </div>
      </aside>
      <section className="setup-main">
        <div className="setup-content" key={`${active}:${title ?? ""}`}>
          <header>
            <h2>{title ?? t(`setup.title.${active}`)}</h2>
            <p className="muted">{description ?? t(`setup.desc.${active}`)}</p>
          </header>
          {children}
          {footer ? <footer className="setup-footer">{footer}</footer> : null}
        </div>
      </section>
    </main>
  );
}

export function SetupCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="setup-card">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

export function SetupField({
  label,
  hint,
  error,
  onValue,
  className,
  ...input
}: {
  label: string;
  hint?: string;
  error?: string | null;
  onValue: (value: string) => void;
} & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className={`field setup-field ${className ?? ""}`}>
      <label htmlFor={id}>
        {label}
        {input.required ? <span aria-hidden="true"> *</span> : null}
      </label>
      <input
        autoComplete="off"
        spellCheck={false}
        {...input}
        // Required is checked by the stage itself, so the message is in the chosen language.
        required={undefined}
        aria-required={input.required}
        id={id}
        aria-invalid={Boolean(error)}
        aria-describedby={note ? `${id}-note` : undefined}
        onChange={(event) => onValue(event.target.value)}
      />
      {note ? (
        <small id={`${id}-note`} className={error ? "setup-field__error" : undefined}>
          {note}
        </small>
      ) : null}
    </div>
  );
}

export function SetupCheck({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="setup-check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function SetupError({ message, children }: { message: string; children?: ReactNode }) {
  return (
    <div className="notice notice--error" role="alert">
      <span>{message}</span>
      {children}
    </div>
  );
}
