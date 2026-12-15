import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() }, session: {} }));

import { withLicenceHeader } from "./ipc";
import { machineCodeFor, normalizeMachineCode, TillLicence, verifyKey } from "./licence";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const PUBLIC_B64 = publicKey.export({ format: "der", type: "spki" }).toString("base64");
const IDENTITY = "guid:till-one";
const CODE = machineCodeFor(IDENTITY);

function key(payload: object, signer = privateKey): string {
  const buf = Buffer.from(JSON.stringify(payload), "utf8");
  return `${buf.toString("base64url")}.${sign(null, buf, signer).toString("base64url")}`;
}
const zee = (extra: object = {}) =>
  key({ typ: "zee-license", product: "zee", fp: CODE, iat: "2026-12-15T00:00:00Z", ...extra });

const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "till-licence-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("this till's machine code", () => {
  it("matches the API's method (same salt), so a key from tools/license-gen.mjs fits", () => {
    // The API's tests compute the same value for the same identity.
    expect(CODE).toMatch(/^[0-9A-F]{5}(-[0-9A-F]{5}){3}$/);
    expect(machineCodeFor(IDENTITY)).toBe(CODE);
    expect(machineCodeFor("guid:till-two")).not.toBe(CODE);
    expect(normalizeMachineCode(" ab-cd ")).toBe("ABCD");
  });
});

describe("activation keys on the till", () => {
  it("accepts only a Zee key Shifted signed for this computer", () => {
    expect(verifyKey(zee(), CODE, PUBLIC_B64)).not.toBeNull();
    expect(verifyKey(zee(), machineCodeFor("guid:other"), PUBLIC_B64)).toBeNull();
    const stranger = generateKeyPairSync("ed25519").privateKey;
    expect(
      verifyKey(key({ typ: "zee-license", product: "zee", fp: CODE }, stranger), CODE, PUBLIC_B64),
    ).toBeNull();
    expect(verifyKey(key({ fp: CODE }), CODE, PUBLIC_B64)).toBeNull();
    expect(verifyKey("rubbish", CODE, PUBLIC_B64)).toBeNull();
  });

  it("saves a good key, survives a restart, and refuses a key for another computer", () => {
    const dir = tempDir();
    const till = new TillLicence(dir, IDENTITY, PUBLIC_B64);
    expect(till.status()).toMatchObject({ activated: false, machineCode: CODE });
    expect(till.key()).toBeNull();
    expect(() => till.activate(zee({ fp: machineCodeFor("guid:other") }))).toThrow(/not valid/);
    expect(till.activate(`${zee({ name: "Zee Store" })}\n`)).toMatchObject({
      activated: true,
      licensedTo: "Zee Store",
    });
    const again = new TillLicence(dir, IDENTITY, PUBLIC_B64);
    expect(again.status().activated).toBe(true);
    expect(again.key()).toBe(zee({ name: "Zee Store" }));
    // The same files copied to another computer do not work there.
    expect(new TillLicence(dir, "guid:copied-to", PUBLIC_B64).status().activated).toBe(false);
  });

  it("warns in the last 7 days and is read-only after the end date", () => {
    const till = new TillLicence(tempDir(), IDENTITY, PUBLIC_B64);
    till.activate(zee({ exp: "2027-01-10T00:00:00Z" }));
    expect(till.status(Date.parse("2026-12-15T00:00:00Z"))).toMatchObject({ renewSoon: false });
    expect(till.status(Date.parse("2027-01-05T00:00:00Z"))).toMatchObject({
      renewSoon: true,
      daysLeft: 5,
    });
    expect(till.allowsChanges(Date.parse("2027-01-05T00:00:00Z"))).toBe(true);
    expect(till.status(Date.parse("2027-01-11T00:00:00Z"))).toMatchObject({ expired: true });
    expect(till.allowsChanges(Date.parse("2027-01-11T00:00:00Z"))).toBe(false);
    // A renewal key replaces it.
    till.activate(zee({ iat: "2027-01-11T00:00:00Z" }));
    expect(till.allowsChanges(Date.parse("2027-01-11T00:00:00Z"))).toBe(true);
  });
});

describe("the key on API calls", () => {
  it("is added only to calls bound for the Commerce API", async () => {
    const seen: Array<{ url: string; licence: string | null }> = [];
    const fake = (async (input: string | URL | Request, init?: RequestInit) => {
      seen.push({
        url: String(input),
        licence: new Headers(init?.headers).get("X-Device-Licence"),
      });
      return new Response("{}");
    }) as typeof fetch;
    const wrapped = withLicenceHeader("https://api.example.test", { key: () => "KEY" }, fake);
    await wrapped("https://api.example.test/api/v1/products", { headers: { Accept: "x" } });
    await wrapped("https://elsewhere.test/api/v1/products");
    await withLicenceHeader(
      "https://api.example.test",
      { key: () => null },
      fake,
    )("https://api.example.test/api/v1/health");
    expect(seen).toEqual([
      { url: "https://api.example.test/api/v1/products", licence: "KEY" },
      { url: "https://elsewhere.test/api/v1/products", licence: null },
      { url: "https://api.example.test/api/v1/health", licence: null },
    ]);
  });
});
