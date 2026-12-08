// Stock level of one inventory row against the business's running-low threshold (business settings,
// returned with every inventory list): 0 or less is out of stock, 1…threshold is running low.
export type StockLevel = "out" | "low" | "ok";

export function stockLevel(onHand: number, lowStockThreshold: number): StockLevel {
  if (onHand <= 0) return "out";
  return onHand <= lowStockThreshold ? "low" : "ok";
}

// Used before the first inventory read returns the server value; matches the API default.
export const DEFAULT_LOW_STOCK_THRESHOLD = 5;
