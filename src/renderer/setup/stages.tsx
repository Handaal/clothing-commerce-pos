import {
  AccountPasswordSchema,
  AccountUsernameSchema,
  ApiHttpError,
  type SaveShopSetupStepRequest,
  type ShopSetup,
  type ShopSetupStepId,
  type TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { useRef, useState, type FormEvent, type ReactNode } from "react";

import { isPosPinFormat, type PosRole } from "../../shared/pos-auth";
import { parseMajorToMinor } from "../money";
import { useI18n } from "../shell/i18n";
import { Select } from "../shell/Select";
import { pickPosRole } from "../staff/posRole";
import { SetupCard, SetupCheck, SetupError, SetupField } from "./parts";

export interface StageProps {
  data: ShopSetup;
  onSave: (input: SaveShopSetupStepRequest) => void;
}

function StageForm({ onSubmit, children }: { onSubmit: () => void; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <form
      className="setup-form"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
      <button className="button" type="submit">
        {t("setup.continue")}
      </button>
    </form>
  );
}

export function BusinessStage({ data, onSave }: StageProps) {
  const { t } = useI18n();
  const { business } = data;
  const [name, setName] = useState(business.displayName);
  const [phone, setPhone] = useState(business.contactPhone ?? "");
  const [legal, setLegal] = useState(business.legalName ?? "");
  const [tax, setTax] = useState(business.taxIdentifier ?? "");
  const [email, setEmail] = useState(business.contactEmail ?? "");
  return (
    <StageForm
      onSubmit={() => {
        if (!name.trim()) return;
        onSave({
          step: "business",
          expectedVersion: data.version,
          profile: {
            displayName: name.trim(),
            legalName: legal.trim() || null,
            contactPhone: phone.trim() || null,
            contactEmail: email.trim() || null,
            taxIdentifier: tax.trim() || null,
          },
        });
      }}
    >
      <SetupCard title={t("setup.title.business")}>
        <div className="setup-grid">
          <SetupField
            label={t("setup.businessName")}
            value={name}
            onValue={setName}
            error={name.trim() ? null : t("setup.required")}
            required
          />
          <SetupField label={t("setup.phone")} value={phone} onValue={setPhone} dir="ltr" />
          <SetupField label={t("setup.legalName")} value={legal} onValue={setLegal} />
          <SetupField label={t("setup.tax")} value={tax} onValue={setTax} />
          <SetupField label={t("setup.email")} value={email} onValue={setEmail} dir="ltr" />
        </div>
      </SetupCard>
    </StageForm>
  );
}

export function ShopStage({ data, onSave }: StageProps) {
  const { t } = useI18n();
  const [shop, setShop] = useState(data.shop?.displayName ?? t("setup.default.shop"));
  const [brand, setBrand] = useState(data.brand?.displayName ?? data.business.displayName);
  const [address, setAddress] = useState(data.shop?.addressLine1 ?? "");
  const [city, setCity] = useState(data.shop?.city ?? "");
  const [phone, setPhone] = useState(
    (data.shop ? data.shop.contactPhone : data.business.contactPhone) ?? "",
  );
  const [stock, setStock] = useState(data.shopStock?.displayName ?? t("setup.default.stock"));
  const [separate, setSeparate] = useState(data.warehouse !== null);
  const [warehouse, setWarehouse] = useState(
    data.warehouse?.displayName ?? t("setup.default.warehouse"),
  );
  const missing = (value: string) => (value.trim() ? null : t("setup.required"));
  return (
    <StageForm
      onSubmit={() => {
        if ([shop, brand, stock, ...(separate ? [warehouse] : [])].some((v) => !v.trim())) return;
        onSave({
          step: "shop",
          expectedVersion: data.version,
          shopName: shop.trim(),
          brandName: brand.trim(),
          addressLine1: address.trim(),
          city: city.trim(),
          contactPhone: phone.trim(),
          stockName: stock.trim(),
          ...(separate
            ? {
                warehouseName: warehouse.trim(),
                warehouseStockName: t("setup.default.warehouseStock"),
              }
            : {}),
        });
      }}
    >
      <SetupCard title={t("setup.shopSection")}>
        <div className="setup-grid">
          <SetupField
            label={t("setup.shopName")}
            value={shop}
            onValue={setShop}
            error={missing(shop)}
            required
          />
          <SetupField
            label={t("setup.brandName")}
            value={brand}
            onValue={setBrand}
            hint={t("setup.brandHint")}
            error={missing(brand)}
            required
          />
          <SetupField label={t("setup.address")} value={address} onValue={setAddress} />
          <SetupField label={t("setup.city")} value={city} onValue={setCity} />
          <SetupField label={t("setup.phone")} value={phone} onValue={setPhone} dir="ltr" />
        </div>
      </SetupCard>
      <SetupCard title={t("setup.stockSection")}>
        <div className="setup-grid">
          <SetupField
            label={t("setup.stockName")}
            value={stock}
            onValue={setStock}
            hint={t("setup.stockHint")}
            error={missing(stock)}
            required
          />
          {separate ? (
            <SetupField
              label={t("setup.warehouseName")}
              value={warehouse}
              onValue={setWarehouse}
              error={missing(warehouse)}
              required
            />
          ) : null}
        </div>
        <SetupCheck label={t("setup.warehouse")} checked={separate} onChange={setSeparate} />
      </SetupCard>
    </StageForm>
  );
}

const MAX_TILLS = 20;
const wholeNumber = (value: string, min: number, max: number): number | null => {
  const text = value.trim();
  if (!/^[0-9]+$/.test(text)) return null;
  const number = Number(text);
  return number >= min && number <= max ? number : null;
};

export function TillsStage({ data, onSave }: StageProps) {
  const { t } = useI18n();
  const [tills, setTills] = useState<{ id?: string; name: string }[]>(() =>
    data.tills.length > 0
      ? data.tills.map((till) => ({ id: till.id, name: till.displayName }))
      : [{ name: t("setup.default.till", { number: 1 }) }],
  );
  const [footer, setFooter] = useState(data.shop?.receiptFooter ?? "");
  const [returns, setReturns] = useState(data.returns.enabled);
  const [days, setDays] = useState(String(data.returns.windowDays ?? 14));
  const [manual, setManual] = useState(data.returns.manualRefundsEnabled);
  const [low, setLow] = useState(String(data.business.lowStockThreshold));
  const names = tills.map((till) => till.name.trim().toLowerCase());
  const tillError = (index: number) =>
    !names[index]
      ? t("setup.required")
      : names.indexOf(names[index]!) !== index
        ? t("setup.err.tillSame")
        : null;
  const windowDays = wholeNumber(days, 0, 3650);
  const lowStock = wholeNumber(low, 1, 1000);
  const addTill = () =>
    setTills((current) => {
      const used = new Set(current.map((till) => till.name.trim()));
      let number = current.length + 1;
      while (used.has(t("setup.default.till", { number }))) number += 1;
      return [...current, { name: t("setup.default.till", { number }) }];
    });
  return (
    <StageForm
      onSubmit={() => {
        if (tills.some((_, index) => tillError(index)) || lowStock === null) return;
        if (returns && windowDays === null) return;
        onSave({
          step: "tills",
          expectedVersion: data.version,
          tills: tills.map((till) => ({ ...till, name: till.name.trim() })),
          receiptFooter: footer.trim(),
          returnsEnabled: returns,
          returnWindowDays: windowDays ?? data.returns.windowDays ?? 14,
          manualRefundsEnabled: manual,
          lowStockThreshold: lowStock,
        });
      }}
    >
      <SetupCard title={t("setup.tillsSection")}>
        {tills.map((till, index) => (
          // Rows have no id until saved and are only added or removed, so position is the identity.
          <div className="setup-till" key={`${till.id ?? "new"}-${index}`}>
            <SetupField
              label={t("setup.tillName", { number: index + 1 })}
              value={till.name}
              error={tillError(index)}
              onValue={(name) =>
                setTills((current) =>
                  current.map((item, position) => (position === index ? { ...item, name } : item)),
                )
              }
              required
            />
            {tills.length > 1 ? (
              <button
                type="button"
                className="button button--quiet"
                aria-label={t("setup.removeTill", { number: index + 1 })}
                onClick={() =>
                  setTills((current) => current.filter((_, position) => position !== index))
                }
              >
                ✕
              </button>
            ) : null}
          </div>
        ))}
        {tills.length < MAX_TILLS ? (
          <button type="button" className="button button--quiet" onClick={addTill}>
            + {t("setup.addTill")}
          </button>
        ) : null}
      </SetupCard>
      <SetupCard title={t("setup.receiptSection")}>
        <label className="field">
          {t("setup.receiptFooter")}
          <textarea
            rows={2}
            maxLength={2000}
            value={footer}
            onChange={(event) => setFooter(event.target.value)}
          />
        </label>
      </SetupCard>
      <SetupCard title={t("setup.returnsSection")}>
        <SetupCheck label={t("setup.returnsEnabled")} checked={returns} onChange={setReturns} />
        {returns ? (
          <SetupCheck label={t("setup.manualRefunds")} checked={manual} onChange={setManual} />
        ) : null}
        <div className="setup-grid">
          {returns ? (
            <SetupField
              label={t("setup.returnDays")}
              value={days}
              onValue={setDays}
              inputMode="numeric"
              error={windowDays === null ? t("setup.err.days") : null}
            />
          ) : null}
          <SetupField
            label={t("setup.lowStock")}
            value={low}
            onValue={setLow}
            inputMode="numeric"
            error={lowStock === null ? t("setup.err.lowStock") : null}
          />
        </div>
      </SetupCard>
    </StageForm>
  );
}

export function TeamStage({
  data,
  client,
  onChanged,
  onContinue,
}: {
  data: ShopSetup;
  client: TenantCommerceClient;
  onChanged: () => Promise<void>;
  onContinue: () => void;
}) {
  const { t } = useI18n();
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  return (
    <div className="setup-form">
      <SetupCard title={t("setup.stage.team")}>
        <ul className="setup-people">
          {data.accounts.map((account) => (
            <li key={account.membershipId}>
              <span>
                <strong>{account.displayName}</strong>
                <small>
                  {t(account.isOwner ? "setup.owner" : `setup.role.${account.role}`)}
                  {account.username ? ` · ${account.username}` : ""}
                </small>
                {account.issue ? <small>{t(`setup.issue.${account.issue}`)}</small> : null}
              </span>
              <span className={`pill ${account.canSignInToTill ? "pill--good" : "pill--warn"}`}>
                {t(account.canSignInToTill ? "setup.accountReady" : "setup.accountBlocked")}
              </span>
            </li>
          ))}
        </ul>
        {!adding ? (
          <button
            type="button"
            className="button button--quiet"
            onClick={() => {
              setAdded(null);
              setAdding(true);
            }}
          >
            + {t("setup.addPerson")}
          </button>
        ) : null}
      </SetupCard>
      {added ? <p role="status">{t("setup.personAdded", { name: added })}</p> : null}
      {adding ? (
        <PersonForm
          client={client}
          currency={data.business.defaultCurrency}
          onCancel={() => {
            setAdding(false);
            void onChanged();
          }}
          onAdded={async (name) => {
            await onChanged();
            setAdding(false);
            setAdded(name);
          }}
        />
      ) : (
        <>
          {data.accounts.length === 1 ? <p className="muted">{t("setup.onlyYou")}</p> : null}
          {!data.teamReady ? (
            <div className="notice notice--warning">{t("setup.teamNotReady")}</div>
          ) : null}
          <button type="button" className="button" disabled={!data.teamReady} onClick={onContinue}>
            {t("setup.teamContinue")}
          </button>
        </>
      )}
    </div>
  );
}

const PERSON = { name: "", username: "", pin: "", salary: "", password: "" };
type PersonField = keyof typeof PERSON;

function PersonForm({
  client,
  currency,
  onCancel,
  onAdded,
}: {
  client: TenantCommerceClient;
  currency: string;
  onCancel: () => void;
  onAdded: (name: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const [values, setValues] = useState(PERSON);
  const [posRole, setPosRole] = useState<PosRole>("cashier");
  const [appAccess, setAppAccess] = useState(false);
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<PersonField, string>>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useRef(crypto.randomUUID());
  // Once set, a retry only finishes the salary and password; the person is never created twice.
  const createdId = useRef<string | null>(null);

  const field = (name: PersonField, label: string) => ({
    label,
    value: values[name],
    required: true,
    error: errors[name] ?? null,
    onValue: (value: string) => {
      setValues((current) => ({ ...current, [name]: value }));
      setErrors((current) => ({ ...current, [name]: undefined }));
    },
  });

  const save = async () => {
    if (busy) return;
    const username = values.username.trim().toLowerCase();
    const salary = parseMajorToMinor(values.salary);
    const name = values.name.trim();
    const found: typeof errors = {
      ...(name ? {} : { name: t("setup.required") }),
      ...(AccountUsernameSchema.safeParse(username).success
        ? {}
        : { username: t("setup.err.username") }),
      ...(isPosPinFormat(values.pin) ? {} : { pin: t("setup.err.pin") }),
      ...(salary === null ? { salary: t("setup.err.salary") } : {}),
      ...(appAccess &&
      (!AccountPasswordSchema.safeParse(values.password).success ||
        (username && values.password.toLowerCase().includes(username)))
        ? { password: t("setup.err.password") }
        : {}),
    };
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length > 0 || salary === null) return;
    setBusy(true);
    try {
      if (createdId.current === null) {
        const [roles, scopes] = await Promise.all([
          client.listAssignableStaffRoles({ limit: 100 }),
          client.listAssignableStaffScopes({ limit: 100 }),
        ]);
        const role = pickPosRole(posRole, roles.items);
        const scope = scopes.items.find((item) => item.scopeMode === "tenant");
        if (!role || !scope) {
          setFailure(t("setup.err.person"));
          return;
        }
        const created = await client.createPosLogin({
          idempotencyKey: key.current,
          username,
          pin: values.pin,
          displayName: name,
          roleId: role.roleId,
          accessScopeId: scope.accessScopeId,
          posRole,
          posPermissions: [],
        });
        createdId.current = created.membershipId;
      }
      const membershipId = createdId.current;
      await client.setCompensation({
        membershipId,
        baseSalaryMinor: salary,
        overtimeRateMinor: 0,
        normalHours: 0,
        currency,
      });
      if (appAccess) await client.setStaffPassword({ membershipId, password: values.password });
      await onAdded(name);
    } catch (error) {
      const http = error instanceof ApiHttpError ? error : null;
      // The service answered and created nobody, so corrected details are a new request.
      if (createdId.current === null && http && http.status < 500)
        key.current = crypto.randomUUID();
      if (http?.code === "USERNAME_TAKEN") setErrors({ username: t("setup.err.usernameTaken") });
      else setFailure(t(createdId.current ? "setup.err.personPart" : "setup.err.person", { name }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <SetupCard title={t("setup.newPerson")}>
        <div className="setup-grid">
          <SetupField {...field("name", t("setup.personName"))} maxLength={120} autoFocus />
          <div className="field setup-field">
            <span>{t("setup.personRole")}</span>
            <Select<PosRole>
              ariaLabel={t("setup.personRole")}
              value={posRole}
              onChange={setPosRole}
              options={[
                { value: "cashier", label: t("setup.role.cashier") },
                { value: "admin", label: t("setup.role.admin") },
              ]}
            />
            <small>
              {t(posRole === "admin" ? "setup.role.adminDetail" : "setup.role.cashierDetail")}
            </small>
          </div>
          <SetupField
            {...field("username", t("setup.username"))}
            hint={t("setup.usernameHint")}
            dir="ltr"
          />
          <SetupField
            {...field("pin", t("setup.pin"))}
            hint={t("setup.pinHint")}
            type={show ? "text" : "password"}
            inputMode="numeric"
            autoComplete="new-password"
          />
          <SetupField {...field("salary", t("setup.salary", { currency }))} inputMode="decimal" />
          {appAccess ? (
            <SetupField
              {...field("password", t("setup.password"))}
              hint={t("setup.passwordHint")}
              type={show ? "text" : "password"}
              autoComplete="new-password"
            />
          ) : null}
        </div>
        <SetupCheck label={t("setup.appAccess")} checked={appAccess} onChange={setAppAccess} />
        <SetupCheck label={t("setup.show")} checked={show} onChange={setShow} />
        {failure ? <SetupError message={failure} /> : null}
        <div className="button-row">
          <button className="button" type="submit" disabled={busy}>
            {t(busy ? "setup.saving" : "setup.savePerson")}
          </button>
          <button type="button" className="button button--quiet" disabled={busy} onClick={onCancel}>
            {t("setup.cancel")}
          </button>
        </div>
      </SetupCard>
    </form>
  );
}

export function ReviewStage({
  data,
  onChange,
  onFinish,
}: {
  data: ShopSetup;
  onChange: (id: ShopSetupStepId) => void;
  onFinish: () => void;
}) {
  const { t, lang } = useI18n();
  const comma = lang === "ar" ? "، " : ", ";
  const sections: { id: Exclude<ShopSetupStepId, "review">; rows: [string, string][] }[] = [
    {
      id: "business",
      rows: [
        [t("setup.businessName"), data.business.displayName],
        [t("setup.phone"), data.business.contactPhone || "—"],
        [t("setup.regionTitle"), t("setup.regionValue")],
      ],
    },
    {
      id: "shop",
      rows: [
        [t("setup.shopName"), data.shop?.displayName ?? "—"],
        [t("setup.brandName"), data.brand?.displayName ?? "—"],
        [
          t("setup.address"),
          [data.shop?.addressLine1, data.shop?.city].filter(Boolean).join(comma) || "—",
        ],
        ...(data.warehouse
          ? [[t("setup.warehouseLabel"), data.warehouse.displayName] as [string, string]]
          : []),
      ],
    },
    {
      id: "tills",
      rows: [
        [t("setup.tillsSection"), data.tills.map((till) => till.displayName).join(comma) || "—"],
        [
          t("setup.returnsLabel"),
          data.returns.enabled
            ? t("setup.returnsValue", { days: data.returns.windowDays ?? 0 })
            : t("setup.returnsOff"),
        ],
      ],
    },
    {
      id: "team",
      rows: data.accounts.map((account) => [
        account.displayName,
        t(account.isOwner ? "setup.owner" : `setup.role.${account.role}`),
      ]),
    },
  ];
  return (
    <div className="setup-form">
      <div className="setup-review">
        {sections.map((section) => (
          <SetupCard key={section.id} title={t(`setup.stage.${section.id}`)}>
            <dl>
              {section.rows.map(([label, value], index) => (
                <div key={`${label}-${index}`}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <button
              type="button"
              className="button button--quiet"
              aria-label={`${t("setup.change")}: ${t(`setup.stage.${section.id}`)}`}
              onClick={() => onChange(section.id)}
            >
              {t("setup.change")}
            </button>
          </SetupCard>
        ))}
      </div>
      {!data.readyToFinish ? (
        <div className="notice notice--warning">{t("setup.missing")}</div>
      ) : null}
      <p className="muted">{t("setup.once")}</p>
      <button type="button" className="button" disabled={!data.readyToFinish} onClick={onFinish}>
        {t("setup.finish")}
      </button>
    </div>
  );
}
