// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { useLiveRefresh } from "./useLiveRefresh";

afterEach(() => vi.useRealTimers());

it("rereads every minute and on return, with the latest callback, until unmounted", () => {
  vi.useFakeTimers();
  const first = vi.fn();
  const second = vi.fn();
  const { rerender, unmount } = renderHook(({ reread }) => useLiveRefresh(reread), {
    initialProps: { reread: first },
  });
  vi.advanceTimersByTime(60_000);
  expect(first).toHaveBeenCalledTimes(1);
  rerender({ reread: second });
  window.dispatchEvent(new Event("focus"));
  expect(second).toHaveBeenCalledTimes(1);
  unmount();
  vi.advanceTimersByTime(120_000);
  expect(second).toHaveBeenCalledTimes(1);
  expect(first).toHaveBeenCalledTimes(1);
});
