import { useEffect, useMemo, useRef, useState } from "react";

import { currencySymbol, formatMoney, minorToMajorInput, parseMajorToMinor } from "../money";
import { useI18n } from "../shell/i18n";
import { DatePicker } from "../shell/DatePicker";
import { useModalA11y } from "../shell/useModalA11y";

export type TenderMethod = "cash" | "card" | "instapay" | "wallet";

export interface SaleTender {
  method: TenderMethod;
  amountMinor: number;
  cashReceivedMinor?: number;
}

export interface SaleCustomer {
  name: string;
  phone: string;
}

// One typeahead match from the existing customer book.
export interface CustomerMatch {
  id: string;
  name: string;
  phone: string;
}

// Phone is matched/stored in E.164; normalization keeps only + and digits.
// Canonicalize a typed phone to E.164 — the form the server stores and matches on. The POS is
// Egypt-only, so a locally-typed mobile (11 digits with a leading 0, e.g. 01012345678) is mapped to
// +20… and an international 00-prefix to +. An input already in + form is kept. Anything else is
// returned digits-only so it fails validation and the "won't be saved" hint shows. Without this, a
// cashier typing a plain local number produced an invalid phone, so the customer was silently dropped
// from the sale (a customer is optional for a normal sale) and never created server-side.
function normalizePhone(value: string): string {
  const cleaned = value.replace(/[^+0-9]/g, "");
  if (cleaned.startsWith("+")) return cleaned;
  if (cleaned.startsWith("00")) return `+${cleaned.slice(2)}`;
  if (cleaned.startsWith("0") && cleaned.length === 11) return `+20${cleaned.slice(1)}`;
  return cleaned;
}
function isValidPhone(value: string): boolean {
  return /^\+[1-9][0-9]{6,14}$/.test(normalizePhone(value));
}

const METHODS: readonly TenderMethod[] = ["cash", "card", "instapay", "wallet"];

// Banknote round-ups (major units) offered as one-tap "cash received" amounts.
const ROUND_STEPS_MAJOR = [50, 100, 200, 500, 1000] as const;

/** The exact cash due plus up to three distinct round-ups the customer is likely to hand over. */
export function quickCashAmounts(dueMinor: number): readonly number[] {
  if (dueMinor <= 0) return [];
  const rounded = new Set<number>();
  for (const step of ROUND_STEPS_MAJOR) {
    const stepMinor = step * 100;
    const next = Math.ceil(dueMinor / stepMinor) * stepMinor;
    if (next > dueMinor) rounded.add(next);
    if (rounded.size === 3) break;
  }
  return [dueMinor, ...[...rounded].sort((a, b) => a - b)];
}

/** A quarter, a third and half of the total, in whole pounds rounded to the nearest 10. */
export function partPaymentAmounts(netMinor: number): readonly number[] {
  const rounded = [4, 3, 2].map((share) => Math.round(netMinor / share / 1_000) * 1_000);
  return [...new Set(rounded)].filter((amount) => amount > 0 && amount < netMinor);
}
const METHOD_LABEL_KEYS: Record<TenderMethod, string> = {
  cash: "pay.method.cash",
  card: "pay.method.card",
  instapay: "pay.method.instapay",
  wallet: "pay.method.wallet",
};

/**
 * What the cashier already entered for this sale's customer (owner request 2026-12-17). The host keeps it
 * while the sale is open, so closing the payment screen to add an item does not lose it; it is cleared when
 * the sale ends.
 */
export interface PayDraft {
  readonly customerName: string;
  readonly customerPhone: string;
  readonly installment: boolean;
  readonly balanceDueDate: string;
}

function canOfferInstallmentFor(
  disableFreeformCustomer: boolean,
  presetCustomer: unknown,
): boolean {
  return !disableFreeformCustomer || presetCustomer !== undefined;
}

interface Row {
  method: TenderMethod;
  amount: string;
}

/**
 * Collects how a sale is settled: one or more cashier-confirmed tenders whose amounts must sum to the
 * authoritative net total. The cash tender additionally captures physical cash received to compute
 * change. The final amounts and change are re-derived and confirmed by the Commerce API.
 */
function todayIso(): string {
  const date = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function PayModal({
  netMinor,
  currency,
  submitting,
  onConfirm,
  offerBalanceDueDate = true,
  onCancel,
  lookupCustomer,
  searchCustomers,
  disableFreeformCustomer = false,
  presetCustomer,
  offlineTenderNotice = false,
  draft,
  onDraftChange,
}: {
  netMinor: number;
  currency: string;
  submitting: boolean;
  // amountPaidMinor is the deposit when the cashier chooses installments (always < netMinor). It is
  // omitted for a normal fully-settled sale. The unpaid remainder is recorded as a customer balance.
  // balanceDueDate (YYYY-MM-DD, installments only, optional) is the date the customer promised to pay
  // the rest by; the host saves it as a payment reminder once the sale is accepted.
  onConfirm: (
    tenders: SaleTender[],
    customer?: SaleCustomer,
    amountPaidMinor?: number,
    balanceDueDate?: string,
  ) => void;
  // False hides the "pay the rest by" field (the offline till cannot save reminders).
  offerBalanceDueDate?: boolean;
  onCancel: () => void;
  // Optional phone lookup; returns the matched customer's name or null. Absent ⇒ no live matching.
  // outstandingMinor (when known) is the customer's existing unpaid installment balance, shown so the
  // cashier sees a returning customer's debt the moment their phone matches.
  lookupCustomer?: (phone: string) => Promise<{ name: string; outstandingMinor?: number } | null>;
  // Optional typeahead over existing customers, matching the typed name OR phone. Absent ⇒ no dropdown.
  // Selecting a suggestion fills both contact fields; typing a new name/phone still creates a profile.
  searchCustomers?: (term: string) => Promise<ReadonlyArray<CustomerMatch>>;
  // Offline mode: the till never captures a free-form name/phone (customers come from the signed
  // snapshot). Freeform fields are hidden; installments are offered only when a snapshot customer has
  // already been selected and passed as presetCustomer — the caller owns that customer's id.
  disableFreeformCustomer?: boolean;
  // The already-selected snapshot customer (offline). Shows a read-only summary + running balance and
  // satisfies the installment customer requirement without collecting contact fields.
  presetCustomer?: { name: string; phone: string; balanceMinor: number };
  // Offline sale: non-cash amounts are RECORDED as cashier-attested (approved on a standalone terminal);
  // this till does not capture or settle them. Shown whenever a non-cash tender is selected.
  offlineTenderNotice?: boolean;
  /** The customer details entered earlier for this sale (see PayDraft). */
  draft?: PayDraft;
  onDraftChange?: (draft: PayDraft) => void;
}) {
  const startInstallment =
    draft?.installment === true && canOfferInstallmentFor(disableFreeformCustomer, presetCustomer);
  const [rows, setRows] = useState<Row[]>([
    { method: "cash", amount: startInstallment ? "" : minorToMajorInput(netMinor) },
  ]);
  const [cashReceived, setCashReceived] = useState("");
  // Installment ("pay part now") state: the tenders ARE the deposit — whatever they add up to is paid
  // now and the rest becomes a customer debt, so a customer is mandatory. One amount, typed once.
  const [installment, setInstallment] = useState(startInstallment);
  // "Not paid" (لم يدفع): an installment where the customer pays nothing now and owes the whole total.
  // Only online: the offline till still needs a deposit.
  const [notPaid, setNotPaid] = useState(false);
  const [balanceDueDate, setBalanceDueDate] = useState(draft?.balanceDueDate ?? "");
  const [customerName, setCustomerName] = useState(draft?.customerName ?? "");
  const [customerPhone, setCustomerPhone] = useState(draft?.customerPhone ?? "");
  const [matchedName, setMatchedName] = useState<string | null>(null);
  const [matchedOutstanding, setMatchedOutstanding] = useState(0);
  const [lookingUp, setLookingUp] = useState(false);
  // Typeahead over the customer book. `customerQuery` holds the last-typed contact fragment (name or
  // phone); picking a suggestion fills both fields and clears the query so the list collapses.
  const [customerQuery, setCustomerQuery] = useState("");
  const [suggestions, setSuggestions] = useState<readonly CustomerMatch[]>([]);
  // Set when the cashier tried to finish with half a customer: they complete it or drop it on purpose.
  const [customerWarned, setCustomerWarned] = useState(false);
  const { t, locale } = useI18n();
  const symbol = currencySymbol(currency, locale);

  const phoneValid = isValidPhone(customerPhone);
  const nameValid = customerName.trim().length >= 1 && customerName.trim().length <= 200;
  const freeformValid = nameValid && phoneValid;
  // Customer is optional for a normal sale, but mandatory for an installment (it owns the balance).
  // Offline, the customer is the preselected snapshot entry; online it is the freeform capture.
  const customerValid = disableFreeformCustomer ? presetCustomer !== undefined : freeformValid;
  const customerPartial =
    (customerName.trim() !== "" || customerPhone.trim() !== "") && !freeformValid;
  // Installments need someone to owe the balance: freeform capture online, or a preselected customer
  // offline. With neither, the toggle is hidden and only a full settlement is possible.
  const canOfferInstallment = canOfferInstallmentFor(disableFreeformCustomer, presetCustomer);
  const canOfferNotPaid = !disableFreeformCustomer;

  // Callers pass these as inline arrows, so their identity changes on every parent render — and the
  // parent re-renders on the 2s offline poll. Read them through refs so the debounced effects below
  // depend only on the actual inputs (phone/query); otherwise each poll tick would re-run the lookup,
  // flickering the status back to "Checking…" even though the customer was already matched.
  // Hand every change back to the host so it survives this screen being closed.
  const onDraftChangeRef = useRef(onDraftChange);
  useEffect(() => {
    onDraftChangeRef.current = onDraftChange;
  }, [onDraftChange]);
  useEffect(() => {
    onDraftChangeRef.current?.({ customerName, customerPhone, installment, balanceDueDate });
  }, [customerName, customerPhone, installment, balanceDueDate]);

  const lookupCustomerRef = useRef(lookupCustomer);
  const searchCustomersRef = useRef(searchCustomers);
  useEffect(() => {
    lookupCustomerRef.current = lookupCustomer;
    searchCustomersRef.current = searchCustomers;
  }, [lookupCustomer, searchCustomers]);

  // Debounced match-by-phone. When a known phone is typed we surface the stored name and prefill an
  // empty name field so the cashier can confirm the existing customer at a glance.
  useEffect(() => {
    if (!lookupCustomerRef.current || !phoneValid) {
      setMatchedName(null);
      setMatchedOutstanding(0);
      setLookingUp(false);
      return;
    }
    let active = true;
    setLookingUp(true);
    const handle = window.setTimeout(() => {
      void lookupCustomerRef.current!(normalizePhone(customerPhone))
        .then((match) => {
          if (!active) return;
          setMatchedName(match?.name ?? null);
          setMatchedOutstanding(match?.outstandingMinor ?? 0);
          if (match?.name)
            setCustomerName((current) => (current.trim() === "" ? match.name : current));
        })
        .catch(() => {
          if (!active) return;
          setMatchedName(null);
          setMatchedOutstanding(0);
        })
        .finally(() => active && setLookingUp(false));
    }, 400);
    return () => {
      active = false;
      window.clearTimeout(handle);
    };
  }, [customerPhone, phoneValid]);

  // Debounced customer typeahead. Searches the book by the last-typed contact fragment (matches name
  // or phone server-side) and surfaces up to a handful of matches for the cashier to pick from.
  useEffect(() => {
    const term = customerQuery.trim();
    if (!searchCustomersRef.current || term.length < 2) {
      setSuggestions([]);
      return;
    }
    let active = true;
    const handle = window.setTimeout(() => {
      void searchCustomersRef.current!(term)
        .then((matches) => active && setSuggestions(matches.slice(0, 6)))
        .catch(() => active && setSuggestions([]));
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(handle);
    };
  }, [customerQuery]);

  function pickCustomer(match: CustomerMatch) {
    setCustomerName(match.name);
    setCustomerPhone(match.phone);
    setCustomerQuery("");
    setSuggestions([]);
    setMatchedName(match.name);
  }

  const amounts = useMemo(() => rows.map((row) => parseMajorToMinor(row.amount)), [rows]);
  const sum = amounts.reduce<number>((total, value) => total + (value ?? 0), 0);
  // A normal sale must settle the full net. An installment settles exactly what its tenders add up to.
  const depositMinor = installment ? (notPaid ? 0 : sum) : null;
  const remaining = installment ? 0 : netMinor - sum;
  // The unpaid balance recorded as a customer debt (installment only, deposit strictly below net).
  const balanceMinor =
    installment && depositMinor !== null ? Math.max(0, netMinor - depositMinor) : 0;
  const cashIndex = rows.findIndex((row) => row.method === "cash");
  const cashAmountMinor = cashIndex >= 0 ? (amounts[cashIndex] ?? 0) : 0;
  // Paying a part is usually the exact amount, so an empty "cash received" means exactly that there.
  const cashReceivedMinor =
    cashIndex < 0
      ? null
      : installment && cashReceived.trim() === ""
        ? cashAmountMinor
        : parseMajorToMinor(cashReceived);
  const change =
    cashIndex >= 0 && cashReceivedMinor !== null ? cashReceivedMinor - cashAmountMinor : 0;

  const usedMethods = new Set(rows.map((row) => row.method));
  const availableToAdd = METHODS.filter((method) => !usedMethods.has(method));

  const amountsValid = notPaid || amounts.every((value) => value !== null && value > 0);
  const cashValid =
    notPaid ||
    cashIndex < 0 ||
    (cashReceivedMinor !== null && cashReceivedMinor >= cashAmountMinor);
  // A valid installment deposit is positive and strictly below the net (otherwise it is a normal sale).
  const depositValid =
    !installment ||
    (depositMinor !== null && (depositMinor > 0 || notPaid) && depositMinor < netMinor);
  const customerRequired = installment;
  // Something was typed for a customer but it cannot be saved yet (no name, or not a full number).
  const customerAtRisk = !disableFreeformCustomer && !installment && customerPartial;
  const canConfirm =
    remaining === 0 &&
    amountsValid &&
    cashValid &&
    depositValid &&
    (!customerRequired || customerValid) &&
    !submitting;

  function setMethod(index: number, method: TenderMethod) {
    if (usedMethods.has(method) && rows[index].method !== method) return;
    setRows((current) => current.map((row, i) => (i === index ? { ...row, method } : row)));
  }
  function setAmount(index: number, amount: string) {
    setNotPaid(false);
    setRows((current) => balanced(current, index, amount));
  }
  /**
   * In a full payment the amounts have to add up, so typing one fills in the rest: with two methods the
   * other one, with more the first. An amount that leaves nothing for it is kept as typed.
   */
  function balanced(current: readonly Row[], index: number, amount: string): Row[] {
    const next = current.map((row, i) => (i === index ? { ...row, amount } : row));
    if (installment || next.length < 2) return next;
    const other = next.length === 2 ? 1 - index : 0;
    if (other === index) return next;
    const typed = next.reduce<number | null>((total, row, i) => {
      if (i === other) return total;
      const value = row.amount.trim() === "" ? 0 : parseMajorToMinor(row.amount);
      return total === null || value === null ? null : total + value;
    }, 0);
    if (typed === null || typed >= netMinor) return next;
    return next.map((row, i) =>
      i === other ? { ...row, amount: minorToMajorInput(netMinor - typed) } : row,
    );
  }
  function addRow() {
    const next = availableToAdd[0];
    if (!next) return;
    // Seed the new tender with whatever is still outstanding so the split balances quickly (a part
    // payment has nothing to balance against, so it starts empty).
    const seed = remaining > 0 ? minorToMajorInput(remaining) : "";
    setRows((current) => [...current, { method: next, amount: seed }]);
  }
  function removeRow(index: number) {
    setRows((current) => {
      const next = current.filter((_, i) => i !== index);
      return !installment && next.length === 1
        ? [{ ...next[0], amount: minorToMajorInput(netMinor) }]
        : next;
    });
  }
  // Switching collapses back to a single cash tender: empty for a part payment (the cashier types what
  // the customer pays now), reseeded to the net total for a full one.
  function toggleInstallment(next: boolean) {
    if (next === installment) return;
    setInstallment(next);
    setNotPaid(false);
    setCashReceived("");
    setRows([{ method: "cash", amount: next ? "" : minorToMajorInput(netMinor) }]);
  }

  function confirm(withoutCustomer = false) {
    if (!canConfirm) return;
    if (customerAtRisk && !withoutCustomer) {
      setCustomerWarned(true);
      return;
    }
    // Nothing paid now: no tenders, a deposit of 0 (the host sends cash received 0).
    const tenders: SaleTender[] = notPaid
      ? []
      : rows.map((row, index) => ({
          method: row.method,
          amountMinor: amounts[index] as number,
          ...(row.method === "cash"
            ? { cashReceivedMinor: cashReceivedMinor ?? cashAmountMinor }
            : {}),
        }));
    // Offline the caller owns the snapshot customer id, so no contact is returned here; online we hand
    // back the freeform-captured name/phone for the server to upsert.
    const customer: SaleCustomer | undefined =
      disableFreeformCustomer || !freeformValid
        ? undefined
        : { name: customerName.trim(), phone: normalizePhone(customerPhone) };
    onConfirm(
      tenders,
      customer,
      installment ? (depositMinor as number) : undefined,
      installment && offerBalanceDueDate && balanceDueDate !== "" ? balanceDueDate : undefined,
    );
  }

  const partAmounts = installment ? partPaymentAmounts(netMinor) : [];
  // The customer owes the balance, so a part payment asks for them first; otherwise they come last.
  const customerBlock = (
    <>
      {disableFreeformCustomer ? (
        presetCustomer ? (
          <div className="pay-customer pay-customer--preset">
            <p className="eyebrow">{t("pay.installmentCustomer")}</p>
            <div className="pay-customer__preset">
              <strong>{presetCustomer.name}</strong>
              <span>{presetCustomer.phone}</span>
              <span>
                {t("pay.currentBalance", {
                  amount: formatMoney(presetCustomer.balanceMinor, currency, locale),
                })}
              </span>
            </div>
          </div>
        ) : null
      ) : (
        <div className="pay-customer">
          <p className="eyebrow">
            {customerRequired ? t("pay.customerRequired") : t("pay.customerOptional")}
          </p>
          <div className="pay-customer__fields">
            <input
              aria-label={t("pay.customerPhone")}
              inputMode="tel"
              placeholder={t("pay.phonePlaceholder")}
              value={customerPhone}
              disabled={submitting}
              readOnly={matchedName !== null}
              onChange={(event) => {
                setCustomerPhone(event.target.value);
                setCustomerQuery(event.target.value);
              }}
            />
            <input
              aria-label={t("pay.customerName")}
              placeholder={t("pay.namePlaceholder")}
              value={customerName}
              disabled={submitting}
              onChange={(event) => {
                setCustomerName(event.target.value);
                if (!matchedName) setCustomerQuery(event.target.value);
              }}
            />
          </div>
          {suggestions.length > 0 ? (
            <ul className="pay-customer__suggestions" role="listbox">
              {suggestions.map((match) => (
                <li key={match.id}>
                  <button
                    type="button"
                    className="pay-customer__suggestion"
                    disabled={submitting}
                    onClick={() => pickCustomer(match)}
                  >
                    <strong>{match.name}</strong>
                    <span>{match.phone}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {lookingUp ? (
            <span className="pay-customer__status">{t("pay.checking")}</span>
          ) : matchedName ? (
            <span className="pay-customer__status pay-customer__status--match">
              <span>
                {t("pay.existing", { name: matchedName })}
                {matchedOutstanding > 0 ? (
                  <span className="pay-customer__owes">
                    {" · "}
                    {t("pay.existingOwes", {
                      amount: formatMoney(matchedOutstanding, currency, locale),
                    })}
                  </span>
                ) : null}
              </span>
              <button
                type="button"
                className="button button--quiet"
                disabled={submitting}
                onClick={() => {
                  setCustomerPhone("");
                  setCustomerName("");
                  setMatchedName(null);
                  setCustomerQuery("");
                }}
              >
                {t("pay.changePhone")}
              </button>
            </span>
          ) : customerPartial ? (
            <span className="pay-customer__status pay-customer__status--hint">
              {t("pay.partialHint")}
            </span>
          ) : phoneValid && customerName.trim() === "" ? (
            <span className="pay-customer__status pay-customer__status--hint">
              {t("pay.newCustomer")}
            </span>
          ) : customerRequired && !customerValid ? (
            <span className="pay-customer__status pay-customer__status--hint">
              {t("pay.customerRequiredHint")}
            </span>
          ) : null}
        </div>
      )}
    </>
  );

  const dialogRef = useModalA11y<HTMLDivElement>(onCancel);
  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={t("pay.dialogLabel")}
    >
      <div className="modal-card pay-modal" ref={dialogRef}>
        <p className="eyebrow">{t("pay.title")}</p>
        <div className="pay-due">
          <span>{t("pay.amountDue")}</span>
          <strong>{formatMoney(netMinor, currency, locale)}</strong>
        </div>

        {canOfferInstallment ? (
          <div className="pay-modes" role="group" aria-label={t("pay.modes")}>
            {[false, true].map((part) => (
              <button
                key={String(part)}
                type="button"
                className={`pay-mode${installment === part ? " pay-mode--active" : ""}`}
                aria-pressed={installment === part}
                disabled={submitting}
                onClick={() => toggleInstallment(part)}
              >
                <strong>{t(part ? "pay.modePart" : "pay.modeFull")}</strong>
                <small>{t(part ? "pay.modePartHint" : "pay.modeFullHint")}</small>
              </button>
            ))}
          </div>
        ) : null}

        {installment ? customerBlock : null}

        {offlineTenderNotice && rows.some((row) => row.method !== "cash") ? (
          <p className="pay-offline-notice" role="note">
            {t("pay.offlineNonCashNotice")}
          </p>
        ) : null}

        {installment && !notPaid ? <p className="eyebrow">{t("pay.payingNow")}</p> : null}
        {notPaid ? (
          <div className="pay-not-paid" data-testid="pay-not-paid">
            <strong>{t("pay.notPaid")}</strong>
            <span>{t("pay.notPaidHint")}</span>
            <button
              type="button"
              className="button button--quiet"
              disabled={submitting}
              onClick={() => setNotPaid(false)}
            >
              {t("pay.notPaidUndo")}
            </button>
          </div>
        ) : null}
        <div className="pay-rows" hidden={notPaid}>
          {rows.map((row, index) => (
            <div className="pay-row" key={index}>
              <div className="pay-methods">
                {METHODS.map((method) => {
                  const disabled = usedMethods.has(method) && row.method !== method;
                  return (
                    <button
                      key={method}
                      type="button"
                      className={`pay-method${row.method === method ? " pay-method--active" : ""}`}
                      disabled={disabled || submitting}
                      onClick={() => setMethod(index, method)}
                    >
                      {t(METHOD_LABEL_KEYS[method])}
                    </button>
                  );
                })}
              </div>
              <label className="pay-amount">
                <span>{symbol}</span>
                <input
                  inputMode="decimal"
                  placeholder="0.00"
                  aria-label={t(installment ? "pay.payingNow" : "pay.tenderAmount")}
                  value={row.amount}
                  disabled={submitting}
                  onChange={(event) => setAmount(index, event.target.value)}
                />
              </label>
              {rows.length > 1 ? (
                <button
                  type="button"
                  className="pay-remove"
                  aria-label={t("pay.removeTender")}
                  disabled={submitting}
                  onClick={() => removeRow(index)}
                >
                  ×
                </button>
              ) : null}
            </div>
          ))}
        </div>

        {installment && rows.length === 1 && !notPaid ? (
          <div className="pay-quick-cash" role="group" aria-label={t("pay.quickParts")}>
            {canOfferNotPaid ? (
              <button
                type="button"
                className="pay-quick-cash__button pay-quick-cash__button--not-paid"
                disabled={submitting}
                onClick={() => {
                  setNotPaid(true);
                  setCashReceived("");
                }}
              >
                {t("pay.notPaid")}
              </button>
            ) : null}
            {partAmounts.map((amount) => (
              <button
                key={amount}
                type="button"
                className={`pay-quick-cash__button${sum === amount ? " pay-quick-cash__button--active" : ""}`}
                disabled={submitting}
                onClick={() => setAmount(0, minorToMajorInput(amount))}
              >
                {formatMoney(amount, currency, locale)}
              </button>
            ))}
          </div>
        ) : null}

        {availableToAdd.length > 0 && !notPaid ? (
          <button
            type="button"
            className="button button--quiet"
            disabled={submitting}
            onClick={addRow}
          >
            {t("pay.split")}
          </button>
        ) : null}

        {cashIndex >= 0 && !notPaid ? (
          <label className="cash-field">
            {t(installment ? "pay.cashReceivedIfMore" : "pay.cashReceived")} <span>{symbol}</span>
            <input
              inputMode="decimal"
              placeholder={
                installment && cashAmountMinor > 0 ? minorToMajorInput(cashAmountMinor) : "0.00"
              }
              value={cashReceived}
              disabled={submitting}
              onChange={(event) => setCashReceived(event.target.value)}
            />
          </label>
        ) : null}
        {!installment && cashIndex >= 0 && cashAmountMinor > 0 ? (
          <div className="pay-quick-cash" role="group" aria-label={t("pay.quickCash")}>
            {/* Round-ups first, then "Exact" last as the full-width button — exact cash is the most
                common tender, so it gets the biggest target. */}
            {(() => {
              const [exact, ...roundUps] = quickCashAmounts(cashAmountMinor);
              return [...roundUps, exact].map((amount) => {
                const isExact = amount === exact;
                return (
                  <button
                    key={amount}
                    type="button"
                    className={`pay-quick-cash__button${isExact ? " pay-quick-cash__button--exact" : ""}${cashReceivedMinor === amount ? " pay-quick-cash__button--active" : ""}`}
                    disabled={submitting}
                    onClick={() => setCashReceived(minorToMajorInput(amount))}
                  >
                    {isExact ? t("pay.exactCash") : formatMoney(amount, currency, locale)}
                  </button>
                );
              });
            })()}
          </div>
        ) : null}

        {installment ? (
          <div className="pay-installment">
            <div className="pay-installment__balance" data-testid="pay-balance">
              <span>{t("pay.balanceOwed")}</span>
              <strong>{formatMoney(balanceMinor, currency, locale)}</strong>
            </div>
            {!notPaid && sum >= netMinor ? (
              <span className="pay-customer__status pay-customer__status--hint">
                {t("pay.depositHint")}
              </span>
            ) : null}
            {offerBalanceDueDate ? (
              <div className="pay-installment__due">
                <span>{t("pay.balanceDueBy")}</span>
                <DatePicker
                  value={balanceDueDate}
                  min={todayIso()}
                  ariaLabel={t("pay.balanceDueBy")}
                  disabled={submitting}
                  onChange={setBalanceDueDate}
                />
              </div>
            ) : null}
          </div>
        ) : (
          customerBlock
        )}

        <div className="pay-summary">
          {remaining !== 0 ? (
            <div className={`pay-remaining${remaining < 0 ? " pay-remaining--over" : ""}`}>
              <span>{remaining > 0 ? t("pay.remaining") : t("pay.overBy")}</span>
              <strong>{formatMoney(Math.abs(remaining), currency, locale)}</strong>
            </div>
          ) : null}
          {cashIndex >= 0 && change > 0 && !notPaid ? (
            <div className="pay-change">
              <span>{t("pay.change")}</span>
              <strong>{formatMoney(change, currency, locale)}</strong>
            </div>
          ) : null}
        </div>

        {customerWarned && customerAtRisk ? (
          <div className="notice notice--warning" role="alert">
            <span>{t(lookingUp ? "pay.customerStillChecking" : "pay.customerNotSaved")}</span>
            <button
              type="button"
              className="button button--quiet"
              disabled={!canConfirm}
              onClick={() => confirm(true)}
            >
              {t("pay.sellWithoutCustomer")}
            </button>
          </div>
        ) : null}
        <div className="pay-actions">
          <button
            type="button"
            className="button button--quiet"
            disabled={submitting}
            onClick={onCancel}
          >
            {t("pay.cancel")}
          </button>
          <button
            type="button"
            className="button button--complete"
            disabled={!canConfirm}
            onClick={() => confirm()}
          >
            {submitting ? t("pay.completing") : t("pay.complete")}
          </button>
        </div>
      </div>
    </div>
  );
}
