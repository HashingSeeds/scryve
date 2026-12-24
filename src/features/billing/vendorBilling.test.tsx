import { fireEvent, render, waitFor } from "@testing-library/react-native"
import type { CustomerInfo, PurchasesOffering, PurchasesPackage } from "react-native-purchases"

import VendorRoute from "@/app/vendor.web"
import {
  COUNT_PRO_ENTITLEMENT_ID,
  STORE_ENTITLEMENT_ID,
  STORE_OFFERING_ID,
  STORE_PRODUCT_IDS,
  VENDOR_ENTITLEMENT_ID,
  VENDOR_OFFERING_ID,
  VENDOR_PRODUCT_IDS,
} from "@/features/billing/config"
import {
  hasCountPro,
  hasFoil,
  hasStore,
  hasVendor,
  packageForCommercialProduct,
  proSubscriptionManagement,
  renewsYearly,
} from "@/features/billing/RevenueCatContext"
import { SubscriptionControls } from "@/features/billing/SubscriptionControls"
import { ThemeProvider } from "@/theme/context"

const mockOpenAuth = jest.fn()
const mockPurchase = jest.fn()
const mockPresentCustomerCenter = jest.fn()
const mockPresentPaywall = jest.fn()

let mockAuth = {
  configured: true,
  configurationMessage: undefined as string | undefined,
  isLoaded: true,
  isSignedIn: true,
  openAuth: mockOpenAuth,
}

let mockBilling = {
  configured: true,
  isReady: true,
  configurationMessage: undefined as string | undefined,
  isLoading: false,
  isCountPro: false,
  isFoil: false,
  isVendor: false,
  isStore: false,
  customerInfo: null as CustomerInfo | null,
  currentOffering: null as PurchasesOffering | null,
  vendorOffering: null as PurchasesOffering | null,
  storeOffering: null as PurchasesOffering | null,
  error: undefined as string | undefined,
  refreshCustomerInfo: jest.fn(),
  purchase: mockPurchase,
  restorePurchases: jest.fn(),
  presentPaywall: mockPresentPaywall,
  presentCustomerCenter: mockPresentCustomerCenter,
}

jest.mock("expo-router", () => ({
  router: { dismissTo: jest.fn() },
}))
jest.mock("expo-router/head", () => ({
  __esModule: true,
  default: () => null,
}))
jest.mock("@/features/auth/AuthContext", () => ({
  useAuthAccess: () => mockAuth,
}))
jest.mock("@/features/billing/RevenueCatContext", () => {
  const actual = jest.requireActual("@/features/billing/RevenueCatContext")
  return {
    ...actual,
    useRevenueCat: () => mockBilling,
  }
})

function makePackage(identifier: string, priceString: string): PurchasesPackage {
  return {
    identifier,
    product: { priceString },
  } as unknown as PurchasesPackage
}

function makeOffering(identifier: string, packages: PurchasesPackage[]): PurchasesOffering {
  return {
    identifier,
    availablePackages: packages,
  } as unknown as PurchasesOffering
}

function makeCustomerInfo({
  entitlements,
  managementUrl,
}: {
  entitlements: Record<
    string,
    {
      productIdentifier: string
      willRenew?: boolean
      expirationDate?: string | null
      store?: string
      verification?: string
    }
  >
  managementUrl?: string
}): CustomerInfo {
  const subscriptionsByProductIdentifier: Record<string, { managementURL?: string }> = {}
  for (const entitlement of Object.values(entitlements)) {
    subscriptionsByProductIdentifier[entitlement.productIdentifier] = {
      managementURL: managementUrl,
    }
  }
  return {
    entitlements: {
      active: entitlements,
      all: entitlements,
    },
    subscriptionsByProductIdentifier,
  } as unknown as CustomerInfo
}

beforeEach(() => {
  jest.clearAllMocks()
  mockPurchase.mockResolvedValue({ status: "cancelled" })
  mockAuth = {
    configured: true,
    configurationMessage: undefined,
    isLoaded: true,
    isSignedIn: true,
    openAuth: mockOpenAuth,
  }
  mockBilling = {
    configured: true,
    isReady: true,
    configurationMessage: undefined,
    isLoading: false,
    isCountPro: false,
    isFoil: false,
    isVendor: false,
    isStore: false,
    customerInfo: null,
    currentOffering: null,
    vendorOffering: null,
    storeOffering: null,
    error: undefined,
    refreshCustomerInfo: jest.fn(),
    purchase: mockPurchase,
    restorePurchases: jest.fn(),
    presentPaywall: mockPresentPaywall,
    presentCustomerCenter: mockPresentCustomerCenter,
  }
})

describe("Vendor and Store entitlement helpers", () => {
  it("recognizes active Scryve Vendor and grants Pro without Store or Foil", () => {
    const info = makeCustomerInfo({
      entitlements: {
        [VENDOR_ENTITLEMENT_ID]: {
          productIdentifier: VENDOR_PRODUCT_IDS.yearly,
          willRenew: true,
          store: "RC_BILLING",
          verification: "VERIFIED",
        },
      },
      managementUrl: "https://billing.revenuecat.com/manage",
    })

    expect(hasStore(info)).toBe(false)
    expect(hasVendor(info)).toBe(true)
    expect(hasCountPro(info)).toBe(true)
    expect(hasFoil(info)).toBe(false)
    expect(renewsYearly(info)).toBe(true)
    expect(proSubscriptionManagement(info)).toEqual({
      store: "web",
      url: "https://billing.revenuecat.com/manage",
    })
  })

  it("recognizes active Scryve Store and implies Vendor and Count Pro", () => {
    const info = makeCustomerInfo({
      entitlements: {
        [STORE_ENTITLEMENT_ID]: {
          productIdentifier: STORE_PRODUCT_IDS.yearly,
          willRenew: true,
          store: "RC_BILLING",
          verification: "VERIFIED",
        },
      },
      managementUrl: "https://billing.revenuecat.com/store-manage",
    })

    expect(hasStore(info)).toBe(true)
    expect(hasVendor(info)).toBe(true)
    expect(hasCountPro(info)).toBe(true)
    expect(hasFoil(info)).toBe(false)
    expect(renewsYearly(info)).toBe(true)
    expect(proSubscriptionManagement(info)).toEqual({
      store: "web",
      url: "https://billing.revenuecat.com/store-manage",
    })
  })

  it("rejects failed verification on Scryve Vendor and Scryve Store", () => {
    const failedVendor = makeCustomerInfo({
      entitlements: {
        [VENDOR_ENTITLEMENT_ID]: {
          productIdentifier: VENDOR_PRODUCT_IDS.monthly,
          verification: "FAILED",
        },
      },
    })
    expect(hasVendor(failedVendor)).toBe(false)
    expect(hasCountPro(failedVendor)).toBe(false)

    const failedStore = makeCustomerInfo({
      entitlements: {
        [STORE_ENTITLEMENT_ID]: {
          productIdentifier: STORE_PRODUCT_IDS.monthly,
          verification: "FAILED",
        },
      },
    })
    expect(hasStore(failedStore)).toBe(false)
    expect(hasVendor(failedStore)).toBe(false)
    expect(hasCountPro(failedStore)).toBe(false)
  })

  it("resolves both standard $rc_* and custom product package identifiers", () => {
    const standardVendor = makeOffering(VENDOR_OFFERING_ID, [
      makePackage("$rc_monthly", "$9.99"),
      makePackage("$rc_annual", "$99.99"),
    ])
    expect(
      packageForCommercialProduct(standardVendor, VENDOR_PRODUCT_IDS.monthly)?.product.priceString,
    ).toBe("$9.99")
    expect(
      packageForCommercialProduct(standardVendor, VENDOR_PRODUCT_IDS.yearly)?.product.priceString,
    ).toBe("$99.99")

    const customStore = makeOffering(STORE_OFFERING_ID, [
      makePackage(STORE_PRODUCT_IDS.monthly, "$24.99"),
      makePackage(STORE_PRODUCT_IDS.yearly, "$249.00"),
    ])
    expect(packageForCommercialProduct(customStore, STORE_PRODUCT_IDS.monthly)?.identifier).toBe(
      STORE_PRODUCT_IDS.monthly,
    )
    expect(packageForCommercialProduct(customStore, STORE_PRODUCT_IDS.yearly)?.identifier).toBe(
      STORE_PRODUCT_IDS.yearly,
    )
    expect(packageForCommercialProduct(null, STORE_PRODUCT_IDS.monthly)).toBeNull()
  })
})

describe("SubscriptionControls commercial plan labels", () => {
  it("shows Scryve Vendor when Vendor is active", () => {
    mockBilling.isVendor = true
    mockBilling.isCountPro = true
    mockBilling.customerInfo = makeCustomerInfo({
      entitlements: {
        [VENDOR_ENTITLEMENT_ID]: {
          productIdentifier: VENDOR_PRODUCT_IDS.monthly,
          willRenew: true,
          expirationDate: null,
        },
        [COUNT_PRO_ENTITLEMENT_ID]: {
          productIdentifier: VENDOR_PRODUCT_IDS.monthly,
          willRenew: true,
          expirationDate: null,
        },
      },
    })

    const view = render(
      <ThemeProvider>
        <SubscriptionControls />
      </ThemeProvider>,
    )

    expect(view.getByText("Scryve Vendor")).toBeTruthy()
    expect(view.getByText("Vendor access active")).toBeTruthy()
    expect(view.getByLabelText("Manage Scryve Vendor subscription")).toBeTruthy()
  })

  it("prefers Scryve Store over Vendor, Foil, and Pro", () => {
    mockBilling.isStore = true
    mockBilling.isVendor = true
    mockBilling.isFoil = true
    mockBilling.isCountPro = true
    mockBilling.customerInfo = makeCustomerInfo({
      entitlements: {
        [STORE_ENTITLEMENT_ID]: {
          productIdentifier: STORE_PRODUCT_IDS.yearly,
          willRenew: true,
          expirationDate: null,
        },
        [VENDOR_ENTITLEMENT_ID]: {
          productIdentifier: STORE_PRODUCT_IDS.yearly,
          willRenew: true,
          expirationDate: null,
        },
        [COUNT_PRO_ENTITLEMENT_ID]: {
          productIdentifier: STORE_PRODUCT_IDS.yearly,
          willRenew: true,
          expirationDate: null,
        },
      },
    })

    const view = render(
      <ThemeProvider>
        <SubscriptionControls />
      </ThemeProvider>,
    )

    expect(view.getByText("Scryve Store")).toBeTruthy()
    expect(view.getByText("Store access active")).toBeTruthy()
    expect(view.getByLabelText("Manage Scryve Store subscription")).toBeTruthy()
  })
})

describe("Vendor and Store web checkout route", () => {
  const renderVendor = () =>
    render(
      <ThemeProvider>
        <VendorRoute />
      </ThemeProvider>,
    )

  it("renders both tiers with Vendor as the standalone default and Store as the POS/supporter step-up when signed out", () => {
    mockAuth.isSignedIn = false
    const view = renderVendor()

    expect(view.getByText("Built for booth sellers and card shops")).toBeTruthy()
    expect(view.getByTestId("vendor-tier-card")).toBeTruthy()
    expect(view.getByTestId("store-tier-card")).toBeTruthy()
    expect(view.getByText("Scryve Vendor")).toBeTruthy()
    expect(view.getByText("Scryve Store")).toBeTruthy()
    expect(view.getByText("Best for most booths & small shops")).toBeTruthy()
    expect(view.getByText("Founding Store · Multi-staff & POS")).toBeTruthy()
    expect(view.getByText(/really like what we're doing at Scryve/)).toBeTruthy()
    expect(view.getAllByText(/500,000/).length).toBeGreaterThanOrEqual(1)
    expect(view.getByText(/Upcoming POS handoffs for Square and Shopify/)).toBeTruthy()
    fireEvent.press(view.getByTestId("vendor-sign-in-button"))
    expect(mockOpenAuth).toHaveBeenCalledTimes(1)
  })

  it("shows dynamic RevenueCat prices for both Vendor and Store and purchases chosen plans", async () => {
    mockBilling.vendorOffering = makeOffering(VENDOR_OFFERING_ID, [
      makePackage("$rc_monthly", "$9.99"),
      makePackage("$rc_annual", "$99.99"),
    ])
    mockBilling.storeOffering = makeOffering(STORE_OFFERING_ID, [
      makePackage("$rc_monthly", "$24.99"),
      makePackage("$rc_annual", "$249.00"),
    ])

    const view = renderVendor()
    expect(view.getByText("$9.99/month")).toBeTruthy()
    expect(view.getByText("$99.99/year")).toBeTruthy()
    expect(view.getByText("$24.99/month")).toBeTruthy()
    expect(view.getByText("$249.00/year")).toBeTruthy()

    fireEvent.press(view.getByTestId("vendor-choose-monthly-button"))
    await waitFor(() => expect(mockPurchase).toHaveBeenCalledWith(VENDOR_PRODUCT_IDS.monthly))

    fireEvent.press(view.getByTestId("vendor-choose-yearly-button"))
    await waitFor(() => expect(mockPurchase).toHaveBeenCalledWith(VENDOR_PRODUCT_IDS.yearly))

    fireEvent.press(view.getByTestId("store-choose-monthly-button"))
    await waitFor(() => expect(mockPurchase).toHaveBeenCalledWith(STORE_PRODUCT_IDS.monthly))

    fireEvent.press(view.getByTestId("store-choose-yearly-button"))
    await waitFor(() => expect(mockPurchase).toHaveBeenCalledWith(STORE_PRODUCT_IDS.yearly))
  })

  it("shows per-tier unavailable states without hardcoded prices when offerings are unpublished", () => {
    mockBilling.vendorOffering = null
    mockBilling.storeOffering = null
    const view = renderVendor()

    expect(view.getByTestId("vendor-plans-unavailable")).toBeTruthy()
    expect(view.getByTestId("store-plans-unavailable")).toBeTruthy()
    expect(view.queryByTestId("vendor-choose-monthly-button")).toBeNull()
    expect(view.queryByTestId("store-choose-monthly-button")).toBeNull()
    expect(view.queryByText(/\$9\.99/)).toBeNull()
    expect(view.queryByText(/\$99\.99/)).toBeNull()
    expect(view.queryByText(/\$24\.99/)).toBeNull()
    expect(view.queryByText(/\$249/)).toBeNull()
  })

  it("shows only the load error and not the unpublished fallback when offerings fail to load", () => {
    mockBilling.vendorOffering = null
    mockBilling.storeOffering = null
    mockBilling.error = "Connect to the internet and try again."
    const view = renderVendor()

    expect(view.getByText("Connect to the internet and try again.")).toBeTruthy()
    expect(view.queryByTestId("vendor-plans-unavailable")).toBeNull()
    expect(view.queryByTestId("store-plans-unavailable")).toBeNull()
  })

  it("shows manage subscription when the user already has Store, Vendor, or Pro access", () => {
    mockBilling.isStore = true
    mockBilling.isVendor = true
    mockBilling.isCountPro = true
    const storeView = renderVendor()
    expect(storeView.getByText(/active Scryve Store access/)).toBeTruthy()
    fireEvent.press(storeView.getByTestId("vendor-manage-subscription-button"))
    expect(mockPresentCustomerCenter).toHaveBeenCalledTimes(1)

    mockBilling.isStore = false
    mockBilling.isVendor = true
    mockBilling.isCountPro = true
    const vendorView = renderVendor()
    expect(vendorView.getByText(/active Scryve Vendor access/)).toBeTruthy()

    mockBilling.isStore = false
    mockBilling.isVendor = false
    mockBilling.isCountPro = true
    const proView = renderVendor()
    expect(proView.getByText(/already have Scryve Pro access/)).toBeTruthy()
  })
})
