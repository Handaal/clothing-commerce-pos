/**
 * Fired after this POS creates or edits a product (Inventory desk) so the register's product grid
 * reloads at once instead of waiting for its background refresh.
 */
export const CATALOG_CHANGED_EVENT = "pos:catalog-changed";

export function announceCatalogChanged(): void {
  window.dispatchEvent(new Event(CATALOG_CHANGED_EVENT));
}
