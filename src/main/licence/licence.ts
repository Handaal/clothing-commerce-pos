import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import type { LicenseStatus } from "@shifted/clothing-commerce-sdk" with {
  "resolution-mode": "import",
};

import { LICENSE_PUBLIC_KEY_B64 } from "./public-key";

// This till's licence (ADR-048), the Modar way: the POS reads its own computer's machine code, the owner sends
// it to Shifted, and pastes back the activation key Shifted signs for it (tools/license-gen.mjs in the API
// repository). The key is checked here, also offline, and sent with every call so the server checks it too.
// Same method and salt as the API's src/licensing/fingerprint.ts, so the codes match; never Modar's salt.

const SALT = "zee-clothing-commerce::machine-code::v1";
const WARN_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

function windowsMachineGuid(): string | null {
  if (process.platform !== "win32") return null;
  try {
    const out = execFileSync(
      "reg",
      ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"],
      { encoding: "utf8", windowsHide: true },
    );
    return out.match(/MachineGuid\s+REG_SZ\s+([\w-]+)/i)?.[1] ?? null;
  } catch {
    return null;
  }
}

function rawIdentity(): string {
  const guid = windowsMachineGuid();
  if (guid) return `guid:${guid}`;
  const cpu = os.cpus()[0]?.model ?? "cpu";
  return `host:${os.hostname()}|cpu:${cpu}|arch:${os.arch()}|mem:${os.totalmem()}`;
}

export const normalizeMachineCode = (code: string) =>
  code.replace(/[^A-Za-z0-9]/g, "").toUpperCase();

export function machineCodeFor(identity: string): string {
  return createHash("sha256")
    .update(SALT)
    .update(identity)
    .digest("hex")
    .toUpperCase()
    .slice(0, 20)
    .replace(/(.{5})(?=.)/g, "$1-");
}

interface KeyPayload {
  readonly typ: string;
  readonly product: string;
  readonly fp: string;
  readonly iat: string;
  readonly name?: string;
  readonly exp?: string;
}

/** The key's contents when Shifted signed it for this machine code, else null. */
export function verifyKey(
  key: string,
  machineCode: string,
  publicKeyB64: string = LICENSE_PUBLIC_KEY_B64,
): KeyPayload | null {
  try {
    const [payloadB64, signatureB64, extra] = key.trim().replace(/\s+/g, "").split(".");
    if (!payloadB64 || !signatureB64 || extra !== undefined) return null;
    const payloadBuf = Buffer.from(payloadB64, "base64url");
    const publicKey = createPublicKey({
      key: Buffer.from(publicKeyB64, "base64"),
      format: "der",
      type: "spki",
    });
    if (!verify(null, payloadBuf, publicKey, Buffer.from(signatureB64, "base64url"))) return null;
    const payload = JSON.parse(payloadBuf.toString("utf8")) as KeyPayload;
    if (payload.typ !== "zee-license" || payload.product !== "zee") return null;
    if (typeof payload.fp !== "string") return null;
    return normalizeMachineCode(payload.fp) === normalizeMachineCode(machineCode) ? payload : null;
  } catch {
    return null;
  }
}

export function statusOf(
  payload: KeyPayload | null,
  machineCode: string,
  now = Date.now(),
): LicenseStatus {
  const expiresAt = payload?.exp ?? null;
  const end = expiresAt ? Date.parse(expiresAt) : Number.NaN;
  const expired = Boolean(payload && expiresAt && !Number.isNaN(end) && now > end);
  const daysLeft =
    payload && expiresAt && !expired && !Number.isNaN(end) ? Math.ceil((end - now) / DAY_MS) : null;
  return {
    activated: payload !== null,
    machineCode,
    licensedTo: payload?.name ?? null,
    expiresAt,
    expired,
    renewSoon: daysLeft !== null && daysLeft <= WARN_DAYS,
    daysLeft,
  };
}

export class LicenceError extends Error {
  readonly code = "LICENSE_INVALID";
}

/** The key saved for this till, in `licence.json` in the app's data folder. */
export class TillLicence {
  private readonly file: string;
  private readonly machineCode: string;
  private savedKey: string | null = null;

  constructor(
    dataDirectory: string,
    identity: string = rawIdentity(),
    private readonly publicKeyB64: string = LICENSE_PUBLIC_KEY_B64,
  ) {
    this.file = path.join(dataDirectory, "licence.json");
    this.machineCode = machineCodeFor(identity);
    if (existsSync(this.file)) {
      try {
        const saved = JSON.parse(readFileSync(this.file, "utf8")) as { key?: unknown };
        this.savedKey = typeof saved.key === "string" ? saved.key : null;
      } catch {
        this.savedKey = null;
      }
    }
  }

  private payload() {
    return this.savedKey ? verifyKey(this.savedKey, this.machineCode, this.publicKeyB64) : null;
  }

  status(now = Date.now()): LicenseStatus {
    return statusOf(this.payload(), this.machineCode, now);
  }

  /** A key for this computer, or null: what the till sends to the server. */
  key(): string | null {
    return this.payload() ? this.savedKey : null;
  }

  /** Activated and not past its end date: sales and other changes are allowed. */
  allowsChanges(now = Date.now()): boolean {
    const status = this.status(now);
    return status.activated && !status.expired;
  }

  activate(key: string): LicenseStatus {
    const clean = key.trim().replace(/\s+/g, "");
    if (!verifyKey(clean, this.machineCode, this.publicKeyB64)) {
      throw new LicenceError("That activation key is not valid for this computer.");
    }
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(
      this.file,
      JSON.stringify({ key: clean, activatedAt: new Date().toISOString() }, null, 2),
      "utf8",
    );
    this.savedKey = clean;
    return this.status();
  }
}
