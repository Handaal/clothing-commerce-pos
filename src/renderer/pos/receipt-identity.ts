import {
  ReceiptDesignSchema,
  type PosContextResponse,
  type ReceiptDesign,
} from "@shifted/clothing-commerce-sdk";

import type { PosRegister } from "./context";

/**
 * Server-owned business identity carried by the enriched `GET /pos/context` (SDK 0.14.0). This is
 * configuration rendered at receipt time, not an immutable historical snapshot of the sale.
 */
export type BusinessIdentity = PosContextResponse["business"]["tenant"];

/** Per-register branch identity carried by the enriched `GET /pos/context`. */
export type BranchIdentity = PosRegister["branch"];

/**
 * The flattened, presentation-ready receipt identity. Optional server fields are normalized to
 * `null`/empty arrays so the fixed-layout receipt can render each block only when present. This is a
 * fixed layout — not a template engine — so composition happens here, not in the view.
 */
export interface ReceiptIdentity {
  readonly businessName: string;
  readonly legalName: string | null;
  readonly taxIdentifier: string | null;
  readonly branchName: string;
  readonly branchAddressLines: readonly string[];
  readonly branchPhone: string | null;
  /** The branch footer from before SDK 0.66; prints only while the design has no bottom line. */
  readonly receiptFooter: string | null;
  /** The business-wide receipt design (SDK 0.66), edited in Settings → Receipt or Admin Mobile. */
  readonly design: ReceiptDesign;
}

/** The design to print with; the default one until the POS context has loaded. */
export function receiptDesignOf(identity: Pick<ReceiptIdentity, "design"> | null): ReceiptDesign {
  return identity?.design ?? ReceiptDesignSchema.parse({});
}

function clean(value: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function composeAddressLines(branch: BranchIdentity): readonly string[] {
  const lines: string[] = [];
  const push = (value: string | null) => {
    const normalized = clean(value);
    if (normalized) lines.push(normalized);
  };
  push(branch.addressLine1);
  push(branch.addressLine2);
  // City / region / postal code collapse onto a single locality line, skipping any absent part.
  const locality = [clean(branch.city), clean(branch.region), clean(branch.postalCode)]
    .filter((part): part is string => part !== null)
    .join(", ");
  if (locality) lines.push(locality);
  return lines;
}

/**
 * Maps the server-owned business + branch context identity onto the presentation shape. The register's
 * `branch` block is the canonical per-register identity; the top-level `business.tenant` is the
 * tenant-wide identity. Monetary sale facts are never sourced from here.
 */
export function receiptIdentity(
  business: BusinessIdentity,
  branch: BranchIdentity,
): ReceiptIdentity {
  return {
    businessName: business.displayName,
    legalName: clean(business.legalName),
    taxIdentifier: clean(business.taxIdentifier),
    branchName: branch.displayName,
    branchAddressLines: composeAddressLines(branch),
    branchPhone: clean(branch.contactPhone),
    receiptFooter: clean(branch.receiptFooter),
    design: ReceiptDesignSchema.parse(business.receipt ?? {}),
  };
}

const CACHE_KEY = "pos.receipt-identity";

/** Remembers the receipt heading so a sale made offline prints the same receipt. */
export function cacheReceiptIdentity(identity: ReceiptIdentity): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(identity));
  } catch {
    // Storage full or unavailable: offline receipts print without the heading.
  }
}

export function cachedReceiptIdentity(): ReceiptIdentity | null {
  try {
    const value = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null") as ReceiptIdentity | null;
    if (!value || typeof value.businessName !== "string") return null;
    return { ...value, design: ReceiptDesignSchema.parse(value.design ?? {}) };
  } catch {
    return null;
  }
}
