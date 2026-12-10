import type {
  CustomerReminder,
  CustomerRemindersResponse,
  TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { balanceReminderMessage, whatsAppLink } from "@shifted/clothing-commerce-sdk";
import { useState } from "react";

import { classifyCommerceError } from "../commerce/errors";
import { formatDate, formatDateTime } from "../format";
import { formatMoney } from "../money";
import { DatePicker } from "../shell/DatePicker";
import { useI18n } from "../shell/i18n";
import { Icons } from "../shell/icons";
import { RowMenu } from "../shell/RowMenu";

/** Today's date (local) as YYYY-MM-DD, plus `days`. */
export function localIsoDate(days = 0): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * "Promised to pay by" reminders for one customer's installment balance: add a date, send a WhatsApp
 * reminder (the message opens in WhatsApp for staff to send; the POS records when it was sent), mark
 * done or delete. Pending reminders close by themselves when the balance is paid off.
 */
export function CustomerReminders({
  client,
  customerId,
  customerName,
  phone,
  outstandingMinor,
  currency,
  storeName,
  reminders,
  onChanged,
}: {
  client: TenantCommerceClient;
  customerId: string;
  customerName: string;
  phone: string;
  outstandingMinor: number;
  currency: string;
  storeName: string;
  reminders: CustomerRemindersResponse | null;
  onChanged: () => void;
}) {
  const { t, locale } = useI18n();
  const [adding, setAdding] = useState(false);
  const [dueDate, setDueDate] = useState(localIsoDate(7));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const items = reminders?.items ?? [];
  const pending = items.filter((reminder) => reminder.status === "pending");
  const owes = outstandingMinor > 0;

  if (!owes && pending.length === 0) return null;

  const run = (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    void (async () => {
      try {
        await work();
        onChanged();
      } catch (err) {
        setError(classifyCommerceError(err).message);
      } finally {
        setBusy(false);
      }
    })();
  };

  const add = () =>
    run(async () => {
      await client.createCustomerReminder({
        idempotencyKey: crypto.randomUUID(),
        customerId,
        dueDate,
        note: note.trim() || null,
      });
      setAdding(false);
      setNote("");
    });

  const whatsApp = (reminder: CustomerReminder | null) => {
    const href = whatsAppLink(
      phone,
      balanceReminderMessage({
        storeName: storeName || t("customers.ourStore"),
        customerName,
        balanceLabel: formatMoney(outstandingMinor, currency, locale),
        dueDateLabel: reminder ? formatDate(reminder.dueDate, locale) : null,
        overdue: reminder?.isOverdue ?? false,
        language: locale.startsWith("ar") ? "ar" : "en",
      }),
    );
    return href;
  };

  const markReminded = (reminder: CustomerReminder) =>
    run(() =>
      client.updateCustomerReminder({
        reminderId: reminder.id,
        idempotencyKey: crypto.randomUUID(),
        lastRemindedAt: new Date().toISOString(),
      }),
    );

  const generalHref = whatsApp(pending[0] ?? null);

  return (
    <section className="order-card customer-reminders" data-testid="customer-reminders">
      <div className="customer-reminders__head">
        <h3>{t("customers.reminders")}</h3>
        <div className="customer-reminders__actions">
          {owes && generalHref ? (
            <a
              className="button button--quiet"
              href={generalHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                if (pending[0]) markReminded(pending[0]);
              }}
            >
              {t("customers.remindWhatsApp")}
            </a>
          ) : null}
          {owes && !adding ? (
            <button type="button" className="button button--quiet" onClick={() => setAdding(true)}>
              {t("customers.addReminder")}
            </button>
          ) : null}
        </div>
      </div>
      {error ? (
        <div className="notice notice--error" role="alert">
          <span>{error}</span>
        </div>
      ) : null}
      {adding ? (
        <div className="customer-reminders__form">
          <label className="field">
            <span>{t("customers.promisedBy")}</span>
            <DatePicker
              value={dueDate}
              min={localIsoDate(0)}
              ariaLabel={t("customers.promisedBy")}
              disabled={busy}
              onChange={setDueDate}
            />
          </label>
          <label className="field">
            <span>{t("customers.notesOptional")}</span>
            <input
              value={note}
              maxLength={500}
              disabled={busy}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <div className="pay-actions">
            <button
              type="button"
              className="button button--quiet"
              disabled={busy}
              onClick={() => setAdding(false)}
            >
              {t("pay.cancel")}
            </button>
            <button
              type="button"
              className="button button--complete"
              disabled={busy || dueDate === ""}
              onClick={add}
            >
              {t("customers.saveReminder")}
            </button>
          </div>
        </div>
      ) : null}
      {pending.length === 0 && !adding ? (
        <p className="muted">{t("customers.noReminders")}</p>
      ) : null}
      {pending.length > 0 ? (
        <ul className="customer-reminders__list">
          {pending.map((reminder) => (
            <li key={reminder.id} className="customer-reminders__item">
              <div>
                <strong>
                  {t("customers.promisedByDate", { date: formatDate(reminder.dueDate, locale) })}
                </strong>
                {reminder.isOverdue ? (
                  <span className="pill pill--bad">{t("customers.overdue")}</span>
                ) : reminder.isDue ? (
                  <span className="pill pill--warn">{t("customers.dueSoon")}</span>
                ) : null}
                {reminder.note ? <p className="muted">{reminder.note}</p> : null}
                {reminder.lastRemindedAt ? (
                  <p className="muted">
                    {t("customers.remindedAt", {
                      date: formatDateTime(reminder.lastRemindedAt, locale),
                    })}
                  </p>
                ) : null}
              </div>
              <div className="customer-reminders__row-actions">
                <RowMenu
                  disabled={busy}
                  items={[
                    {
                      key: "done",
                      label: t("customers.markDone"),
                      icon: <Icons.sync />,
                      onSelect: () =>
                        void run(() =>
                          client.updateCustomerReminder({
                            reminderId: reminder.id,
                            idempotencyKey: crypto.randomUUID(),
                            status: "done",
                          }),
                        ),
                    },
                    {
                      key: "delete",
                      label: t("customers.deleteReminder"),
                      icon: <Icons.trash />,
                      danger: true,
                      onSelect: () =>
                        void run(() =>
                          client.deleteCustomerReminder({
                            reminderId: reminder.id,
                            idempotencyKey: crypto.randomUUID(),
                          }),
                        ),
                    },
                  ]}
                />
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
