// @vitest-environment jsdom

import { ApiHttpError } from "@shifted/clothing-commerce-sdk";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../shell/i18n";
import { MyAccountPanel, type MyAccountClient } from "./MyAccountPanel";

const operator = {
  id: "mem_owner",
  username: "sherif",
  name: "Sherif",
  role: "admin" as const,
  permissions: null,
  active: true,
};

function renderPanel() {
  const client = {
    changePassword: vi.fn().mockResolvedValue({ ok: true }),
    createRecoveryCode: vi.fn().mockResolvedValue({ recoveryCode: "ABCD-EFGH-JKLM-NPQR" }),
  };
  const view = render(
    <I18nProvider>
      <MyAccountPanel client={client as unknown as MyAccountClient} operator={operator} />
    </I18nProvider>,
  );
  return { client, ...view };
}

const section = (container: HTMLElement, id: string) =>
  container.querySelector(`[data-testid="${id}"]`) as HTMLElement;

afterEach(cleanup);

describe("MyAccountPanel — my Admin app sign-in", () => {
  it("changes my password after checking it, and reports a wrong current password", async () => {
    const { client, container } = renderPanel();
    const box = section(container, "my-account-password");
    const [current, next, again] = Array.from(box.querySelectorAll("input"));
    fireEvent.change(current!, { target: { value: "old-password-1" } });
    fireEvent.change(next!, { target: { value: "new-password-22" } });
    fireEvent.change(again!, { target: { value: "new-password-23" } });
    fireEvent.submit(box.querySelector("form")!);
    await waitFor(() => expect(box.querySelector(".notice--error")).not.toBeNull());
    expect(client.changePassword).not.toHaveBeenCalled();

    client.changePassword.mockRejectedValueOnce(
      new ApiHttpError("wrong", 422, "PASSWORD_INCORRECT", null),
    );
    fireEvent.change(current!, { target: { value: "old-password-1" } });
    fireEvent.change(next!, { target: { value: "new-password-22" } });
    fireEvent.change(again!, { target: { value: "new-password-22" } });
    fireEvent.submit(box.querySelector("form")!);
    await waitFor(() => expect(client.changePassword).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(box.querySelector(".notice--error")).not.toBeNull());
    // Nothing typed is kept after an attempt.
    expect(current!.value).toBe("");

    fireEvent.change(current!, { target: { value: "old-password-1" } });
    fireEvent.change(next!, { target: { value: "new-password-22" } });
    fireEvent.change(again!, { target: { value: "new-password-22" } });
    fireEvent.submit(box.querySelector("form")!);
    await waitFor(() => expect(box.querySelector(".notice--success")).not.toBeNull());
    expect(client.changePassword).toHaveBeenLastCalledWith({
      currentPassword: "old-password-1",
      newPassword: "new-password-22",
    });
  });

  it("makes a new recovery code with my password and shows it once", async () => {
    const { client, container } = renderPanel();
    const box = section(container, "my-account-recovery");
    fireEvent.change(box.querySelector("input")!, { target: { value: "my-password-9" } });
    fireEvent.submit(box.querySelector("form")!);
    await waitFor(() =>
      expect(container.querySelector('[data-testid="my-account-code"]')?.textContent).toBe(
        "ABCD-EFGH-JKLM-NPQR",
      ),
    );
    expect(client.createRecoveryCode).toHaveBeenCalledWith({ password: "my-password-9" });
    const done = Array.from(box.querySelectorAll("button")).at(-1)!;
    expect(done.disabled).toBe(true);
    fireEvent.click(box.querySelector('input[type="checkbox"]')!);
    fireEvent.click(done);
    expect(container.querySelector('[data-testid="my-account-code"]')).toBeNull();
  });
});
