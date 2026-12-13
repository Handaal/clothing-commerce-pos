import type {
  Refund,
  ReturnDetailResponse,
  ReturnEligibilityResponse,
} from "@shifted/clothing-commerce-sdk";

/** One payment a refund goes back to: how much, and how it was paid. */
export interface RefundPart {
  method: Refund["method"];
  amountMinor: number;
}

/** A return's refund by payment. Returns saved before SDK 0.78 only carry the single `refund`. */
export function refundParts(value: ReturnDetailResponse): RefundPart[] {
  return value.refunds ?? [value.refund];
}

/**
 * How the server will share a refund out: each payment in turn, up to what is left on it. Used to show
 * the split before confirming; the server's own split is shown once the return is accepted.
 */
export function estimateRefundParts(
  amountMinor: number,
  payments: ReturnEligibilityResponse["payments"],
  /** SDK 0.79: a balance paid after the sale is given back last, the way it was paid. */
  debt?: ReturnEligibilityResponse["debt"],
): RefundPart[] {
  let remaining = amountMinor;
  const sources = [
    ...(payments ?? []),
    ...(debt ? [{ method: debt.balanceMethod, refundableMinor: debt.balancePaidMinor }] : []),
  ];
  return sources.flatMap((source) => {
    const share = Math.min(remaining, source.refundableMinor);
    remaining -= share;
    return share > 0 ? [{ method: source.method, amountMinor: share }] : [];
  });
}

/** True when the money goes back as notes and coins only, so the cash wording fits. */
export function isCashOnly(parts: readonly { method: Refund["method"] }[]): boolean {
  return parts.every((part) => part.method === "cash" || part.method === "cash_on_delivery");
}
