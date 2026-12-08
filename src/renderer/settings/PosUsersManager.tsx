import { useCallback, useEffect, useState } from "react";

import type {
  AssignableStaffRole,
  AssignableStaffScope,
  PosLoginSummary,
  StaffSummary,
  TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { ApiHttpError } from "@shifted/clothing-commerce-sdk";

import type { PosAuthBridge, PosRole, PosUser } from "../../shared/pos-auth";
import { isPosPinFormat } from "../../shared/pos-auth";
import { toRosterCache } from "../auth/rosterCache";
import { currencySymbol, parseMajorToMinor } from "../money";
import { useI18n } from "../shell/i18n";
import { Select } from "../shell/Select";
import { SECTIONS } from "../shell/sections";
import { pickPosRole } from "../staff/posRole";
import { AppPasswordPanel } from "./AppPasswordPanel";
import {
  MANAGER_ONLY_SECTIONS,
  cashierSections,
  isOwner,
  loadAllStaff,
  normalizeUsername,
} from "../staff/owners";

// Admin-only management of the server-backed POS-native (pos_pin) accounts (the shifted-cafe "Users"
// page, now repointed at the API). Create / edit role + section grants / reset PINs / deactivate all go
// through the SDK; the device-local `pos_users` table is kept only as a display cache for the pre-auth
// floor roster picker, mirrored here after every read/write. This screen never sees a stored PIN.
// Staff is manager-only: a cashier's server role cannot read staff, attendance or payroll.
const GRANTABLE_SECTIONS = SECTIONS.filter(
  (section) => section.id !== "pos" && !MANAGER_ONLY_SECTIONS.has(section.id),
);

interface DraftState {
  id: string | null;
  name: string;
  username: string;
  role: PosRole;
  pin: string;
  permissions: string[];
  /** Monthly base salary (major units) — required when creating a new account. */
  salary: string;
  /** Stable key for creating this account, so pressing Create again never makes a second person. */
  createKey: string;
  /** Set once the account exists; a retry then only saves the salary. */
  createdId: string | null;
}

const EMPTY_DRAFT: DraftState = {
  id: null,
  name: "",
  username: "",
  role: "cashier",
  pin: "",
  permissions: [],
  salary: "",
  createKey: "",
  createdId: null,
};

function newKey(): string {
  return crypto.randomUUID();
}

// The owner never deals with the server RBAC model: the role comes from "cashier or manager" (pickPosRole) and
// the scope is tenant-wide where one exists (else the first scope).
export function pickPosScope(scopes: readonly AssignableStaffScope[]): AssignableStaffScope | null {
  return scopes.find((scope) => scope.scopeMode === "tenant") ?? scopes[0] ?? null;
}

export function PosUsersManager({
  client,
  currency,
  rosterBridge,
  operator,
}: {
  client: TenantCommerceClient;
  currency: string;
  rosterBridge?: PosAuthBridge;
  operator: PosUser | null;
}) {
  const { t } = useI18n();
  const [users, setUsers] = useState<readonly PosLoginSummary[]>([]);
  const [roles, setRoles] = useState<readonly AssignableStaffRole[]>([]);
  const [scope, setScope] = useState<AssignableStaffScope | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [busy, setBusy] = useState(false);
  // The person whose Admin Mobile password is being given, reset or removed.
  const [passwordFor, setPasswordFor] = useState<PosLoginSummary | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  // Who holds the Owner role. Best-effort: without it the server still enforces every owner rule.
  const [staff, setStaff] = useState<readonly StaffSummary[]>([]);

  // Keep the device-local display cache in step with the server so the pre-auth floor picker (which has no
  // session to query the server with) stays populated. Best-effort: a cache failure never blocks the desk.
  const mirror = useCallback(
    (list: readonly PosLoginSummary[]) => {
      void rosterBridge?.replaceRosterCache(toRosterCache(list)).catch(() => undefined);
    },
    [rosterBridge],
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [logins, roles, scopes] = await Promise.all([
        client.listPosLogins(),
        client.listAssignableStaffRoles(),
        client.listAssignableStaffScopes(),
      ]);
      setUsers(logins.items);
      setRoles(roles.items);
      setScope(pickPosScope(scopes.items));
      setError(null);
      mirror(logins.items);
      setStaff(await loadAllStaff(client).catch(() => []));
    } catch {
      setError(t("posUsers.loadError"));
    } finally {
      setLoading(false);
    }
  }, [client, mirror, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial external read (server list)
    void refresh();
  }, [refresh]);

  const mapError = useCallback(
    (caught: unknown, creating = false): string => {
      if (caught instanceof ApiHttpError) {
        // ADR-043: the server guards the last active POS admin (409 LAST_POS_ADMIN) on demotion AND deactivation.
        if (caught.code === "LAST_POS_ADMIN" || caught.code === "LAST_STAFF_ADMIN")
          return t("posUsers.lastAdmin");
        if (caught.code === "POS_ROLE_UNAVAILABLE") return t("posUsers.roleUnavailable");
        if (caught.code === "OWNER_REQUIRED") return t("posUsers.ownerOnly");
        if (caught.code === "LAST_OWNER") return t("posUsers.lastOwner");
        // A taken username comes back as a plain conflict; elsewhere a conflict means someone else changed it.
        if (caught.code === "USERNAME_TAKEN") return t("login.usernameTaken");
        if (caught.code === "STAFF_CONFLICT" || caught.code === "IDEMPOTENCY_CONFLICT")
          return creating ? t("login.usernameTaken") : t("posUsers.conflict");
        if (caught.code === "INVALID_STAFF") return t("posUsers.invalidUsername");
        if (caught.code === "STAFF_PRIVILEGE_ESCALATION") return t("posUsers.escalationDenied");
        if (caught.status === 400) return t("posUsers.invalidPin");
        if (caught.status === 403) return t("posUsers.escalationDenied");
        if (caught.status === 409) return t("posUsers.conflict");
      }
      return t("posUsers.saveError");
    },
    [t],
  );

  const ownerIds = new Set(staff.filter((member) => isOwner(member)).map((m) => m.membershipId));
  const operatorIsOwner = operator !== null && ownerIds.has(operator.id);
  const activeOwnerCount = users.filter(
    (user) => ownerIds.has(user.membershipId) && user.status === "active",
  ).length;

  const save = useCallback(async () => {
    if (!draft || busy) return;
    const isNew = draft.id === null;
    if (draft.name.trim() === "" || (isNew && draft.username.trim() === "")) return;
    const username = isNew ? normalizeUsername(draft.username) : draft.username;
    if (username === null) {
      setError(t("posUsers.invalidUsername"));
      return;
    }
    if (isNew && draft.createdId === null && !isPosPinFormat(draft.pin)) {
      setError(t("posUsers.invalidPin"));
      return;
    }
    const salaryMinor = isNew ? parseMajorToMinor(draft.salary) : 0;
    if (salaryMinor === null) {
      setError(t("staff.add.salaryInvalid"));
      return;
    }
    const role = pickPosRole(draft.role, roles);
    if (isNew && (!role || !scope)) {
      setError(t("posUsers.saveError"));
      return;
    }
    setBusy(true);
    setError(null);
    setNote(null);
    let createdId = draft.createdId;
    try {
      const posPermissions = draft.role === "cashier" ? cashierSections(draft.permissions) : [];
      if (isNew) {
        if (createdId === null) {
          const created = await client.createPosLogin({
            idempotencyKey: draft.createKey,
            username,
            pin: draft.pin,
            displayName: draft.name.trim(),
            roleId: role!.roleId,
            accessScopeId: scope!.accessScopeId,
            posRole: draft.role,
            posPermissions,
          });
          createdId = created.membershipId;
          setDraft({ ...draft, createdId });
        }
        // Every staff member gets a salary at creation so they show up in payroll (normalHours 0 = store default).
        await client.setCompensation({
          membershipId: createdId,
          baseSalaryMinor: salaryMinor,
          overtimeRateMinor: 0,
          normalHours: 0,
          currency,
        });
        // Offline unlock is NOT provisioned from here any more (server-sealed PINs are retired): each person
        // enrols their own offline PIN on the till while online.
        setNote(t("posUsers.offlinePinSelfEnroll"));
      } else {
        await client.updatePosLogin({
          idempotencyKey: newKey(),
          membershipId: draft.id!,
          displayName: draft.name.trim(),
          posRole: draft.role,
          posPermissions,
        });
        if (draft.pin !== "") {
          if (!isPosPinFormat(draft.pin)) {
            setError(t("posUsers.invalidPin"));
            setBusy(false);
            return;
          }
          await client.setPosLoginPin({
            idempotencyKey: newKey(),
            membershipId: draft.id!,
            pin: draft.pin,
          });
          setNote(t("posUsers.offlinePinSelfEnroll"));
        }
      }
      setDraft(null);
      await refresh();
    } catch (caught) {
      if (isNew && createdId !== null) {
        // The account exists; only the salary is missing. Create again saves just the salary.
        setError(t("posUsers.salaryNotSaved"));
      } else {
        setError(mapError(caught, isNew));
        // An edit may have saved the name/role before the PIN failed: show what the server now has.
        if (!isNew) void refresh();
      }
    } finally {
      setBusy(false);
    }
  }, [draft, busy, client, roles, scope, refresh, mapError, t, currency]);

  const toggleActive = useCallback(
    async (user: PosLoginSummary) => {
      setBusy(true);
      setError(null);
      try {
        await client.updateStaffStatus({
          idempotencyKey: newKey(),
          membershipId: user.membershipId,
          status: user.status === "active" ? "deactivated" : "active",
        });
        await refresh();
      } catch (caught) {
        setError(mapError(caught));
      } finally {
        setBusy(false);
      }
    },
    [client, refresh, mapError],
  );

  return (
    <section className="staff-card">
      <div className="staff-card__head">
        <h2>{t("posUsers.title")}</h2>
        <button
          className="button button--quiet"
          disabled={busy}
          onClick={() => setDraft({ ...EMPTY_DRAFT, createKey: newKey() })}
        >
          {t("posUsers.add")}
        </button>
      </div>

      {error ? (
        <div className="notice notice--error" role="alert">
          {error}
        </div>
      ) : null}

      {note ? (
        <div className="notice notice--warning" role="status">
          {note}
        </div>
      ) : null}

      {saved ? (
        <div className="notice notice--success" role="status" data-testid="app-password-saved">
          {saved}
        </div>
      ) : null}

      {draft ? (
        <UserDraftForm
          draft={draft}
          currency={currency}
          busy={busy}
          targetIsOwner={draft.id !== null && ownerIds.has(draft.id)}
          operatorIsOwner={operatorIsOwner}
          onChange={setDraft}
          onCancel={() => {
            setDraft(null);
            setError(null);
            setNote(null);
          }}
          onSave={() => void save()}
        />
      ) : null}

      {passwordFor ? (
        <AppPasswordPanel
          client={client}
          user={passwordFor}
          onCancel={() => setPasswordFor(null)}
          onDone={(key) => {
            setPasswordFor(null);
            setError(null);
            setSaved(t(key, { name: passwordFor.displayName ?? passwordFor.username }));
            void refresh();
          }}
        />
      ) : null}

      {loading ? (
        <p className="inline-state">{t("posUsers.loading")}</p>
      ) : (
        <div className="staff-table-wrap">
          <table className="staff-table">
            <thead>
              <tr>
                <th>{t("posUsers.colName")}</th>
                <th>{t("login.username")}</th>
                <th>{t("posUsers.colRole")}</th>
                <th>{t("posUsers.colStatus")}</th>
                <th>{t("appPassword.col")}</th>
                <th className="end">{t("posUsers.colActions")}</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => {
                const active = user.status === "active";
                const owner = ownerIds.has(user.membershipId);
                // Only an owner may deactivate an owner, and never the last active one (the server refuses both).
                const ownerLocked = owner && active && (!operatorIsOwner || activeOwnerCount <= 1);
                const self = user.membershipId === operator?.id;
                // Your own existing password is changed under "My Admin app sign-in" (it needs the current one);
                // only an owner may set an owner's password. The server enforces both.
                const passwordAction =
                  active && !(self && user.hasAppPassword) && !(owner && !operatorIsOwner);
                return (
                  <tr key={user.membershipId}>
                    <td>
                      <strong>{user.displayName ?? user.username}</strong>
                    </td>
                    <td className="muted">{user.username}</td>
                    <td>
                      <span className={`pill ${user.posRole === "admin" ? "pill--good" : ""}`}>
                        {owner ? t("posUsers.owner") : t(`login.role.${user.posRole}`)}
                      </span>
                    </td>
                    <td>
                      <span className={`pill ${active ? "pill--good" : "pill--bad"}`}>
                        {active ? t("posUsers.active") : t("posUsers.inactive")}
                      </span>
                    </td>
                    <td>
                      <span className={`pill ${user.hasAppPassword ? "pill--good" : ""}`}>
                        {user.hasAppPassword ? t("appPassword.yes") : t("appPassword.no")}
                      </span>
                      {self && user.hasAppPassword ? (
                        <small className="muted app-password-hint">
                          {t("appPassword.selfHint")}
                        </small>
                      ) : null}
                    </td>
                    <td className="end">
                      <button
                        className="button button--quiet"
                        disabled={busy}
                        onClick={() => {
                          setPasswordFor(null);
                          setDraft({
                            id: user.membershipId,
                            name: user.displayName ?? "",
                            username: user.username,
                            role: user.posRole,
                            pin: "",
                            permissions: cashierSections(user.posPermissions),
                            salary: "",
                            createKey: "",
                            createdId: null,
                          });
                        }}
                      >
                        {t("posUsers.edit")}
                      </button>
                      {passwordAction ? (
                        <button
                          className="button button--quiet"
                          disabled={busy}
                          data-testid={`app-password-${user.username}`}
                          onClick={() => {
                            setDraft(null);
                            setNote(null);
                            setSaved(null);
                            setPasswordFor(user);
                          }}
                        >
                          {user.hasAppPassword
                            ? t("appPassword.actionReset")
                            : t("appPassword.actionGive")}
                        </button>
                      ) : null}
                      {ownerLocked ? null : (
                        <button
                          className="button button--quiet"
                          disabled={busy || user.membershipId === operator?.id}
                          onClick={() => void toggleActive(user)}
                        >
                          {active ? t("posUsers.deactivate") : t("posUsers.activate")}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function UserDraftForm({
  draft,
  currency,
  busy,
  targetIsOwner,
  operatorIsOwner,
  onChange,
  onCancel,
  onSave,
}: {
  draft: DraftState;
  currency: string;
  busy: boolean;
  /** Editing the owner: the role is fixed, and only an owner may set the PIN. */
  targetIsOwner: boolean;
  operatorIsOwner: boolean;
  onChange: (draft: DraftState) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const { t, locale } = useI18n();
  const isNew = draft.id === null;
  // Once the account exists, only the salary can still be saved.
  const created = draft.createdId !== null;
  const pinLocked = targetIsOwner && !operatorIsOwner;
  return (
    <form
      className="pos-users-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <div className="suppliers-field-row">
        <label className="field">
          {t("posUsers.colName")}
          <input
            value={draft.name}
            disabled={created}
            onChange={(e) => onChange({ ...draft, name: e.target.value })}
          />
        </label>
        <label className="field">
          {t("login.username")}
          <input
            value={draft.username}
            disabled={!isNew || created}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => onChange({ ...draft, username: e.target.value })}
          />
        </label>
      </div>
      <div className="suppliers-field-row">
        <label className="field">
          {t("posUsers.colRole")}
          <Select<PosRole>
            ariaLabel={t("posUsers.colRole")}
            value={draft.role}
            disabled={targetIsOwner || created}
            onChange={(role) => onChange({ ...draft, role })}
            options={[
              { value: "cashier", label: t("login.role.cashier") },
              { value: "admin", label: t("login.role.admin") },
            ]}
          />
        </label>
        <label className="field">
          {isNew ? t("login.pin") : t("posUsers.newPinOptional")}
          {/* ADR-043: masked, never filtered or truncated — the exact value is validated (digits, min 4, no max). */}
          <input
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            value={draft.pin}
            disabled={pinLocked || created}
            placeholder={t("login.pinRule")}
            onChange={(e) => onChange({ ...draft, pin: e.target.value })}
          />
        </label>
      </div>
      {targetIsOwner ? (
        <p className="muted">
          {t("posUsers.ownerRoleFixed")}
          {pinLocked ? ` ${t("posUsers.ownerPinOwnerOnly")}` : ""}
        </p>
      ) : null}
      {isNew ? (
        <div className="suppliers-field-row">
          <label className="field">
            {t("staff.baseSalary", { sym: currencySymbol(currency, locale) })}
            <input
              inputMode="decimal"
              value={draft.salary}
              placeholder="0"
              onChange={(e) => onChange({ ...draft, salary: e.target.value })}
            />
          </label>
        </div>
      ) : null}
      {draft.role === "cashier" ? (
        <fieldset className="pos-users-perms" disabled={created}>
          <legend>{t("posUsers.sectionsAllowed")}</legend>
          {GRANTABLE_SECTIONS.map((section) => {
            const checked = draft.permissions.includes(section.id);
            return (
              <label key={section.id} className="pos-users-perm">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) =>
                    onChange({
                      ...draft,
                      permissions: e.target.checked
                        ? [...draft.permissions, section.id]
                        : draft.permissions.filter((id) => id !== section.id),
                    })
                  }
                />
                {t(section.labelKey)}
              </label>
            );
          })}
          <p className="muted">{t("posUsers.staffManagerOnly")}</p>
        </fieldset>
      ) : null}
      <div className="button-row">
        <button type="submit" className="button button--complete" disabled={busy}>
          {isNew ? (created ? t("posUsers.saveSalary") : t("posUsers.create")) : t("posUsers.save")}
        </button>
        <button type="button" className="button button--quiet" disabled={busy} onClick={onCancel}>
          {t("common.cancel")}
        </button>
      </div>
    </form>
  );
}
