import { useMemo } from "react";

import { DatePicker } from "./DatePicker";
import { useI18n } from "./i18n";
import { Select } from "./Select";

const pad = (n: number) => String(n).padStart(2, "0");
const MINUTES = Array.from({ length: 60 }, (_, minute) => ({
  value: pad(minute),
  label: pad(minute),
}));

/**
 * Themed date + time field that replaces the native `datetime-local` input, whose popup is drawn by
 * the system and ignores the theme. The value is the same local `YYYY-MM-DDTHH:mm` string (or "").
 */
export function DateTimeField({
  label,
  value,
  onChange,
  disabled = false,
  clearable = false,
  testId,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  /** Offer a button that empties the field, for optional dates. */
  clearable?: boolean;
  testId?: string;
}) {
  const { t, locale } = useI18n();
  const [date = "", time = ""] = value.split("T");
  const [hour = "00", minute = "00"] = time ? time.split(":") : [];
  const hours = useMemo(() => {
    const format = new Intl.DateTimeFormat(locale, { hour: "numeric" });
    return Array.from({ length: 24 }, (_, h) => ({
      value: pad(h),
      label: format.format(new Date(2026, 0, 1, h)),
    }));
  }, [locale]);

  return (
    <div className="field" role="group" aria-label={label} data-testid={testId}>
      <span>{label}</span>
      <div className="datetime-field">
        <DatePicker
          ariaLabel={label}
          value={date}
          disabled={disabled}
          onChange={(next) => onChange(next ? `${next}T${hour}:${minute}` : "")}
        />
        <Select
          ariaLabel={`${label}: ${t("datepicker.hour")}`}
          value={date ? hour : ""}
          placeholder="--"
          disabled={disabled || !date}
          options={hours}
          onChange={(next) => onChange(`${date}T${next}:${minute}`)}
        />
        <Select
          ariaLabel={`${label}: ${t("datepicker.minute")}`}
          value={date ? minute : ""}
          placeholder="--"
          disabled={disabled || !date}
          options={MINUTES}
          onChange={(next) => onChange(`${date}T${hour}:${next}`)}
        />
        {clearable && value ? (
          <button
            type="button"
            className="button button--quiet datetime-field__clear"
            disabled={disabled}
            onClick={() => onChange("")}
          >
            {t("datepicker.clear")}
          </button>
        ) : null}
      </div>
    </div>
  );
}
