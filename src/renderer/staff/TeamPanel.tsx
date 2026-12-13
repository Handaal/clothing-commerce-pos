import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import type {
  AssignableStaffRole,
  PosLoginSummary,
  StaffSummary,
  TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { ApiHttpError } from "@shifted/clothing-commerce-sdk";

import type { PosAuthBridge, PosRole, PosUser } from "../../shared/pos-auth";
import { isPosPinFormat } from "../../shared/pos-auth";
import { toRosterCache } from "../auth/rosterCache";
import { AppPasswordPanel } from "../settings/AppPasswordPanel";
import { useI18n } from "../shell/i18n";
import { Icons } from "../shell/icons";
import { RowMenu } from "../shell/RowMenu";
import { WhenChanged } from "../shell/SaveBar";
import { Select } from "../shell/Select";
import { SECTIONS } from "../shell/sections";
import { useToast } from "../shell/Toast";
import { useModalA11y } from "../shell/useModalA11y";
import { ConfirmDialog } from "../website/ConfirmDialog";
import { AddSignInModal } from "./AddSignInModal";
import { AddStaffModal } from "./AddStaffModal";
import { MANAGER_ONLY_SECTIONS, cashierSections, isOwner, loadAllStaff } from "./owners";
import { pickPosRole } from "./posRole";

// The one place for people: everyone on the team (with or without a POS sign-in), their profile, their
// sign-in (username, role, PIN, sections, Admin app password), salary, deactivation and deletion.
// Replaces the old Settings → Team list and the separate "Team profiles" table.
// The device-local roster cache (pre-sign-in name picker) is mirrored after every read.

const GRANTABLE_SECTIONS = SECTIONS.filter(
  (section) => section.id !== "pos" && !MANAGER_ONLY_SECTIONS.has(section.id),
);

interface EditState {
  membershipId: string;
  login: PosLoginSummary | null;
  name: string;
  position: string;
  phone: string;
  role: PosRole;
  pin: string;
  permissions: string[];
}

function Dialog({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const ref = useModalA11y<HTMLDivElement>(onClose);
  return (
    <div className="staff-modal__scrim" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="staff-modal" ref={ref} onClick={(event) => event.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}

export function TeamPanel({
  client,
  currency,
  rosterBridge,
  operator,
  salaried,
  onSetSalary,
  onChanged,
}: {
  client: TenantCommerceClient;
  currency: string;
  rosterBridge?: PosAuthBridge;
  operator: PosUser | null;
  /** Members with a salary. Payroll only lists people who have one, so the rest are offered "Set salary". */
  salaried: ReadonlySet<string>;
  onSetSalary: (member: StaffSummary) => void;
  /** Someone was added, changed, deactivated or deleted: the payroll and attendance views reload. */
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [staff, setStaff] = useState<readonly StaffSummary[]>([]);
  const [logins, setLogins] = useState<readonly PosLoginSummary[]>([]);
  const [roles, setRoles] = useState<readonly AssignableStaffRole[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [signInFor, setSignInFor] = useState<StaffSummary | null>(null);
  const [edit, setEdit] = useState<EditState | null>(null);
  const [passwordFor, setPasswordFor] = useState<PosLoginSummary | null>(null);
  const [showDeactivated, setShowDeactivated] = useState(false);
  // The person waiting for a yes/no in the themed confirmation dialog.
  const [pending, setPending] = useState<{
    kind: "deactivate" | "delete";
    member: StaffSummary;
  } | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [people, loginList, roleList] = await Promise.all([
        loadAllStaff(client),
        client.listPosLogins(),
        client.listAssignableStaffRoles().catch(() => ({ items: [] })),
      ]);
      setStaff(people);
      setLogins(loginList.items);
      setRoles(roleList.items);
      setError(null);
      void rosterBridge
        ?.replaceRosterCache(toRosterCache(loginList.items, people))
        .catch(() => undefined);
    } catch {
      setError(t("posUsers.loadError"));
    } finally {
      setLoading(false);
    }
  }, [client, rosterBridge, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial external read (server lists)
    void refresh();
  }, [refresh]);

  const changed = useCallback(async () => {
    await refresh();
    onChanged();
  }, [refresh, onChanged]);

  const errorText = useCallback(
    (caught: unknown): string => {
      if (caught instanceof ApiHttpError) {
        if (caught.code === "LAST_POS_ADMIN" || caught.code === "LAST_STAFF_ADMIN")
          return t("posUsers.lastAdmin");
        if (caught.code === "POS_ROLE_UNAVAILABLE") return t("posUsers.roleUnavailable");
        if (caught.code === "OWNER_REQUIRED") return t("posUsers.ownerOnly");
        if (caught.code === "LAST_OWNER") return t("posUsers.lastOwner");
        if (caught.code === "STAFF_NOT_DEACTIVATED") return t("team.notDeactivated");
        if (caught.code === "STAFF_PRIVILEGE_ESCALATION") return t("posUsers.escalationDenied");
        if (caught.code === "POS_LOGIN_EXISTS") return t("team.hasSignIn");
        if (caught.code === "POS_USERNAME_TAKEN") return t("login.usernameTaken");
        if (caught.status === 400) return t("posUsers.invalidPin");
        if (caught.status === 403) return t("posUsers.escalationDenied");
        if (caught.status === 409) return t("posUsers.conflict");
      }
      return t("posUsers.saveError");
    },
    [t],
  );

  const loginById = useMemo(() => new Map(logins.map((l) => [l.membershipId, l])), [logins]);
  const ownerIds = useMemo(
    () => new Set(staff.filter((member) => isOwner(member)).map((m) => m.membershipId)),
    [staff],
  );
  const operatorIsOwner = operator !== null && ownerIds.has(operator.id);
  const activeOwnerCount = staff.filter(
    (m) => ownerIds.has(m.membershipId) && m.status === "active",
  ).length;
  const active = staff.filter((m) => m.status !== "deactivated");
  const deactivated = staff.filter((m) => m.status === "deactivated");
  const nameOf = (member: StaffSummary) =>
    member.displayName ?? loginById.get(member.membershipId)?.displayName ?? t("staff.member");

  async function act(action: () => Promise<unknown>, done: string | null) {
    setBusy(true);
    try {
      await action();
      if (done) toast.success(done);
      await changed();
    } catch (caught) {
      toast.error(errorText(caught));
    } finally {
      setBusy(false);
    }
  }

  function deactivate(member: StaffSummary) {
    setPending(null);
    void act(
      () =>
        client.updateStaffStatus({
          idempotencyKey: crypto.randomUUID(),
          membershipId: member.membershipId,
          status: "deactivated",
        }),
      t("staff.profile.deactivated"),
    );
  }

  // Deactivated people keep their sign-ins, so reactivating lets them sign in again straight away.
  function reactivate(member: StaffSummary) {
    void act(
      () =>
        client.updateStaffStatus({
          idempotencyKey: crypto.randomUUID(),
          membershipId: member.membershipId,
          status: "active",
        }),
      t("team.reactivated", { name: nameOf(member) }),
    );
  }

  function remove(member: StaffSummary) {
    const name = nameOf(member);
    setPending(null);
    void act(
      () =>
        client.deleteStaff({
          idempotencyKey: crypto.randomUUID(),
          membershipId: member.membershipId,
        }),
      t("team.deleted", { name }),
    );
  }

  async function saveEdit() {
    if (!edit || busy) return;
    const name = edit.name.trim();
    if (name === "") return;
    if (edit.login && edit.pin !== "" && !isPosPinFormat(edit.pin)) {
      toast.error(t("posUsers.invalidPin"));
      return;
    }
    setBusy(true);
    try {
      await client.updateStaffProfile({
        membershipId: edit.membershipId,
        idempotencyKey: crypto.randomUUID(),
        displayName: name,
        position: edit.position.trim() || null,
        phone: edit.phone.trim() || null,
      });
      if (edit.login) {
        await client.updatePosLogin({
          idempotencyKey: crypto.randomUUID(),
          membershipId: edit.membershipId,
          displayName: name,
          posRole: edit.role,
          posPermissions: edit.role === "cashier" ? cashierSections(edit.permissions) : [],
        });
        if (edit.pin !== "") {
          await client.setPosLoginPin({
            idempotencyKey: crypto.randomUUID(),
            membershipId: edit.membershipId,
            pin: edit.pin,
          });
          toast.success(t("posUsers.offlinePinSelfEnroll"));
        }
      }
      setEdit(null);
      toast.success(t("staff.profile.saved"));
      await changed();
    } catch (caught) {
      toast.error(errorText(caught));
      void refresh();
    } finally {
      setBusy(false);
    }
  }

  function openEdit(member: StaffSummary) {
    const login = loginById.get(member.membershipId) ?? null;
    setPasswordFor(null);
    setEdit({
      membershipId: member.membershipId,
      login,
      name: member.displayName ?? login?.displayName ?? "",
      position: member.position ?? "",
      phone: member.phone ?? "",
      role: login?.posRole ?? "cashier",
      pin: "",
      permissions: cashierSections(login?.posPermissions ?? []),
    });
  }

  const roleUnavailable =
    edit?.login && roles.length > 0 ? pickPosRole(edit.role, roles) === null : false;

  return (
    <section className="staff-card" data-testid="team-panel">
      <div className="staff-card__head">
        <h2>{t("team.title")}</h2>
        <button className="button" disabled={busy} onClick={() => setAdding(true)}>
          {t("staff.add.add")}
        </button>
      </div>

      {error ? (
        <div className="notice notice--error" role="alert">
          <span>{error}</span>
          <button className="button button--quiet" onClick={() => void refresh()}>
            {t("common.retry")}
          </button>
        </div>
      ) : null}

      {passwordFor ? (
        <AppPasswordPanel
          client={client}
          user={passwordFor}
          onCancel={() => setPasswordFor(null)}
          onDone={(key) => {
            toast.success(t(key, { name: passwordFor.displayName ?? passwordFor.username }));
            setPasswordFor(null);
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
                <th>{t("staff.col.employee")}</th>
                <th>{t("staff.profile.phone")}</th>
                <th>{t("team.signIn")}</th>
                <th>{t("appPassword.col")}</th>
                <th className="end">{t("staff.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {active.map((member) => {
                const login = loginById.get(member.membershipId) ?? null;
                const owner = ownerIds.has(member.membershipId);
                const self = member.membershipId === operator?.id;
                const ownerLocked = owner && (!operatorIsOwner || activeOwnerCount <= 1);
                const passwordAction =
                  login !== null && !(self && login.hasAppPassword) && !(owner && !operatorIsOwner);
                return (
                  <tr key={member.membershipId}>
                    <td>
                      <strong>{nameOf(member)}</strong>
                      {owner ? (
                        <>
                          {" "}
                          <span className="pill pill--good">{t("posUsers.owner")}</span>
                        </>
                      ) : null}
                      {!salaried.has(member.membershipId) ? (
                        <>
                          {" "}
                          <span className="pill pill--bad">{t("staff.noSalary")}</span>
                        </>
                      ) : null}
                      {member.position ? <small>{member.position}</small> : null}
                    </td>
                    <td>{member.phone || "—"}</td>
                    <td>
                      {login ? (
                        <>
                          <span className="muted">{login.username}</span>{" "}
                          <span className={`pill ${login.posRole === "admin" ? "pill--good" : ""}`}>
                            {t(`login.role.${login.posRole}`)}
                          </span>
                        </>
                      ) : (
                        <span className="muted">{t("staff.add.withoutLogin")}</span>
                      )}
                    </td>
                    <td>
                      {login ? (
                        <>
                          <span className={`pill ${login.hasAppPassword ? "pill--good" : ""}`}>
                            {login.hasAppPassword ? t("appPassword.yes") : t("appPassword.no")}
                          </span>
                          {self && login.hasAppPassword ? (
                            <small className="muted app-password-hint">
                              {t("appPassword.selfHint")}
                            </small>
                          ) : null}
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="end">
                      <RowMenu
                        disabled={busy}
                        testId={`team-menu-${member.membershipId}`}
                        items={[
                          {
                            key: "edit",
                            label: t("posUsers.edit"),
                            icon: <Icons.edit />,
                            onSelect: () => openEdit(member),
                          },
                          login === null && {
                            key: "sign-in",
                            label: t("team.addSignIn"),
                            icon: <Icons.staff />,
                            testId: `team-add-sign-in-${member.membershipId}`,
                            onSelect: () => setSignInFor(member),
                          },
                          !salaried.has(member.membershipId) && {
                            key: "salary",
                            label: t("staff.setSalary"),
                            icon: <Icons.adjust />,
                            onSelect: () => onSetSalary(member),
                          },
                          passwordAction &&
                            login && {
                              key: "password",
                              label: login.hasAppPassword
                                ? t("appPassword.actionReset")
                                : t("appPassword.actionGive"),
                              icon: <Icons.settings />,
                              testId: `app-password-${login.username}`,
                              onSelect: () => {
                                setEdit(null);
                                setPasswordFor(login);
                              },
                            },
                          !(self || ownerLocked) && {
                            key: "deactivate",
                            label: t("posUsers.deactivate"),
                            icon: <Icons.logout />,
                            danger: true,
                            onSelect: () => setPending({ kind: "deactivate", member }),
                          },
                        ]}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {deactivated.length > 0 ? (
        <div className="team-deactivated" data-testid="team-deactivated">
          <button
            type="button"
            className="button button--quiet"
            aria-expanded={showDeactivated}
            onClick={() => setShowDeactivated((open) => !open)}
          >
            {t("team.deactivated", { count: deactivated.length })}
          </button>
          {showDeactivated ? (
            <>
              <p className="muted">{t("team.deactivatedHint")}</p>
              <div className="staff-table-wrap">
                <table className="staff-table">
                  <tbody>
                    {deactivated.map((member) => {
                      const login = loginById.get(member.membershipId);
                      return (
                        <tr key={member.membershipId}>
                          <td>
                            <strong>{nameOf(member)}</strong>{" "}
                            <span className="pill pill--bad">{t("posUsers.inactive")}</span>
                            {member.position ? <small>{member.position}</small> : null}
                          </td>
                          <td className="muted">
                            {login ? login.username : t("staff.add.withoutLogin")}
                          </td>
                          <td className="end">
                            <RowMenu
                              disabled={busy}
                              testId={`team-menu-${member.membershipId}`}
                              items={[
                                {
                                  key: "reactivate",
                                  label: t("team.reactivate"),
                                  icon: <Icons.sync />,
                                  onSelect: () => void reactivate(member),
                                },
                                {
                                  key: "delete",
                                  label: t("team.delete"),
                                  icon: <Icons.trash />,
                                  danger: true,
                                  disabled: member.membershipId === operator?.id,
                                  onSelect: () => setPending({ kind: "delete", member }),
                                },
                              ]}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </div>
      ) : null}

      {edit ? (
        <Dialog onClose={() => setEdit(null)}>
          <h3>{t("team.editTitle", { name: edit.name || t("staff.member") })}</h3>
          <form
            className="staff-modal__body"
            onSubmit={(event) => {
              event.preventDefault();
              void saveEdit();
            }}
          >
            <label className="field">
              {t("staff.col.employee")}
              <input
                value={edit.name}
                maxLength={120}
                onChange={(e) => setEdit({ ...edit, name: e.target.value })}
              />
            </label>
            <div className="suppliers-field-row">
              <label className="field">
                {t("staff.profile.position")}
                <input
                  value={edit.position}
                  maxLength={80}
                  onChange={(e) => setEdit({ ...edit, position: e.target.value })}
                />
              </label>
              <label className="field">
                {t("staff.profile.phone")}
                <input
                  value={edit.phone}
                  maxLength={30}
                  onChange={(e) => setEdit({ ...edit, phone: e.target.value })}
                />
              </label>
            </div>
            {edit.login ? (
              <EditLogin
                edit={edit}
                targetIsOwner={ownerIds.has(edit.membershipId)}
                operatorIsOwner={operatorIsOwner}
                roleUnavailable={roleUnavailable}
                onChange={setEdit}
              />
            ) : (
              <p className="muted">{t("team.noLoginHint")}</p>
            )}
            <div className="staff-modal__actions">
              <button
                type="button"
                className="button button--quiet"
                disabled={busy}
                onClick={() => setEdit(null)}
              >
                {t("common.cancel")}
              </button>
              <WhenChanged value={edit}>
                <button type="submit" className="button" disabled={busy || edit.name.trim() === ""}>
                  {t("common.save")}
                </button>
              </WhenChanged>
            </div>
          </form>
        </Dialog>
      ) : null}

      {pending ? (
        <ConfirmDialog
          title={
            pending.kind === "delete"
              ? t("team.deleteTitle", { name: nameOf(pending.member) })
              : t("team.deactivateTitle", { name: nameOf(pending.member) })
          }
          message={
            pending.kind === "delete"
              ? t("team.deleteConfirm", { name: nameOf(pending.member) })
              : t("team.deactivateConfirm")
          }
          confirmLabel={pending.kind === "delete" ? t("team.delete") : t("posUsers.deactivate")}
          busy={busy}
          onCancel={() => setPending(null)}
          onConfirm={() =>
            pending.kind === "delete" ? remove(pending.member) : deactivate(pending.member)
          }
        />
      ) : null}

      {signInFor ? (
        <AddSignInModal
          client={client}
          member={signInFor}
          name={nameOf(signInFor)}
          errorText={errorText}
          onClose={() => setSignInFor(null)}
          onDone={() => {
            toast.success(t("team.signInAdded", { name: nameOf(signInFor) }));
            setSignInFor(null);
            void changed();
          }}
        />
      ) : null}

      {adding ? (
        <AddStaffModal
          client={client}
          currency={currency}
          rosterBridge={rosterBridge}
          onClose={() => setAdding(false)}
          onCreated={(name) => {
            setAdding(false);
            toast.success(t("staff.add.created", { name }));
            void changed();
          }}
        />
      ) : null}
    </section>
  );
}

function EditLogin({
  edit,
  targetIsOwner,
  operatorIsOwner,
  roleUnavailable,
  onChange,
}: {
  edit: EditState;
  targetIsOwner: boolean;
  operatorIsOwner: boolean;
  roleUnavailable: boolean;
  onChange: (edit: EditState) => void;
}) {
  const { t } = useI18n();
  const pinLocked = targetIsOwner && !operatorIsOwner;
  return (
    <fieldset className="team-login">
      <legend>
        {t("staff.profile.login")} · <span className="muted">{edit.login?.username}</span>
      </legend>
      <div className="suppliers-field-row">
        <label className="field">
          {t("posUsers.colRole")}
          <Select<PosRole>
            ariaLabel={t("posUsers.colRole")}
            value={edit.role}
            disabled={targetIsOwner}
            onChange={(role) => onChange({ ...edit, role })}
            options={[
              { value: "cashier", label: t("login.role.cashier") },
              { value: "admin", label: t("login.role.admin") },
            ]}
          />
        </label>
        <label className="field">
          {t("posUsers.newPinOptional")}
          {/* ADR-043: masked, never filtered or truncated — digits, min 4, no max. */}
          <input
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            value={edit.pin}
            disabled={pinLocked}
            placeholder={t("login.pinRule")}
            onChange={(e) => onChange({ ...edit, pin: e.target.value })}
          />
        </label>
      </div>
      {targetIsOwner ? (
        <p className="muted">
          {t("posUsers.ownerRoleFixed")}
          {pinLocked ? ` ${t("posUsers.ownerPinOwnerOnly")}` : ""}
        </p>
      ) : null}
      {roleUnavailable ? <p className="muted">{t("posUsers.roleUnavailable")}</p> : null}
      {edit.role === "cashier" ? (
        <div className="pos-users-perms">
          <p>{t("posUsers.sectionsAllowed")}</p>
          {GRANTABLE_SECTIONS.map((section) => (
            <label key={section.id} className="pos-users-perm">
              <input
                type="checkbox"
                checked={edit.permissions.includes(section.id)}
                onChange={(e) =>
                  onChange({
                    ...edit,
                    permissions: e.target.checked
                      ? [...edit.permissions, section.id]
                      : edit.permissions.filter((id) => id !== section.id),
                  })
                }
              />
              {t(section.labelKey)}
            </label>
          ))}
          <p className="muted">{t("posUsers.staffManagerOnly")}</p>
        </div>
      ) : null}
    </fieldset>
  );
}
