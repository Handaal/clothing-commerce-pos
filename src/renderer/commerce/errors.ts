import { ApiContractError, ApiHttpError, ApiNetworkError } from "@shifted/clothing-commerce-sdk";

export type CommerceErrorKind =
  | "auth"
  | "forbidden"
  | "validation"
  | "inventory"
  | "price-changed"
  | "promotion"
  | "conflict"
  | "network"
  | "contract"
  | "server";

export interface CommerceErrorView {
  kind: CommerceErrorKind;
  code: string;
  message: string;
  retryable: boolean;
}

export function classifyCommerceError(error: unknown): CommerceErrorView {
  if (error instanceof ApiNetworkError) {
    return {
      kind: "network",
      code: "NETWORK_ERROR",
      message: "No connection to the server. Check the internet and try again.",
      retryable: true,
    };
  }
  if (error instanceof ApiContractError) {
    return {
      kind: "contract",
      code: "CONTRACT_ERROR",
      message: "Something went wrong on our side. Please try again.",
      retryable: false,
    };
  }
  if (error instanceof ApiHttpError) {
    if (error.status === 401) {
      return {
        kind: "auth",
        code: error.code,
        message: "You have been signed out. Please sign in again.",
        retryable: false,
      };
    }
    if (error.status === 403) {
      return {
        kind: "forbidden",
        code: error.code,
        message: "Your account is not allowed to do this. Ask the owner for access.",
        retryable: false,
      };
    }
    if (error.code === "PRICE_CHANGED" || error.code === "CURRENCY_CHANGED") {
      return {
        kind: "price-changed",
        code: error.code,
        message: "A price changed. Check the new total and confirm.",
        retryable: false,
      };
    }
    if (error.code === "PROMOTION_UNAVAILABLE") {
      return {
        kind: "promotion",
        code: error.code,
        message: "This offer is no longer available. Check the new total and confirm.",
        retryable: false,
      };
    }
    if (error.code === "INSUFFICIENT_STOCK") {
      return {
        kind: "inventory",
        code: error.code,
        message: "There is not enough stock to complete this sale.",
        retryable: false,
      };
    }
    if (error.status === 400) {
      return {
        kind: "validation",
        code: error.code,
        message:
          error.code === "INSUFFICIENT_CASH"
            ? "The cash received is less than the total."
            : error.message,
        retryable: false,
      };
    }
    if (error.status === 409) {
      return {
        kind: "conflict",
        code: error.code,
        message:
          error.code === "IDEMPOTENCY_CONFLICT"
            ? "This sale was already sent with different details. Please start the sale again."
            : error.message,
        retryable: false,
      };
    }
    return {
      kind: "server",
      code: error.code,
      // Server faults carry technical text; staff get a plain sentence (the code stays for support).
      message:
        error.status >= 500
          ? "Something went wrong on the server. Please try again in a moment."
          : error.message,
      retryable: error.status >= 500,
    };
  }
  return {
    kind: "server",
    code: "UNKNOWN_ERROR",
    message: "Something went wrong. Please try again.",
    retryable: false,
  };
}

export function authoritativePrice(error: unknown): number | null {
  if (!(error instanceof ApiHttpError) || error.code !== "PRICE_CHANGED") return null;
  const value = error.details?.find((detail) => detail.path.includes("expectedTotalMinor"))?.value;
  return Number.isSafeInteger(value) && (value ?? -1) >= 0 ? (value as number) : null;
}
