import { createCommerceClient } from "@shifted/clothing-commerce-sdk";

import { commerceApiBaseUrl, POS_CLIENT } from "./config";

export type ConnectionStatus = "connected" | "unavailable";

export interface CheckApiStatusOptions {
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
}

export async function checkApiStatus({
  baseUrl = commerceApiBaseUrl(),
  fetch,
}: CheckApiStatusOptions = {}): Promise<ConnectionStatus> {
  const client = createCommerceClient({
    baseUrl,
    client: POS_CLIENT,
    fetch,
  });

  try {
    await client.getHealth();
    return "connected";
  } catch {
    return "unavailable";
  }
}
