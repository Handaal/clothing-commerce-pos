import type {
  CommerceClient,
  ManualDiscountInput,
  PosApprovalResponse,
  TenantCommerceClient,
} from "@shifted/clothing-commerce-sdk";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type {
  CachedCatalogItem,
  OfflineBridge,
  OfflineReadiness,
  OfflineStaffIdentity,
  OfflineSyncStatus,
  ProjectedInventoryItem,
} from "../shared/offline";

import {
  addVariant,
  cartTotal,
  refreshCartPrices,
  removeLine,
  updateQuantity,
  type CartLine,
} from "./cart/cart";
import { ClearCartButton } from "./cart/ClearCartButton";
import { HeldCartsPanel } from "./cart/HeldCartsPanel";
import { HoldCartDialog } from "./cart/HoldCartDialog";
import { holdCart, listHeldCarts, removeHeldCart, type HeldCart } from "./cart/held";
import { loadSellableCatalog, type SellableProduct, type SellableVariant } from "./catalog/catalog";
import { CATALOG_CHANGED_EVENT } from "./catalog/catalog-events";
import { BUSINESS_SETTINGS_CHANGED_EVENT } from "./settings/settings-events";
import { SaleExecutor, type SaleExecutionState, type SalesGateway } from "./checkout/sale-executor";
import { createConfiguredCommerceClient, type CommerceClientFactory } from "./commerce/client";
import { classifyCommerceError, type CommerceErrorView } from "./commerce/errors";
import { currencySymbol, formatMoney, parseMajorToMinor } from "./money";
import { CatalogBrowser } from "./pos/CatalogBrowser";
import { VariantDialog } from "./pos/VariantDialog";
import { PayModal, type PayDraft, type SaleCustomer, type SaleTender } from "./checkout/PayModal";
import { QuoteController, type QuoteState } from "./promotions/quote";
import { OfflineCashier, syncLabel, waitingSyncCount } from "./offline/cashier";
import { OfflineRunwayNote } from "./offline/OfflineRunwayNote";
import { needsCommissioning } from "./offline/commissioning";
import { shouldAutoRefreshOffline } from "./offline/runway";
import { setBusinessDayFrom } from "./business-day";
import { CashDrawerGate } from "./cash-drawer/CashDrawerGate";
import { AttendanceClock } from "./pos/AttendanceClock";
import { TeamClock } from "./pos/TeamClock";
import { resolveRegisters, type PosRegister } from "./pos/context";
import { StaffWorkspace } from "./staff/StaffWorkspace";
import {
  cachedReceiptIdentity,
  cacheReceiptIdentity,
  receiptIdentity,
  type BranchIdentity,
  type BusinessIdentity,
} from "./pos/receipt-identity";
import { SaleReceipt } from "./receipt/SaleReceipt";
import { bootstrapTenants, type Tenant } from "./session/tenant";
import { OrdersDesk } from "./orders/OrdersDesk";
import { PastSales } from "./orders/PastSales";
import { ActivityWorkspace } from "./activity/ActivityWorkspace";
import {
  installActivityClickCapture,
  logActivity,
  setActivityActor,
  setActivitySection,
  setActivityTenant,
} from "./activity/log";
import { InventoryDesk } from "./inventory/InventoryDesk";
import { CustomersDesk } from "./customers/CustomersDesk";
import { VouchersDesk } from "./vouchers/VouchersDesk";
import { SuppliersDesk } from "./suppliers/SuppliersDesk";
import { ReportsDesk } from "./reports/ReportsDesk";
import { SettingsDesk } from "./settings/SettingsDesk";
import { WebsiteDesk } from "./website/WebsiteDesk";
import { ONLINE_ORDERS_CHANGED_EVENT } from "./website/online-orders-events";
import { useOnlineOrdersToFulfil } from "./website/useOnlineOrdersToFulfil";
import { useAutoBackupCopy } from "./settings/useAutoBackupCopy";
import { OfflineDeskBanner } from "./offline/OfflineDeskBanner";
import { DESK_OFFLINE_PROFILES } from "./offline/desk-capabilities";
import { ReviewDesk } from "./review/ReviewDesk";

import { ReturnDesk } from "./returns/ReturnDesk";
import type { CashDrawerBridge } from "../shared/cash-drawer";
import type { ReturnsBridge } from "../shared/returns";
import { OfflineStaffPinSignIn } from "./auth/OfflineStaffPinSignIn";
import type { PinRecoveryClient } from "./auth/ForgotPin";
import { LocalLogin } from "./auth/LocalLogin";
import { capabilitiesForOperator } from "./auth/posCapabilities";
import { refreshRosterCache } from "./auth/rosterCache";
import type { PosAuthBridge, PosUser } from "../shared/pos-auth";
import type {
  PosSessionBridge,
  PosSessionLoginResult,
  PosSessionOperator,
  PosSessionSnapshot,
} from "../shared/pos-session";
import { NewBusiness } from "./setup/NewBusiness";
import { ShopSetupScreen } from "./setup/ShopSetupScreen";
import { useInstallationPhase } from "./setup/useInstallationPhase";
import { LicenceBanner, LicenceGateScreen } from "./licence/LicenceGate";
import { createLocalLicenceClient } from "./licence/local-licence";
import { UpdateNotice, useUpdateState } from "./updates/UpdateNotice";
import { useLicence } from "./licence/useLicence";
import { AppShell } from "./shell/AppShell";
import { useI18n } from "./shell/i18n";
import { Icons } from "./shell/icons";
import { ApprovalDialog, discountNeedsApproval } from "./pos/ApprovalDialog";
import { KeyShortcut } from "./shell/KeyShortcut";
import { PlaceholderSection } from "./shell/PlaceholderSection";
import { Select } from "./shell/Select";
import { accessibleSections, SECTIONS, type Capabilities, type SectionId } from "./shell/sections";

/** How often the register quietly re-reads on-hand stock (online orders sell from the same shelf). */
const STOCK_REFRESH_MS = 20_000;
// While the server is not answering, ask more often so the till notices when it is back.
const STOCK_RETRY_MS = 5_000;
// Products are heavier to read than stock (one detail read per product), so the grid refreshes on a
// slower cadence; a product created/edited on this POS reloads it at once via CATALOG_CHANGED_EVENT.
const CATALOG_REFRESH_MS = 180_000;
// Focus-triggered reloads are throttled so tabbing between windows doesn't re-read the catalog each time.
const CATALOG_FOCUS_MIN_GAP_MS = 60_000;

const POS_ONLY_SECTIONS = SECTIONS.filter((item) => item.id === "pos");

export interface PosAuth {
  isLoaded: boolean;
  isSignedIn: boolean;
  userId: string | null;
  sessionId: string | null;
  displayName?: string;
  getToken: () => Promise<string | null>;
  signOut: () => Promise<unknown>;
}

interface PosApplicationProps {
  auth: PosAuth;
  signedOutContent?: ReactNode;
  clientFactory?: CommerceClientFactory;
  offlineBridge?: OfflineBridge;
  returnsBridge?: ReturnsBridge;
  cashDrawerBridge?: CashDrawerBridge;
  salesGateway?: SalesGateway;
  posAuthBridge?: PosAuthBridge;
  // POS-native (pos_pin) floor session. When present, the first screen is the username + PIN floor login
  // (verified by the server via `onSignIn`), and the connected `operator` is the server-resolved
  // `sessionOperator`. Absent in the non-Electron test host, which keeps the injected-`auth` behaviour.
  posSessionBridge?: PosSessionBridge;
  sessionOperator?: PosUser | null;
  onSignIn?: (username: string, pin: string) => Promise<PosSessionLoginResult>;
  /** The business exists but its one-time setup isn't finished: the sign-in screen says who should continue. */
  setupUnfinished?: boolean;
  /** ADR-049: public API calls for "Forgot your PIN?" on the sign-in screen. */
  pinRecovery?: PinRecoveryClient;
}

type LoadPhase = "idle" | "loading" | "ready" | "choosing" | "empty" | "error";

// Map the server-resolved pos_pin operator onto the renderer's operator shape, which drives the sidebar
// capabilities and audit attribution. Admins see every section (permissions null); a cashier is limited
// to the sections the server granted.
function sessionOperatorToPosUser(operator: PosSessionOperator): PosUser {
  return {
    id: operator.membershipId,
    username: operator.username,
    name: operator.displayName,
    role: operator.role,
    permissions: operator.role === "admin" ? null : operator.permissions,
    active: true,
  };
}

export function App() {
  return <PosRoot />;
}

// Root auth broker (ADR-043, ADR-045). The till signs in with username + PIN against the platform's own accounts;
// the main process owns the access token and feeds it to the SDK client through `getToken`. A server nobody has set
// up yet opens the one-time setup here instead, and an unfinished setup continues after its owner signs in.
function PosRoot() {
  const { t } = useI18n();
  const sessionBridge = typeof window === "undefined" ? undefined : window.posSession;
  const [snapshot, setSnapshot] = useState<PosSessionSnapshot | null>(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);

  useEffect(() => {
    if (!sessionBridge) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- no bridge → immediately resolved
      setSessionLoaded(true);
      return;
    }
    let active = true;
    void sessionBridge
      .getSession()
      .then((value) => {
        if (active) setSnapshot(value);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setSessionLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [sessionBridge]);

  const refreshSession = useCallback(async () => {
    if (!sessionBridge) return;
    setSnapshot(await sessionBridge.getSession().catch(() => null));
  }, [sessionBridge]);

  // The shift token expires without a refresh token (by design). Re-read the session periodically so an
  // expired token (the store purges it and returns null) returns the till to the floor login rather than
  // silently 401-ing every connected request.
  useEffect(() => {
    if (!sessionBridge || !snapshot) return;
    const timer = window.setInterval(() => void refreshSession(), 30_000);
    return () => window.clearInterval(timer);
  }, [sessionBridge, snapshot, refreshSession]);

  const signIn = useCallback(
    async (username: string, pin: string): Promise<PosSessionLoginResult> => {
      if (!sessionBridge) return { ok: false, reason: "ERROR" };
      const result = await sessionBridge.login(username, pin);
      if (result.ok) setSnapshot(result.session);
      return result;
    },
    [sessionBridge],
  );

  // Its own client: setup runs before, and outside, the connected desks.
  const [setupClient] = useState<CommerceClient | null>(() => {
    if (!sessionBridge) return null;
    try {
      return createConfiguredCommerceClient({ getToken: () => sessionBridge.getToken() });
    } catch {
      return null; // No API address: the normal sign-in explains it.
    }
  });
  const { phase, recheck } = useInstallationPhase(setupClient);
  // ADR-048: this computer's own licence, checked on this computer (also offline).
  const [licenceClient] = useState(() => createLocalLicenceClient());
  const licence = useLicence(licenceClient);
  const update = useUpdateState();
  // True from "create my business" until its owner has written down the recovery code.
  const [creating, setCreating] = useState(false);
  const setupTenantId = snapshot?.operator.tenantId ?? null;
  const setupTenant = useMemo(
    () => (setupClient && setupTenantId ? setupClient.withTenant(setupTenantId) : null),
    [setupClient, setupTenantId],
  );
  const signOut = useCallback(async () => {
    if (sessionBridge) await sessionBridge.logout();
    setSnapshot(null);
  }, [sessionBridge]);

  // A manager signing in (or finishing setup) refreshes the names on this till's sign-in screen. Cashiers may
  // not list accounts, and a failure only leaves the previous names.
  const isManager = snapshot?.operator.role === "admin";
  useEffect(() => {
    if (!setupTenant || !isManager || phase !== "completed") return;
    void refreshRosterCache(setupTenant, window.posAuth).catch(() => undefined);
  }, [setupTenant, isManager, phase]);

  const operator = snapshot ? sessionOperatorToPosUser(snapshot.operator) : null;
  if (setupClient && sessionLoaded) {
    if (phase === "checking")
      return <CenteredState title={t("setup.checkingTitle")} body={t("pos.state.restoringBody")} />;
    // No valid key for this computer (a new till, or a new computer): the activation screen, nothing else.
    if (licenceClient && licence.status && !licence.status.activated && !creating)
      return (
        <LicenceGateScreen
          client={licenceClient}
          status={licence.status}
          onActivated={(next) => {
            licence.setStatus(next);
            recheck();
          }}
        />
      );
    if (phase === "new" || creating)
      return (
        <NewBusiness
          client={setupClient}
          licence={licenceClient}
          onSignIn={(username, pin) => {
            setCreating(true);
            return signIn(username, pin);
          }}
          onReady={() => {
            setCreating(false);
            recheck();
            licence.recheck();
          }}
          onExists={recheck}
        />
      );
    if (phase === "in_progress" && setupTenant)
      return (
        <ShopSetupScreen
          key={setupTenantId}
          client={setupTenant}
          onFinished={recheck}
          onSignOut={() => void signOut()}
        />
      );
  }
  return (
    <>
      <UpdateNotice state={update} canUpdate={isManager} />
      {licenceClient ? (
        <LicenceBanner
          client={licenceClient}
          status={licence.status}
          onActivated={(next) => licence.setStatus(next)}
        />
      ) : null}
      <PosApplication
        auth={{
          isLoaded: sessionLoaded,
          isSignedIn: snapshot !== null,
          userId: snapshot?.operator.membershipId ?? null,
          sessionId: snapshot?.expiresAt ?? null,
          displayName: snapshot?.operator.displayName,
          getToken: async () => (sessionBridge ? await sessionBridge.getToken() : null),
          signOut,
        }}
        posSessionBridge={sessionBridge}
        sessionOperator={operator}
        onSignIn={signIn}
        setupUnfinished={phase === "in_progress"}
        pinRecovery={setupClient ?? undefined}
      />
    </>
  );
}

export function PosApplication({
  auth,
  signedOutContent,
  clientFactory = createConfiguredCommerceClient,
  offlineBridge = typeof window === "undefined" ? undefined : window.offline,
  returnsBridge = typeof window === "undefined" ? undefined : window.returns,
  cashDrawerBridge = typeof window === "undefined" ? undefined : window.cashDrawer,
  salesGateway,
  posAuthBridge = typeof window === "undefined" ? undefined : window.posAuth,
  posSessionBridge,
  sessionOperator = null,
  onSignIn,
  setupUnfinished = false,
  pinRecovery,
}: PosApplicationProps) {
  const { t, locale } = useI18n();
  const tokenRef = useRef(auth.getToken);
  useEffect(() => {
    tokenRef.current = auth.getToken;
  });
  // Live session for the durable connected-sale bridge. The ref is synced once tenant selection
  // resolves (below); the gateway reads it at call time so the executor stays stable.
  const tenantIdRef = useRef<string | null>(null);
  const defaultGateway = useMemo<SalesGateway>(() => {
    const bridge = typeof window === "undefined" ? undefined : window.sales;
    const session = async () => {
      const token = await tokenRef.current();
      const tenant = tenantIdRef.current;
      if (!bridge || !token || !tenant) return null;
      return { bridge, session: { tenantId: tenant, accessToken: token } };
    };
    return {
      hasPending: async () =>
        (typeof window === "undefined" ? false : window.sales?.hasPending()) ?? false,
      submit: async (intent) => {
        const context = await session();
        if (!context) throw new Error("A signed-in tenant session is required to sell.");
        return context.bridge.submit(context.session, intent);
      },
      recover: async () => {
        const context = await session();
        if (!context) return null;
        return context.bridge.recover(context.session);
      },
      acknowledge: async (workflowId) => {
        const context = await session();
        if (!context) return;
        await context.bridge.acknowledge(context.session, workflowId);
      },
    };
  }, []);
  const gateway = salesGateway ?? defaultGateway;
  const [client, setClient] = useState<CommerceClient | null>(null);
  useEffect(() => {
    // The SDK client is an external session boundary and is intentionally composed after render.
    setClient(clientFactory({ getToken: () => tokenRef.current() }));
  }, [clientFactory]);
  // The gateway is stable (a prop, or a []-memoized closure) and only reads the session refs when its
  // async methods are invoked — never during render — so constructing the executor here is safe.
  // eslint-disable-next-line react-hooks/refs -- gateway does not read refs during render
  const [executor] = useState(() => new SaleExecutor(gateway));
  const [saleState, setSaleState] = useState<SaleExecutionState>(executor.snapshot());
  // The "pay the rest by" date from the last installment checkout, saved once the sale succeeds.
  const pendingReminderRef = useRef<{ phone: string; dueDate: string } | null>(null);
  // Latest client/translations for the success effect (kept in a ref so the effect only reacts to
  // the sale state). Failures never undo the sale; the cashier is told to add the date by hand.
  const saveReminderRef = useRef<
    (promised: { phone: string; dueDate: string }, workflowId: string) => void
  >(() => undefined);

  const [tenantPhase, setTenantPhase] = useState<LoadPhase>("idle");
  const [tenants, setTenants] = useState<readonly Tenant[]>([]);
  const [tenantId, setTenantId] = useState<string | null>(null);
  const [tenantError, setTenantError] = useState<CommerceErrorView | null>(null);
  const [bootstrapNonce, setBootstrapNonce] = useState(0);

  const [contextPhase, setContextPhase] = useState<LoadPhase>("idle");
  const [business, setBusiness] = useState<BusinessIdentity | null>(null);
  const [branchIdentities, setBranchIdentities] = useState<Record<string, BranchIdentity>>({});
  // The customer of the sale just submitted, for its receipt (the sale response does not name them).
  const [saleCustomerName, setSaleCustomerName] = useState<string | null>(null);
  // The customer details typed on the payment screen, kept while the sale is open (owner request
  // 2026-12-17: closing the screen to add an item must not lose them). Cleared with the sale.
  const [payDraft, setPayDraft] = useState<PayDraft | undefined>(undefined);
  const [registers, setRegisters] = useState<readonly PosRegister[]>([]);
  const [registerId, setRegisterId] = useState<string | null>(null);
  const [contextError, setContextError] = useState<CommerceErrorView | null>(null);
  const [contextNonce, setContextNonce] = useState(0);

  const [catalogPhase, setCatalogPhase] = useState<LoadPhase>("idle");
  const [products, setProducts] = useState<readonly SellableProduct[]>([]);
  const [connectedStock, setConnectedStock] = useState<ReadonlyMap<string, number>>(new Map());
  const [stockLoaded, setStockLoaded] = useState(false);
  const [catalogError, setCatalogError] = useState<CommerceErrorView | null>(null);
  const [catalogNonce, setCatalogNonce] = useState(0);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);

  const [cart, setCart] = useState<readonly CartLine[]>([]);
  const [heldCarts, setHeldCarts] = useState<readonly HeldCart[]>([]);
  const [heldCartsOpen, setHeldCartsOpen] = useState(false);
  const [holdOpen, setHoldOpen] = useState(false);
  const [pastSalesOpen, setPastSalesOpen] = useState(false);
  // The voucher and discount boxes stay folded away until needed, so more of the cart is in view.
  const [discountOpen, setDiscountOpen] = useState(false);
  // False from the moment the server stops answering until it answers again, whatever the network card says.
  const [serverReachable, setServerReachable] = useState(true);
  const [lastAdded, setLastAdded] = useState<{ variantId: string; at: number } | null>(null);
  const [payOpen, setPayOpen] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [quoteController] = useState(() => new QuoteController());
  const [quoteState, setQuoteState] = useState<QuoteState>(quoteController.snapshot());
  const [codeDraft, setCodeDraft] = useState("");
  const [appliedCode, setAppliedCode] = useState<string | null>(null);
  // Cashier ("instant") discount: typed value + % / amount toggle; `manualDiscount` is what is applied
  // (quoted by the server and sent with the sale). Connected selling only.
  const [discountKind, setDiscountKind] = useState<ManualDiscountInput["kind"]>("percentage");
  const [discountDraft, setDiscountDraft] = useState("");
  const [discountError, setDiscountError] = useState<string | null>(null);
  const [manualDiscount, setManualDiscount] = useState<ManualDiscountInput | null>(null);
  // SDK 0.71: a manager's approval for a discount over the limit. It covers the cart as it was then, so
  // any later change to the cart, voucher or discount drops it and payment asks again.
  const [discountApproval, setDiscountApproval] = useState<PosApprovalResponse | null>(null);
  const [askingDiscountApproval, setAskingDiscountApproval] = useState(false);
  const [quoteNonce, setQuoteNonce] = useState(0);
  const [priceConfirmationRequired, setPriceConfirmationRequired] = useState(false);
  const [priceChangedTotal, setPriceChangedTotal] = useState<number | null>(null);
  const [priceRefreshPending, setPriceRefreshPending] = useState(false);
  const [sellingMode, setSellingMode] = useState<"connected" | "offline">("connected");
  const [section, setSection] = useState<SectionId>("pos");
  // An order opened from a customer's purchase history, and the customer to return to afterwards.
  const [orderVisit, setOrderVisit] = useState<{ orderId: string; customerId: string } | null>(
    null,
  );
  const [returnCustomerId, setReturnCustomerId] = useState<string | null>(null);
  const [showReturns, setShowReturns] = useState(false);

  // Role-based navigation. The connected operator is the server-resolved pos_pin identity (the human who
  // signed in at the floor login); it drives section access and audit attribution. Null while the till is
  // locked (no session) and in the non-Electron test host, where capabilities stay permissive.
  const operator = sessionOperator;
  // Capabilities follow the authenticated operator: admin sees everything, a cashier only the sections
  // the server granted. With no session (tests / locked till) it stays permissive.
  const capabilities = useMemo<Capabilities>(() => capabilitiesForOperator(operator), [operator]);
  const visibleSections = useMemo(() => accessibleSections(capabilities), [capabilities]);
  const [returnLocked, setReturnLocked] = useState(false);
  useEffect(() => {
    if (!auth.isLoaded || !auth.isSignedIn || !returnsBridge) return;
    let active = true;
    void returnsBridge
      .hasPending()
      .then((exists) => {
        if (active && exists) setShowReturns(true);
      })
      .catch(() => {
        if (active) setShowReturns(true);
      });
    return () => {
      active = false;
    };
  }, [auth.isLoaded, auth.isSignedIn, auth.sessionId, returnsBridge]);
  const [offlineReadiness, setOfflineReadiness] = useState<OfflineReadiness>({
    ready: false,
    reason: "NOT_INITIALIZED",
    message: "Checking offline availability.",
  });
  const [syncStatus, setSyncStatus] = useState<OfflineSyncStatus>({
    pending: 0,
    leased: 0,
    retryWait: 0,
    blocked: 0,
    synced: 0,
    needsReconciliation: 0,
    networkOnline: false,
    synchronizing: false,
    lastAttemptAt: null,
    lastError: null,
  });
  const [offlineCatalog, setOfflineCatalog] = useState<readonly CachedCatalogItem[]>([]);
  const [projectedInventory, setProjectedInventory] = useState<readonly ProjectedInventoryItem[]>(
    [],
  );
  const [offlineActionPending, setOfflineActionPending] = useState(false);
  const [offlineActionMessage, setOfflineActionMessage] = useState<string | null>(null);
  // Pre-authentication offline path: when the server is unreachable, a cashier unlocks the till with a
  // local PIN (verified in main against the cached roster). `authMode` toggles the signed-out card
  // between the connected sign-in and the offline PIN pad; `offlineOperator` holds the verified
  // cashier so the offline cashier can render without a server session.
  const [authMode, setAuthMode] = useState<"connected" | "offline">("connected");
  const [offlineOperator, setOfflineOperator] = useState<OfflineStaffIdentity | null>(null);
  const [offlineSaleActive, setOfflineSaleActive] = useState(false);
  const lastAutoRefreshRef = useRef<number | null>(null);

  const tenantClient = useMemo<TenantCommerceClient | null>(
    () => (tenantId && client ? client.withTenant(tenantId) : null),
    [client, tenantId],
  );
  useEffect(() => {
    saveReminderRef.current = (promised, workflowId) => {
      if (!tenantClient) return;
      // The sale response carries no customer id; the server matched the customer on phone.
      void tenantClient
        .lookupCustomerByPhone(promised.phone)
        .then((result) =>
          result.customer
            ? tenantClient.createCustomerReminder({
                idempotencyKey: `sale-reminder:${workflowId}`,
                customerId: result.customer.id,
                dueDate: promised.dueDate,
              })
            : null,
        )
        .catch(() => setLocalError(t("pay.reminderNotSaved")));
    };
  }, [tenantClient, t]);
  // SDK 0.83: on a hosted server, keep this computer's backup folder up to date (settings managers only).
  useAutoBackupCopy(
    tenantClient,
    syncStatus.networkOnline && visibleSections.some((item) => item.id === "settings"),
  );
  // Website orders waiting to ship, as a sidebar badge (polled once a minute while online).
  const onlineToFulfil = useOnlineOrdersToFulfil(
    tenantClient,
    syncStatus.networkOnline && visibleSections.some((item) => item.id === "website"),
  );
  const register = registers.find((item) => item.registerId === registerId) ?? null;
  // What receipts print above the sale. Kept apart from `registers` so a renamed branch or a new receipt
  // design never restarts the catalog or the cart.
  const branchIdentity = (registerId && branchIdentities[registerId]) || register?.branch;
  const identity = useMemo(
    () => (business && branchIdentity ? receiptIdentity(business, branchIdentity) : null),
    [business, branchIdentity],
  );
  useEffect(() => {
    if (identity) cacheReceiptIdentity(identity);
  }, [identity]);
  const clientGross = cartTotal(cart);
  // Keep the line just scanned in view when the cart is longer than its box.
  const lastLineRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (lastAdded) lastLineRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [lastAdded]);

  // The server quote is authoritative. Until a fresh quote is ready the client sum is shown only as a
  // non-tenderable preview; tender and checkout are gated on `quoteReady` below.
  const quote = quoteState.status === "ready" ? quoteState.quote : null;
  const quoteReady = quote !== null;
  const grossMinor = quote ? quote.grossSubtotalMinor : clientGross;
  const discountMinor = quote ? quote.discountTotalMinor : 0;
  const manualDiscountMinor = quote ? (quote.manualDiscountMinor ?? 0) : 0;
  const netMinor = quote ? quote.totalMinor : clientGross;
  const approvalMissing =
    quote !== null &&
    discountApproval === null &&
    discountNeedsApproval({
      limitPercent: business?.cashierDiscountLimitPercent ?? 100,
      grossMinor,
      promotionMinor: discountMinor,
      manualMinor: manualDiscountMinor,
    });

  useEffect(() => executor.subscribe(setSaleState), [executor]);
  useEffect(() => quoteController.subscribe(setQuoteState), [quoteController]);

  // Keep the durable-sale session ref current for the gateway.
  useEffect(() => {
    tenantIdRef.current = tenantId;
  }, [tenantId]);

  // Client-only activity ledger: install the global click capture once, and keep the ambient context
  // (who is signed in, which tenant, which section is open) stamped onto every recorded event.
  useEffect(() => {
    installActivityClickCapture();
  }, []);
  useEffect(() => {
    // Prefer the local operator (the human actually at the till) for audit attribution; fall back to
    // the injected auth identity when no session operator is in play (test host).
    if (operator) setActivityActor({ id: operator.id, name: operator.name });
    else setActivityActor({ id: auth.userId, name: auth.displayName ?? null });
  }, [operator, auth.userId, auth.displayName]);
  useEffect(() => {
    setActivityTenant(tenantId);
  }, [tenantId]);
  useEffect(() => {
    setActivitySection(section);
  }, [section]);

  // Startup crash recovery: if a connected sale was prepared/accepted but never acknowledged before
  // the app died, replay it with its ORIGINAL key. Server idempotency decides whether it committed;
  // an accepted result surfaces the canonical receipt and blocks new selling until acknowledged.
  const recoveredForTenantRef = useRef<string | null>(null);
  useEffect(() => {
    if (!tenantId) return;
    if (recoveredForTenantRef.current === tenantId) return;
    recoveredForTenantRef.current = tenantId;
    void gateway.hasPending().then((pending) => {
      if (pending) executor.recover();
    });
  }, [gateway, executor, tenantId]);

  // Requote on relevant connected basket/code/register changes. `sync` de-duplicates by basket
  // signature, so calling it on every change is cheap and stale responses are discarded internally.
  useEffect(() => {
    if (sellingMode !== "connected") return;
    const basket =
      registerId === null
        ? null
        : {
            registerId,
            lines: cart.map((line) => ({ variantId: line.variantId, quantity: line.quantity })),
          };
    quoteController.sync(tenantClient, basket, appliedCode, quoteNonce, manualDiscount);
  }, [
    quoteController,
    tenantClient,
    registerId,
    cart,
    appliedCode,
    quoteNonce,
    sellingMode,
    manualDiscount,
  ]);

  const refreshOfflineState = useCallback(async () => {
    if (!offlineBridge) return;
    try {
      const [readiness, status] = await Promise.all([
        offlineBridge.getReadiness(),
        offlineBridge.getSyncStatus(),
      ]);
      setOfflineReadiness(readiness);
      setSyncStatus(status);
      if (readiness.ready) {
        const [catalog, inventory] = await Promise.all([
          offlineBridge.getCachedCatalog(),
          offlineBridge.getProjectedInventory(),
        ]);
        setOfflineCatalog(catalog);
        setProjectedInventory(inventory);
      }
    } catch (error) {
      setOfflineReadiness({
        ready: false,
        reason: "DATABASE_UNHEALTHY",
        message: error instanceof Error ? error.message : "Offline state is unavailable.",
      });
    }
  }, [offlineBridge]);

  // Offline state is local and tokenless, so it is polled whenever the bridge exists — including on
  // the signed-out screen, so the app knows whether to offer offline PIN sign-in, and while an
  // offline operator is working without a server session.
  useEffect(() => {
    if (!offlineBridge) return;
    const initial = window.setTimeout(() => void refreshOfflineState(), 0);
    const timer = window.setInterval(() => void refreshOfflineState(), 2_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [offlineBridge, refreshOfflineState]);

  const resetTransaction = useCallback(() => {
    executor.reset();
    quoteController.reset();
    setCart([]);
    setPayOpen(false);
    setLocalError(null);
    setCodeDraft("");
    setAppliedCode(null);
    setDiscountDraft("");
    setDiscountError(null);
    setManualDiscount(null);
    setDiscountApproval(null);
    setDiscountOpen(false);
    setPriceConfirmationRequired(false);
    setPriceChangedTotal(null);
    setPriceRefreshPending(false);
    setPayDraft(undefined);
  }, [executor, quoteController]);

  // Finishing the receipt is the explicit acknowledgement point: it durably records that the cashier
  // saw the accepted sale (clearing the workflow) before a new sale can begin.
  const finishAcceptedSale = useCallback(() => {
    void executor.acknowledge();
    resetTransaction();
  }, [executor, resetTransaction]);

  // Leaving connected selling must never carry a connected discounted total into an offline sale. The
  // offline cashier already builds its own cart at authorized offline prices; this clears any connected
  // promotion pricing first so the boundary is explicit.
  const switchToOffline = useCallback(() => {
    quoteController.reset();
    setCodeDraft("");
    setAppliedCode(null);
    setDiscountDraft("");
    setManualDiscount(null);
    setDiscountApproval(null);
    setSellingMode("offline");
  }, [quoteController]);

  // Navigating between workspace sections is a first-class audit event (the raw sidebar click is also
  // captured, but this records the destination explicitly).
  const handleNavigate = useCallback((id: SectionId) => {
    logActivity({
      category: "navigation",
      action: "navigate",
      description: `Opened the ${id} section`,
      details: { to: id },
    });
    setOrderVisit(null);
    setReturnCustomerId(null);
    setSection(id);
  }, []);

  /* eslint-disable react-hooks/set-state-in-effect -- These effects deliberately expose loading and
     reset transitions for external session/API state machines before their asynchronous results settle. */
  useEffect(() => {
    if (!auth.isLoaded || !auth.isSignedIn || !client) {
      setTenantPhase("idle");
      setTenants([]);
      setTenantId(null);
      setRegisters([]);
      setRegisterId(null);
      setProducts([]);
      resetTransaction();
      return;
    }
    let active = true;
    setTenantPhase("loading");
    setTenantError(null);
    void bootstrapTenants(client)
      .then((resolution) => {
        if (!active) return;
        if (resolution.kind === "none") {
          setTenants([]);
          setTenantId(null);
          setTenantPhase("empty");
        } else if (resolution.kind === "selected") {
          setTenants(resolution.tenants);
          setTenantId(resolution.tenantId);
          setTenantPhase("ready");
        } else {
          setTenants(resolution.tenants);
          setTenantId(null);
          setTenantPhase("choosing");
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        setTenantError(classifyCommerceError(error));
        setTenantPhase("error");
      });
    return () => {
      active = false;
    };
  }, [
    auth.isLoaded,
    auth.isSignedIn,
    auth.userId,
    auth.sessionId,
    bootstrapNonce,
    client,
    resetTransaction,
  ]);

  useEffect(() => {
    if (!tenantClient) {
      setContextPhase("idle");
      return;
    }
    let active = true;
    setContextPhase("loading");
    setContextError(null);
    setBusiness(null);
    setBranchIdentities({});
    setRegisters([]);
    setRegisterId(null);
    setProducts([]);
    resetTransaction();
    void tenantClient
      .getPosContext()
      .then((context) => {
        if (!active) return;
        // Server-owned business identity for receipt rendering (SDK 0.14.0). Configuration, not a
        // historical sale snapshot; captured alongside the selling registers.
        setBusiness(context.business.tenant);
        setBusinessDayFrom(context.business.tenant);
        const resolution = resolveRegisters(context);
        if (resolution.kind === "none") {
          setContextPhase("empty");
          return;
        }
        setRegisters(resolution.registers);
        if (resolution.kind === "selected") {
          setRegisterId(resolution.registerId);
          setContextPhase("ready");
        } else {
          setContextPhase("choosing");
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        setContextError(classifyCommerceError(error));
        setContextPhase("error");
      });
    return () => {
      active = false;
    };
  }, [tenantClient, contextNonce, resetTransaction]);

  useEffect(() => {
    if (!tenantClient || !register) {
      setCatalogPhase("idle");
      return;
    }
    let active = true;
    setCatalogPhase("loading");
    setCatalogError(null);
    void loadSellableCatalog(tenantClient, register.sellingCurrency)
      .then((catalog) => {
        if (!active) return;
        setProducts(catalog);
        setSelectedProductId((current) =>
          current && catalog.some((product) => product.productId === current) ? current : null,
        );
        setCart((current) => refreshCartPrices(current, catalog));
        setPriceRefreshPending(false);
        setCatalogPhase(catalog.length === 0 ? "empty" : "ready");
      })
      .catch((error: unknown) => {
        if (!active) return;
        setCatalogError(classifyCommerceError(error));
        setCatalogPhase("error");
      });
    return () => {
      active = false;
    };
  }, [tenantClient, register, catalogNonce]);

  useEffect(() => {
    if (!tenantClient || !register) return;
    let active = true;
    setStockLoaded(false);
    const loadStock = async () => {
      const response = await tenantClient.getPosAvailability(register.registerId);
      const quantities = new Map(response.items.map((item) => [item.variantId, item.onHand]));
      if (active) setConnectedStock(quantities);
      if (active) setStockLoaded(true);
      if (active) setServerReachable(true);
    };
    void loadStock().catch((error) => {
      console.error("[catalog] inventory availability failed", error);
      if (active && classifyCommerceError(error).kind === "network") setServerReachable(false);
      if (active) setConnectedStock(new Map());
      if (active) setStockLoaded(false);
    });
    return () => {
      active = false;
    };
  }, [tenantClient, register, catalogNonce, saleState.phase]);

  // Stock also changes outside this till — online orders, other registers, the Inventory desk — so
  // keep the on-hand figures current while the register is open: a quiet re-read on a short interval,
  // whenever the window regains focus, and when the online-orders count changes. A failed background
  // read keeps the last known figures instead of blanking them.
  useEffect(() => {
    if (!tenantClient || !register) return;
    let active = true;
    let inFlight = false;
    const refreshStock = () => {
      if (inFlight || document.visibilityState === "hidden") return;
      inFlight = true;
      tenantClient
        .getPosAvailability(register.registerId)
        .then((response) => {
          if (!active) return;
          setConnectedStock(new Map(response.items.map((item) => [item.variantId, item.onHand])));
          setStockLoaded(true);
          setServerReachable(true);
        })
        .catch((error: unknown) => {
          if (active && classifyCommerceError(error).kind === "network") setServerReachable(false);
        })
        .finally(() => {
          inFlight = false;
        });
    };
    const timer = window.setInterval(
      refreshStock,
      serverReachable ? STOCK_REFRESH_MS : STOCK_RETRY_MS,
    );
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshStock();
    };
    window.addEventListener("focus", refreshStock);
    window.addEventListener(ONLINE_ORDERS_CHANGED_EVENT, refreshStock);
    document.addEventListener("visibilitychange", onVisible);
    if (onlineToFulfil !== null) refreshStock();
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshStock);
      window.removeEventListener(ONLINE_ORDERS_CHANGED_EVENT, refreshStock);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [tenantClient, register, onlineToFulfil, serverReachable]);

  // A sale or a price that got no answer is the first sign of a dropped connection; say so at once.
  useEffect(() => {
    const lost =
      saleState.phase === "ambiguous" ||
      (quoteState.status === "error" && quoteState.error.kind === "network");
    if (lost) setServerReachable(false);
    else if (quoteState.status === "ready" || saleState.phase === "success")
      setServerReachable(true);
  }, [saleState, quoteState]);

  // The product grid is loaded when the register opens; products also change outside it (the
  // Inventory desk's Add product, Admin Mobile, another till). Reload it quietly — no loading state, the
  // current grid stays on screen and the cart is left alone (the server quote stays authoritative for
  // prices) — when this POS announces a product change, when the window regains focus, and on a slow
  // interval. A failed background read keeps the current grid.
  useEffect(() => {
    if (!tenantClient || !register) return;
    let active = true;
    let inFlight = false;
    let rerun = false;
    let lastStarted = Date.now();
    const refreshCatalog = () => {
      if (inFlight) {
        rerun = true;
        return;
      }
      inFlight = true;
      lastStarted = Date.now();
      loadSellableCatalog(tenantClient, register.sellingCurrency)
        .then((catalog) => {
          if (!active) return;
          setProducts(catalog);
          setSelectedProductId((current) =>
            current && catalog.some((product) => product.productId === current) ? current : null,
          );
          setCatalogError(null);
          setCatalogPhase(catalog.length === 0 ? "empty" : "ready");
        })
        .catch((error: unknown) => {
          console.error("[catalog] background refresh failed", error);
        })
        .finally(() => {
          inFlight = false;
          if (rerun && active) {
            rerun = false;
            refreshCatalog();
          }
        });
    };
    const onTimer = () => {
      if (document.visibilityState !== "hidden") refreshCatalog();
    };
    const onFocus = () => {
      if (Date.now() - lastStarted >= CATALOG_FOCUS_MIN_GAP_MS) refreshCatalog();
    };
    const timer = window.setInterval(onTimer, CATALOG_REFRESH_MS);
    window.addEventListener(CATALOG_CHANGED_EVENT, refreshCatalog);
    window.addEventListener("focus", onFocus);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener(CATALOG_CHANGED_EVENT, refreshCatalog);
      window.removeEventListener("focus", onFocus);
    };
  }, [tenantClient, register]);

  // Business details, branch details and the receipt design can change in Admin Mobile or on another
  // till; pick them up in the background like the catalog does.
  const refreshContext = useCallback(() => {
    if (!tenantClient) return;
    void tenantClient
      .getPosContext()
      .then((context) => {
        setBusiness(context.business.tenant);
        setBusinessDayFrom(context.business.tenant);
        setBranchIdentities(
          Object.fromEntries(context.registers.map((item) => [item.registerId, item.branch])),
        );
      })
      .catch(() => undefined); // Keep what is already shown; the next refresh tries again.
  }, [tenantClient]);
  useEffect(() => {
    if (!register) return;
    let last = Date.now();
    const refresh = () => {
      last = Date.now();
      refreshContext();
    };
    const onFocus = () => {
      if (Date.now() - last >= CATALOG_FOCUS_MIN_GAP_MS) refresh();
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "hidden") refresh();
    }, CATALOG_REFRESH_MS);
    window.addEventListener("focus", onFocus);
    window.addEventListener(BUSINESS_SETTINGS_CHANGED_EVENT, refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(BUSINESS_SETTINGS_CHANGED_EVENT, refresh);
      window.removeEventListener("focus", onFocus);
    };
  }, [register, refreshContext]);

  useEffect(() => {
    if (saleState.phase === "success") {
      setCart([]);
      setPayOpen(false);
      // Installment sale with a promised date: save it as a payment reminder on the customer. The
      // sale response carries no customer id, so resolve it by phone (the server matched on phone).
      const promised = pendingReminderRef.current;
      pendingReminderRef.current = null;
      if (promised) saveReminderRef.current(promised, saleState.workflowId);
      logActivity({
        category: "sale",
        action: "sale_completed",
        description: `Completed sale ${saleState.receipt.order.orderNumber}`,
        details: {
          orderNumber: saleState.receipt.order.orderNumber,
          totalMinor: saleState.receipt.order.totalMinor,
          currency: saleState.receipt.order.currency,
        },
      });
    } else if (saleState.phase === "price-changed" || saleState.phase === "promotion-changed") {
      // The final server sale re-evaluated and the pricing changed (price, promotion winner, code
      // exhaustion, eligibility). Stop, reload prices, force a fresh quote, and require reconfirmation
      // so a changed amount is never silently finalized.
      setPriceConfirmationRequired(true);
      setPriceChangedTotal(
        saleState.phase === "price-changed" ? saleState.authoritativeTotalMinor : null,
      );
      setPriceRefreshPending(true);
      setCatalogNonce((value) => value + 1);
      setQuoteNonce((value) => value + 1);
    }
  }, [saleState]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const invalidateIntent = useCallback(() => {
    if (
      saleState.phase !== "idle" &&
      saleState.phase !== "price-changed" &&
      saleState.phase !== "promotion-changed"
    )
      executor.invalidate();
    setLocalError(null);
  }, [executor, saleState.phase]);

  const changeCart = useCallback(
    (update: (current: readonly CartLine[]) => readonly CartLine[]) => {
      invalidateIntent();
      setDiscountApproval(null);
      setCart(update);
    },
    [invalidateIntent],
  );

  function chooseTenant(selectedTenantId: string) {
    setTenantId(selectedTenantId);
    setTenantPhase("ready");
  }

  function chooseRegister(selectedRegisterId: string) {
    if (selectedRegisterId !== registerId) {
      resetTransaction();
      setProducts([]);
      setSelectedProductId(null);
    }
    setRegisterId(selectedRegisterId);
    setContextPhase("ready");
  }

  function addToCart(variant: SellableVariant) {
    setLastAdded({ variantId: variant.variantId, at: Date.now() });
    changeCart((current) => {
      const alreadySelected =
        current.find((line) => line.variantId === variant.variantId)?.quantity ?? 0;
      if (stockLoaded && alreadySelected >= (connectedStock.get(variant.variantId) ?? 0))
        return current;
      return addVariant(current, variant);
    });
  }

  function holdCurrentCart(name: string) {
    setHoldOpen(false);
    if (!registerId || cart.length === 0 || locked) return;
    try {
      holdCart(registerId, cart, name);
      setHeldCarts(listHeldCarts(registerId));
      resetTransaction();
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : t("cashier.holdFailed"));
    }
  }

  function resumeHeldCart(held: HeldCart) {
    if (!registerId || cart.length > 0 || locked) return;
    try {
      const restored = refreshCartPrices(held.lines, products);
      if (
        restored.length !== held.lines.length ||
        (stockLoaded &&
          restored.some((line) => (connectedStock.get(line.variantId) ?? 0) < line.quantity))
      ) {
        setLocalError(t("cashier.heldUnavailable"));
        return;
      }
      resetTransaction();
      changeCart(() => restored);
      removeHeldCart(registerId, held.id);
      setHeldCarts(listHeldCarts(registerId));
      setHeldCartsOpen(false);
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : t("cashier.holdFailed"));
    }
  }

  function applyPromotionCode() {
    const trimmed = codeDraft.trim();
    if (trimmed === "" || appliedCode !== null) return;
    invalidateIntent();
    setDiscountApproval(null);
    setCodeDraft(trimmed);
    setAppliedCode(trimmed);
  }

  function removePromotionCode() {
    invalidateIntent();
    setDiscountApproval(null);
    setAppliedCode(null);
    setCodeDraft("");
  }

  function applyManualDiscount() {
    if (manualDiscount !== null) return;
    let next: ManualDiscountInput | null = null;
    if (discountKind === "percentage") {
      const percent = Number(discountDraft.trim().replace(",", "."));
      if (Number.isFinite(percent) && percent > 0 && percent <= 100) {
        next = { kind: "percentage", percentBp: Math.round(percent * 100) };
      }
    } else {
      const amountMinor = parseMajorToMinor(discountDraft);
      if (amountMinor !== null && amountMinor > 0) next = { kind: "fixed_amount", amountMinor };
    }
    if (next === null || (next.kind === "percentage" && next.percentBp <= 0)) {
      setDiscountError(t("pos.discountInvalid"));
      return;
    }
    if (next.kind === "fixed_amount" && quote && next.amountMinor > quote.totalMinor) {
      setDiscountError(t("pos.discountTooBig"));
      return;
    }
    invalidateIntent();
    setDiscountError(null);
    setDiscountApproval(null);
    setManualDiscount(next);
    logActivity({
      category: "sale",
      action: "manual_discount",
      description:
        next.kind === "percentage"
          ? `Applied an instant discount of ${next.percentBp / 100}%`
          : `Applied an instant discount of ${formatMoney(next.amountMinor)}`,
    });
  }

  function acceptDiscountApproval(approval: PosApprovalResponse) {
    setAskingDiscountApproval(false);
    setDiscountApproval(approval);
    logActivity({
      category: "sale",
      action: "discount_approved",
      description: `Instant discount approved by ${approval.approverName ?? "a manager"}`,
    });
  }

  function removeManualDiscount() {
    invalidateIntent();
    setManualDiscount(null);
    setDiscountApproval(null);
    setDiscountDraft("");
    setDiscountError(null);
  }

  function openPayment() {
    if (showReturns || locked || priceConfirmationRequired) return;
    if (cart.length === 0) {
      setLocalError(t("pos.err.addItem"));
      return;
    }
    if (!quoteReady || quote === null) {
      setLocalError(t("pos.err.waitingTotal"));
      return;
    }
    setLocalError(null);
    if (approvalMissing) {
      setAskingDiscountApproval(true);
      return;
    }
    setPayOpen(true);
  }

  function completeSale(
    tenders: SaleTender[],
    customer?: SaleCustomer,
    amountPaidMinor?: number,
    balanceDueDate?: string,
  ) {
    if (!tenantClient || !register || locked || priceConfirmationRequired) return;
    if (cart.length === 0 || !quoteReady || quote === null) return;
    pendingReminderRef.current =
      customer && amountPaidMinor !== undefined && balanceDueDate
        ? { phone: customer.phone, dueDate: balanceDueDate }
        : null;
    setPayOpen(false);
    setLocalError(null);
    setSaleCustomerName(customer?.name ?? null);
    // Tender against the current authoritative NET total; the server re-derives the split, validates
    // it sums to the total, and rejects a stale value. The durable journal owns the idempotency key.
    // Only the entered-code intent is threaded — automatic promotions are re-evaluated server side.
    executor.submit({
      registerId: register.registerId,
      expectedTotalMinor: netMinor,
      // "Not paid" installment: nothing is taken now, so no tenders and cash received 0 (SDK 0.84).
      ...(tenders.length === 0
        ? { cashReceivedMinor: 0 }
        : {
            tenders: tenders.map((tender) => ({
              method: tender.method,
              amountMinor: tender.amountMinor,
              ...(tender.cashReceivedMinor !== undefined
                ? { cashReceivedMinor: tender.cashReceivedMinor }
                : {}),
            })),
          }),
      lines: cart.map((line) => ({ variantId: line.variantId, quantity: line.quantity })),
      ...(appliedCode ? { promotionCode: appliedCode } : {}),
      ...(manualDiscount ? { manualDiscount } : {}),
      ...(manualDiscount && discountApproval ? { approvalId: discountApproval.approvalId } : {}),
      ...(customer ? { customer } : {}),
      ...(amountPaidMinor !== undefined ? { amountPaidMinor } : {}),
    });
  }

  async function signOut() {
    if (returnLocked) return;
    logActivity({ category: "session", action: "sign_out", description: "Signed out of the POS" });
    resetTransaction();
    // The next person starts on the till, never on the last person's page.
    setSection("pos");
    setOrderVisit(null);
    setReturnCustomerId(null);
    setShowReturns(false);
    setHeldCartsOpen(false);
    setHoldOpen(false);
    setPastSalesOpen(false);
    setSellingMode("connected");
    setTenantId(null);
    setTenants([]);
    // Clearing the pos_pin session drops the operator (derived from it) back to the floor login, so the
    // next cashier signs in with their own PIN. With no server session (test host) this is the
    // injected sign-out.
    await auth.signOut();
  }

  // Install or refresh the offline grant from live server authority. Invoked explicitly from the
  // sync strip, and automatically (`auto`) when a connected, online session notices the offline
  // runway is low or a cached grant has lapsed — so an intermittent connection keeps topping the
  // grant up silently. The automatic path stays quiet: it never nags with a toast on a transient
  // failure (the throttle prevents hammering) and only reports when the operator asked.
  const runOfflineBootstrap = useCallback(
    async (options: { readonly auto?: boolean } = {}) => {
      const auto = options.auto ?? false;
      const activeRegister = registers.find((item) => item.registerId === registerId) ?? null;
      if (!offlineBridge || !tenantId || !activeRegister) return;
      setOfflineActionPending(true);
      if (!auto) setOfflineActionMessage(null);
      try {
        const accessToken = await tokenRef.current();
        if (!accessToken) throw new Error(t("pos.offline.sessionRefresh"));
        const result = await offlineBridge.bootstrap({
          tenantId,
          registerId: activeRegister.registerId,
          displayName: activeRegister.registerName,
          accessToken,
        });
        await refreshOfflineState();
        if (!auto) {
          setOfflineActionMessage(
            result.releasedProjectionCount > 0
              ? t("pos.offline.refreshed", { count: result.releasedProjectionCount })
              : t("pos.offline.ready"),
          );
        }
      } catch (error) {
        if (!auto) {
          setOfflineActionMessage(
            error instanceof Error ? error.message : t("pos.offline.notEnabled"),
          );
        }
      } finally {
        setOfflineActionPending(false);
      }
    },
    [offlineBridge, tenantId, registerId, registers, refreshOfflineState, t],
  );

  // Opportunistic grant top-up. The offline-state poll above refreshes `offlineReadiness`/`syncStatus`
  // every couple of seconds, so re-evaluating here keeps the grant fresh without a dedicated timer:
  // whenever a connected, online session sees a low (or lapsed-but-recoverable) runway, re-bootstrap
  // once per throttle window. Turns an unstable connection into a continuous top-up instead of a
  // grant that silently expires mid-outage.
  useEffect(() => {
    const connected = auth.isSignedIn && tenantId !== null && registerId !== null;
    if (
      !shouldAutoRefreshOffline({
        readiness: offlineReadiness,
        connected,
        networkOnline: syncStatus.networkOnline,
        refreshing: offlineActionPending,
        now: Date.now(),
        lastAttemptAt: lastAutoRefreshRef.current,
      })
    ) {
      return;
    }
    lastAutoRefreshRef.current = Date.now();
    void runOfflineBootstrap({ auto: true });
  }, [
    auth.isSignedIn,
    tenantId,
    registerId,
    offlineReadiness,
    syncStatus.networkOnline,
    offlineActionPending,
    runOfflineBootstrap,
  ]);

  if (!auth.isLoaded)
    return <CenteredState title={t("pos.state.restoring")} body={t("pos.state.restoringBody")} />;

  const offlineLoginReady =
    Boolean(offlineBridge) && offlineReadiness.ready && offlineReadiness.offlineLoginAvailable;

  // POS-native (pos_pin) floor login is the FIRST screen: the till is locked until a cashier signs in
  // with their username + PIN, verified by the server (`onSignIn`) or, when the server is unreachable,
  // against the cached offline roster. On success the server-resolved operator drives the connected
  // desks. Inactive in the non-Electron test host (no posSession bridge), which keeps the injected-`auth`
  // behaviour. There is no Clerk anywhere in the POS (ADR-043).
  if (posSessionBridge && posAuthBridge && !operator && !offlineOperator) {
    return (
      <main className="auth-shell">
        <section className="auth-copy">
          <p className="eyebrow">{t("pos.connectedCashier")}</p>
          <h1>{t("app.name")}</h1>
          <p>{t(setupUnfinished ? "setup.signInToContinue" : "login.localGateHint")}</p>
        </section>
        <section className="auth-card">
          <LocalLogin
            rosterBridge={posAuthBridge}
            onSignIn={onSignIn ?? (async () => ({ ok: false, reason: "ERROR" }))}
            offlineBridge={offlineLoginReady ? offlineBridge : undefined}
            onOfflineSignedIn={setOfflineOperator}
            pinRecovery={pinRecovery}
          />
        </section>
      </main>
    );
  }

  // Offline selling renders inside the same app frame as the connected register (sidebar + header),
  // so the cashier screen looks identical whether or not the link is up. Only the POS section is
  // listed: the management desks need the connected session this branch does not have.
  const offlineShell =
    (userName: string, onShellSignOut: () => void) =>
    (headerStart: ReactNode, headerActions: ReactNode, body: ReactNode) => (
      <AppShell
        sections={POS_ONLY_SECTIONS}
        active="pos"
        onNavigate={() => undefined}
        userName={userName}
        onSignOut={onShellSignOut}
        headerStart={headerStart}
        headerActions={headerActions}
      >
        {body}
      </AppShell>
    );

  if (!auth.isSignedIn) {
    // A cashier who unlocked the till offline sells directly through the offline cashier with no
    // server session. Signing out (or reconnecting) returns to the connected sign-in card.
    if (offlineOperator && offlineBridge && offlineReadiness.ready) {
      const leaveOffline = () => {
        // ADR-043 §5.1: end the main-process offline staff session so later sales are not stamped with this
        // cashier. Best-effort: an online sign-in also ends it in the main process.
        void offlineBridge.endStaffSession?.().catch(() => undefined);
        setOfflineOperator(null);
        setAuthMode("connected");
      };
      // The cash drawer is counted before the first sale even with no connection; the counts wait on
      // this till and are sent once a cashier signs in online.
      return (
        <CashDrawerGate
          bridge={cashDrawerBridge}
          registerId={offlineReadiness.registerId}
          currency={offlineReadiness.currency}
          operator={{
            membershipId: offlineOperator.membershipId,
            name: offlineOperator.displayName,
          }}
          client={null}
          online={false}
          disabled={offlineSaleActive}
        >
          {(drawer) =>
            drawer.openScreen ? (
              offlineShell(offlineOperator.displayName, leaveOffline)(null, null, drawer.openScreen)
            ) : (
              <OfflineCashier
                bridge={offlineBridge}
                readiness={offlineReadiness}
                catalog={offlineCatalog}
                inventory={projectedInventory}
                syncStatus={syncStatus}
                onRefresh={refreshOfflineState}
                onUseConnected={leaveOffline}
                onSignOut={async () => leaveOffline()}
                identity={identity ?? cachedReceiptIdentity()}
                cashierName={offlineOperator.displayName}
                registerName={register?.registerName}
                branchName={register?.branchName}
                renderShell={offlineShell(offlineOperator.displayName, leaveOffline)}
                onSaleActive={setOfflineSaleActive}
                trailingActions={drawer.endShiftButton}
              />
            )
          }
        </CashDrawerGate>
      );
    }
    if (authMode === "offline" && offlineBridge && offlineReadiness.ready) {
      return (
        <main className="auth-shell">
          <section className="auth-copy">
            <p className="eyebrow">{t("cashier.offlineCashier")}</p>
            <h1>{t("app.name")}</h1>
            <p>{t("login.offlineHint")}</p>
          </section>
          <section className="auth-card">
            <OfflineStaffPinSignIn
              bridge={offlineBridge}
              onSignedIn={setOfflineOperator}
              onBack={() => setAuthMode("connected")}
            />
          </section>
        </main>
      );
    }
    return (
      <main className="auth-shell">
        <section className="auth-copy">
          <p className="eyebrow">{t("pos.connectedCashier")}</p>
          <h1>{t("app.name")}</h1>
          <p>{t("pos.signInPrompt")}</p>
        </section>
        <section className="auth-card">
          {signedOutContent}
          {offlineLoginReady ? (
            <button
              type="button"
              className="button button--quiet"
              onClick={() => setAuthMode("offline")}
            >
              {t("login.offlineOption")}
            </button>
          ) : null}
        </section>
      </main>
    );
  }

  if (sellingMode === "offline" && offlineReadiness.ready && offlineBridge) {
    const offlineName = operator?.name ?? auth.displayName ?? t("pos.operator");
    return (
      <CashDrawerGate
        bridge={cashDrawerBridge}
        registerId={offlineReadiness.registerId}
        currency={offlineReadiness.currency}
        operator={{ membershipId: operator?.id ?? null, name: offlineName }}
        client={tenantClient}
        online={syncStatus.networkOnline}
        disabled={offlineSaleActive}
      >
        {(drawer) =>
          drawer.openScreen ? (
            offlineShell(offlineName, () => void signOut())(null, null, drawer.openScreen)
          ) : (
            <OfflineCashier
              bridge={offlineBridge}
              readiness={offlineReadiness}
              catalog={offlineCatalog}
              inventory={projectedInventory}
              syncStatus={syncStatus}
              onRefresh={refreshOfflineState}
              onUseConnected={() => setSellingMode("connected")}
              onSignOut={signOut}
              identity={identity ?? cachedReceiptIdentity()}
              cashierName={operator?.name ?? auth.displayName ?? null}
              registerName={register?.registerName}
              branchName={register?.branchName}
              renderShell={offlineShell(
                operator?.name ?? auth.displayName ?? t("pos.operator"),
                () => void signOut(),
              )}
              extraActions={
                tenantClient && register ? (
                  <div className="header-group">
                    <AttendanceClock
                      client={tenantClient}
                      branchId={register.branchId}
                      offline={typeof window === "undefined" ? undefined : window.offline}
                      networkOnline={syncStatus.networkOnline}
                      offlineReady={offlineReadiness.ready}
                    />
                    {capabilities.staff && tenantId ? (
                      <TeamClock
                        client={tenantClient}
                        tenantId={tenantId}
                        disabled={false}
                        branchId={register.branchId}
                        offline={typeof window === "undefined" ? undefined : window.offline}
                        networkOnline={syncStatus.networkOnline}
                        offlineReady={offlineReadiness.ready}
                      />
                    ) : null}
                  </div>
                ) : null
              }
              onSaleActive={setOfflineSaleActive}
              trailingActions={drawer.endShiftButton}
            />
          )
        }
      </CashDrawerGate>
    );
  }

  if (tenantPhase === "loading" || tenantPhase === "idle")
    return <CenteredState title={t("pos.state.loadingBiz")} body={t("pos.state.loadingBizBody")} />;
  if (tenantPhase === "empty")
    return (
      <BlockedState
        title={t("pos.state.noBiz")}
        body={t("pos.state.noBizBody")}
        onSignOut={signOut}
      />
    );
  if (tenantPhase === "error" && tenantError)
    return (
      <ErrorState
        error={tenantError}
        onRetry={() => setBootstrapNonce((value) => value + 1)}
        onSignOut={signOut}
        onUseOffline={offlineReadiness.ready ? switchToOffline : undefined}
      />
    );
  if (tenantPhase === "choosing") {
    return (
      <SelectionState
        eyebrow={t("pos.state.authorizedBiz")}
        title={t("pos.state.chooseBiz")}
        options={tenants.map((tenant) => ({ id: tenant.tenantId, label: tenant.tenantName }))}
        onSelect={chooseTenant}
        onSignOut={signOut}
      />
    );
  }
  if (contextPhase === "loading" || contextPhase === "idle")
    return <CenteredState title={t("pos.state.loadingReg")} body={t("pos.state.loadingRegBody")} />;
  if (contextPhase === "empty")
    return (
      <BlockedState
        title={t("pos.state.noReg")}
        body={t("pos.state.noRegBody")}
        onSignOut={signOut}
      />
    );
  if (contextPhase === "error" && contextError)
    return (
      <ErrorState
        error={contextError}
        onRetry={() => setContextNonce((value) => value + 1)}
        onSignOut={signOut}
        onUseOffline={offlineReadiness.ready ? switchToOffline : undefined}
      />
    );
  if (contextPhase === "choosing") {
    return (
      <SelectionState
        eyebrow={t("pos.state.sellingContext")}
        title={t("pos.state.chooseReg")}
        options={registers.map((item) => ({
          id: item.registerId,
          label: `${item.registerName} — ${item.branchName}`,
        }))}
        onSelect={chooseRegister}
        onSignOut={signOut}
      />
    );
  }
  if (!register || !tenantClient)
    return (
      <CenteredState title={t("pos.state.loadingReg1")} body={t("pos.state.loadingReg1Body")} />
    );

  if (saleState.phase === "success")
    return (
      <SaleReceipt
        receipt={saleState.receipt}
        identity={identity}
        cashierName={operator?.name ?? auth.displayName ?? null}
        customerName={saleCustomerName}
        onNewSale={finishAcceptedSale}
      />
    );

  const selectedProduct =
    products.find((product) => product.productId === selectedProductId) ?? null;

  // Per-variant remaining (projected) quantity, surfaced in the variant dialog. The projection is the
  // offline-advisory on-hand minus anything pending sync; when it is empty the dialog shows the
  // variant without a stock figure rather than blocking the sale.
  const stockByVariant = stockLoaded
    ? new Map(
        products.flatMap((product) =>
          product.variants.map(
            (variant) => [variant.variantId, connectedStock.get(variant.variantId) ?? 0] as const,
          ),
        ),
      )
    : new Map(projectedInventory.map((item) => [item.variantId, item.projectedAvailable]));

  // A scan (exact SKU/barcode + Enter) rings the variant straight up without opening the picker, so
  // the next scan can follow immediately.
  function addScannedVariant(variant: SellableVariant) {
    if (locked) return;
    addToCart(variant);
    setSelectedProductId(null);
  }
  const submitting = saleState.phase === "submitting";
  const recovering = saleState.phase === "recovering";
  const ambiguous = saleState.phase === "ambiguous";
  // While a sale is in-flight, recovering, or its result is uncertain, the cart is locked: the
  // durable command is the source of truth and must be resolved (retried) before any edit.
  const locked = submitting || recovering || ambiguous;
  const online = syncStatus.networkOnline && serverReachable;
  const discountShown =
    discountOpen || appliedCode !== null || manualDiscount !== null || discountError !== null;
  const promotion = quote?.promotion ?? null;
  const codeStatus = quote?.codeStatus ?? "none";

  const offlineDetail = offlineReadiness.ready
    ? t("pos.offlineReadyStrip", {
        status: t(syncLabel(syncStatus)),
        count: waitingSyncCount(syncStatus),
      })
    : t("pos.offlineUnavailable", { message: offlineReadiness.message });
  // The register identity + connection state live in the app header row (no separate strip), so the
  // catalog and cart get the full height. Long status details are kept in tooltips.
  const posHeaderStart = (
    <div className="register-bar">
      <div
        className="register-bar__identity"
        title={`${register.branchName} · ${register.defaultInventoryLocationName}`}
      >
        <strong>{register.registerName}</strong>
        <span>{register.branchName}</span>
      </div>
      <span className={`status-chip ${online ? "status-chip--good" : "status-chip--bad"}`}>
        <span className="status-chip__dot" aria-hidden="true" />
        {online
          ? t("pos.connected")
          : syncStatus.networkOnline
            ? t("pos.serverUnreachable")
            : t("pos.disconnected")}
      </span>
      <span
        className={`status-chip ${offlineReadiness.ready ? "status-chip--quiet" : "status-chip--warn"}`}
        title={offlineDetail}
        role="status"
        aria-label={offlineDetail}
      >
        {offlineReadiness.ready ? (
          <>
            {offlineDetail}
            <OfflineRunwayNote readiness={offlineReadiness} />
          </>
        ) : (
          t("pos.offlineOff")
        )}
      </span>
    </div>
  );
  const posHeaderActions = (
    <div className="operator-actions">
      <div className="header-group">
        <AttendanceClock
          client={tenantClient}
          branchId={register.branchId}
          disabled={returnLocked}
          offline={typeof window === "undefined" ? undefined : window.offline}
          networkOnline={syncStatus.networkOnline}
          offlineReady={offlineReadiness.ready}
        />
        {capabilities.staff ? (
          <TeamClock
            client={tenantClient}
            tenantId={tenantId!}
            branchId={register.branchId}
            disabled={returnLocked}
            offline={typeof window === "undefined" ? undefined : window.offline}
            networkOnline={syncStatus.networkOnline}
            offlineReady={offlineReadiness.ready}
          />
        ) : null}
      </div>
      <div className="header-group">
        {registers.length > 1 ? (
          <Select
            ariaLabel={t("pos.register")}
            className="operator-actions__select"
            value={register.registerId}
            onChange={(value) => chooseRegister(value)}
            disabled={locked || returnLocked}
            options={registers.map((item) => ({
              value: item.registerId,
              label: item.registerName,
            }))}
          />
        ) : null}
        {offlineReadiness.ready ? (
          <button
            className="button button--quiet"
            onClick={switchToOffline}
            disabled={locked || returnLocked}
          >
            {t("pos.workOffline")}
          </button>
        ) : null}
        <button
          className="button button--quiet"
          disabled={returnLocked || submitting}
          onClick={() => setShowReturns((value) => !value)}
        >
          {showReturns ? t("pos.closeReturns") : t("pos.returns")}
        </button>
        <button className="button button--quiet" onClick={() => setPastSalesOpen(true)}>
          {t("pos.pastSales")}
        </button>
      </div>
    </div>
  );

  const posContent = (
    <div className="pos-shell">
      {needsCommissioning(offlineReadiness) ? (
        <div className="commissioning-strip" role="status">
          {t("pos.commissionOfflinePrompt")}
        </div>
      ) : null}
      {offlineActionMessage ? (
        <div className="operation-message" role="status">
          {offlineActionMessage}
        </div>
      ) : null}
      {syncStatus.needsReconciliation + syncStatus.blocked > 0 ? (
        <div className="attention-strip" role="status">
          {t("pos.needAttention", { count: syncStatus.needsReconciliation + syncStatus.blocked })}
        </div>
      ) : null}

      {/* Returns take over the till area as their own screen (the sale underneath keeps its cart and
          catalog state, just hidden) instead of squeezing the catalog and cart. */}
      {showReturns && tenantClient && client ? (
        <div className="returns-screen">
          <div className="returns-screen__bar">
            <button
              type="button"
              className="back-chip"
              disabled={returnLocked}
              onClick={() => setShowReturns(false)}
            >
              <Icons.chevronBack />
              {t("pos.backToSale")}
            </button>
          </div>
          <ReturnDesk
            key={`${auth.sessionId}:${tenantId}:${registerId}`}
            client={tenantClient}
            health={client.getHealth}
            register={register}
            onLocked={setReturnLocked}
            getToken={auth.getToken}
            bridge={returnsBridge}
            offline={offlineBridge}
            needsApproval={Boolean(business?.requireRefundApproval) && operator?.role !== "admin"}
            canReturnOnline={operator === null || operator.role === "admin"}
          />
        </div>
      ) : null}

      <div className={`workspace${showReturns ? " workspace--hidden" : ""}`}>
        <section className="catalog-panel">
          <div className="section-heading">
            <h2>{t("pos.products")}</h2>
            <span className="currency-pill">
              {currencySymbol(register.sellingCurrency, locale)}
            </span>
          </div>
          <CatalogBrowser
            products={products}
            stockByVariant={stockByVariant}
            currency={register.sellingCurrency}
            disabled={catalogPhase !== "ready"}
            captureKeys={!locked && !showReturns && !payOpen}
            selectedProductId={selectedProductId}
            onSelectProduct={setSelectedProductId}
            onScanMatch={addScannedVariant}
            status={
              <>
                {catalogPhase === "loading" ? (
                  <InlineState>{t("pos.loadingPrices")}</InlineState>
                ) : null}
                {catalogPhase === "empty" ? <InlineState>{t("pos.noSellable")}</InlineState> : null}
                {catalogPhase === "error" && catalogError ? (
                  <>
                    <InlineError
                      error={catalogError}
                      onRetry={() => setCatalogNonce((value) => value + 1)}
                    />
                    {offlineReadiness.ready ? (
                      <button className="button" onClick={switchToOffline}>
                        {t("pos.useOfflineCatalog")}
                      </button>
                    ) : null}
                  </>
                ) : null}
              </>
            }
          />
          {selectedProduct ? (
            <VariantDialog
              product={selectedProduct}
              stockByVariant={
                new Map(
                  [...stockByVariant].map(([id, quantity]) => [
                    id,
                    Math.max(
                      0,
                      quantity - (cart.find((line) => line.variantId === id)?.quantity ?? 0),
                    ),
                  ]),
                )
              }
              submitting={submitting}
              onAdd={addToCart}
              onClose={() => setSelectedProductId(null)}
            />
          ) : null}
        </section>

        <aside className="checkout-panel">
          <div className="cart-head">
            <div className="cart-head__title">
              <h2>{t("cashier.cart")}</h2>
              <span className="cart-head__count">
                {cart.length === 1
                  ? t("cashier.lineOne")
                  : t("cashier.lines", { count: cart.length })}
              </span>
            </div>
            <div className="cart-head__actions">
              <ClearCartButton
                disabled={cart.length === 0 || locked}
                onClear={() => {
                  if (!locked) resetTransaction();
                }}
              />
              <button
                className="chip-button"
                disabled={cart.length === 0 || locked}
                onClick={() => setHoldOpen(true)}
              >
                {t("cashier.holdCart")}
              </button>
              <button
                className="chip-button"
                onClick={() => {
                  if (registerId) setHeldCarts(listHeldCarts(registerId));
                  setHeldCartsOpen(true);
                }}
              >
                {t("cashier.heldCarts")}
              </button>
            </div>
          </div>
          <div className="cart-body">
            {cart.length === 0 ? (
              <InlineState>{t("cashier.cartEmpty")}</InlineState>
            ) : (
              <div className="cart-lines">
                {cart.map((line) => (
                  <div
                    className={`cart-item${lastAdded?.variantId === line.variantId ? " cart-item--new" : ""}`}
                    key={line.variantId}
                    ref={lastAdded?.variantId === line.variantId ? lastLineRef : undefined}
                  >
                    <div className="cart-item__top">
                      <strong title={t("cashier.sku", { sku: line.sku })}>{line.label}</strong>
                      <button
                        className="cart-item__remove"
                        aria-label={t("pos.removeLine", { label: line.label })}
                        title={t("cashier.remove")}
                        disabled={submitting}
                        onClick={() => changeCart((current) => removeLine(current, line.variantId))}
                      >
                        <Icons.trash />
                      </button>
                    </div>
                    <div className="cart-item__bottom">
                      <div className="qty-stepper">
                        <button
                          type="button"
                          aria-label={t("cashier.decreaseQty", { label: line.label })}
                          disabled={submitting || line.quantity <= 1}
                          onClick={() =>
                            changeCart((current) =>
                              updateQuantity(current, line.variantId, line.quantity - 1),
                            )
                          }
                        >
                          <Icons.minus />
                        </button>
                        <input
                          aria-label={t("cashier.qtyFor", { label: line.label })}
                          type="number"
                          min="1"
                          max={stockLoaded ? (connectedStock.get(line.variantId) ?? 0) : undefined}
                          step="1"
                          value={line.quantity}
                          disabled={submitting}
                          // Prevent the scroll wheel from silently changing the quantity while the
                          // cashier scrolls the page.
                          onWheel={(event) => event.currentTarget.blur()}
                          onChange={(event) => {
                            const next = Number(event.target.value);
                            if (stockLoaded && next > (connectedStock.get(line.variantId) ?? 0))
                              return;
                            changeCart((current) => updateQuantity(current, line.variantId, next));
                          }}
                        />
                        <button
                          type="button"
                          aria-label={t("cashier.increaseQty", { label: line.label })}
                          disabled={
                            submitting ||
                            (stockLoaded &&
                              line.quantity >= (connectedStock.get(line.variantId) ?? 0))
                          }
                          onClick={() =>
                            changeCart((current) =>
                              updateQuantity(current, line.variantId, line.quantity + 1),
                            )
                          }
                        >
                          <Icons.plus />
                        </button>
                      </div>
                      <span className="cart-item__unit">
                        ×{" "}
                        {formatMoney(
                          line.displayedUnitPriceMinor,
                          register.sellingCurrency,
                          locale,
                        )}
                      </span>
                      <strong className="cart-item__total">
                        {formatMoney(
                          line.quantity * line.displayedUnitPriceMinor,
                          register.sellingCurrency,
                          locale,
                        )}
                      </strong>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          {heldCartsOpen ? (
            <HeldCartsPanel
              carts={heldCarts}
              currency={register.sellingCurrency}
              canResume={cart.length === 0 && !locked}
              onResume={resumeHeldCart}
              onDelete={(id) => {
                removeHeldCart(register.registerId, id);
                setHeldCarts(listHeldCarts(register.registerId));
              }}
              onClose={() => setHeldCartsOpen(false)}
            />
          ) : null}
          <div className="promotion-panel">
            {!discountShown ? (
              <button
                type="button"
                className="chip-button promotion-panel__open"
                disabled={locked || cart.length === 0}
                onClick={() => setDiscountOpen(true)}
              >
                + {t("pos.addDiscount")}
              </button>
            ) : null}
            <div className="promotion-code-row" hidden={!discountShown}>
              <label className="promotion-code-field">
                <input
                  aria-label={t("pos.promotionCode")}
                  placeholder={t("pos.voucherPlaceholder")}
                  type="text"
                  autoComplete="off"
                  value={codeDraft}
                  disabled={locked || appliedCode !== null}
                  onChange={(event) => setCodeDraft(event.target.value)}
                />
              </label>
              {appliedCode === null ? (
                <button
                  className="button"
                  onClick={applyPromotionCode}
                  disabled={locked || codeDraft.trim() === ""}
                >
                  {t("pos.apply")}
                </button>
              ) : (
                <button
                  className="button button--quiet"
                  onClick={removePromotionCode}
                  disabled={submitting}
                >
                  {t("cashier.remove")}
                </button>
              )}
            </div>
            <div className="manual-discount-row" hidden={!discountShown}>
              <div
                className="segmented manual-discount-kind"
                role="radiogroup"
                aria-label={t("pos.discountType")}
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={discountKind === "percentage"}
                  className={discountKind === "percentage" ? "is-active" : undefined}
                  disabled={locked || manualDiscount !== null}
                  onClick={() => {
                    setDiscountKind("percentage");
                    setDiscountError(null);
                  }}
                >
                  %
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={discountKind === "fixed_amount"}
                  className={discountKind === "fixed_amount" ? "is-active" : undefined}
                  disabled={locked || manualDiscount !== null}
                  onClick={() => {
                    setDiscountKind("fixed_amount");
                    setDiscountError(null);
                  }}
                >
                  {currencySymbol(register.sellingCurrency, locale)}
                </button>
              </div>
              <label className="promotion-code-field">
                <input
                  aria-label={t("pos.instantDiscount")}
                  placeholder={
                    discountKind === "percentage"
                      ? t("pos.discountPercentPlaceholder")
                      : t("pos.discountAmountPlaceholder")
                  }
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={
                    manualDiscount === null
                      ? discountDraft
                      : manualDiscount.kind === "percentage"
                        ? `${manualDiscount.percentBp / 100}%`
                        : formatMoney(manualDiscount.amountMinor, register.sellingCurrency, locale)
                  }
                  disabled={locked || manualDiscount !== null || cart.length === 0}
                  onChange={(event) => {
                    setDiscountDraft(event.target.value);
                    setDiscountError(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") applyManualDiscount();
                  }}
                />
              </label>
              {manualDiscount === null ? (
                <button
                  className="button"
                  aria-label={t("pos.applyDiscount")}
                  onClick={applyManualDiscount}
                  disabled={locked || cart.length === 0 || discountDraft.trim() === ""}
                >
                  {t("pos.apply")}
                </button>
              ) : (
                <button
                  className="button button--quiet"
                  aria-label={t("pos.removeDiscount")}
                  onClick={removeManualDiscount}
                  disabled={submitting}
                >
                  {t("cashier.remove")}
                </button>
              )}
            </div>
            {discountError ? (
              <p className="promotion-note promotion-note--error" role="alert">
                {discountError}
              </p>
            ) : null}
            {quoteState.status === "loading" ? (
              <p className="inline-state" role="status">
                {t("pos.updatingTotal")}
              </p>
            ) : null}
            {quoteState.status === "error" ? (
              <div className="notice notice--warning" role="status">
                <span>
                  {quoteState.error.kind === "network"
                    ? t("pos.promotionsNeedConnection")
                    : quoteState.error.code === "BRAND_NOT_AVAILABLE_AT_BRANCH"
                      ? t("pos.brandNotAvailableAtBranch")
                      : quoteState.error.code === "MANUAL_DISCOUNT_OUT_OF_RANGE"
                        ? t("pos.discountTooBig")
                        : quoteState.error.message || t("pos.pricingUnavailable")}
                </span>
                {quoteState.error.retryable ||
                (quoteState.error.kind === "network" && offlineReadiness.ready) ? (
                  <div className="button-row">
                    {quoteState.error.retryable ? (
                      <button
                        className="button button--quiet"
                        onClick={() => setQuoteNonce((value) => value + 1)}
                      >
                        {quoteState.error.kind === "network"
                          ? t("pos.reconnect")
                          : t("pos.retryPricing")}
                      </button>
                    ) : null}
                    {quoteState.error.kind === "network" && offlineReadiness.ready ? (
                      <button className="button button--quiet" onClick={switchToOffline}>
                        {t("pos.continueOfflinePrices")}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
            {appliedCode !== null && quoteReady && codeStatus === "invalid" ? (
              <p className="promotion-note promotion-note--error" role="status">
                {t("pos.codeUnavailable", { code: appliedCode })}
              </p>
            ) : null}
            {promotion ? (
              <p className="promotion-note" role="status">
                {promotion.activation === "automatic"
                  ? t("pos.automaticPromotion")
                  : t("pos.codeApplied")}
                : <strong>{promotion.name}</strong>
                {promotion.code ? ` (${promotion.code})` : ""} · −
                {formatMoney(promotion.discountTotalMinor, register.sellingCurrency, locale)}
                {appliedCode !== null &&
                codeStatus === "valid" &&
                promotion.activation === "automatic"
                  ? t("pos.betterAutoPromotion")
                  : ""}
              </p>
            ) : null}
          </div>
          {discountMinor + manualDiscountMinor > 0 ? (
            <div className="total-row">
              <span>{t("pos.grossSubtotal")}</span>
              <strong>{formatMoney(grossMinor, register.sellingCurrency, locale)}</strong>
            </div>
          ) : null}
          {discountMinor > 0 ? (
            <div className="total-row total-row--discount">
              <span>{t("pos.promotionDiscount")}</span>
              <strong>−{formatMoney(discountMinor, register.sellingCurrency, locale)}</strong>
            </div>
          ) : null}
          {manualDiscountMinor > 0 ? (
            <div className="total-row total-row--discount">
              <span>
                {t("pos.instantDiscount")}
                {manualDiscount?.kind === "percentage"
                  ? ` (${manualDiscount.percentBp / 100}%)`
                  : ""}
              </span>
              <strong>−{formatMoney(manualDiscountMinor, register.sellingCurrency, locale)}</strong>
            </div>
          ) : null}
          {approvalMissing ? (
            <p className="promotion-note approval-note" role="status">
              <span>{t("mgrApproval.needed")}</span>
              <button
                type="button"
                className="chip-button"
                disabled={locked}
                onClick={() => setAskingDiscountApproval(true)}
              >
                {t("mgrApproval.askNow")}
              </button>
            </p>
          ) : discountApproval ? (
            <p className="promotion-note" role="status">
              {t("mgrApproval.approvedBy", { name: discountApproval.approverName ?? "—" })}
            </p>
          ) : null}
          <div className="total-row total-row--due">
            <span>{t("pay.amountDue")}</span>
            <strong>{formatMoney(netMinor, register.sellingCurrency, locale)}</strong>
          </div>
          {priceConfirmationRequired ? (
            <div className="notice notice--warning" role="alert">
              <strong>{t("pos.pricingChanged")}</strong>
              <span>
                {priceChangedTotal === null
                  ? t("pos.pricingChangedGeneric")
                  : t("pos.serverReports", {
                      amount: formatMoney(priceChangedTotal, register.sellingCurrency, locale),
                    })}
              </span>
              <button
                className="button button--warning"
                disabled={priceRefreshPending}
                onClick={() => {
                  if (priceRefreshPending) return;
                  setPriceConfirmationRequired(false);
                  setPriceChangedTotal(null);
                  executor.invalidate();
                }}
              >
                {priceRefreshPending ? t("pos.refreshingPrices") : t("pos.confirmUpdated")}
              </button>
            </div>
          ) : null}
          {localError ? (
            <div className="notice notice--error" role="alert">
              {localError}
            </div>
          ) : null}
          {saleState.phase === "error" ? (
            <div className="notice notice--error" role="alert">
              <strong>{t("pos.saleFailed")}</strong>
              <span>{saleState.error.message || t("pos.saleFailedBody")}</span>
              {/* The code stays available for support, but is not the headline. */}
              <small className="error-ref">
                {t("common.errorRef")} <code>{saleState.error.code}</code>
              </small>
            </div>
          ) : null}
          {ambiguous ? (
            <div className="notice notice--warning" role="alert">
              <strong>{t("pos.saleUnknown")}</strong>
              <span>{t("pos.saleUnknownBody")}</span>
              <button className="button button--warning" onClick={() => executor.retry()}>
                {t("pos.retrySame")}
              </button>
            </div>
          ) : null}
          {/* F12 = Take payment (only when the button itself is enabled). */}
          <KeyShortcut
            keyName="F12"
            onTrigger={() => {
              if (
                cart.length === 0 ||
                locked ||
                priceConfirmationRequired ||
                showReturns ||
                !quoteReady
              )
                return;
              openPayment();
            }}
          />
          <button
            className="button button--complete"
            disabled={
              cart.length === 0 || locked || priceConfirmationRequired || showReturns || !quoteReady
            }
            onClick={openPayment}
          >
            {submitting
              ? t("pay.completing")
              : recovering
                ? t("pos.recoveringSale")
                : t("cashier.takePayment")}
            {!submitting && !recovering ? (
              <kbd className="key-hint" aria-hidden="true">
                F12
              </kbd>
            ) : null}
          </button>
          {holdOpen ? (
            <HoldCartDialog onHold={holdCurrentCart} onCancel={() => setHoldOpen(false)} />
          ) : null}
          {pastSalesOpen ? (
            <PastSales
              client={tenantClient}
              branchId={register.branchId}
              identity={identity}
              onClose={() => setPastSalesOpen(false)}
            />
          ) : null}
          {askingDiscountApproval && approvalMissing ? (
            <ApprovalDialog
              client={tenantClient}
              registerId={register.registerId}
              kind="discount"
              // The whole cut the manager is agreeing to, voucher included, on this exact cart.
              detail={t("mgrApproval.discountTotal", {
                amount: formatMoney(
                  discountMinor + manualDiscountMinor,
                  register.sellingCurrency,
                  locale,
                ),
                total: formatMoney(grossMinor, register.sellingCurrency, locale),
              })}
              amountMinor={manualDiscountMinor}
              onApproved={acceptDiscountApproval}
              onCancel={() => setAskingDiscountApproval(false)}
            />
          ) : null}
          {payOpen ? (
            <PayModal
              netMinor={netMinor}
              currency={register.sellingCurrency}
              submitting={submitting}
              onConfirm={completeSale}
              onCancel={() => setPayOpen(false)}
              draft={payDraft}
              onDraftChange={setPayDraft}
              lookupCustomer={(phone) =>
                tenantClient.lookupCustomerByPhone(phone).then((result) => result.customer)
              }
              searchCustomers={(term) =>
                tenantClient.listCustomers({ search: term, limit: 6 }).then((result) =>
                  result.items.map((item) => ({
                    id: item.id,
                    name: item.name,
                    phone: item.phone,
                  })),
                )
              }
            />
          ) : null}
        </aside>
      </div>
    </div>
  );

  const activeSection = SECTIONS.find((item) => item.id === section) ?? SECTIONS[0];
  // Shared offline-status banner for every management desk. The cashier (`pos`) owns its own richer
  // sync UI, so it is excluded here; all other desks get the one honest banner derived from the
  // single authoritative signal (networkOnline + offlineReadiness + the durable sync summary).
  const deskProfile = section === "pos" ? undefined : DESK_OFFLINE_PROFILES[section];
  const deskBanner = deskProfile ? (
    <OfflineDeskBanner
      capability={deskProfile.capability}
      reasonKey={deskProfile.reasonKey}
      networkOnline={syncStatus.networkOnline}
      readiness={offlineReadiness}
      sync={syncStatus}
    />
  ) : null;
  // ADR-042 §9: generic offline requests (inventory, suppliers, staff, settings) are out of scope and no
  // longer offered on any desk.
  // The selling screen waits for the drawer count; the other desks stay reachable.
  return (
    <CashDrawerGate
      bridge={cashDrawerBridge}
      registerId={register.registerId}
      currency={register.sellingCurrency}
      operator={{
        membershipId: operator?.id ?? auth.userId ?? null,
        name: operator?.name ?? auth.displayName ?? t("pos.operator"),
      }}
      client={tenantClient}
      online={syncStatus.networkOnline}
      disabled={locked || returnLocked || cart.length > 0}
    >
      {(drawer) => (
        <AppShell
          sections={visibleSections}
          active={section}
          onNavigate={handleNavigate}
          userName={operator?.name ?? auth.displayName ?? t("pos.operator")}
          onSignOut={() => void signOut()}
          signOutDisabled={locked || returnLocked}
          headerStart={section === "pos" ? posHeaderStart : undefined}
          headerActions={
            section === "pos" ? (
              drawer.endShiftButton ? (
                <>
                  {posHeaderActions}
                  {drawer.endShiftButton}
                </>
              ) : (
                posHeaderActions
              )
            ) : undefined
          }
          badges={onlineToFulfil ? { website: onlineToFulfil } : undefined}
          printBrand={register?.branch.displayName ?? register?.branchName}
        >
          {deskBanner ? <div className="desk-preamble">{deskBanner}</div> : null}
          {section === "pos" ? (
            (drawer.openScreen ?? posContent)
          ) : section === "orders" ? (
            <OrdersDesk
              client={tenantClient}
              identity={identity}
              initialOrderId={orderVisit?.orderId ?? null}
              onBackToCustomer={
                orderVisit
                  ? () => {
                      handleNavigate("customers");
                      setReturnCustomerId(orderVisit.customerId);
                    }
                  : undefined
              }
            />
          ) : section === "inventory" ? (
            <InventoryDesk client={tenantClient} canEditThreshold={capabilities.settings} />
          ) : section === "customers" ? (
            <CustomersDesk
              client={tenantClient}
              currency={register.sellingCurrency}
              identity={identity}
              registerId={register.registerId}
              initialCustomerId={returnCustomerId}
              onOpenOrder={
                capabilities.orders
                  ? (orderId, customerId) => {
                      handleNavigate("orders");
                      setOrderVisit({ orderId, customerId });
                    }
                  : undefined
              }
            />
          ) : section === "vouchers" ? (
            <VouchersDesk client={tenantClient} currency={register.sellingCurrency} />
          ) : section === "website" ? (
            // Online-only: the desk reads/writes the server-authoritative storefront, so it is not offered offline.
            syncStatus.networkOnline ? (
              <WebsiteDesk
                client={tenantClient}
                onOpenVouchers={
                  capabilities.vouchers ? () => handleNavigate("vouchers") : undefined
                }
              />
            ) : (
              <main className="staff-shell">
                <div className="notice" role="status" data-testid="website-offline-disabled">
                  {t("desk.websiteOffline")}
                </div>
              </main>
            )
          ) : section === "staff" ? (
            <StaffWorkspace
              client={tenantClient}
              currency={register.sellingCurrency}
              branchId={register.branchId}
              rosterBridge={posAuthBridge}
              operator={operator}
            />
          ) : section === "suppliers" ? (
            // ADR-042 §2: the Suppliers section is disabled offline (no reads or writes are attempted).
            syncStatus.networkOnline ? (
              <SuppliersDesk client={tenantClient} />
            ) : (
              <main className="staff-shell">
                <div className="notice" role="status" data-testid="suppliers-offline-disabled">
                  {t("desk.suppliersOffline")}
                </div>
              </main>
            )
          ) : section === "reports" ? (
            <ReportsDesk client={tenantClient} />
          ) : section === "activity" ? (
            <ActivityWorkspace client={tenantClient} online={syncStatus.networkOnline} />
          ) : section === "review" ? (
            <ReviewDesk
              client={tenantClient}
              registerId={registerId}
              syncStatus={syncStatus}
              bridge={offlineBridge}
            />
          ) : section === "settings" ? (
            <SettingsDesk
              client={tenantClient}
              currency={register.sellingCurrency}
              posAuthBridge={posAuthBridge}
              operator={operator}
              identity={identity}
              onBusinessSaved={refreshContext}
            />
          ) : (
            <PlaceholderSection section={activeSection} />
          )}
        </AppShell>
      )}
    </CashDrawerGate>
  );
}

// Non-authoritative "how long can we sell offline" note for the connected sync strip. A low runway is
// tinted and also drives the opportunistic auto-refresh above; the title carries the exact instant.
function CenteredState({ title, body }: { title: string; body: string }) {
  return (
    <main className="state-shell">
      <section className="state-card">
        <div className="spinner" />
        <h1>{title}</h1>
        <p>{body}</p>
      </section>
    </main>
  );
}

function BlockedState({
  title,
  body,
  onSignOut,
}: {
  title: string;
  body: string;
  onSignOut: () => Promise<void>;
}) {
  const { t } = useI18n();
  return (
    <main className="state-shell">
      <section className="state-card">
        <p className="eyebrow">{t("pos.state.sellingUnavailable")}</p>
        <h1>{title}</h1>
        <p>{body}</p>
        <button className="button" onClick={() => void onSignOut()}>
          {t("nav.signOut")}
        </button>
      </section>
    </main>
  );
}

function ErrorState({
  error,
  onRetry,
  onSignOut,
  onUseOffline,
}: {
  error: CommerceErrorView;
  onRetry: () => void;
  onSignOut: () => Promise<void>;
  onUseOffline?: () => void;
}) {
  const { t } = useI18n();
  return (
    <main className="state-shell">
      <section className="state-card">
        <h1>{t("pos.state.unableContinue")}</h1>
        <p>{error.message}</p>
        <small className="error-ref">
          {t("common.errorRef")} <code>{error.code}</code>
        </small>
        <div className="button-row">
          <button className="button" onClick={onRetry}>
            {t("common.retry")}
          </button>
          {onUseOffline ? (
            <button className="button" onClick={onUseOffline}>
              {t("pos.useOfflineMode")}
            </button>
          ) : null}
          <button className="button button--quiet" onClick={() => void onSignOut()}>
            {t("nav.signOut")}
          </button>
        </div>
      </section>
    </main>
  );
}

function SelectionState({
  eyebrow,
  title,
  options,
  onSelect,
  onSignOut,
}: {
  eyebrow: string;
  title: string;
  options: readonly { id: string; label: string }[];
  onSelect: (id: string) => void;
  onSignOut: () => Promise<void>;
}) {
  const { t } = useI18n();
  return (
    <main className="state-shell">
      <section className="state-card state-card--wide">
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <div className="selection-list">
          {options.map((option) => (
            <button
              className="selection-button"
              key={option.id}
              onClick={() => onSelect(option.id)}
            >
              {option.label}
              <span>{t("pos.continue")}</span>
            </button>
          ))}
        </div>
        <button className="button button--quiet" onClick={() => void onSignOut()}>
          {t("nav.signOut")}
        </button>
      </section>
    </main>
  );
}

function InlineState({ children }: { children: ReactNode }) {
  return <p className="inline-state">{children}</p>;
}

function InlineError({ error, onRetry }: { error: CommerceErrorView; onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="notice notice--error" role="alert">
      <strong>{error.code}</strong>
      <span>{error.message}</span>
      <button className="button button--quiet" onClick={onRetry}>
        {t("common.retry")}
      </button>
    </div>
  );
}
