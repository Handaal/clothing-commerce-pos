import type {
  AssignableStaffRole,
  AssignableStaffScope,
  TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { ApiHttpError } from "@shifted/clothing-commerce-sdk";
import { useEffect, useRef, useState } from "react";

import { toRosterCache } from "../auth/rosterCache";
import type { PosAuthBridge, PosRole } from "../../shared/pos-auth";
import { isPosPinFormat } from "../../shared/pos-auth";
import { classifyCommerceError } from "../commerce/errors";
import { currencySymbol, parseMajorToMinor } from "../money";
import { pickPosScope } from "../settings/PosUsersManager";
import { useI18n } from "../shell/i18n";
import { Select } from "../shell/Select";
import { useModalA11y } from "../shell/useModalA11y";
import { normalizeUsername } from "./owners";
import { pickPosRole } from "./posRole";

// Admin flow for adding a staff member. There are exactly two kinds of staff and neither uses an email:
//  - "staff"  — no system access. Exists only so they can be clocked in/out and paid (createStaffWithoutLogin).
//  - "pos"    — a POS sign-in account: username + numeric PIN (createPosLogin, the server-backed pos_pin
//               provider). The RBAC role/scope binding is auto-mapped exactly like Settings → Users.
// Both require a monthly salary so every new team member appears in payroll from day one.
type Kind = "staff" | "pos";

export function AddStaffModal({
  client,
  currency,
  rosterBridge,
  onClose,
  onCreated,
}: {
  client: TenantCommerceClient;
  currency: string;
  rosterBridge?: PosAuthBridge;
  onClose: () => void;
  onCreated: (name: string) => void;
}) {
  const { t, locale } = useI18n();
  const dialogRef = useModalA11y<HTMLDivElement>(onClose);

  const [kind, setKind] = useState<Kind>("staff");
  const [displayName, setDisplayName] = useState("");
  const [position, setPosition] = useState("");
  const [phone, setPhone] = useState("");
  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const [posRole, setPosRole] = useState<PosRole>("cashier");
  const [salary, setSalary] = useState("");
  const [overtime, setOvertime] = useState("");

  // Each logical step keeps its own stable idempotency key so a retry after a partial failure never
  // creates a second person.
  const creationKey = useRef(crypto.randomUUID());
  const profileKey = useRef(crypto.randomUUID());
  // Once set, a retry only finishes the remaining steps — the person is never created twice.
  const [createdId, setCreatedId] = useState<string | null>(null);

  const [roles, setRoles] = useState<AssignableStaffRole[]>([]);
  const [scopes, setScopes] = useState<AssignableStaffScope[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A POS account must be bound to an RBAC role + scope; load the catalogs once.
  useEffect(() => {
    let active = true;
    void Promise.all([
      client.listAssignableStaffRoles({ limit: 100 }),
      client.listAssignableStaffScopes({ limit: 100 }),
    ])
      .then(([roleList, scopeList]) => {
        if (!active) return;
        setRoles(roleList.items);
        setScopes(scopeList.items);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [client]);

  const name = displayName.trim();
  const salaryMinor = parseMajorToMinor(salary);
  const overtimeMinor = overtime.trim() === "" ? 0 : parseMajorToMinor(overtime);
  const posReady = kind !== "pos" || (username.trim() !== "" && pin !== "");
  const canSubmit = !busy && name !== "" && salary.trim() !== "" && posReady;

  function changeKind(next: Kind) {
    // Switching type is a different intent: never replay the other type's creation key.
    if (next !== kind && createdId === null) creationKey.current = crypto.randomUUID();
    setKind(next);
    setError(null);
  }

  async function submit() {
    if (!canSubmit) return;
    if (salaryMinor === null || overtimeMinor === null) {
      setError(t("staff.add.salaryInvalid"));
      return;
    }
    const login = kind === "pos" ? normalizeUsername(username) : null;
    if (kind === "pos" && login === null) {
      setError(t("posUsers.invalidUsername"));
      return;
    }
    if (kind === "pos" && createdId === null && !isPosPinFormat(pin)) {
      setError(t("posUsers.invalidPin"));
      return;
    }
    const role = pickPosRole(posRole, roles);
    const scope = pickPosScope(scopes);
    if (kind === "pos" && (!role || !scope)) {
      setError(t("posUsers.saveError"));
      return;
    }
    setBusy(true);
    setError(null);
    let membershipId = createdId;
    try {
      if (membershipId === null) {
        const member =
          kind === "staff"
            ? await client.createStaffWithoutLogin({
                idempotencyKey: creationKey.current,
                displayName: name,
              })
            : await client.createPosLogin({
                idempotencyKey: creationKey.current,
                username: login!,
                pin,
                displayName: name,
                roleId: role!.roleId,
                accessScopeId: scope!.accessScopeId,
                posRole,
                posPermissions: [],
              });
        membershipId = member.membershipId;
        setCreatedId(membershipId);
      }
      if (position.trim() !== "" || phone.trim() !== "") {
        await client.updateStaffProfile({
          idempotencyKey: profileKey.current,
          membershipId,
          displayName: name,
          position: position.trim() || null,
          phone: phone.trim() || null,
        });
      }
      // normalHours 0 = use the store's payroll default.
      await client.setCompensation({
        membershipId,
        baseSalaryMinor: salaryMinor,
        overtimeRateMinor: overtimeMinor,
        normalHours: 0,
        currency,
      });
      if (kind === "pos" && rosterBridge) {
        // Keep the pre-auth floor roster in step so the new person can sign in on this till right away.
        void client
          .listPosLogins()
          .then((list) => rosterBridge.replaceRosterCache(toRosterCache(list.items)))
          .catch(() => undefined);
      }
      onCreated(name);
    } catch (err) {
      if (membershipId !== null) {
        // The person exists; only the profile or salary is missing. Add again finishes just those steps.
        setError(t("posUsers.salaryNotSaved"));
      } else if (
        err instanceof ApiHttpError &&
        (err.code === "USERNAME_TAKEN" || err.code === "STAFF_CONFLICT")
      ) {
        setError(t("login.usernameTaken"));
      } else if (err instanceof ApiHttpError && err.code === "INVALID_STAFF") {
        setError(t("posUsers.invalidUsername"));
      } else {
        setError(classifyCommerceError(err).message);
      }
    } finally {
      setBusy(false);
    }
  }

  const sym = currencySymbol(currency, locale);
  const created = createdId !== null;

  return (
    <div className="staff-modal__scrim" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="staff-modal" ref={dialogRef} onClick={(e) => e.stopPropagation()}>
        <h3>{t("staff.add.title")}</h3>
        <form
          className="staff-modal__body"
          id="add-staff-form"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <label className="field">
            {t("staff.add.accountType")}
            <Select<Kind>
              ariaLabel={t("staff.add.accountType")}
              value={kind}
              disabled={created}
              onChange={changeKind}
              options={[
                { value: "staff", label: t("staff.add.withoutLogin") },
                { value: "pos", label: t("staff.add.posAccount") },
              ]}
            />
          </label>
          <p className="muted">
            {kind === "staff" ? t("staff.add.withoutLoginHint") : t("staff.add.posAccountHint")}
          </p>

          <label className="field">
            {t("staff.col.employee")}
            <input
              value={displayName}
              maxLength={120}
              autoFocus
              disabled={created}
              onChange={(event) => setDisplayName(event.target.value)}
            />
          </label>

          {kind === "pos" ? (
            <>
              <div className="suppliers-field-row">
                <label className="field">
                  {t("login.username")}
                  <input
                    value={username}
                    disabled={created}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </label>
                <label className="field">
                  {t("login.pin")}
                  <input
                    type="password"
                    inputMode="numeric"
                    autoComplete="new-password"
                    value={pin}
                    disabled={created}
                    placeholder={t("login.pinRule")}
                    onChange={(e) => setPin(e.target.value)}
                  />
                </label>
              </div>
              <label className="field">
                {t("posUsers.colRole")}
                <Select<PosRole>
                  ariaLabel={t("posUsers.colRole")}
                  value={posRole}
                  disabled={created}
                  onChange={setPosRole}
                  options={[
                    { value: "cashier", label: t("login.role.cashier") },
                    { value: "admin", label: t("login.role.admin") },
                  ]}
                />
              </label>
            </>
          ) : null}

          <div className="suppliers-field-row">
            <label className="field">
              {t("staff.profile.position")}
              <input
                value={position}
                maxLength={80}
                onChange={(event) => setPosition(event.target.value)}
              />
            </label>
            <label className="field">
              {t("staff.profile.phone")}
              <input
                value={phone}
                maxLength={30}
                onChange={(event) => setPhone(event.target.value)}
              />
            </label>
          </div>

          <div className="suppliers-field-row">
            <label className="field">
              {t("staff.baseSalary", { sym })}
              <input
                inputMode="decimal"
                value={salary}
                placeholder="0"
                onChange={(event) => setSalary(event.target.value)}
              />
            </label>
            <label className="field">
              {t("staff.overtimeRate", { sym })}
              <input
                inputMode="decimal"
                value={overtime}
                placeholder="0"
                onChange={(event) => setOvertime(event.target.value)}
              />
            </label>
          </div>

          {error ? (
            <div className="notice notice--error" role="alert">
              {error}
            </div>
          ) : null}
        </form>
        <div className="staff-modal__actions">
          <button className="button button--quiet" onClick={onClose} disabled={busy}>
            {t("pay.cancel")}
          </button>
          <button className="button" type="submit" form="add-staff-form" disabled={!canSubmit}>
            {busy ? t("staff.add.adding") : t("staff.add.add")}
          </button>
        </div>
      </div>
    </div>
  );
}
