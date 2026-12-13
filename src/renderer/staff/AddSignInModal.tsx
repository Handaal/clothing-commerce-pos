import type {
  AssignableStaffRole,
  AssignableStaffScope,
  StaffSummary,
  TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { useEffect, useRef, useState } from "react";

import type { PosRole } from "../../shared/pos-auth";
import { isPosPinFormat } from "../../shared/pos-auth";
import { useI18n } from "../shell/i18n";
import { Select } from "../shell/Select";
import { useModalA11y } from "../shell/useModalA11y";
import { normalizeUsername } from "./owners";
import { pickPosRole, pickPosScope } from "./posRole";

/** A username and PIN for someone who was added without one. Their hours and pay stay as they are. */
export function AddSignInModal({
  client,
  member,
  name,
  errorText,
  onClose,
  onDone,
}: {
  client: TenantCommerceClient;
  member: StaffSummary;
  name: string;
  errorText: (caught: unknown) => string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const dialogRef = useModalA11y<HTMLDivElement>(onClose);
  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const [posRole, setPosRole] = useState<PosRole>("cashier");
  const [roles, setRoles] = useState<readonly AssignableStaffRole[]>([]);
  const [scopes, setScopes] = useState<readonly AssignableStaffScope[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef<{ content: string; key: string } | null>(null);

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
      .catch(() => active && setError(t("posUsers.loadError")));
    return () => {
      active = false;
    };
  }, [client, t]);

  async function submit() {
    const login = normalizeUsername(username);
    if (login === null) return setError(t("posUsers.invalidUsername"));
    if (!isPosPinFormat(pin)) return setError(t("posUsers.invalidPin"));
    const role = pickPosRole(posRole, roles);
    const scope = pickPosScope(scopes);
    if (!role || !scope) return setError(t("posUsers.roleUnavailable"));
    const content = JSON.stringify([login, pin, posRole]);
    if (attempt.current?.content !== content)
      attempt.current = { content, key: crypto.randomUUID() };
    setBusy(true);
    setError(null);
    try {
      await client.addPosLogin({
        idempotencyKey: attempt.current.key,
        membershipId: member.membershipId,
        username: login,
        pin,
        roleId: role.roleId,
        accessScopeId: scope.accessScopeId,
        posRole,
        posPermissions: [],
      });
      onDone();
    } catch (caught) {
      setError(errorText(caught));
      setBusy(false);
    }
  }

  return (
    <div className="staff-modal__scrim" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="staff-modal" ref={dialogRef} onClick={(event) => event.stopPropagation()}>
        <h3>{t("team.addSignInFor", { name })}</h3>
        <form
          className="staff-modal__body"
          id="add-sign-in-form"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <p className="muted">{t("staff.add.posAccountHint")}</p>
          <label className="field">
            {t("login.username")}
            <input
              value={username}
              autoFocus
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              onChange={(event) => setUsername(event.target.value)}
            />
          </label>
          <label className="field">
            {t("login.pin")}
            <input
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              value={pin}
              placeholder={t("login.pinRule")}
              onChange={(event) => setPin(event.target.value)}
            />
          </label>
          <label className="field">
            {t("posUsers.colRole")}
            <Select<PosRole>
              ariaLabel={t("posUsers.colRole")}
              value={posRole}
              onChange={setPosRole}
              options={[
                { value: "cashier", label: t("login.role.cashier") },
                { value: "admin", label: t("login.role.admin") },
              ]}
            />
          </label>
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
          <button
            className="button"
            type="submit"
            form="add-sign-in-form"
            disabled={busy || username.trim() === "" || pin === ""}
          >
            {t("team.addSignIn")}
          </button>
        </div>
      </div>
    </div>
  );
}
