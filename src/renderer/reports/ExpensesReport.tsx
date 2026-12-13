import type {
  Expense,
  ExpenseCategory,
  TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { useCallback, useEffect, useRef, useState } from "react";

import { businessToday } from "../business-day";
import { classifyCommerceError } from "../commerce/errors";
import { formatDate } from "../format";
import { BUSINESS_CURRENCY, formatMoney, parseMajorToMinor } from "../money";
import { DatePicker } from "../shell/DatePicker";
import { useI18n } from "../shell/i18n";
import { Select } from "../shell/Select";
import { SkeletonLines } from "../shell/Skeleton";
import { useToast } from "../shell/Toast";

const CATEGORIES: readonly ExpenseCategory[] = [
  "rent",
  "utilities",
  "supplies",
  "marketing",
  "delivery",
  "maintenance",
  "other",
];

/**
 * Running costs of the shop (rent, electricity, bags…). They are what separates "profit on the goods"
 * from what the owner really keeps, so the overview subtracts them.
 */
export function ExpensesReport({
  client,
  startDate,
  endDate,
}: {
  client: Pick<TenantCommerceClient, "listExpenses" | "recordExpense" | "removeExpense">;
  startDate: string;
  endDate: string;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<readonly Expense[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [category, setCategory] = useState<ExpenseCategory>("rent");
  const [amount, setAmount] = useState("");
  const [spentOn, setSpentOn] = useState(businessToday());
  const [note, setNote] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  // The till makes the id, so pressing Add again after a lost answer never records it twice.
  const draft = useRef<{ content: string; id: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await client.listExpenses({ startDate, endDate });
      setItems(response.items);
      setTotal(response.totalMinor);
      setError(null);
    } catch (caught) {
      setError(classifyCommerceError(caught).message);
    }
  }, [client, startDate, endDate]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading transition for an external read
    void load();
  }, [load]);

  const money = (minor: number) => formatMoney(minor, BUSINESS_CURRENCY, locale);

  const add = async () => {
    const amountMinor = parseMajorToMinor(amount);
    if (amountMinor === null || amountMinor <= 0) return toast.error(t("expenses.err.amount"));
    const body = { category, amountMinor, spentOn, note: note.trim() || null };
    const content = JSON.stringify(body);
    if (draft.current?.content !== content) draft.current = { content, id: crypto.randomUUID() };
    setBusy(true);
    try {
      await client.recordExpense({ expenseId: draft.current.id, ...body });
      draft.current = null;
      setAmount("");
      setNote("");
      toast.success(t("expenses.ok.added"));
      await load();
    } catch (caught) {
      toast.error(classifyCommerceError(caught).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setBusy(true);
    try {
      await client.removeExpense(id);
      setRemoving(null);
      await load();
    } catch (caught) {
      toast.error(classifyCommerceError(caught).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="staff-card" data-testid="expenses-report">
      <div className="staff-card__head">
        <h2>{t("reports.tab.expenses")}</h2>
        <strong>{t("expenses.total", { amount: money(total) })}</strong>
      </div>
      <form
        className="expense-form no-export"
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        <label className="field">
          {t("expenses.category")}
          <Select<ExpenseCategory>
            ariaLabel={t("expenses.category")}
            value={category}
            onChange={setCategory}
            options={CATEGORIES.map((value) => ({ value, label: t(`expenses.cat.${value}`) }))}
          />
        </label>
        <label className="field">
          {t("orders.amount")}
          <input
            inputMode="decimal"
            placeholder="0.00"
            value={amount}
            data-testid="expense-amount"
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
        <label className="field">
          {t("expenses.day")}
          <DatePicker
            value={spentOn}
            max={businessToday()}
            ariaLabel={t("expenses.day")}
            onChange={setSpentOn}
          />
        </label>
        <label className="field expense-form__note">
          {t("inventory.note")}
          <input value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} />
        </label>
        <button className="button" type="submit" disabled={busy || amount.trim() === ""}>
          {t("expenses.add")}
        </button>
      </form>
      {error ? (
        <div className="notice notice--error" role="alert">
          <span>{error}</span>
          <button className="button button--quiet" onClick={() => void load()}>
            {t("common.retry")}
          </button>
        </div>
      ) : items === null ? (
        <SkeletonLines lines={4} label={t("reports.loading")} />
      ) : items.length === 0 ? (
        <p className="staff-empty">{t("expenses.empty")}</p>
      ) : (
        <div className="staff-table-wrap">
          <table className="staff-table">
            <thead>
              <tr>
                <th>{t("customers.date")}</th>
                <th>{t("expenses.category")}</th>
                <th>{t("inventory.note")}</th>
                <th>{t("activity.col.user")}</th>
                <th className="end">{t("orders.amount")}</th>
                <th className="end">{t("staff.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="muted">{formatDate(item.spentOn, locale)}</td>
                  <td>
                    <strong>{t(`expenses.cat.${item.category}`)}</strong>
                  </td>
                  <td className="muted">{item.note ?? "—"}</td>
                  <td className="muted">{item.byName ?? "—"}</td>
                  <td className="end">{money(item.amountMinor)}</td>
                  <td className="end">
                    <button
                      type="button"
                      className="link bad"
                      disabled={busy}
                      onClick={() =>
                        removing === item.id ? void remove(item.id) : setRemoving(item.id)
                      }
                    >
                      {removing === item.id ? t("expenses.removeSure") : t("cashier.remove")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
