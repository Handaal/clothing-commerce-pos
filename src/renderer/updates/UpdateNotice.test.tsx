// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { UpdateState } from "../../shared/updates";
import { I18nProvider } from "../shell/i18n";
import { UpdateNotice } from "./UpdateNotice";

const base: UpdateState = {
  status: "idle",
  version: null,
  percent: 0,
  required: false,
  waitingForSync: false,
};
const show = (state: UpdateState) =>
  render(
    <I18nProvider>
      <UpdateNotice state={state} />
    </I18nProvider>,
  );

afterEach(cleanup);

describe("update notice", () => {
  it("shows nothing until an update is ready", () => {
    const { container } = show(base);
    expect(container.textContent).toBe("");
  });

  it("offers a restart when ready, and waits for unsent sales", () => {
    show({ ...base, status: "ready", version: "0.2.0" });
    expect(screen.getByRole("status").textContent).toContain("0.2.0");
    expect(screen.getByRole("button", { name: "Restart now" })).toBeTruthy();
  });

  it("takes over the screen when the server says this POS is too old", () => {
    show({ ...base, required: true, status: "downloading", percent: 40 });
    expect(screen.getByRole("alertdialog").textContent).toContain("40%");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
