// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "./i18n";
import { SaveBar, WhenChanged } from "./SaveBar";

afterEach(cleanup);

function Page({ onSave }: { onSave: () => void }) {
  const [name, setName] = useState("Zee");
  return (
    <I18nProvider>
      <input aria-label="name" value={name} onChange={(e) => setName(e.target.value)} />
      <SaveBar dirty={name !== "Zee"} onSave={onSave} onDiscard={() => setName("Zee")} />
    </I18nProvider>
  );
}

describe("SaveBar", () => {
  it("is absent until something changed, and goes away when the change is undone or discarded", () => {
    const onSave = vi.fn();
    render(<Page onSave={onSave} />);
    const name = screen.getByLabelText("name") as HTMLInputElement;
    const save = () => screen.queryByRole("button", { name: "Save changes" });
    expect(save()).toBeNull();
    fireEvent.change(name, { target: { value: "Zee Store" } });
    fireEvent.click(save()!);
    expect(onSave).toHaveBeenCalledTimes(1);
    fireEvent.change(name, { target: { value: "Zee" } });
    expect(save()).toBeNull();
    fireEvent.change(name, { target: { value: "Other" } });
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(name.value).toBe("Zee");
    expect(save()).toBeNull();
  });
});

describe("WhenChanged", () => {
  it("compares with the value at opening, and starts again for another record", () => {
    const view = (value: unknown, resetKey?: string) => (
      <WhenChanged value={value} resetKey={resetKey}>
        <button>Save</button>
      </WhenChanged>
    );
    const { rerender } = render(view({ name: "A" }, "1"));
    expect(screen.queryByText("Save")).toBeNull();
    rerender(view({ name: "B" }, "1"));
    expect(screen.getByText("Save")).toBeTruthy();
    rerender(view({ name: "C" }, "2"));
    expect(screen.queryByText("Save")).toBeNull();
    rerender(view({ name: "D" }, "2"));
    expect(screen.getByText("Save")).toBeTruthy();
    rerender(view(undefined, "new"));
    expect(screen.getByText("Save")).toBeTruthy();
  });
});
