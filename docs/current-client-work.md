# Current POS work — December 14, 2026

Baseline: SDK `0.82.0` (a licence key per till computer, self-updating Shifted POS, ADR-048), POS-native username/PIN sign-in, one-time business setup (ADR-045), online-first selling with bounded
emergency offline cash sales. Nothing is released.
[README](../README.md) covers configuration and durable sale recovery.

## Cash drawer count per shift (SDK 0.69; per cashier and business day since 0.70)

Each signed-in cashier counts the cash in the drawer before their first sale and again to end the shift.
`src/renderer/cash-drawer/CashDrawerGate.tsx` wraps the three selling screens in `App.tsx` (connected
register, offline mode with a session, offline PIN unlock): with no open shift for the signed-in cashier
the selling screen is replaced by "<name>, count the cash drawer"; the other desks stay reachable. "End shift" sits
in the selling header and is disabled while a cart, return or lock is in progress.

- **One shift per cashier** (owner decision 2026-12-09, as in Modar): several cashiers may each have a
  shift open on one till; `bridge.current(cashier)` looks it up by staff id (or name for an offline unlock
  without one), local SQLite migration 27 allows one open shift per cashier. Cash is attributed to the
  cashier's own sales, balance payments and refunds.
- **Business day** (`src/renderer/business-day.ts`): the start hour and time zone come from the POS
  context (`business.tenant.businessDayStartHour` / `timezone`) and Settings → Business "Business day
  starts at". Once the shift's day is over (server `businessDayEndsAt`, else worked out on the till) the
  selling screen says "The business day is over" until the cashier counts and ends the shift. Report
  default dates follow the business day; the Cash drawer report lists shifts by cashier with "Day ended,
  not closed".
- **Blind close:** the expected amount is shown only after the closing count is entered.
- **Offline:** the count is written first to the till's SQLite (`local_cash_shift`, schema v26,
  `src/main/cash-drawer/store.ts`, fixed IPC `cash-drawer:*`), with an id and times made on the till.
  `src/renderer/cash-drawer/sync.ts` sends opens then closes, oldest first, every 30 s while online
  (exact replays are accepted, a different count for the same shift is refused and kept with its reason).
  The expected amount and difference appear once the counts reach the API, and in Reports → Cash drawer.
  A PIN-unlocked till with no server session keeps its counts until a cashier signs in online.
- **Expected cash** is computed by the API when read (opening + cash sales on this till − cash refunds
  given at this till + cash paid on customer balances at this till), so offline sales that sync late
  still count. Returns and balance payments made on this till now send `registerId` for that.
- **Lost local database:** on start, an open shift the server holds for this till is taken back in; if the
  till opens a new shift anyway, the server closes the old one "without a count".

Reports → Cash drawer lists every shift with the counts, the expected amount, and Matches / Over / Short /
Not counted, plus totals short and over. Needs API migration `20261208120000_pos_cash_shifts.sql`.

## Inventory and lifecycle

`src/renderer/inventory/InventoryDesk.tsx` joins inventory with catalog lifecycle. It distinguishes
item counts from variant/SKU counts, marks/sinks archived products, and excludes them from live stock/
valuation totals. `inventory/stock-level.ts` classifies zero/negative on-hand as out and positive
quantities up to the server's business threshold as low.

The threshold is editable from Inventory/Business settings for permitted accounts; the server
validates `settings.manage`, range 1–1000 and idempotency. It defaults to 5, is returned on every
inventory page, and also drives mobile/insights stock attention.

Archive/reactivate applies to the whole product through `setProductStatus` (`catalog.author`).
Archive force-unpublishes; reactivation returns it to the till when otherwise sellable, clears
archive metadata and leaves the website unpublished. `catalog/catalog-events.ts` tells the till
to refresh. This needs API migration `20261202120000_product_reactivation.sql`, not a new SDK method.

## Connected selling and customer follow-up

`src/renderer/checkout/PayModal.tsx` supports recorded cash/card/Instapay/wallet tenders, splits,
installments and an optional connected cashier discount. Percentage/fixed discount intent is sent
to the quote and durable sale command; the API computes it after the winning promotion. Client
previews never authorize a price, refund, stock issue, or payment-provider result.

Manual discounts are connected-only, have no per-role cap/manager override yet, and are recorded
with the actor. Offline cash acceptance remains the separate signed, durable workflow; never carry
a connected promotional/manual net amount into an offline sale.

Customers shows outstanding/overdue balances, method-labelled paydowns and promised-date reminders
(`src/renderer/customers/CustomerReminders.tsx`). Connected installment checkout can save a promised
date after acceptance. A follow-up failure must not create a replacement sale. WhatsApp opens
locally; reminders are not sent by a background server.

## Reports, exports, website, and desktop behavior

- `src/renderer/reports/DailySalesReport.tsx` and `InsightsReport.tsx` consume canonical API reports.
  Estimated profit uses current unit cost; delivery fees stay separate from merchandise sales.
- `src/renderer/export/` renders local PDF/Excel documents from registered desk data. A fixed main
  IPC command validates trusted origin, export kind, filename and size before using a save dialog.
  This is a presentation export, separate from API-owned reporting CSV datasets.
- `src/renderer/website/HeroProductSection.tsx` edits the hero's selected product/photo/label/price.
  The website desk also provides catalog, media, delivery, online-order and request operations.
- Receipt printing uses the renderer/system print dialog; there is no specialized fiscal-printer
  integration. Tender/sale values come from the accepted server or durable local receipt.
- `src/main/main.ts` reasserts web-content focus when the desktop window regains OS focus so input
  fields do not silently ignore keystrokes.
- The server/client override-password policy is minimum four characters with no maximum/additional
  composition rules, following the December 1 owner decision. This supersedes the older ADR proposal.

## Security and persistence boundaries

Electron main owns protected tokens/keys, SQLite, durable prepared/accepted/acknowledged commands,
signing, offline eligibility and sync. Preload exposes only named typed operations. Preserve
sandboxing, context isolation, disabled Node integration and web security. Keep exact API/CORS
origins; never solve connectivity by widening the Electron boundary.

Current ADR-042 section 13 disables the earlier stock-partition/per-till grant/offline-return/
reserved-voucher model. Historical tables, modules or tests do not mean those workflows are enabled.
Cashier acknowledgement remains distinct from API acceptance and synchronization.

## Verification

December 2: TypeScript/lint passed; **523 unit tests passed, 7 skipped** (93 passing files,
5 skipped files). New focused files include `InventoryDesk.archive.test.tsx`,
`InventoryDesk.stock-levels.test.tsx` and `stock-level.test.ts`.

```powershell
pnpm typecheck
pnpm lint
pnpm test
```

The API's catalog/reactivation, settings, reporting and customer-balance persistence checks also
passed on disposable databases. Packaged SQLite/crash recovery, device acceptance, and complete
sale/refund HTTP integration were not rerun for this review. Use the release gates in
[README](../README.md) before release.

## Receipts, installments and online order confirmation

`src/renderer/receipt/compose.ts` turns a sale into receipt lines. `ReceiptPaper.tsx` shows them and
`raster.ts` draws the same lines as an image for ESC/POS printers (80 or 58 mm, Arabic included). The main
process sends the bytes over the network, a Windows printer or a COM port (`src/main/printing/`); the
connection is kept per till in `receipt-printer.json`. Without a receipt printer, Print receipt opens the
Windows print window and nothing prints by itself. Settings › Receipt edits the shared design.

In `checkout/PayModal.tsx` the cashier picks Pay in full or Installments; with installments the amount paid
now is typed once and cash received is only needed to give change. Website orders show a To confirm queue
first. `shell/tooltips.ts` draws every `title` hint in the app's colours, and `shell/useLiveRefresh.ts`
keeps open order and stock lists current. Not verified on a real thermal printer.

## Role audit fixes (SDK 0.79.0, December 14)

The server side and the reasons are in the API's `docs/platform/recent-work.md`. On the till:

| Area                  | Where                                                               | What changed                                                                                                                                                               |
| --------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scanning and the cart | `App.tsx`, `pos/CatalogBrowser.tsx`, `cart/HoldCartDialog.tsx`      | An unknown code clears the box; held carts have a name; the window remembers its size (`main/window-state.ts`)                                                             |
| Paying                | `checkout/PayModal.tsx`                                             | Change to give back is the biggest number; a customer still being looked up is never dropped; a lost answer says "We're not sure this sale was saved" and is safe to retry |
| Approvals             | `pos/ApprovalDialog.tsx`                                            | Pick a manager and type their PIN. The password stays as a second option. A changed cart needs a new approval                                                              |
| Returns               | `returns/ReturnDesk.tsx`, `returns/refund-parts.ts`                 | Cashiers with approval, website orders, instalment sales, one refund per way of paying                                                                                     |
| Past sales            | `orders/PastSales.tsx`                                              | Find a sale and print its receipt again                                                                                                                                    |
| Drawer                | `cash-drawer/CashDrawerGate.tsx`, `cash-drawer/sync.ts`             | Cash out is limited to the drawer, can be undone, and is not lost when the window closes                                                                                   |
| Stock                 | `inventory/ReceiveDeliveryModal.tsx`, `inventory/VariantSearch.tsx` | Receive a whole delivery; products with no stock yet are listed; corrections need a reason; colour when adding a product                                                   |
| Website orders        | `website/OnlineOrdersPanel.tsx`, `website/ShipmentPanel.tsx`        | Came back undelivered, courier and tracking number, the offer saving in the totals                                                                                         |
| Reports and activity  | `reports/ExpensesReport.tsx`, `activity/ShopActivity.tsx`           | Grouped tabs, sales after refunds, expenses, and the whole shop's activity beside this till's log                                                                          |
| Staff                 | `staff/AddSignInModal.tsx`, `staff/StaffAttendance.tsx`             | Give a till sign-in to someone added without one; pay by day                                                                                                               |
| Saving                | `shell/SaveBar.tsx`                                                 | Save appears only after a change. New forms use `SaveBar`, or `WhenChanged` in a dialog                                                                                    |

The catalogue now loads product details in pages (`listProductDetails`) instead of one request per product.

Not tried by hand: a real receipt or label printer, and these screens with the till offline.

## Shift length and shifts per day (SDK 0.80.0, December 14)

Settings → Business has "Shift length" and "Shifts per day" beside the start of the business day.
`src/renderer/business-day.ts` keeps them (saved on the till, so they hold offline) and
`cash-drawer/CashDrawerGate.tsx` applies them: the count is asked for when the shift's time is up, after the sale in
progress, and with one shift a day the cashier's next shift starts the next business day. The rules are in the API's
`docs/pos/cash-drawer-shifts.md`.
