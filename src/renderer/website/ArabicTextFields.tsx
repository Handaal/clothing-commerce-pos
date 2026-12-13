import {
  buildTranslationFields,
  isTranslationFormDirty,
  TRANSLATION_FIELDS,
  translationFormIssue,
  translationToForm,
  type TenantCommerceClient,
  type TranslationEntityType,
} from "@shifted/clothing-commerce-sdk";
import { useCallback, useEffect, useState } from "react";

import { useI18n } from "../shell/i18n";
import { SaveBar } from "../shell/SaveBar";
import { useToast } from "../shell/Toast";
import { describeWebsiteError } from "./errors";

export type ArabicTextClient = Pick<
  TenantCommerceClient,
  "listStorefrontTranslations" | "updateStorefrontTranslation"
>;

/**
 * "Arabic (website)" fields under an item's name and description (SDK 0.73, parity with Admin
 * Mobile). The Arabic website shows them in place of the original text; an empty field keeps the
 * original. Saved on its own button. Fields, labels and limits come from the SDK. A client without the
 * SDK 0.73 methods (a narrow test fake) renders nothing.
 */
export function ArabicTextFields({
  client,
  entityType,
  entityId,
}: {
  client: Partial<ArabicTextClient>;
  entityType: TranslationEntityType;
  entityId: string;
}) {
  if (
    typeof client.listStorefrontTranslations !== "function" ||
    typeof client.updateStorefrontTranslation !== "function"
  ) {
    return null;
  }
  return (
    <ArabicTextEditor
      key={`${entityType}:${entityId}`}
      client={client as ArabicTextClient}
      entityType={entityType}
      entityId={entityId}
    />
  );
}

function ArabicTextEditor({
  client,
  entityType,
  entityId,
}: {
  client: ArabicTextClient;
  entityType: TranslationEntityType;
  entityId: string;
}) {
  const { t, lang } = useI18n();
  const language = lang === "ar" ? "ar" : "en";
  const toast = useToast();
  const [saved, setSaved] = useState<Record<string, string> | null>(null);
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [issue, setIssue] = useState<{ key: string; max: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      const { translations } = await client.listStorefrontTranslations(entityType);
      const row = translations.find((r) => entityType === "home" || r.entityId === entityId);
      const next = translationToForm(entityType, row?.fields ?? null);
      setSaved(next);
      setForm(next);
    } catch {
      setLoadFailed(true);
    }
  }, [client, entityType, entityId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading transition for an external read
    void load();
  }, [load]);

  if (loadFailed) {
    return (
      <p className="muted settings-grid__wide" role="alert">
        {t("website.arabic.loadFailed")}{" "}
        <button type="button" className="link" onClick={() => void load()}>
          {t("common.retry")}
        </button>
      </p>
    );
  }
  if (!form || !saved) return null;

  async function save() {
    if (!form) return;
    const found = translationFormIssue(entityType, form);
    setIssue(found);
    if (found) return;
    setBusy(true);
    try {
      const result = await client.updateStorefrontTranslation({
        entityType,
        entityId,
        fields: buildTranslationFields(entityType, form),
        idempotencyKey: crypto.randomUUID(),
      });
      const next = translationToForm(entityType, result.translation?.fields ?? null);
      setSaved(next);
      setForm(next);
      toast.success(t("website.arabic.saved"));
    } catch (err) {
      toast.error(describeWebsiteError(err, t));
    } finally {
      setBusy(false);
    }
  }

  const dirty = isTranslationFormDirty(entityType, form, saved);
  return (
    <fieldset
      className="settings-grid__wide website-arabic-fields"
      data-testid={`website-arabic-${entityType}`}
    >
      <legend>{t("website.arabic.title")}</legend>
      <small className="muted">{t("website.arabic.hint")}</small>
      {TRANSLATION_FIELDS[entityType].map((def) => (
        <label className="field" key={def.key}>
          {def.label[language]}
          {def.multiline ? (
            <textarea
              rows={3}
              dir="rtl"
              lang="ar"
              value={form[def.key] ?? ""}
              disabled={busy}
              data-testid={`website-arabic-${entityType}-${def.key}`}
              onChange={(e) => {
                setForm((f) => (f ? { ...f, [def.key]: e.target.value } : f));
                setIssue(null);
              }}
            />
          ) : (
            <input
              dir="rtl"
              lang="ar"
              value={form[def.key] ?? ""}
              disabled={busy}
              data-testid={`website-arabic-${entityType}-${def.key}`}
              onChange={(e) => {
                setForm((f) => (f ? { ...f, [def.key]: e.target.value } : f));
                setIssue(null);
              }}
            />
          )}
          {issue?.key === def.key ? (
            <span className="website-field-error" role="alert">
              {t("website.arabic.tooLong", { max: issue.max })}
            </span>
          ) : null}
        </label>
      ))}
      <SaveBar
        inline
        dirty={dirty}
        busy={busy}
        saveLabel={t("website.arabic.save")}
        testId={`website-arabic-${entityType}-save`}
        onSave={() => void save()}
        onDiscard={() => {
          setForm(saved);
          setIssue(null);
        }}
      />
    </fieldset>
  );
}
