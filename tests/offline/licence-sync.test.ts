import { createRequire } from "node:module";

import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));

import { classifySyncFailure } from "../../src/main/offline/sync-worker";

// The main process loads the SDK with require; build the error from the same copy so instanceof holds.
const { ApiHttpError } = createRequire(__filename)("@shifted/clothing-commerce-sdk") as {
  ApiHttpError: new (message: string, status: number, code: string, details: unknown) => Error;
};

describe("offline sales and the shop licence", () => {
  it("keeps a sale for later when the licence is missing or ended, never for review", () => {
    for (const code of ["LICENSE_REQUIRED", "LICENSE_EXPIRED"]) {
      expect(classifySyncFailure(new ApiHttpError("licence", 403, code, null)).kind).toBe(
        "transient",
      );
    }
    expect(classifySyncFailure(new ApiHttpError("no", 403, "FORBIDDEN", null)).kind).toBe(
      "blocked",
    );
  });
});
