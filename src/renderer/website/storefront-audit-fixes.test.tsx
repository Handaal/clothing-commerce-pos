// @vitest-environment jsdom

import { ApiHttpError } from "@shifted/clothing-commerce-sdk";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../shell/i18n";
import { ToastProvider } from "../shell/Toast";
import { DeliveryPanel } from "./DeliveryPanel";
import { HomePagePanel } from "./HomePagePanel";
import { ReturnRequestsPanel, SignupsPanel } from "./RequestsPanels";
import { SalesPanel } from "./SalesPanel";

// Storefront-control audit (2026-12-07) fixes in the POS Website desk: the website brand is the one
// opened and labelled, stale home-page saves are refused, overlapping sales warn, completing a return
// says it moves no stock/money, approved returns can still be declined, sign-ups can be removed.

afterEach(cleanup);

const NOW = "2026-12-07T10:00:00.000Z";
const SAHARA = "11111111-1111-4111-8111-1111111111a1";
const DEV = "11111111-1111-4111-8111-1111111111b2";

function wrap(node: React.ReactNode) {
  return render(
    <I18nProvider>
      <ToastProvider>{node}</ToastProvider>
    </I18nProvider>,
  );
}

function settings(brandId: string, isWebsiteBrand: boolean) {
  return {
    tenantId: "t",
    brandId,
    inventoryLocationId: "l",
    currency: "EGP",
    codEnabled: true,
    isWebsiteBrand,
  };
}

describe("DeliveryPanel website brand", () => {
  it("opens the brand the website sells under, even when it is not first by id", async () => {
    const getStorefrontDeliverySettings = vi.fn().mockResolvedValue({
      brandId: DEV,
      currency: "EGP",
      freeDeliveryThresholdMinor: null,
      zones: [],
    });
    const client = {
      listStorefrontSettings: vi
        .fn()
        .mockResolvedValue({ items: [settings(SAHARA, false), settings(DEV, true)] }),
      listBrands: vi.fn().mockResolvedValue({
        items: [
          { id: SAHARA, displayName: "Sahara Knitwear" },
          { id: DEV, displayName: "Dev Threads" },
        ],
      }),
      getStorefrontDeliverySettings,
      updateStorefrontDeliverySettings: vi.fn(),
    } as never;
    wrap(<DeliveryPanel client={client} canManage />);
    await waitFor(() => expect(getStorefrontDeliverySettings).toHaveBeenCalledWith(DEV));
    const tabs = screen.getAllByRole("button", { pressed: true });
    expect(tabs[0].textContent).toContain("Dev Threads");
    expect(tabs[0].textContent).toContain("On the website");
    expect(screen.queryByTestId("website-not-live-brand")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Sahara Knitwear" }));
    expect(await screen.findByTestId("website-not-live-brand")).toBeTruthy();
  });
});

describe("HomePagePanel version check", () => {
  it("sends the loaded version and asks to reload when someone else saved first", async () => {
    const content = {
      hero: {
        eyebrow: null,
        title: "Hello",
        subtitle: null,
        ctaLabel: null,
        ctaHref: null,
        image: null,
      },
      featuredHeading: null,
      featuredProductIds: [],
      featuredCollectionIds: [],
      updatedAt: "2026-12-07T09:00:00.000Z",
    };
    const updateStorefrontContent = vi
      .fn()
      .mockRejectedValue(
        new ApiHttpError("changed", 409, "STOREFRONT_CONTENT_CHANGED", null as never),
      );
    const getStorefrontContent = vi.fn().mockResolvedValue(content);
    const client = {
      getStorefrontContent,
      updateStorefrontContent,
      createStorefrontHeroImageIntent: vi.fn(),
      listProducts: vi.fn().mockResolvedValue({
        items: [],
        pageInfo: { hasMore: false, nextCursor: null },
      }),
      listCollections: vi.fn().mockResolvedValue({ collections: [] }),
    } as never;
    wrap(<HomePagePanel client={client} />);
    fireEvent.change(await screen.findByTestId("website-hero-title"), {
      target: { value: "Winter" },
    });
    fireEvent.click(screen.getByTestId("website-home-save"));
    await waitFor(() => expect(updateStorefrontContent).toHaveBeenCalledTimes(1));
    expect(updateStorefrontContent.mock.calls[0][0]).toMatchObject({
      expectedUpdatedAt: "2026-12-07T09:00:00.000Z",
    });
    const stale = await screen.findByTestId("website-home-stale");
    fireEvent.click(within(stale).getByRole("button", { name: "Reload latest" }));
    await waitFor(() => expect(getStorefrontContent).toHaveBeenCalledTimes(2));
  });
});

describe("SalesPanel overlap + never-free note", () => {
  it("warns before saving a sale that overlaps a live one, then saves anyway", async () => {
    const live = {
      id: "55555555-5555-4555-8555-555555555555",
      name: "Summer",
      status: "active",
      benefitType: "percentage",
      benefitPercentBp: 2000,
      benefitAmountMinor: null,
      benefitCurrency: null,
      scope: "all",
      collectionId: null,
      productIds: [],
      startsAt: null,
      endsAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    };
    const createSale = vi.fn().mockResolvedValue({ ...live, id: "new", name: "Weekend" });
    const client = {
      listSales: vi.fn().mockResolvedValue({ items: [live] }),
      listCollections: vi.fn().mockResolvedValue({ collections: [] }),
      createSale,
    } as never;
    wrap(<SalesPanel client={client} canManage />);
    await screen.findByTestId(`website-sale-${live.id}`);
    fireEvent.click(screen.getByTestId("website-sale-new"));
    fireEvent.change(screen.getByTestId("website-sale-name"), { target: { value: "Weekend" } });
    fireEvent.change(screen.getByTestId("website-sale-value"), { target: { value: "10" } });
    fireEvent.click(screen.getByTestId("website-sale-submit"));
    const warning = await screen.findByTestId("website-sale-conflict");
    expect(warning.textContent).toContain("“Summer”");
    expect(createSale).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("website-sale-conflict-proceed"));
    await waitFor(() => expect(createSale).toHaveBeenCalledTimes(1));
  });

  it("explains that a fixed amount never makes cheaper items free", async () => {
    const client = {
      listSales: vi.fn().mockResolvedValue({ items: [] }),
      listCollections: vi.fn().mockResolvedValue({ collections: [] }),
      createSale: vi.fn(),
    } as never;
    wrap(<SalesPanel client={client} canManage />);
    await screen.findByText("No sales yet.");
    fireEvent.click(screen.getByTestId("website-sale-new"));
    expect(screen.queryByTestId("website-sale-skip-note")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Discount type" }));
    fireEvent.mouseDown(await screen.findByRole("option", { name: /Fixed amount/ }));
    fireEvent.change(screen.getByTestId("website-sale-value"), { target: { value: "100" } });
    expect(screen.getByTestId("website-sale-skip-note").textContent).toContain("never");
  });
});

describe("Return requests + sign-ups", () => {
  const request = {
    id: "r1",
    reference: "RR-1",
    orderNumber: "2001",
    status: "approved",
    preference: "refund",
    createdAt: NOW,
    customerName: "Mona",
    customerPhone: null,
    customerNote: null,
    staffNote: null,
    lines: [],
  };

  it("confirms that completing moves no stock or money, and can still decline", async () => {
    const updateReturnRequestStatus = vi.fn().mockResolvedValue({});
    const client = {
      listReturnRequests: vi.fn().mockResolvedValue({ requests: [request] }),
      updateReturnRequestStatus,
    } as never;
    wrap(<ReturnRequestsPanel client={client} />);
    fireEvent.click(await screen.findByTestId("website-return-complete-RR-1"));
    expect(screen.getByRole("alertdialog").textContent).toContain("Returns desk");
    expect(updateReturnRequestStatus).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("website-confirm"));
    await waitFor(() =>
      expect(updateReturnRequestStatus).toHaveBeenCalledWith(
        expect.objectContaining({ requestId: "r1", status: "completed" }),
      ),
    );
    fireEvent.click(await screen.findByTestId("website-return-decline-RR-1"));
    await waitFor(() =>
      expect(updateReturnRequestStatus).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "declined" }),
      ),
    );
  });

  it("removes a sign-up after confirming, only for settings managers", async () => {
    const subscriber = { id: "s1", email: "a@example.com", createdAt: NOW, source: "footer" };
    const removeSubscriber = vi.fn().mockResolvedValue({ id: "s1", removed: true });
    const client = {
      listSubscribers: vi.fn().mockResolvedValue({ subscribers: [subscriber], total: 1 }),
      removeSubscriber,
    } as never;
    const view = wrap(<SignupsPanel client={client} />);
    await screen.findByText("a@example.com");
    expect(screen.queryByTestId("website-signup-remove-s1")).toBeNull();
    view.unmount();

    wrap(<SignupsPanel client={client} canRemove />);
    fireEvent.click(await screen.findByTestId("website-signup-remove-s1"));
    fireEvent.click(screen.getByTestId("website-confirm"));
    await waitFor(() => expect(removeSubscriber).toHaveBeenCalledWith("s1"));
    expect(await screen.findByText("No sign-ups yet.")).toBeTruthy();
  });
});
