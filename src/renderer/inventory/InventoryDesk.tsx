import type {
  InventoryListResponse,
  InventoryLocation,
  ProductDetailListResponse,
  TenantCommerceClient,
  UnstockedVariant,
} from "@shifted/clothing-commerce-sdk";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { classifyCommerceError } from "../commerce/errors";
import { useExportSource } from "../export/ExportContext";
import { joinSubtitle } from "../export/helpers";
import { AddProductModal } from "./AddProductModal";
import { announceCatalogChanged } from "../catalog/catalog-events";
import { leafCategoryIds, loadActiveCategories } from "../catalog/categories";
import { AddVariantsModal } from "./AddVariantsModal";
import { BarcodeLabelModal } from "./BarcodeLabelModal";
import { compareBarcodes, labelsForStock, type LabelItem } from "./labels";
import { ReceiveDeliveryModal } from "./ReceiveDeliveryModal";
import { DEFAULT_LOW_STOCK_THRESHOLD, stockLevel } from "./stock-level";
import { BUSINESS_CURRENCY, formatMoney, minorToMajorInput, parseMajorToMinor } from "../money";
import { AdminGate } from "../shell/AdminGate";
import { Icons } from "../shell/icons";
import { RowMenu } from "../shell/RowMenu";
import { useI18n } from "../shell/i18n";
import { WhenChanged } from "../shell/SaveBar";
import { Select } from "../shell/Select";
import { SkeletonTable } from "../shell/Skeleton";
import { useToast } from "../shell/Toast";
import { useLiveRefresh } from "../shell/useLiveRefresh";
import { useModalA11y } from "../shell/useModalA11y";
import { ConfirmDialog } from "../website/ConfirmDialog";
import { ArabicTextFields } from "../website/ArabicTextFields";

type StockRow = InventoryListResponse["items"][number];

/** Reading the whole stock list is bounded so a bad cursor can never loop for ever. */
const MAX_STOCK_PAGES = 100;

/**
 * Every stock row at a location, all pages: the list is sorted by barcode on the till, which is only right
 * when every row is there (owner request 2026-12-17).
 */
async function listAllInventory(
  client: TenantCommerceClient,
  inventoryLocationId: string,
): Promise<InventoryListResponse> {
  const first = await client.listInventory({ inventoryLocationId, limit: 100 });
  const items = [...first.items];
  let pageInfo = first.pageInfo;
  for (let page = 1; page < MAX_STOCK_PAGES && pageInfo.hasMore && pageInfo.nextCursor; page += 1) {
    const next = await client.listInventory({
      inventoryLocationId,
      limit: 100,
      cursor: pageInfo.nextCursor,
    });
    items.push(...next.items);
    pageInfo = next.pageInfo;
  }
  return { ...first, items, pageInfo };
}
type ProductStatus = "draft" | "active" | "archived";

// Archive / reactivate a whole product (every size/colour of it). Archived works like a delete that
// can be undone: the product leaves the till, the website and the stock totals, and its rows sink to
// the bottom of the list, where it can be reactivated.
type StatusTarget = {
  action: "archive" | "reactivate";
  productId: string;
  productName: string;
};

// Slug derived from the (possibly renamed) product. `updateProduct` is a PATCH that still requires a
// slug, and the POS cannot read the product's current slug back, so we regenerate a unique one from the
// name exactly as creation does. A short suffix keeps it collision-free across products.
function slugify(value: string): string {
  const base = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${base || "product"}-${Date.now().toString(36).slice(-4)}`;
}

// A pending write targets one variant at one location; the row supplies the known identity + version.
type ReceiveDraft = {
  kind: "receive";
  variantId: string;
  productName: string;
  optionSummary: string | null;
  sku: string;
  inventoryLocationId: string;
  quantity: string;
  supplierReference: string;
  note: string;
};
type AdjustDraft = {
  kind: "adjust";
  variantId: string;
  productName: string;
  optionSummary: string | null;
  sku: string;
  inventoryLocationId: string;
  expectedVersion: number;
  countedQuantity: string;
  note: string;
};
type TransferDraft = {
  kind: "transfer";
  variantId: string;
  productName: string;
  optionSummary: string | null;
  sku: string;
  sourceInventoryLocationId: string;
  destinationInventoryLocationId: string;
  quantity: string;
  note: string;
};
// Editing a record: product-level name (shared across variants) plus this variant's selling price and
// unit cost. SKU is immutable in the API. `original*` fields let the save skip untouched writes so a
// rename does not needlessly reprice, and vice versa.
type EditDraft = {
  kind: "edit";
  productId: string;
  variantId: string;
  sku: string;
  originalName: string;
  name: string;
  originalSellingMinor: number | null;
  sellingPrice: string;
  originalCostMinor: number | null;
  unitCost: string;
  // Category: the product's main catalogue category (its first most-specific one; "" = none). The full
  // current id list lets the save swap just that one and keep any other categories the product has.
  currentCategoryIds: readonly string[];
  originalCategoryId: string;
  categoryId: string;
};
type Draft = ReceiveDraft | AdjustDraft | TransferDraft | EditDraft;

export function InventoryDesk({
  client,
  canEditThreshold = false,
}: {
  client: TenantCommerceClient;
  /** True when the operator may change business settings (settings.manage); shows the threshold editor. */
  canEditThreshold?: boolean;
}) {
  const { t, locale } = useI18n();
  const [locations, setLocations] = useState<InventoryLocation[]>([]);
  const [locationId, setLocationId] = useState<string | null>(null);
  const [list, setList] = useState<InventoryListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [addingProduct, setAddingProduct] = useState(false);
  // "Add colour / size" for an existing product (owner request 2026-12-17).
  const [addingVariantsFor, setAddingVariantsFor] = useState<StockRow | null>(null);
  const [receivingDelivery, setReceivingDelivery] = useState(false);
  // Active sizes that never had stock here. They used to be invisible on this page.
  const [unstocked, setUnstocked] = useState<readonly UnstockedVariant[]>([]);
  // The label run on screen: one item (its row's print button) or every selected one.
  const [labelRun, setLabelRun] = useState<{ labels: LabelItem[]; skipped: string[] } | null>(null);
  // Rows ticked for a bulk action (print labels, archive, reactivate), by variant.
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [bulkStatus, setBulkStatus] = useState<"archive" | "reactivate" | null>(null);
  // Running-low threshold editor (business setting; the inventory list carries the saved value).
  const [thresholdDraft, setThresholdDraft] = useState<string | null>(null);
  // Stock valuation (selling value + cost value) is owner-only. Hidden until an admin unlocks it via
  // PIN; the reveal lasts for the session so the admin isn't re-prompted on every refresh.
  const [valuesRevealed, setValuesRevealed] = useState(false);
  const [valueGateOpen, setValueGateOpen] = useState(false);

  // Classification lookups: brandId -> name, and productId -> category names. Inventory rows carry
  // brandId + productId, so these are small in-memory joins built once per client.
  const [brandNames, setBrandNames] = useState<Map<string, string>>(new Map());
  const [categoriesByProduct, setCategoriesByProduct] = useState<Map<string, string[]>>(new Map());
  const [categoryNames, setCategoryNames] = useState<string[]>([]);
  // Id-based category data for the edit modal: the category list to choose from, each product's current
  // category ids (all of them, so a save keeps the others) and its main (most specific) one.
  const [categoryList, setCategoryList] = useState<{ id: string; name: string }[]>([]);
  const [categoryIdsByProduct, setCategoryIdsByProduct] = useState<Map<string, string[]>>(
    new Map(),
  );
  const [mainCategoryByProduct, setMainCategoryByProduct] = useState<Map<string, string>>(
    new Map(),
  );
  const [brandFilter, setBrandFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  // productId -> lifecycle status (from the product list loaded with the categories below).
  const [statusByProduct, setStatusByProduct] = useState<Map<string, ProductStatus>>(new Map());
  const [statusTarget, setStatusTarget] = useState<StatusTarget | null>(null);

  const locationName = useCallback(
    (id: string) => locations.find((loc) => loc.id === id)?.displayName ?? id,
    [locations],
  );

  // Locations are the scope selector for every read and write. Load active ones once up front.
  useEffect(() => {
    let active = true;
    void client
      .listInventoryLocations({ status: "active", limit: 100 })
      .then((response) => {
        if (!active) return;
        setLocations(response.items);
        setLocationId((current) => current ?? response.items[0]?.id ?? null);
      })
      .catch((err) => active && setError(classifyCommerceError(err).message));
    return () => {
      active = false;
    };
  }, [client]);

  // Brand names for the brand column + filter.
  useEffect(() => {
    let active = true;
    void client
      .listBrands({ status: "active", limit: 100 })
      .then((response) => {
        if (!active) return;
        setBrandNames(new Map(response.items.map((b) => [b.id, b.displayName])));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [client]);

  // Catalogue categories (the same ones the till's category bar, the Storefront menu and Admin Mobile
  // use — not collections): build productId -> [category label]. Product details carry the category ids;
  // the catalogue is small, so reading each product once up front avoids per-row lookups. Exposed as a
  // callback so an edit that repoints a product's category can refresh the column without a remount.
  const loadCategories = useCallback(async () => {
    const categories = await loadActiveCategories(client);
    const byId = new Map(categories.map((category) => [category.id, category]));
    const details: ProductDetailListResponse["items"][number][] = [];
    const statuses = new Map<string, ProductStatus>();
    let cursor: string | undefined;
    for (let page = 0; page < 200; page += 1) {
      // No status filter: archived products are listed too, so their rows can be marked and reactivated.
      const response = await client.listProductDetails({
        limit: 100,
        ...(cursor ? { cursor } : {}),
      });
      details.push(...response.items);
      for (const item of response.items) statuses.set(item.product.id, item.product.status);
      if (!response.pageInfo.hasMore || !response.pageInfo.nextCursor) break;
      cursor = response.pageInfo.nextCursor;
    }
    setStatusByProduct(statuses);
    const byProduct = new Map<string, string[]>();
    const idsByProduct = new Map<string, string[]>();
    const mainByProduct = new Map<string, string>();
    for (const detail of details) {
      const ids = detail.categoryIds ?? [];
      const leaves = leafCategoryIds(ids, byId);
      idsByProduct.set(detail.product.id, [...ids]);
      if (leaves.length > 0) {
        byProduct.set(
          detail.product.id,
          leaves.map((id) => byId.get(id)!.label),
        );
        mainByProduct.set(detail.product.id, leaves[0]!);
      }
    }
    setCategoriesByProduct(byProduct);
    setCategoryNames(categories.map((category) => category.label));
    setCategoryList(categories.map((category) => ({ id: category.id, name: category.label })));
    setCategoryIdsByProduct(idsByProduct);
    setMainCategoryByProduct(mainByProduct);
  }, [client]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async external read, not a sync setState
    void loadCategories().catch((error) =>
      console.error("[inventory] category classification failed", error),
    );
  }, [loadCategories]);

  const loadLevels = useCallback(async () => {
    if (!locationId) return;
    setLoading(true);
    setError(null);
    try {
      setList(await listAllInventory(client, locationId));
      const never = await client.listUnstockedVariants({ inventoryLocationId: locationId });
      setUnstocked(never.items);
    } catch (err) {
      setError(classifyCommerceError(err).message);
    } finally {
      setLoading(false);
    }
  }, [client, locationId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading transition for an external read
    void loadLevels();
  }, [loadLevels]);

  // Sales, website orders and other tills move stock while this page is open.
  useLiveRefresh(() => {
    if (!list || !locationId || loading) return;
    void listAllInventory(client, locationId)
      .then((fresh) => setList((current) => (current === list ? fresh : current)))
      .catch(() => undefined);
  });

  const run = useCallback(
    async (action: () => Promise<unknown>, done: string) => {
      setBusy(true);
      try {
        await action();
        setDraft(null);
        toast.success(done);
        await loadLevels();
      } catch (err) {
        toast.error(classifyCommerceError(err).message);
      } finally {
        setBusy(false);
      }
    },
    [loadLevels, toast],
  );

  const submitDraft = () => {
    if (!draft) return;
    if (draft.kind === "receive") {
      const quantity = Number(draft.quantity);
      if (!Number.isInteger(quantity) || quantity <= 0) {
        toast.error(t("inventory.err.qtyPositive"));
        return;
      }
      void run(
        () =>
          client.receiveInventory({
            idempotencyKey: crypto.randomUUID(),
            variantId: draft.variantId,
            inventoryLocationId: draft.inventoryLocationId,
            quantity,
            ...(draft.supplierReference.trim()
              ? { supplierReference: draft.supplierReference.trim() }
              : {}),
            ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
          }),
        t("inventory.ok.received", {
          quantity,
          location: locationName(draft.inventoryLocationId),
        }),
      );
    } else if (draft.kind === "adjust") {
      const countedQuantity = Number(draft.countedQuantity);
      if (!Number.isInteger(countedQuantity) || countedQuantity < 0) {
        toast.error(t("inventory.err.countNonNeg"));
        return;
      }
      if (draft.note.trim() === "") {
        toast.error(t("inventory.err.reason"));
        return;
      }
      void run(
        () =>
          client.adjustInventory({
            idempotencyKey: crypto.randomUUID(),
            variantId: draft.variantId,
            inventoryLocationId: draft.inventoryLocationId,
            countedQuantity,
            expectedVersion: draft.expectedVersion,
            note: draft.note.trim(),
          }),
        t("inventory.ok.counted", { count: countedQuantity, sku: draft.sku }),
      );
    } else if (draft.kind === "edit") {
      const name = draft.name.trim();
      if (name === "") {
        toast.error(t("inventory.add.err.name"));
        return;
      }
      const priceTyped = draft.sellingPrice.trim() !== "";
      const sellingMinor = priceTyped ? parseMajorToMinor(draft.sellingPrice) : null;
      if (priceTyped && (sellingMinor === null || sellingMinor <= 0)) {
        toast.error(t("inventory.err.priceInvalid"));
        return;
      }
      const costTyped = draft.unitCost.trim() !== "";
      const costMinor = costTyped ? parseMajorToMinor(draft.unitCost) : null;
      if (costTyped && costMinor === null) {
        toast.error(t("inventory.err.costInvalid"));
        return;
      }
      void run(
        async () => {
          if (name !== draft.originalName) {
            await client.updateProduct({
              idempotencyKey: crypto.randomUUID(),
              productId: draft.productId,
              name,
              slug: slugify(name),
            });
          }
          if (sellingMinor !== null && sellingMinor !== draft.originalSellingMinor) {
            await client.setVariantPrice({
              idempotencyKey: crypto.randomUUID(),
              variantId: draft.variantId,
              currency: BUSINESS_CURRENCY,
              amountMinor: sellingMinor,
            });
          }
          if (costMinor !== null && costMinor !== draft.originalCostMinor) {
            await client.setVariantCost({
              idempotencyKey: crypto.randomUUID(),
              variantId: draft.variantId,
              unitCostMinor: costMinor,
            });
          }
          // Category change: swap the product's main category for the chosen one and keep any others
          // it has. Only runs when the selection actually changed.
          if (draft.categoryId !== draft.originalCategoryId) {
            const kept = draft.currentCategoryIds.filter(
              (id) => id !== draft.originalCategoryId && id !== draft.categoryId,
            );
            await client.setProductCategories({
              idempotencyKey: crypto.randomUUID(),
              productId: draft.productId,
              categoryIds: draft.categoryId ? [...kept, draft.categoryId] : kept,
            });
            await loadCategories();
          }
          // Name, price or category may have changed — let the register's product grid catch up.
          announceCatalogChanged();
        },
        t("inventory.ok.updated", { name }),
      );
    } else {
      const quantity = Number(draft.quantity);
      if (!Number.isInteger(quantity) || quantity <= 0) {
        toast.error(t("inventory.err.qtyPositive"));
        return;
      }
      if (draft.destinationInventoryLocationId === draft.sourceInventoryLocationId) {
        toast.error(t("inventory.err.differentDest"));
        return;
      }
      void run(
        () =>
          client.transferInventory({
            idempotencyKey: crypto.randomUUID(),
            variantId: draft.variantId,
            sourceInventoryLocationId: draft.sourceInventoryLocationId,
            destinationInventoryLocationId: draft.destinationInventoryLocationId,
            quantity,
            ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
          }),
        t("inventory.ok.transferred", { quantity, sku: draft.sku }),
      );
    }
  };

  const normalizedQuery = query.trim().toLowerCase();
  const isArchived = (row: StockRow) => statusByProduct.get(row.productId) === "archived";
  const filteredRows: readonly StockRow[] =
    list === null
      ? []
      : list.items.filter((row) => {
          if (
            !normalizedQuery
              .split(/\s+/u)
              .every((word) =>
                `${row.productName} ${row.optionSummary ?? ""} ${row.sku} ${row.barcode ?? ""}`
                  .toLowerCase()
                  .includes(word),
              )
          ) {
            return false;
          }
          if (brandFilter !== "" && row.brandId !== brandFilter) return false;
          if (categoryFilter !== "") {
            const cats = categoriesByProduct.get(row.productId) ?? [];
            if (!cats.includes(categoryFilter)) return false;
          }
          return true;
        });
  // In barcode order (1000, 1001, 1002, …; owner request 2026-12-17), archived products at the bottom.
  const byBarcode = [...filteredRows].sort((a, b) => compareBarcodes(a.barcode, b.barcode));
  const visibleRows: readonly StockRow[] = [
    ...byBarcode.filter((row) => !isArchived(row)),
    ...byBarcode.filter(isArchived),
  ];
  // Archived counts as deleted, so every total below covers live products only.
  const liveRows = visibleRows.filter((row) => !isArchived(row));
  const liveListRows = (list?.items ?? []).filter((row) => !isArchived(row));
  const trackedSkuCount = liveListRows.length;
  // One item = one product, however many sizes/colours (SKUs) it has.
  const trackedItemCount = new Set(liveListRows.map((row) => row.productId)).size;
  const shownUnstocked = unstocked.filter(
    (item) =>
      (brandFilter === "" || item.brandId === brandFilter) &&
      (categoryFilter === "" ||
        (categoriesByProduct.get(item.productId) ?? []).includes(categoryFilter)) &&
      normalizedQuery
        .split(/\s+/u)
        .every((word) =>
          `${item.productName} ${item.optionSummary ?? ""} ${item.sku} ${item.barcode ?? ""}`
            .toLowerCase()
            .includes(word),
        ),
  );
  const archivedItemCount = new Set(
    (list?.items ?? []).filter(isArchived).map((row) => row.productId),
  ).size;

  const totalOnHand = liveRows.reduce((sum, row) => sum + row.onHand, 0);
  const lowStockThreshold = list?.lowStockThreshold ?? DEFAULT_LOW_STOCK_THRESHOLD;
  const outCount = liveRows.filter((row) => row.onHand <= 0).length;
  const lowCount = liveRows.filter(
    (row) => stockLevel(row.onHand, lowStockThreshold) === "low",
  ).length;

  const saveThreshold = () => {
    if (thresholdDraft === null) return;
    const value = Number(thresholdDraft.trim());
    if (!/^\d+$/.test(thresholdDraft.trim()) || value < 1 || value > 1000) {
      toast.error(t("inventory.stock.err.threshold"));
      return;
    }
    void run(
      async () => {
        const saved = await client.updateBusinessSettings({
          idempotencyKey: crypto.randomUUID(),
          lowStockThreshold: value,
        });
        setList((current) =>
          current ? { ...current, lowStockThreshold: saved.lowStockThreshold } : current,
        );
        setThresholdDraft(null);
      },
      t("inventory.stock.ok.threshold", { threshold: value }),
    );
  };
  const pageCount = Math.max(1, Math.ceil(visibleRows.length / 20));
  const currentPage = Math.min(page, pageCount);
  const pageRows = visibleRows.slice((currentPage - 1) * 20, currentPage * 20);
  // Valuation over the visible rows: stock value uses cost basis, selling value uses the active price;
  // rows with an unset cost/price simply contribute nothing to that total.
  const totalStockValueMinor = liveRows.reduce(
    (sum, row) => sum + (row.unitCostMinor ?? 0) * row.onHand,
    0,
  );
  const totalSellingValueMinor = liveRows.reduce(
    (sum, row) => sum + (row.sellingPriceMinor ?? 0) * row.onHand,
    0,
  );
  const categoryLabel = (row: StockRow): string => {
    const cats = categoriesByProduct.get(row.productId) ?? [];
    return cats.length === 0 ? t("inventory.uncategorized") : cats.join(", ");
  };
  // Bulk actions over the ticked rows (only rows still listed count, so a filter change is safe).
  const selectedRows = visibleRows.filter((row) => selected.has(row.variantId));
  const allShownSelected =
    visibleRows.length > 0 && visibleRows.every((row) => selected.has(row.variantId));
  const toggleRow = (variantId: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(variantId)) next.delete(variantId);
      else next.add(variantId);
      return next;
    });
  const toggleAllShown = () =>
    setSelected(allShownSelected ? new Set() : new Set(visibleRows.map((row) => row.variantId)));
  const openLabels = (rows: readonly StockRow[]) => {
    const run = labelsForStock(rows);
    const skipped: string[] = [];
    if (run.withoutStock > 0)
      skipped.push(t("inventory.labels.skippedNoStock", { count: run.withoutStock }));
    if (run.withoutBarcode > 0)
      skipped.push(t("inventory.labels.skippedNoBarcode", { count: run.withoutBarcode }));
    setLabelRun({ labels: run.labels, skipped });
  };
  // Archiving is per product: every size and colour of a ticked product goes with it.
  const bulkProducts = (action: "archive" | "reactivate") => [
    ...new Map(
      selectedRows
        .filter((row) => (action === "archive" ? !isArchived(row) : isArchived(row)))
        .map((row) => [row.productId, row.productName] as const),
    ).entries(),
  ];
  const confirmBulkStatus = () => {
    if (!bulkStatus) return;
    const action = bulkStatus;
    const products = bulkProducts(action);
    void run(
      async () => {
        for (const [productId] of products) {
          await client.setProductStatus({
            idempotencyKey: crypto.randomUUID(),
            productId,
            status: action === "archive" ? "archived" : "active",
          });
          setStatusByProduct((current) =>
            new Map(current).set(productId, action === "archive" ? "archived" : "active"),
          );
        }
        setBulkStatus(null);
        setSelected(new Set());
        announceCatalogChanged();
      },
      action === "archive"
        ? t("inventory.bulk.archived", { count: products.length })
        : t("inventory.bulk.reactivated", { count: products.length }),
    );
  };

  const confirmStatusChange = () => {
    if (!statusTarget) return;
    const { action, productId, productName } = statusTarget;
    void run(
      async () => {
        await client.setProductStatus({
          idempotencyKey: crypto.randomUUID(),
          productId,
          status: action === "archive" ? "archived" : "active",
        });
        setStatusByProduct((current) =>
          new Map(current).set(productId, action === "archive" ? "archived" : "active"),
        );
        setStatusTarget(null);
        // The till's product grid only shows active products: let it catch up.
        announceCatalogChanged();
      },
      action === "archive"
        ? t("inventory.archive.done", { name: productName })
        : t("inventory.reactivate.done", { name: productName }),
    );
  };

  const transferTargets = useMemo(
    () => locations.filter((loc) => loc.isTransferDestinationEnabled),
    [locations],
  );

  // Export (PDF / Excel): every filtered row at this location (not just the page on screen). Cost
  // and selling values are included only while the operator has revealed them behind the admin gate.
  useExportSource(() => {
    const money = (minor: number | null) =>
      minor === null ? "—" : formatMoney(minor, BUSINESS_CURRENCY, locale);
    const head = [
      t("orders.product"),
      t("inventory.brand"),
      t("inventory.category"),
      t("inventory.barcode"),
      t("inventory.onHand"),
      ...(valuesRevealed ? [t("inventory.unitCostCol"), t("inventory.sellingPriceCol")] : []),
    ];
    return {
      title: `${t("inventory.stockLevels")} · ${locationId ? locationName(locationId) : "—"}`,
      subtitle: joinSubtitle(
        normalizedQuery ? query.trim() : null,
        brandFilter ? (brandNames.get(brandFilter) ?? null) : null,
        categoryFilter || null,
      ),
      filename: t("nav.inventory"),
      landscape: valuesRevealed,
      sections: [
        {
          head,
          alignEnd: valuesRevealed ? [4, 5, 6] : [4],
          body: visibleRows.map((row) => [
            `${row.productName}${row.optionSummary ? ` · ${row.optionSummary}` : ""} · ${row.sku}${isArchived(row) ? ` (${t("inventory.archived")})` : ""}`,
            brandNames.get(row.brandId) ?? "—",
            categoryLabel(row),
            row.barcode ?? "—",
            row.onHand,
            ...(valuesRevealed ? [money(row.unitCostMinor), money(row.sellingPriceMinor)] : []),
          ]),
          foot: [
            t("export.total"),
            String(liveRows.length),
            "",
            "",
            totalOnHand,
            ...(valuesRevealed ? [money(totalStockValueMinor), money(totalSellingValueMinor)] : []),
          ],
        },
      ],
    };
  });

  return (
    <main className="staff-shell">
      <header className="staff-topbar staff-topbar--inventory">
        <div>
          <p className="eyebrow">{t("inventory.stock")}</p>
          <h1>{t("nav.inventory")}</h1>
        </div>
        <div className="staff-filters">
          <label>
            {t("inventory.location")}
            <Select
              ariaLabel={t("inventory.location")}
              value={locationId ?? ""}
              onChange={(value) => {
                setLocationId(value);
                setPage(1);
              }}
              disabled={locations.length === 0}
              options={locations.map((loc) => ({ value: loc.id, label: loc.displayName }))}
            />
          </label>
          <label className="staff-filters__search">
            {t("inventory.searchLabel")}
            <input
              className="search-input"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
            />
          </label>
          <label>
            {t("inventory.brand")}
            <Select
              ariaLabel={t("inventory.brand")}
              value={brandFilter}
              onChange={(value) => {
                setBrandFilter(value);
                setPage(1);
              }}
              options={[
                { value: "", label: t("inventory.allBrands") },
                ...[...brandNames.entries()].map(([id, name]) => ({ value: id, label: name })),
              ]}
            />
          </label>
          <label>
            {t("inventory.category")}
            <Select
              ariaLabel={t("inventory.category")}
              value={categoryFilter}
              onChange={(value) => {
                setCategoryFilter(value);
                setPage(1);
              }}
              options={[
                { value: "", label: t("inventory.allCategories") },
                ...categoryNames.map((name) => ({ value: name, label: name })),
              ]}
            />
          </label>
          <button
            className="button button--quiet"
            onClick={() => void loadLevels()}
            disabled={busy}
          >
            {t("orders.refresh")}
          </button>
          <button
            className="button button--quiet"
            onClick={() => setReceivingDelivery(true)}
            disabled={busy || !locationId}
            data-testid="receive-delivery"
          >
            {t("delivery.title")}
          </button>
          <button
            className="button button--icon"
            onClick={() => setAddingProduct(true)}
            disabled={busy}
            title={t("inventory.add.title")}
            aria-label={t("inventory.add.title")}
          >
            <Icons.plus />
          </button>
        </div>
      </header>

      {error ? (
        <div className="notice notice--error" role="alert">
          <span>{error}</span>
          <button className="button button--quiet" onClick={() => void loadLevels()}>
            {t("common.retry")}
          </button>
        </div>
      ) : null}

      <div className="staff-stats">
        <div className="staff-stat" data-testid="inventory-tracked-items">
          <span>{t("inventory.trackedItems")}</span>
          <strong>{list ? trackedItemCount : "—"}</strong>
          {list && archivedItemCount > 0 ? (
            <small className="staff-stat__note">
              {t("inventory.archivedCount", { count: archivedItemCount })}
            </small>
          ) : null}
        </div>
        <div className="staff-stat" data-testid="inventory-tracked-skus">
          <span>{t("inventory.trackedSkus")}</span>
          <strong>{list ? trackedSkuCount : "—"}</strong>
        </div>
        <div className="staff-stat staff-stat--accent">
          <span>
            {normalizedQuery ? t("inventory.unitsOnHandFiltered") : t("inventory.unitsOnHand")}
          </span>
          <strong>{totalOnHand}</strong>
        </div>
        <div className="staff-stat">
          <span>{t("inventory.sellingValue")}</span>
          {valuesRevealed ? (
            <strong>{formatMoney(totalSellingValueMinor, BUSINESS_CURRENCY, locale)}</strong>
          ) : (
            <strong className="staff-stat__hidden" aria-label={t("inventory.valueHidden")}>
              ••••
            </strong>
          )}
          <button
            type="button"
            className="staff-stat__eye"
            aria-pressed={valuesRevealed}
            aria-label={valuesRevealed ? t("inventory.hideValues") : t("inventory.revealValues")}
            title={valuesRevealed ? t("inventory.hideValues") : t("inventory.revealValues")}
            onClick={() => (valuesRevealed ? setValuesRevealed(false) : setValueGateOpen(true))}
          >
            {valuesRevealed ? <Icons.eye /> : <Icons.eyeOff />}
          </button>
        </div>
        <div className="staff-stat">
          <span>{t("inventory.stockValue")}</span>
          {valuesRevealed ? (
            <strong>{formatMoney(totalStockValueMinor, BUSINESS_CURRENCY, locale)}</strong>
          ) : (
            <strong className="staff-stat__hidden" aria-label={t("inventory.valueHidden")}>
              ••••
            </strong>
          )}
          <button
            type="button"
            className="staff-stat__eye"
            aria-pressed={valuesRevealed}
            aria-label={valuesRevealed ? t("inventory.hideValues") : t("inventory.revealValues")}
            title={valuesRevealed ? t("inventory.hideValues") : t("inventory.revealValues")}
            onClick={() => (valuesRevealed ? setValuesRevealed(false) : setValueGateOpen(true))}
          >
            {valuesRevealed ? <Icons.eye /> : <Icons.eyeOff />}
          </button>
        </div>
        <div className="staff-stat">
          <span>{t("inventory.locations")}</span>
          <strong>{locations.length}</strong>
        </div>
      </div>

      {statusTarget ? (
        <ConfirmDialog
          title={
            statusTarget.action === "archive"
              ? t("inventory.archive.title", { name: statusTarget.productName })
              : t("inventory.reactivate.title", { name: statusTarget.productName })
          }
          message={
            statusTarget.action === "archive"
              ? t("inventory.archive.message")
              : t("inventory.reactivate.message")
          }
          confirmLabel={
            statusTarget.action === "archive" ? t("inventory.archive") : t("inventory.reactivate")
          }
          tone={statusTarget.action === "archive" ? "danger" : "primary"}
          busy={busy}
          onConfirm={confirmStatusChange}
          onCancel={() => setStatusTarget(null)}
        />
      ) : null}

      {valueGateOpen ? (
        <AdminGate
          title={t("inventory.revealValues")}
          onVerified={() => {
            setValuesRevealed(true);
            setValueGateOpen(false);
          }}
          onCancel={() => setValueGateOpen(false)}
        />
      ) : null}

      <section className="staff-card">
        <div className="staff-card__head">
          <h2>
            {t("inventory.stockLevels")} · {locationId ? locationName(locationId) : "—"}
          </h2>
          {list ? (
            <div className="stock-legend">
              <span className="stock-legend__summary">
                {t("inventory.stock.summary", { out: outCount, low: lowCount })}
              </span>
              <span className="stock-legend__threshold">
                {t("inventory.stock.threshold", { threshold: lowStockThreshold })}
              </span>
              {canEditThreshold ? (
                <button
                  type="button"
                  className="button button--quiet stock-legend__change"
                  onClick={() => setThresholdDraft(String(lowStockThreshold))}
                  disabled={busy}
                  data-testid="low-stock-threshold-change"
                >
                  {t("inventory.stock.change")}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
        {selectedRows.length > 0 ? (
          <div className="bulk-bar" role="toolbar" aria-label={t("inventory.bulk.actions")}>
            <strong>{t("inventory.bulk.selected", { count: selectedRows.length })}</strong>
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => openLabels(selectedRows)}
              data-testid="inventory-bulk-labels"
            >
              {t("inventory.printLabels")}
            </button>
            {bulkProducts("archive").length > 0 ? (
              <button
                type="button"
                className="button button--quiet bulk-bar__danger"
                disabled={busy}
                onClick={() => setBulkStatus("archive")}
                data-testid="inventory-bulk-archive"
              >
                {t("inventory.bulk.archive")}
              </button>
            ) : null}
            {bulkProducts("reactivate").length > 0 ? (
              <button
                type="button"
                className="button button--quiet"
                disabled={busy}
                onClick={() => setBulkStatus("reactivate")}
              >
                {t("inventory.bulk.reactivate")}
              </button>
            ) : null}
            <button
              type="button"
              className="button button--quiet"
              onClick={() => setSelected(new Set())}
            >
              {t("inventory.bulk.clear")}
            </button>
          </div>
        ) : null}
        <div className="staff-table-wrap">
          <table className="staff-table">
            <thead>
              <tr>
                <th className="stock-select">
                  <input
                    type="checkbox"
                    aria-label={t("inventory.bulk.selectAll")}
                    checked={allShownSelected}
                    disabled={visibleRows.length === 0}
                    onChange={toggleAllShown}
                    data-testid="inventory-select-all"
                  />
                </th>
                <th>{t("orders.product")}</th>
                <th>{t("inventory.brand")}</th>
                <th>{t("inventory.category")}</th>
                <th>{t("inventory.barcode")}</th>
                <th className="end">{t("inventory.onHand")}</th>
                <th className="end">{t("staff.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row) => {
                const archived = isArchived(row);
                // Archived rows aren't flagged low/out: they're out of the live stock picture.
                const level = archived ? "ok" : stockLevel(row.onHand, lowStockThreshold);
                return (
                  <tr
                    key={row.variantId}
                    className={
                      archived
                        ? "stock-row stock-row--archived"
                        : level === "ok"
                          ? undefined
                          : `stock-row stock-row--${level}`
                    }
                    data-stock-level={level}
                    data-archived={archived ? "true" : undefined}
                  >
                    <td className="stock-select">
                      <input
                        type="checkbox"
                        aria-label={t("inventory.bulk.select", { name: row.productName })}
                        checked={selected.has(row.variantId)}
                        onChange={() => toggleRow(row.variantId)}
                        data-testid={`inventory-select-${row.variantId}`}
                      />
                    </td>
                    <td>
                      <strong>{row.productName}</strong>
                      {archived ? (
                        <span className="pill stock-archived-pill">{t("inventory.archived")}</span>
                      ) : null}
                      <small>
                        {row.optionSummary ? <b>{row.optionSummary} · </b> : null}
                        {t("cashier.sku", { sku: row.sku })}
                      </small>
                    </td>
                    <td className="muted">{brandNames.get(row.brandId) ?? "—"}</td>
                    <td className="muted">{categoryLabel(row)}</td>
                    <td className="muted">
                      <div className="barcode-cell">
                        <span className="barcode-cell__code">{row.barcode ?? "—"}</span>
                        {row.barcode && !archived ? (
                          <button
                            type="button"
                            className="button button--quiet barcode-cell__print"
                            onClick={() => openLabels([row])}
                          >
                            {t("inventory.printLabels")}
                          </button>
                        ) : null}
                      </div>
                    </td>
                    <td className="end">
                      <span className="stock-onhand">
                        {level === "ok" ? null : (
                          <span
                            className={`stock-chip stock-chip--${level}`}
                            title={
                              level === "out"
                                ? t("inventory.stock.outTitle")
                                : t("inventory.stock.lowTitle", { threshold: lowStockThreshold })
                            }
                          >
                            {level === "out" ? t("inventory.stock.out") : t("inventory.stock.low")}
                          </span>
                        )}
                        <strong>{row.onHand}</strong>
                      </span>
                    </td>
                    <td className="end">
                      <RowMenu
                        disabled={busy}
                        label={t("inventory.actions")}
                        testId={`inventory-row-menu-${row.variantId}`}
                        items={
                          archived
                            ? [
                                {
                                  key: "reactivate",
                                  icon: <Icons.sync />,
                                  label: t("inventory.reactivate"),
                                  testId: "inventory-reactivate",
                                  onSelect: () => {
                                    setStatusTarget({
                                      action: "reactivate",
                                      productId: row.productId,
                                      productName: row.productName,
                                    });
                                  },
                                },
                              ]
                            : [
                                {
                                  key: "edit",
                                  icon: <Icons.edit />,
                                  label: t("inventory.editDetails"),
                                  onSelect: () => {
                                    const currentCategoryIds =
                                      categoryIdsByProduct.get(row.productId) ?? [];
                                    const mainCategoryId =
                                      mainCategoryByProduct.get(row.productId) ?? "";
                                    setDraft({
                                      kind: "edit",
                                      productId: row.productId,
                                      variantId: row.variantId,
                                      sku: row.sku,
                                      originalName: row.productName,
                                      name: row.productName,
                                      originalSellingMinor: row.sellingPriceMinor ?? null,
                                      sellingPrice:
                                        row.sellingPriceMinor != null
                                          ? minorToMajorInput(row.sellingPriceMinor)
                                          : "",
                                      originalCostMinor: row.unitCostMinor ?? null,
                                      unitCost:
                                        row.unitCostMinor != null
                                          ? minorToMajorInput(row.unitCostMinor)
                                          : "",
                                      currentCategoryIds,
                                      originalCategoryId: mainCategoryId,
                                      categoryId: mainCategoryId,
                                    });
                                  },
                                },
                                {
                                  key: "add-variants",
                                  icon: <Icons.plus />,
                                  label: t("inventory.addVariants.menu"),
                                  testId: "inventory-add-variants",
                                  onSelect: () => setAddingVariantsFor(row),
                                },
                                {
                                  key: "receive",
                                  icon: <Icons.receive />,
                                  label: t("inventory.receive"),
                                  onSelect: () => {
                                    setDraft({
                                      kind: "receive",
                                      variantId: row.variantId,
                                      productName: row.productName,
                                      optionSummary: row.optionSummary ?? null,
                                      sku: row.sku,
                                      inventoryLocationId: row.inventoryLocationId,
                                      quantity: "",
                                      supplierReference: "",
                                      note: "",
                                    });
                                  },
                                },
                                {
                                  key: "adjust",
                                  icon: <Icons.adjust />,
                                  label: t("staff.adjust"),
                                  onSelect: () => {
                                    setDraft({
                                      kind: "adjust",
                                      variantId: row.variantId,
                                      productName: row.productName,
                                      optionSummary: row.optionSummary ?? null,
                                      sku: row.sku,
                                      inventoryLocationId: row.inventoryLocationId,
                                      expectedVersion: row.version,
                                      countedQuantity: String(row.onHand),
                                      note: "",
                                    });
                                  },
                                },
                                {
                                  key: "transfer",
                                  icon: <Icons.transfer />,
                                  label: t("inventory.transfer"),
                                  disabled: transferTargets.length === 0,
                                  onSelect: () => {
                                    setDraft({
                                      kind: "transfer",
                                      variantId: row.variantId,
                                      productName: row.productName,
                                      optionSummary: row.optionSummary ?? null,
                                      sku: row.sku,
                                      sourceInventoryLocationId: row.inventoryLocationId,
                                      destinationInventoryLocationId:
                                        transferTargets.find(
                                          (loc) => loc.id !== row.inventoryLocationId,
                                        )?.id ?? "",
                                      quantity: "",
                                      note: "",
                                    });
                                  },
                                },
                                {
                                  key: "archive",
                                  icon: <Icons.trash />,
                                  label: t("inventory.archive"),
                                  danger: true,
                                  testId: "inventory-archive",
                                  onSelect: () => {
                                    setStatusTarget({
                                      action: "archive",
                                      productId: row.productId,
                                      productName: row.productName,
                                    });
                                  },
                                },
                              ]
                        }
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {loading ? <SkeletonTable rows={6} cols={6} label={t("inventory.loading")} /> : null}
        {!loading && visibleRows.length === 0 ? (
          <p className="staff-empty">
            {normalizedQuery === "" ? t("inventory.noStock") : t("inventory.noMatch", { query })}
          </p>
        ) : null}
        {visibleRows.length > 20 ? (
          <nav className="inventory-pagination" aria-label={t("inventory.pages")}>
            {Array.from({ length: pageCount }, (_, index) => index + 1).map((number) => (
              <button
                key={number}
                type="button"
                className={`button button--quiet${currentPage === number ? " inventory-pagination__active" : ""}`}
                aria-current={currentPage === number ? "page" : undefined}
                onClick={() => setPage(number)}
              >
                {number}
              </button>
            ))}
          </nav>
        ) : null}
      </section>

      {shownUnstocked.length > 0 ? (
        <section className="staff-card" data-testid="inventory-unstocked">
          <div className="staff-card__head">
            <h2>{t("inventory.unstocked.title", { count: shownUnstocked.length })}</h2>
          </div>
          <p className="muted">{t("inventory.unstocked.help")}</p>
          <div className="staff-table-wrap">
            <table className="staff-table">
              <tbody>
                {shownUnstocked.slice(0, 50).map((item) => (
                  <tr key={item.variantId}>
                    <td>
                      <strong>{item.productName}</strong>
                      <small>
                        {item.optionSummary ? <b>{item.optionSummary} · </b> : null}
                        {t("cashier.sku", { sku: item.sku })}
                      </small>
                    </td>
                    <td className="muted">{brandNames.get(item.brandId) ?? "—"}</td>
                    <td className="end">
                      <button
                        type="button"
                        className="row-action"
                        disabled={busy || !locationId}
                        onClick={() =>
                          locationId &&
                          setDraft({
                            kind: "receive",
                            variantId: item.variantId,
                            productName: item.productName,
                            optionSummary: item.optionSummary,
                            sku: item.sku,
                            inventoryLocationId: locationId,
                            quantity: "",
                            supplierReference: "",
                            note: "",
                          })
                        }
                      >
                        {t("inventory.receive")}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {shownUnstocked.length > 50 ? (
            <p className="muted">
              {t("inventory.unstocked.more", { count: shownUnstocked.length - 50 })}
            </p>
          ) : null}
        </section>
      ) : null}

      {receivingDelivery && locationId ? (
        <ReceiveDeliveryModal
          client={client}
          locations={locations}
          defaultLocationId={locationId}
          onClose={() => setReceivingDelivery(false)}
          onReceived={(quantity, receivedInto) => {
            setReceivingDelivery(false);
            toast.success(
              t("inventory.ok.received", { quantity, location: locationName(receivedInto) }),
            );
            void loadLevels();
            announceCatalogChanged();
          }}
        />
      ) : null}
      {addingVariantsFor ? (
        <AddVariantsModal
          client={client}
          productId={addingVariantsFor.productId}
          productName={addingVariantsFor.productName}
          priceMinor={addingVariantsFor.sellingPriceMinor}
          costMinor={addingVariantsFor.unitCostMinor}
          locations={locations}
          defaultLocationId={locationId}
          onClose={() => setAddingVariantsFor(null)}
          onAdded={(count) => {
            const name = addingVariantsFor.productName;
            setAddingVariantsFor(null);
            toast.success(t("inventory.addVariants.done", { count, name }));
            void loadLevels();
            announceCatalogChanged();
          }}
        />
      ) : null}
      {addingProduct ? (
        <AddProductModal
          client={client}
          locations={locations}
          defaultLocationId={locationId}
          onClose={() => setAddingProduct(false)}
          onCreated={(productName, warning) => {
            setAddingProduct(false);
            if (warning) toast.error(warning);
            else toast.success(t("inventory.ok.productCreated", { name: productName }));
            void loadLevels();
            // Show the new product on the register's grid straight away.
            announceCatalogChanged();
            // The new product's category lives in the category map, not the stock list, so
            // refresh it too — otherwise a product created WITH a category shows as "Uncategorized".
            void loadCategories().catch(() => {});
          }}
        />
      ) : null}
      {labelRun ? (
        <BarcodeLabelModal
          labels={labelRun.labels}
          skipped={labelRun.skipped}
          onClose={() => setLabelRun(null)}
        />
      ) : null}
      {bulkStatus ? (
        <ConfirmDialog
          title={
            bulkStatus === "archive"
              ? t("inventory.bulk.archiveTitle", { count: bulkProducts("archive").length })
              : t("inventory.bulk.reactivateTitle", { count: bulkProducts("reactivate").length })
          }
          message={
            bulkProducts(bulkStatus)
              .map(([, name]) => name)
              .join(", ") +
            " — " +
            (bulkStatus === "archive"
              ? t("inventory.archive.message")
              : t("inventory.reactivate.message"))
          }
          confirmLabel={
            bulkStatus === "archive" ? t("inventory.bulk.archive") : t("inventory.bulk.reactivate")
          }
          tone={bulkStatus === "archive" ? "danger" : "primary"}
          busy={busy}
          onConfirm={confirmBulkStatus}
          onCancel={() => setBulkStatus(null)}
        />
      ) : null}

      {thresholdDraft !== null ? (
        <Modal
          title={t("inventory.stock.thresholdTitle")}
          onClose={() => setThresholdDraft(null)}
          onSave={saveThreshold}
          busy={busy}
          saveLabel={t("staff.save")}
          draft={thresholdDraft}
        >
          <p className="muted">{t("inventory.stock.thresholdHelp")}</p>
          <label className="field">
            {t("inventory.stock.thresholdLabel")}
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={1000}
              step={1}
              value={thresholdDraft}
              onChange={(event) => setThresholdDraft(event.target.value)}
              data-testid="low-stock-threshold-input"
            />
          </label>
        </Modal>
      ) : null}

      {draft ? (
        <Modal
          title={
            draft.kind === "receive"
              ? t("inventory.receiveTitle", { sku: draft.sku })
              : draft.kind === "adjust"
                ? t("inventory.adjustTitle", { sku: draft.sku })
                : draft.kind === "edit"
                  ? t("inventory.editTitle", { sku: draft.sku })
                  : t("inventory.transferTitle", { sku: draft.sku })
          }
          onClose={() => setDraft(null)}
          onSave={submitDraft}
          busy={busy}
          draft={draft.kind === "edit" ? draft : undefined}
          saveLabel={
            draft.kind === "receive"
              ? t("inventory.receive")
              : draft.kind === "adjust"
                ? t("inventory.setCount")
                : draft.kind === "edit"
                  ? t("inventory.saveChanges")
                  : t("inventory.transfer")
          }
        >
          {draft.kind !== "edit" ? (
            <p className="muted">
              {draft.productName}
              {draft.optionSummary ? ` · ${draft.optionSummary}` : ""}
            </p>
          ) : null}
          {draft.kind === "edit" ? (
            <>
              <p className="muted">{t("cashier.sku", { sku: draft.sku })}</p>
              <label className="field">
                {t("inventory.add.name")}
                <input
                  autoFocus
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </label>
              <ArabicTextFields client={client} entityType="product" entityId={draft.productId} />
              <label className="field">
                {t("inventory.add.price")}
                <input
                  inputMode="decimal"
                  value={draft.sellingPrice}
                  onChange={(e) => setDraft({ ...draft, sellingPrice: e.target.value })}
                  placeholder="0.00"
                />
              </label>
              <label className="field">
                {t("inventory.add.cost")}
                <input
                  inputMode="decimal"
                  value={draft.unitCost}
                  onChange={(e) => setDraft({ ...draft, unitCost: e.target.value })}
                  placeholder="0.00"
                />
              </label>
              <label className="field">
                {t("inventory.add.category")}
                <Select
                  ariaLabel={t("inventory.add.category")}
                  value={draft.categoryId}
                  onChange={(value) => setDraft({ ...draft, categoryId: value })}
                  options={[
                    { value: "", label: t("inventory.add.chooseCategory") },
                    ...categoryList.map((c) => ({ value: c.id, label: c.name })),
                  ]}
                />
              </label>
            </>
          ) : draft.kind === "receive" ? (
            <>
              <p className="muted">
                {t("inventory.into", { location: locationName(draft.inventoryLocationId) })}
              </p>
              <label className="field">
                {t("inventory.quantityReceived")}
                <input
                  inputMode="numeric"
                  value={draft.quantity}
                  onChange={(e) => setDraft({ ...draft, quantity: e.target.value })}
                  placeholder="0"
                />
              </label>
              <label className="field">
                {t("inventory.supplierRef")}
                <input
                  value={draft.supplierReference}
                  onChange={(e) => setDraft({ ...draft, supplierReference: e.target.value })}
                />
              </label>
              <label className="field">
                {t("inventory.note")}
                <input
                  value={draft.note}
                  onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                />
              </label>
            </>
          ) : draft.kind === "adjust" ? (
            <>
              <p className="muted">
                {t("inventory.countAt", { location: locationName(draft.inventoryLocationId) })}
              </p>
              <label className="field">
                {t("inventory.countedQuantity")}
                <input
                  inputMode="numeric"
                  value={draft.countedQuantity}
                  onChange={(e) => setDraft({ ...draft, countedQuantity: e.target.value })}
                />
              </label>
              <label className="field">
                {t("inventory.reason")}
                <input
                  value={draft.note}
                  placeholder={t("inventory.reasonExample")}
                  onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                />
              </label>
            </>
          ) : (
            <>
              <p className="muted">
                {t("inventory.from", { location: locationName(draft.sourceInventoryLocationId) })}
              </p>
              <label className="field">
                {t("inventory.destination")}
                <Select
                  ariaLabel={t("inventory.destination")}
                  placeholder={t("inventory.chooseDestination")}
                  value={draft.destinationInventoryLocationId}
                  onChange={(value) =>
                    setDraft({ ...draft, destinationInventoryLocationId: value })
                  }
                  options={transferTargets
                    .filter((loc) => loc.id !== draft.sourceInventoryLocationId)
                    .map((loc) => ({ value: loc.id, label: loc.displayName }))}
                />
              </label>
              <label className="field">
                {t("inventory.quantityToMove")}
                <input
                  inputMode="numeric"
                  value={draft.quantity}
                  onChange={(e) => setDraft({ ...draft, quantity: e.target.value })}
                  placeholder="0"
                />
              </label>
              <label className="field">
                {t("inventory.note")}
                <input
                  value={draft.note}
                  onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                />
              </label>
            </>
          )}
        </Modal>
      ) : null}
    </main>
  );
}

function Modal({
  title,
  children,
  onClose,
  onSave,
  busy,
  saveLabel,
  draft,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  onSave: () => void;
  busy: boolean;
  saveLabel: string;
  /** The record being edited: Save appears once it changed. Omit when creating or for an action. */
  draft?: unknown;
}) {
  const { t } = useI18n();
  const dialogRef = useModalA11y<HTMLDivElement>(onClose);
  return (
    <div className="staff-modal__scrim" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="staff-modal" ref={dialogRef} onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        <div className="staff-modal__body">{children}</div>
        <div className="staff-modal__actions">
          <button className="button button--quiet" onClick={onClose} disabled={busy}>
            {t("pay.cancel")}
          </button>
          <WhenChanged value={draft}>
            <button className="button" onClick={onSave} disabled={busy}>
              {saveLabel}
            </button>
          </WhenChanged>
        </div>
      </div>
    </div>
  );
}
