import {
  buildSiteTextDocument,
  hiddenSiteTextBoxes,
  isArabicWebsiteOn,
  defaultSiteTextList,
  isSiteTextSharedKey,
  SITE_TEXT_BOX_GROUP_ID,
  SITE_TEXT_BOXES,
  SITE_TEXT_FIELDS,
  SITE_TEXT_GROUPS,
  siteTextIssueMessage,
  siteTextPlaceholder,
  siteTextToForm,
  validateSiteTextForm,
  type SiteText,
  type SiteTextBoxId,
  type SiteTextFaqItem,
  type SiteTextForm,
  type SiteTextIssues,
  type SiteTextLanguage,
  type SiteTextListKey,
  type SiteTextSection,
  type SiteTextTextKey,
  type TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { useCallback, useEffect, useState } from "react";

import { useI18n } from "../shell/i18n";
import { SaveBar } from "../shell/SaveBar";
import { SkeletonLines } from "../shell/Skeleton";
import { useToast } from "../shell/Toast";
import { ConfirmDialog } from "./ConfirmDialog";
import { describeWebsiteError } from "./errors";
import { PanelHead } from "./PanelHead";

export type SiteTextClient = Pick<
  TenantCommerceClient,
  "getStorefrontSiteText" | "updateStorefrontSiteText"
>;

// Site text (SDK 0.52): every piece of website copy outside the catalog and the home hero — promo bar,
// home section titles, brand note, sign-up box, footer, search title/description, contact details and
// the FAQ / Terms / Shipping & returns pages. Fields, limits and their English/Arabic labels come from
// the SDK (shared with Admin Mobile), so both apps edit exactly the same document. A blank field keeps
// the website's built-in text (shown as the placeholder). Authorized by catalog.author on the server.
export function SiteTextPanel({ client }: { client: SiteTextClient }) {
  const { t, lang } = useI18n();
  const language: SiteTextLanguage = lang === "ar" ? "ar" : "en";
  const toast = useToast();
  // SDK 0.73: one form per website language, saved together as one document.
  const [saved, setSaved] = useState<Forms | null>(null);
  const [forms, setForms] = useState<Forms | null>(null);
  const [editing, setEditing] = useState<SiteTextLanguage>("en");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [issues, setIssues] = useState<Record<SiteTextLanguage, SiteTextIssues>>({
    en: {},
    ar: {},
  });
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);
    setForms(null);
    try {
      const result = await client.getStorefrontSiteText();
      const next = toForms(result.siteText);
      setSaved(next);
      setForms(next);
    } catch (err) {
      setLoadError(describeWebsiteError(err, t));
    }
  }, [client, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading transition for an external read
    void load();
  }, [load]);

  if (loadError) {
    return (
      <div className="notice notice--error" role="alert">
        <span>{loadError}</span>
        <button className="button button--quiet" onClick={() => void load()}>
          {t("common.retry")}
        </button>
      </div>
    );
  }
  if (!forms || !saved) return <SkeletonLines lines={6} label={t("website.siteText.loading")} />;

  const all = forms;
  const current = all[editing];
  const dirty = JSON.stringify(toDocument(all)) !== JSON.stringify(toDocument(saved));
  const updateCurrent = (update: (f: SiteTextForm) => SiteTextForm) =>
    setForms((f) => (f ? { ...f, [editing]: update(f[editing]) } : f));
  const clearIssue = (key: SiteTextTextKey | SiteTextListKey) =>
    setIssues((i) => ({ ...i, [editing]: { ...i[editing], [key]: undefined } }));
  const placeholder = (key: SiteTextTextKey) =>
    editing === "ar" ? siteTextPlaceholder(key, all.ar, all.en) : siteTextPlaceholder(key, current);

  function setText(key: SiteTextTextKey, value: string) {
    updateCurrent((f) => ({ ...f, texts: { ...f.texts, [key]: value } }));
    clearIssue(key);
  }
  function setList(key: SiteTextListKey, value: SiteTextForm[SiteTextListKey]) {
    updateCurrent((f) => ({ ...f, [key]: value }));
    clearIssue(key);
  }

  // SDK 0.77: a promise box is on or off for both website languages.
  function setBoxShown(id: SiteTextBoxId, shown: boolean) {
    setForms((f) =>
      f
        ? {
            ...f,
            hiddenBoxes: shown ? f.hiddenBoxes.filter((b) => b !== id) : [...f.hiddenBoxes, id],
          }
        : f,
    );
  }

  async function save() {
    const next = { en: validateSiteTextForm(all.en), ar: validateSiteTextForm(all.ar) };
    setIssues(next);
    const bad = (["en", "ar"] as const).find((l) => Object.values(next[l]).some(Boolean));
    if (bad) {
      setEditing(bad);
      toast.error(t("website.err.fixFields"));
      return;
    }
    setSaving(true);
    try {
      const result = await client.updateStorefrontSiteText({
        siteText: toDocument(all),
        idempotencyKey: crypto.randomUUID(),
      });
      const nextForms = toForms(result.siteText);
      setSaved(nextForms);
      setForms(nextForms);
      toast.success(t("website.siteText.saved"));
    } catch (err) {
      toast.error(describeWebsiteError(err, t));
    } finally {
      setSaving(false);
    }
  }

  const issueText = (key: SiteTextTextKey | SiteTextListKey) => {
    const issue = issues[editing][key];
    return issue ? siteTextIssueMessage(issue, language) : null;
  };

  const renderField = (key: SiteTextTextKey | SiteTextListKey) => {
    const def = SITE_TEXT_FIELDS[key];
    // Email, WhatsApp and the link are the same on both websites: English tab only.
    if (editing === "ar" && isSiteTextSharedKey(key)) return null;
    if (def.kind === "messages" || def.kind === "faq" || def.kind === "sections") {
      const listKey = key as SiteTextListKey;
      return (
        <ListEditor
          key={key}
          fieldKey={listKey}
          label={def.label[language]}
          hint={def.hint?.[language]}
          value={current[listKey]}
          language={editing}
          onChange={(value) => setList(listKey, value)}
          error={issueText(listKey)}
          disabled={saving}
        />
      );
    }
    const textKey = key as SiteTextTextKey;
    const multiline = def.kind === "multiline";
    const value = current.texts[textKey];
    const error = issueText(textKey);
    return (
      <label className={`field${multiline ? " settings-grid__wide" : ""}`} key={key}>
        {def.label[language]}
        {multiline ? (
          <textarea
            rows={3}
            value={value}
            placeholder={placeholder(textKey)}
            disabled={saving}
            data-testid={
              editing === "ar" ? `website-site-text-ar-${key}` : `website-site-text-${key}`
            }
            onChange={(event) => setText(textKey, event.target.value)}
          />
        ) : (
          <input
            value={value}
            type={def.kind === "email" ? "email" : "text"}
            inputMode={def.kind === "phone" ? "numeric" : undefined}
            placeholder={placeholder(textKey)}
            disabled={saving}
            data-testid={
              editing === "ar" ? `website-site-text-ar-${key}` : `website-site-text-${key}`
            }
            onChange={(event) => setText(textKey, event.target.value)}
          />
        )}
        <small className="muted">
          {def.hint ? `${def.hint[language]} · ` : ""}
          {value.trim().length}/{def.max}
        </small>
        {error ? (
          <span className="website-field-error" role="alert">
            {error}
          </span>
        ) : null}
      </label>
    );
  };

  return (
    <>
      {/* Languages card: the shopper-facing Arabic switch (SDK 0.75, off = English only) and which
          website's text is being edited below. */}
      <section className="staff-card site-text-languages" data-testid="website-site-text-languages">
        <PanelHead
          title={t("website.siteText.languagesTitle")}
          intro={t("website.siteText.intro")}
        />
        <div className="site-text-languages__body">
          <label className="site-text-switch-row">
            <span className="site-text-switch-row__text">
              <strong>{t("website.siteText.arabicWebsiteToggle")}</strong>
              <small>
                {t(
                  all.arabicWebsite
                    ? "website.siteText.arabicWebsiteOn"
                    : "website.siteText.arabicWebsiteOff",
                )}
              </small>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="pill-switch"
              checked={all.arabicWebsite}
              aria-checked={all.arabicWebsite}
              disabled={saving}
              data-testid="website-site-text-arabic-website"
              onChange={(event) =>
                setForms((f) => (f ? { ...f, arabicWebsite: event.target.checked } : f))
              }
            />
          </label>
          <div className="site-text-editing">
            <span className="site-text-editing__label" id="site-text-editing-label">
              {t("website.siteText.languageLabel")}
            </span>
            <div
              className="segmented"
              role="radiogroup"
              aria-labelledby="site-text-editing-label"
              data-testid="website-site-text-language"
            >
              {(["en", "ar"] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  role="radio"
                  aria-checked={editing === l}
                  className={editing === l ? "is-active" : undefined}
                  data-testid={`website-site-text-language-${l}`}
                  onClick={() => setEditing(l)}
                >
                  {t(l === "en" ? "website.siteText.editEnglish" : "website.siteText.editArabic")}
                  {l === "ar" && !all.arabicWebsite ? (
                    <span className="segmented__badge">{t("website.siteText.arabicHidden")}</span>
                  ) : null}
                </button>
              ))}
            </div>
          </div>
          {editing === "ar" ? (
            <p className="site-text-languages__note">{t("website.siteText.arabicIntro")}</p>
          ) : null}
        </div>
      </section>

      {SITE_TEXT_GROUPS.map((group) => (
        <section
          className="staff-card"
          key={group.id}
          data-testid={`website-site-text-${group.id}`}
        >
          <PanelHead
            title={group.label[language]}
            intro={
              group.id === SITE_TEXT_BOX_GROUP_ID ? t("website.siteText.boxesIntro") : undefined
            }
          />
          <div className="settings-grid">
            {group.id === SITE_TEXT_BOX_GROUP_ID
              ? SITE_TEXT_BOXES.map((box) => {
                  const shown = !all.hiddenBoxes.includes(box.id);
                  return (
                    <div
                      className="website-site-item settings-grid__wide"
                      key={box.id}
                      data-testid={`website-site-text-box-${box.id}`}
                    >
                      <label className="site-text-switch-row">
                        <span className="site-text-switch-row__text">
                          <strong>{box.label[language]}</strong>
                          <small>
                            {t(shown ? "website.siteText.boxShown" : "website.siteText.boxHidden")}
                          </small>
                        </span>
                        <input
                          type="checkbox"
                          role="switch"
                          className="pill-switch"
                          checked={shown}
                          aria-checked={shown}
                          disabled={saving}
                          data-testid={`website-site-text-box-${box.id}-shown`}
                          onChange={(event) => setBoxShown(box.id, event.target.checked)}
                        />
                      </label>
                      <div className="site-text-box-fields">{box.fields.map(renderField)}</div>
                    </div>
                  );
                })
              : group.fields.map(renderField)}
          </div>
        </section>
      ))}

      <SaveBar
        dirty={dirty}
        busy={saving}
        saveLabel={t("website.siteText.save")}
        testId="website-site-text-save"
        onSave={() => void save()}
        onDiscard={() => setConfirmDiscard(true)}
      />

      {confirmDiscard ? (
        <ConfirmDialog
          title={t("website.discardTitle")}
          message={t("website.discardMessage")}
          confirmLabel={t("website.discard")}
          onCancel={() => setConfirmDiscard(false)}
          onConfirm={() => {
            setForms(saved);
            setIssues({ en: {}, ar: {} });
            setConfirmDiscard(false);
          }}
        />
      ) : null}
    </>
  );
}

interface Forms {
  en: SiteTextForm;
  ar: SiteTextForm;
  arabicWebsite: boolean;
  hiddenBoxes: SiteTextBoxId[];
}
const toForms = (document: SiteText): Forms => ({
  en: siteTextToForm(document),
  ar: siteTextToForm(document, "ar"),
  arabicWebsite: isArabicWebsiteOn(document),
  hiddenBoxes: hiddenSiteTextBoxes(document),
});
const toDocument = (forms: Forms): SiteText =>
  buildSiteTextDocument(forms.en, forms.ar, forms.arabicWebsite, forms.hiddenBoxes);

type ListValue = SiteTextForm[SiteTextListKey];

/** A list field: "built-in" until the owner customizes it; then add / edit / reorder / remove. */
function ListEditor({
  fieldKey,
  label,
  hint,
  value,
  language,
  onChange,
  error,
  disabled,
}: {
  fieldKey: SiteTextListKey;
  label: string;
  hint?: string | undefined;
  value: ListValue;
  language: SiteTextLanguage;
  onChange: (value: ListValue) => void;
  error: string | null;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const def = SITE_TEXT_FIELDS[fieldKey];
  const testId = `website-site-text-${fieldKey}`;

  if (value === null) {
    return (
      <div className="settings-grid__wide website-site-list" data-testid={testId}>
        <strong>{label}</strong>
        <p className="muted">{t("website.siteText.usingBuiltIn")}</p>
        {hint ? <small className="muted">{hint}</small> : null}
        <div className="button-row">
          <button
            type="button"
            className="button button--quiet"
            disabled={disabled}
            data-testid={`${testId}-customize`}
            onClick={() => onChange(defaultSiteTextList(fieldKey, language) as ListValue)}
          >
            {t("website.siteText.customize")}
          </button>
        </div>
      </div>
    );
  }

  const items = value as unknown[];
  const replace = (index: number, item: unknown) =>
    onChange(items.map((cur, i) => (i === index ? item : cur)) as ListValue);
  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next as ListValue);
  };
  const remove = (index: number) => onChange(items.filter((_, i) => i !== index) as ListValue);
  const add = () =>
    onChange([
      ...items,
      def.kind === "messages"
        ? ""
        : def.kind === "faq"
          ? { question: "", answer: "" }
          : { heading: "", body: "" },
    ] as ListValue);

  return (
    <div className="settings-grid__wide website-site-list" data-testid={testId}>
      <strong>{label}</strong>
      {hint ? <small className="muted">{hint}</small> : null}
      {items.length === 0 ? (
        <p className="muted">
          {def.kind === "messages"
            ? t("website.siteText.emptyPromo")
            : t("website.siteText.emptyList")}
        </p>
      ) : null}
      {items.map((item, index) => (
        <div className="website-site-item" key={index} data-testid={`${testId}-item-${index}`}>
          {def.kind === "messages" ? (
            <label className="field">
              {t("website.siteText.message", { n: index + 1 })}
              <input
                value={item as string}
                disabled={disabled}
                data-testid={`${testId}-${index}`}
                onChange={(e) => replace(index, e.target.value)}
              />
            </label>
          ) : def.kind === "faq" ? (
            <>
              <label className="field">
                {t("website.siteText.question", { n: index + 1 })}
                <input
                  value={(item as SiteTextFaqItem).question}
                  disabled={disabled}
                  data-testid={`${testId}-${index}-a`}
                  onChange={(e) =>
                    replace(index, { ...(item as SiteTextFaqItem), question: e.target.value })
                  }
                />
              </label>
              <label className="field">
                {t("website.siteText.answer")}
                <textarea
                  rows={3}
                  value={(item as SiteTextFaqItem).answer}
                  disabled={disabled}
                  data-testid={`${testId}-${index}-b`}
                  onChange={(e) =>
                    replace(index, { ...(item as SiteTextFaqItem), answer: e.target.value })
                  }
                />
              </label>
            </>
          ) : (
            <>
              <label className="field">
                {t("website.siteText.heading", { n: index + 1 })}
                <input
                  value={(item as SiteTextSection).heading}
                  disabled={disabled}
                  data-testid={`${testId}-${index}-a`}
                  onChange={(e) =>
                    replace(index, { ...(item as SiteTextSection), heading: e.target.value })
                  }
                />
              </label>
              <label className="field">
                {t("website.siteText.body")}
                <textarea
                  rows={5}
                  value={(item as SiteTextSection).body}
                  disabled={disabled}
                  data-testid={`${testId}-${index}-b`}
                  onChange={(e) =>
                    replace(index, { ...(item as SiteTextSection), body: e.target.value })
                  }
                />
              </label>
            </>
          )}
          <div className="button-row">
            <button
              type="button"
              className="button button--quiet"
              disabled={disabled || index === 0}
              data-testid={`${testId}-${index}-up`}
              onClick={() => move(index, -1)}
            >
              {t("website.siteText.moveUp")}
            </button>
            <button
              type="button"
              className="button button--quiet"
              disabled={disabled || index === items.length - 1}
              data-testid={`${testId}-${index}-down`}
              onClick={() => move(index, 1)}
            >
              {t("website.siteText.moveDown")}
            </button>
            <button
              type="button"
              className="link link--danger"
              disabled={disabled}
              data-testid={`${testId}-${index}-remove`}
              onClick={() => remove(index)}
            >
              {t("website.siteText.remove")}
            </button>
          </div>
        </div>
      ))}
      {error ? (
        <span className="website-field-error" role="alert" data-testid={`${testId}-error`}>
          {error}
        </span>
      ) : null}
      <div className="button-row">
        {items.length < def.max ? (
          <button
            type="button"
            className="button button--quiet"
            disabled={disabled}
            data-testid={`${testId}-add`}
            onClick={add}
          >
            {t("website.siteText.add")}
          </button>
        ) : null}
        <button
          type="button"
          className="button button--quiet"
          disabled={disabled}
          data-testid={`${testId}-reset`}
          onClick={() => onChange(null)}
        >
          {t("website.siteText.useBuiltIn")}
        </button>
      </div>
    </div>
  );
}
