// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { UpdateState, UpdatesBridge } from "../../shared/updates";
import { I18nProvider } from "../shell/i18n";
import { UpdateNotice } from "./UpdateNotice";

const base: UpdateState = {
  status: "idle",
  version: null,
  percent: 0,
  waitingForSync: false,
  failed: false,
};
const bridge = (): UpdatesBridge => ({
  getState: vi.fn(async () => base),
  checkNow: vi.fn(async () => "latest" as const),
  download: vi.fn(async () => true),
  installNow: vi.fn(async () => true),
  onChange: () => () => undefined,
});
const show = (state: UpdateState, canUpdate = true, updates = bridge()) => {
  render(
    <I18nProvider>
      <UpdateNotice state={state} canUpdate={canUpdate} bridge={updates} />
    </I18nProvider>,
  );
  return updates;
};

afterEach(cleanup);

describe("update notice", () => {
  it("shows nothing when there is no new version", () => {
    show(base);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("offers a new version to a manager, who chooses to download it", () => {
    const updates = show({ ...base, status: "available", version: "1.0.3" });
    expect(screen.getByRole("status").textContent).toContain("1.0.3");
    expect(updates.download).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    expect(updates.download).toHaveBeenCalledTimes(1);
  });

  it("can be put off with Later, and never blocks the screen", () => {
    show({ ...base, status: "available", version: "1.0.3" });
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("is never shown to a cashier", () => {
    show({ ...base, status: "available", version: "1.0.3" }, false);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("installs only on Restart and update, and waits for unsent sales", () => {
    const updates = show({ ...base, status: "ready", version: "1.0.3" });
    fireEvent.click(screen.getByRole("button", { name: "Restart and update" }));
    expect(updates.installNow).toHaveBeenCalledTimes(1);
    cleanup();
    show({ ...base, status: "ready", version: "1.0.3", waitingForSync: true });
    expect(screen.queryByRole("button", { name: "Restart and update" })).toBeNull();
  });
});
