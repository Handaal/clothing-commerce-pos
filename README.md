# Clothing Commerce POS

Secure Electron cashier application with POS-native username/PIN login, connected selling and
bounded emergency offline cash sales/synchronization. Main owns protected sessions, SQLite,
durable commands and device signing; the Commerce API remains authoritative for business data.

**Current baseline: 2026-12-16, SDK 0.83.0.** Read
[current client work](docs/current-client-work.md) for low-stock/lifecycle, discounts, customer
follow-up, reports/exports and verification. The API repository's `docs/platform/current-v1-state.md`
is the cross-repository snapshot, and its [hand-over guide](https://github.com/Handaal/clothing-commerce-api/blob/main/docs/platform/handover.md) is where a new collaborator
starts. All work is in Git (PR #18). Nothing is released or
production-accepted.

## Boundaries and ownership

This repository owns the desktop UI, Electron lifecycle, secure preload boundary, and cashier
interaction state. The Commerce API remains authoritative for operator authorization, register and
branch context, default inventory location, selling currency, prices, orders, payments,
fulfillments, and inventory issues.

Electron main owns the local SQLite ledger, protected enrolled-device identity, server-issued offline
cache, offline eligibility, projected advisory stock, immutable local cash-sale persistence, signing,
and synchronization. The sandboxed renderer can invoke only fixed typed operations and never receives
keys, tokens, database access, arbitrary IPC, or an unrestricted SDK. **Connected** sales support
server-authoritative promotions (Phase 2P); the server evaluates automatic promotions plus one
optional entered code and applies the greatest eligible saving. Connected selling also supports
recorded cash/card/Instapay/wallet tenders and splits, installments, and a cashier discount after
the promotion. These are manual payment records, not a payment-provider integration. Manual
discounts are connected-only. Fiscal hardware integration, loyalty, opening a cash drawer from the till, a tax
engine and offline returns remain outside the current scope. Automatic promotions/cashier discounts
require connectivity; optional cached-policy voucher support is a separate explicit server opt-in.

## Technology and contract

Electron, React, TypeScript, Vite, Vitest, ESLint, Prettier, electron-builder, and pnpm.
The application consumes only the vendored, packed `@shifted/clothing-commerce-sdk` **0.83.0**:

- Artifact: `vendor/shifted-clothing-commerce-sdk-0.83.0.tgz`.
- Dependency: `file:vendor/shifted-clothing-commerce-sdk-0.83.0.tgz`.
- SHA-256: `9742d49f7fb56911b43e769fce70b2a0b570ed2ae7db0e64a2777d714c8ac8d1`.

`tests/boundaries.test.ts` enforces the pin/hash. `0.83.0` saves backups on the till's own computer when the server is hosted (Settings → Backups: a folder per computer, copied at Back up now and hourly); `0.82.0` licenses each till computer on its own (the POS checks its key, also offline, and sends it with every call), tells too-old tills to update, and the app (now **Shifted POS**) updates itself from the server (ADR-048 in the API repo; `pnpm build:installer`); `0.81.0` lets an order paid by card, InstaPay or wallet open; `0.80.0` adds the shift length and shifts per day settings; `0.79.0` adds the role audit fixes (refused deliveries, shop activity, expenses, receiving a whole delivery, PIN approvals, a till sign-in for existing staff); `0.78.0` split refunds; `0.77.0` home page promise boxes; `0.72.0` adds the shop licence (machine code + activation key in setup, Settings → Licence, renewal banner; ADR-046 in the API repo); `0.71.0` adds cash in / out, shift numbers and the shift summary (the end-of-shift report prints), manager approvals for big discounts and returns, backups, clock out everyone, leave deductions and receipt VAT lines; `0.70.0` makes shifts per cashier and adds the business day start hour (shifts end with the business day; reports read business days); `0.69.0` supplies the till cash drawer shifts (count
at the start and end of a shift, expected vs counted in Reports; see
[current client work](docs/current-client-work.md#cash-drawer-count-per-shift-sdk-069)); `0.68.0` the storefront-control audit fixes
(website-brand flag, product `storefrontStatus`, home-page version check, sign-up removal, sales never
making items free; see the API `docs/platform/recent-work.md`); `0.67.0` the product lifecycle report; `0.66.0` order confirmation and the
receipt design; `0.65.0` the one-time setup and own accounts (ADR-045); `0.61.0` added the business low-stock threshold;
recent prior additions supply customer reminders, reports, cashier discounts and hero controls.
Product reactivation reuses `setProductStatus` and requires the December 2 API migration.

## First-business setup (ADR-045)

An installation has one business, created once, here or in Admin Mobile. `src/renderer/setup` decides from
the public `getInstallationSetup()` phase what the till shows:

- **new**: Create your business. The one-time setup code, business details, then the owner's name,
  username, PIN and Admin app password. The owner is signed in to this till and shown the recovery code once.
- **in progress**: the normal sign-in says the business exists. Once the owner signs in, the five stages
  (Business, Shop, Tills, Team, Review) continue in a vertical list that shows each saved value. A save
  refused because the other app saved first reloads the latest version. Staff who can't run setup are told
  the owner must finish it.
- **completed** (remembered on the till, so it opens straight away): normal selling. Choose the till next.

A till that cannot reach the server never offers setup and asks again every 15 seconds. The region is fixed
at Egypt · EGP · Cairo time. New accounts get the smallest server role that can sell, with `staff.manage`
only for managers (`src/renderer/staff/posRole.ts`).

## Register and workforce workflow

The cashier browses category cards before product cards. The connected register reads on-hand stock
through the POS availability API, which checks selling access for that register; the offline register
uses its projected local inventory. Product cards show total variant stock, variant choices show their
own stock, and known zero-stock choices are disabled. Search accepts exact barcodes as well as SKUs.

Held carts are kept per register in renderer local storage. A cashier can hold the current cart, serve
another customer, then resume it; prices and stock are checked again before the resumed sale. The
inventory desk shows up to 20 loaded rows per page and prints Code 128 barcode labels. The API assigns
new variant barcodes from a tenant-wide sequence starting at 1000. Stock levels follow the business's
low-stock level (`lowStockThreshold`, SDK `0.61.0`, returned with every inventory page; default 5): rows
with 0 on hand are greyed out with an "Out" chip, rows with 1…threshold are tinted amber with a "Low" chip
(`src/renderer/inventory/stock-level.ts`), and the card header counts both. Operators who can open
Settings change the level from that header ("Change") or Settings → Business; the server requires
`settings.manage`, and the insights report's "running low" uses the same number.

The Staff page distinguishes employees without a system login from POS login accounts. **Staff never
have emails.** Add staff (`src/renderer/staff/AddStaffModal.tsx`) creates exactly one of two kinds —
**Staff (no sign-in)** for clock-in/out and payroll only, or a **POS sign-in account** (username + PIN,
role/scope auto-mapped like Settings → Users) — and both require a **monthly salary**, saved in the same
pass (`setCompensation`, normal hours 0 = store default) so every new member appears in payroll.
Creating an account from Settings → Users also asks for the salary. The old "existing account by email"
option was removed. Team profiles
include editable tenant-scoped name, position, and phone. Managers can deactivate staff without a login
from the team roster; POS login accounts are managed in the separate Accounts tab. Team clocking
uses staff attendance management permissions when connected. After a connected roster has been cached,
authorized managers can clock the team while offline using signed, queued events. On sync, the API applies valid events
to canonical attendance, which feeds payroll. A sequence conflict is blocked for review. The payroll
cycle panel shows the last completed period, amount due, and paid status.

## Supplier payables desk

The Suppliers back-office desk records one atomic multi-line clothing-variant purchase into an
authorized inventory location. Each line carries an immutable supplier unit cost in tenant-currency
minor units; that cost is AP/history data only and is not inventory valuation or COGS. The API owns
stock receipt atomicity, purchase totals, due computation, overpayment/no-dues guards, reminder lead
windows, authorization, and exact replay. Standalone payments appear against purchase history
oldest-first without being stored as invoice allocations. The renderer uses only SDK `0.19.0` and
does not add preload, Node, Electron, SQLite, or server-secret access.

There is no API workspace link or API source import. The renderer supplies only the current POS-native
session-token callback to the SDK (the token itself is held by the main process). The SDK owns `Authorization`, `X-Client-*`, `X-Tenant-Id`, and
`Idempotency-Key` transport behavior.

## Authentication and selling bootstrap

Phase 2P adds **connected promotions** to the cashier (see [Connected promotions](#connected-promotions)
and [Phase 2P details](docs/phase-2p-promotions.md)). Phase 2M adds **Returns and refunds** to the
connected cashier. Browse the current branch's
connected POS orders, filter loaded pages by order number, inspect server eligibility, select received
quantities/reasons/dispositions, and confirm. The API creates the return and a pending refund; its
exact amount is then displayed. Authorized cash settlement requires explicit hand-back attestation
and a settlement reference. Electronic refunds remain pending. The offline cashier disables returns;
no return is queued or applied to local inventory. See [Phase 2M details](docs/phase-2m-returns.md).

**ADR-043 — POS-native accounts, no Clerk in the POS.** The till boots straight to a roster-first PIN
login (`src/renderer/auth/LocalLogin.tsx`). The username + PIN (ASCII digits, at least 4, no maximum) is
verified by the Commerce API (`POST /api/v1/pos/auth/login`), which returns a short-lived `iss="pos"`
token held OS-encrypted in the Electron main process. Offline sign-in is attempted only when the server is
genuinely unreachable, through the device-bound offline verifier and within the bounded offline authority
(12 h normal, 24 h hard cap). A definitive rejection never falls back offline. Admin step-up verifies an
admin on the server without replacing the signed-in operator, and fails closed offline. The owner account is
created in setup, here or in Admin Mobile; managers add people in the Staff desk. A manager signing in
refreshes the names shown on this till's sign-in screen. The local `pos_users` table is a display-only roster cache (no PIN, no hash). No Clerk
package, key, provider or session exists in this app; no API/server secret belongs in this repository.

After authentication the application:

1. calls `getMyTenants()` and auto-selects one usable tenant or shows a selector;
2. creates an SDK tenant client with `withTenant(tenantId)`;
3. calls `getPosContext()` and uses only returned, sellable registers;
4. auto-selects one register or requires a choice when multiple are authorized; and
5. derives branch display, inventory-location display, currency, and catalog pricing from that
   server-returned context.

Zero tenants and zero registers are explicit blocked states. `401`, `403`, validation, stock,
conflict, network, contract, and server errors are surfaced without mock fallback.

## Offline selling and synchronization

While connected, the POS automatically enrolls or reuses the device and installs one
atomic server generation containing the register binding, bounded grant, catalog/prices, and advisory
inventory. Connected selling remains available when bootstrap is unavailable. Main
derives readiness and the renderer presents Connected, Offline ready/unavailable, Pending sync,
Synchronizing, and attention states with non-authoritative “projected available” stock wording.

### First-run offline commissioning

Offline selling is a server-issued capability: a register cannot sell offline until it has been
**armed at least once over a connection**. A brand-new install reports offline as unavailable
(`DEVICE_NOT_ENROLLED`, then `GRANT_MISSING` after enrollment). This is the one hard first-run
dependency on connectivity — if the connection is down the first time a till opens and it was never
armed, there is no cached grant, roster, catalog, or key to fall back to.

The connected shell commissions automatically: it installs the grant/catalog/advisory inventory
and delivers the staff roster that lets a cashier unlock the till offline with a PIN. It displays
connection and readiness status without a manual enable button.

Commissioning runbook (per register, before go-live):

1. On a reliable connection, sign in as an authorized operator and select the register.
2. Confirm the strip changes to **Offline ready** with a staff
   roster installed (the offline PIN sign-in option then appears on the sign-in card).
3. Verify the runway note shows a healthy remaining window ("offline valid ~Nh"). Once armed, every
   later window of connectivity opportunistically tops the grant back up, so the runway does not
   silently lapse mid-outage.
4. Repeat for each register that must sell offline. The arming is device- and register-bound; it is
   not shared between installs.

Automatic refresh reuses the enrolled device and installs the newest server generation.

### Returns and promotions offline

Offline returns and the earlier reserved voucher-quota model are disabled by ADR-042 section 13.
Automatic connected promotions and cashier discounts are unavailable during offline selling.
Cached-policy emergency vouchers are a separate server opt-in (`POS_OFFLINE_CACHED_VOUCHERS=enabled`,
default off), not a reserved stock/voucher grant. Follow the current API policy/bootstrap response;
the presence of historical local modules does not enable an operation.

An offline cash checkout calls the main-process acceptance service. One durable transaction validates
the installed authority and policy, allocates the local receipt, stores the immutable sale/tender and
lines, and persists the signed SDK request. The customer sale is complete at that commit; its receipt
is shown immediately and is not conditional on network delivery.

Cashier acknowledgement is durable and separate from synchronization. Each accepted sale carries a
write-once `acknowledged_at`; it is set only when the cashier finishes the receipt, never because the
sale synced. If the app is interrupted after the local commit but before acknowledgement, startup
recovery surfaces the exact committed sale (by receipt, not an aggregate "N waiting" count) and blocks
new selling until the operator acknowledges it — so the same cash sale cannot be rung twice. If
several unacknowledged sales somehow exist, they are recovered deterministically, oldest first, and
none is discarded.

The main-process worker claims one leased outbox command at a time and posts through the packed SDK to
`POST /api/v1/pos/offline-sales`. It validates and sends the exact stored request JSON with the stored
tenant, credential, `syncCommandId`, and matching `Idempotency-Key`; it never rebuilds or re-signs a
sale. Network, timeout, `408`, `425`, `429`, and `5xx` failures use bounded exponential retry. Other
HTTP, contract, and unknown failures remain blocked for attention. Expired leases are recovered both
at startup and on worker passes, including a restart before the lease deadline.

A successful response is atomically mapped to the local sale and outbox as `synced` or
`needs_reconciliation`, including the server provenance IDs. A synced upload remains deducted from
projected stock until a later server bootstrap has an `issuedAt` at or after its `receivedAt`; only
then is its projection release marker written. Reconciliation outcomes stay deducted and visible for
management attention.

## Catalog, cart, and cash checkout

The catalog uses typed `listProducts({ status: "active" })` and `getProduct(productId)` calls. It
shows active variants with SKU, variant label, and the current price in the register's selling
currency. The cart is memory-only; duplicate variants combine, quantities are positive whole
pieces, and lines can be changed or removed.

At checkout, `createPosSale()` receives only:

- the server-returned `registerId`;
- cart `variantId` and whole-piece `quantity` lines;
- the authoritative **net** quote total as `expectedTotalMinor`;
- cashier-entered whole integer `cashReceivedMinor`;
- the optional entered `promotionCode` intent (omitted when none is applied); and
- one secure UUID idempotency key.

The client never submits a unit price, branch, inventory location, currency, discount amount, separate
payment amount, or tax data. The on-screen change before submission is a preview; final change is
always the server response.

## Connected promotions

Connected selling quotes the server for authoritative pricing: **cart → POS quote → optional code →
gross / discount / net → tender → final server sale revalidation → receipt**. The renderer never
calculates a discount.

The cashier sees a minimal promotion panel: a promotion-code input with **Apply**/**Remove**, a
loading state, the applied and automatic promotion summaries, and a concise error state. Typing a
code never quotes; only **Apply** does. The typed draft and the server-applied code are separate
state. Automatic promotions appear with no cashier action, and the app requotes on relevant connected
cart changes (add, remove, quantity, clear) and register changes. Each quote carries a basket
signature and sequence, so a slow response for an older basket can never overwrite a newer one.

The server applies the **greatest eligible saving** — an entered code does not automatically beat a
better automatic promotion; the app displays exactly what the server selected. Tender always uses the
current authoritative net amount, and checkout is blocked while a fresh quote is loading or
unavailable. The final `createPosSale()` re-evaluates: if the promotion expires, a code exhausts,
eligibility or the winner changes, or the total changes, the sale stops, refreshes pricing, and
requires cashier reconfirmation. A changed amount is never silently finalized. Existing POS
idempotency and `409 PRICE_CHANGED` handling are preserved.

When the quote cannot be reached the panel states **“Promotions require a connection.”** The cashier
may reconnect or explicitly continue at normal authorized offline prices. Offline selling remains
promotion-free: switching to offline invalidates any connected promotion pricing so a connected
discounted total is never carried into an offline sale. Offline grants, SQLite state, the signed
offline request format, outbox schemas, replay, and bootstrap authority are unchanged.

## Idempotency and connected-sale crash recovery

A connected sale is a durable command, not renderer memory. Before any network call, the main
process persists the normalized command, its idempotency key, the register/tenant scope, and a
prepared timestamp to SQLite (`connected_sale_workflow`), mirroring the connected-return journal.
The lifecycle is `prepared → accepted → acknowledged`, with `rejected` as the terminal state for a
definite server refusal that did not commit. At most one connected sale may be unresolved at a time,
so a new sale cannot begin until the previous one is acknowledged.

Duplicate submit taps are blocked. If the response is lost in an ambiguous failure (network, 5xx,
timeout, or idempotency conflict) the command stays unresolved and the explicit **Retry same sale**
action replays it — with the **same** idempotency key. Crucially, this survives process death: if
the app is killed after the server commits but before the receipt is seen, startup recovery replays
the retained command with its original key, so server idempotency returns the same Order rather than
creating a second one. The renderer never mints a key, so a restart can never produce a duplicate.

Server acceptance and cashier acknowledgement are distinct. The accepted receipt stays durable until
the cashier explicitly finishes it (**New sale**), which records the acknowledgement and clears the
workflow. Only then does ordinary selling resume.

`409 PRICE_CHANGED` is never retried automatically. Because the server did not commit, the workflow
closes; the application shows the authoritative total from the SDK error when present, reloads
current prices, requires cashier confirmation, and starts a new command with a new key.
`IDEMPOTENCY_CONFLICT` and 5xx are treated as uncertain (retained for same-key replay), never
blindly retried as fresh sales.

## Receipt and fiscal boundary

The receipt uses the accepted server or durable offline sale snapshot for order number, product/
variant/SKU lines, quantities, amounts, tender and change. Discounts must agree with that accepted
data; never reconstruct accepted totals from a current catalog or live promotion configuration.
The renderer offers the system print dialog (`window.print`), and Inventory can print barcode
labels. This is not specialized printer-device or fiscal-printer integration.

Manual tender labels and receipt printing do not implement payment-provider capture, VAT/tax
calculation or fiscal compliance. Those remain separate production requirements.

## Configuration and renderer origins

Copy `.env.example` to `.env` and set the API origin:

```powershell
Copy-Item .env.example .env
pnpm.cmd dev
```

| Variable           | Purpose                         |
| ------------------ | ------------------------------- |
| `COMMERCE_API_URL` | Reachable Commerce API base URL |

No Clerk variable is read (ADR-043); a stale `VITE_CLERK_PUBLISHABLE_KEY` in a local `.env` is ignored.

### One canonical packaged API origin

The renderer and the Electron main process must never resolve different Commerce API origins. A
release build resolves the origin exactly once and both processes consume that single artifact:

1. `pnpm gen:runtime-config` reads `COMMERCE_API_URL` (from the environment or `.env`), validates it
   as an absolute http(s) URL, and writes `dist-electron/runtime-config.json`.
2. `pnpm build:renderer` bakes the value from that same artifact into the renderer bundle.
3. `electron-builder` packages `dist-electron/**`, so the artifact ships with the app. At runtime the
   main process reads it (`resolveMainApiOrigin`) instead of `process.env`.

`pnpm build` runs these in order. In development (`pnpm dev`, identified by `VITE_DEV_SERVER_URL`) the
main process may fall back to `COMMERCE_API_URL` or `http://localhost:3000`. In a packaged build the
origin is **required and validated**: a missing or invalid configuration fails the build (and a
missing packaged artifact fails main startup) rather than silently pointing main at localhost. The
operator does not need to launch Electron from a shell with a matching environment variable, and the
two processes cannot drift.

Electron web security remains enabled with context isolation, renderer sandboxing, and Node
integration disabled. The preload exposes immutable runtime metadata and only fixed, typed offline
capabilities; it exposes no generic invoke, SQL, filesystem, SDK, or key access.

The observed renderer origins are exact and non-opaque:

- development: `http://127.0.0.1:5173`
- packaged/production-style: `http://127.0.0.1:4173`

The packaged bundle is served by an app-owned, GET/HEAD-only static loopback listener bound to
`127.0.0.1:4173`. It does not proxy API calls or hold credentials. Configure the API exactly:

```text
COMMERCE_CORS_ALLOWED_ORIGINS=http://127.0.0.1:5173,http://127.0.0.1:4173
```

Merge these values with any other deliberately authorized application origins. Never use `*`,
disable `webSecurity`, use `no-cors`, or allow the opaque `null` origin.

`pnpm origin:check` is the Commerce API-origin consistency gate: it generates the runtime-config with
a distinguishing non-default origin, builds the renderer, and asserts the origin baked into the
renderer bundle equals the origin the main process resolves from the packaged artifact — plus that
invalid origins are rejected and a missing production origin fails closed.

## Local connected runtime

The API repository remains separate. From its merged main checkout:

1. start the local database in the API repository (`pnpm db:start`), which also applies migrations;
2. provision the deterministic commerce fixture through `dev:provision-commerce-fixture`;
3. set `POS_AUTH_SIGNING_KEY` on the API, create the first POS admin from Admin Mobile (or the API's
   authorized `createPosLogin`), configure the exact two origins above and start Next.js; and
4. run this Electron app and sign in on the roster with that POS username + PIN.

Never place a PIN, signing key, database password, or bearer token in this repository or
acceptance notes.

The latest real connected-runtime result is recorded in
[`docs/runtime-acceptance.md`](docs/runtime-acceptance.md).

If synchronization does not advance, first confirm the Commerce API is reachable. **Sync now** asks
main to run due work immediately; transient failures retain the sale and retry automatically. A
blocked or reconciliation count means the sale remains accepted and requires management review—do
not delete the local database or create a replacement sale. Refresh offline data after reconnect to
install newer authority and reconcile projection release.

## Quality and build

Requirements: Node.js 24+, pnpm 10.33.1, Git, and supported Electron packaging prerequisites.

```powershell
pnpm.cmd install --frozen-lockfile
pnpm.cmd format:check
pnpm.cmd lint
pnpm.cmd typecheck
pnpm.cmd test
pnpm.cmd acceptance:origin
pnpm.cmd acceptance:persistence
pnpm.cmd acceptance:sqlite-packaged
pnpm.cmd acceptance:sale-recovery
pnpm.cmd acceptance:offline-ack
$env:COMMERCE_API_URL = "https://api.example.com"; pnpm.cmd build
```

`build` resolves the canonical API origin, compiles main/preload, bundles the renderer, and creates
an unpacked Electron application. No installer publication or automatic update is part of this phase.

### Release gates (CI)

The GitHub workflow runs two required jobs. `verify` (Linux) runs format, lint, typecheck, unit
tests, and a packaged smoke `build`. `windows-acceptance` (Windows, because the packaged gates use
`electron.exe`, `%APPDATA%`, and the packaged `node:sqlite` runtime) runs the release-blocking
acceptances automatically:

| Gate                         | Proves                                                                 |
| ---------------------------- | ---------------------------------------------------------------------- |
| `acceptance:origin`          | renderer and main resolve one canonical API origin; fail-closed        |
| `acceptance:persistence`     | durable local persistence across an Electron restart                   |
| `acceptance:sqlite-packaged` | the packaged SQLite runtime (WAL, FULL sync, FK) is healthy            |
| `acceptance:sale-recovery`   | a connected sale replays the SAME key after a crash — one Order (P1-2) |
| `acceptance:offline-ack`     | an offline sale is recovered and must be acknowledged (P1-3)           |

`acceptance:returns` drives the disposable API stack, so it runs in a separate job only when a
sibling `clothing-commerce-api` checkout is provided via the `COMMERCE_API_CHECKOUT` repository
variable; run it in the release environment where the API is available.

## Customer balances (installments, SDK 0.57)

- **Customers** desk: a banner shows how many customers owe and how many are past their promised
  date, with a "Show only who owes" filter. Customer detail records a payment with its method
  (cash / card / Instapay / wallet; shown in Payment history, "Not recorded" for older ones), keeps
  "promised to pay by" dates (`customers/CustomerReminders.tsx`) and opens a WhatsApp reminder.
- **Checkout**: an installment sale can take an optional "Pay the rest by" date; once the sale is
  accepted the till saves it as a reminder on that customer (online only; the offline till hides it).
- **Reports → Overview**: balance payments in the period are split by method so till cash can be
  reconciled.
