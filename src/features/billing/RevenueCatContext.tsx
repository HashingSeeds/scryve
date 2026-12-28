import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react"
import { Alert, Platform } from "react-native"
import type {
  CustomerInfo,
  CustomerInfoUpdateListener,
  PURCHASES_ERROR_CODE,
  PurchasesError,
  PurchasesOffering,
  PurchasesPackage,
} from "react-native-purchases"

import { offerRenewalReminder } from "@/features/notifications/prefs"
import { translate } from "@/i18n/translate"

import {
  COMMERCIAL_PACKAGE_IDS,
  COUNT_PACKAGE_IDS,
  COUNT_PRODUCT_IDS,
  COUNT_PRO_ENTITLEMENT_ID,
  FOIL_PRODUCT_ID,
  FOIL_SUPPORTER_OFFERING_ID,
  isCommercialProductId,
  isStoreProductId,
  isVendorProductId,
  STORE_ENTITLEMENT_ID,
  STORE_OFFERING_ID,
  STORE_PRODUCT_IDS,
  VENDOR_ENTITLEMENT_ID,
  VENDOR_OFFERING_ID,
  VENDOR_PRODUCT_IDS,
  type CommercialProductId,
  type CountProductId,
} from "./config"
import type { CountPaywallResult } from "./revenueCatUi"

// why: loading on first use keeps the SDK (~900KB on web) out of the launch bundle.
async function loadPurchases() {
  return (await import("./sdk")).Purchases
}

type HandledErrorName =
  | "PURCHASE_CANCELLED_ERROR"
  | "PURCHASE_NOT_ALLOWED_ERROR"
  | "PRODUCT_NOT_AVAILABLE_FOR_PURCHASE_ERROR"
  | "NETWORK_ERROR"
  | "INVALID_CREDENTIALS_ERROR"
  | "PAYMENT_PENDING_ERROR"
  | "CONFIGURATION_ERROR"
  | "OFFLINE_CONNECTION_ERROR"

// why: mirrored so reading an error never loads the SDK; `satisfies` checks each value against it.
const ERROR_CODE = {
  PURCHASE_CANCELLED_ERROR: "1",
  PURCHASE_NOT_ALLOWED_ERROR: "3",
  PRODUCT_NOT_AVAILABLE_FOR_PURCHASE_ERROR: "5",
  NETWORK_ERROR: "10",
  INVALID_CREDENTIALS_ERROR: "11",
  PAYMENT_PENDING_ERROR: "20",
  CONFIGURATION_ERROR: "23",
  OFFLINE_CONNECTION_ERROR: "35",
} as const satisfies { [Name in HandledErrorName]: `${(typeof PURCHASES_ERROR_CODE)[Name]}` }

export type PurchaseResult =
  | { status: "purchased"; customerInfo: CustomerInfo }
  | { status: "cancelled" }
  | { status: "failed"; message: string }

type PaywallOptions = { showsErrorInline?: boolean }

export type BillingProductId = CountProductId | typeof FOIL_PRODUCT_ID | CommercialProductId

export interface RevenueCatAccess {
  configured: boolean
  isReady: boolean
  configurationMessage?: string
  isLoading: boolean
  isCountPro: boolean
  isFoil: boolean
  isVendor: boolean
  isStore: boolean
  customerInfo: CustomerInfo | null
  currentOffering: PurchasesOffering | null
  vendorOffering: PurchasesOffering | null
  storeOffering: PurchasesOffering | null
  error?: string
  refreshCustomerInfo: (force?: boolean) => Promise<CustomerInfo | null>
  purchase: (productId: BillingProductId) => Promise<PurchaseResult>
  restorePurchases: () => Promise<PurchaseResult>
  presentPaywall: (options?: PaywallOptions) => Promise<CountPaywallResult>
  presentCustomerCenter: () => Promise<void>
}

/** why: a Pro player reads as free until their subscription loads. */
export const isConfirmedFree = ({
  isCountPro,
  isLoading,
  configured,
  customerInfo,
}: Pick<RevenueCatAccess, "isCountPro" | "isLoading" | "configured" | "customerInfo">) =>
  !isCountPro && !isLoading && (!configured || customerInfo !== null)

const unavailable = async () => null
const RevenueCatContext = createContext<RevenueCatAccess>({
  configured: false,
  isReady: false,
  isLoading: false,
  isCountPro: false,
  isFoil: false,
  isVendor: false,
  isStore: false,
  customerInfo: null,
  currentOffering: null,
  vendorOffering: null,
  storeOffering: null,
  refreshCustomerInfo: unavailable,
  purchase: async () => ({
    status: "failed",
    message: translate("account:billing.errors.revenueCatNotConfigured"),
  }),
  restorePurchases: async () => ({
    status: "failed",
    message: translate("account:billing.errors.revenueCatNotConfigured"),
  }),
  presentPaywall: async () => "error",
  presentCustomerCenter: async () => undefined,
})

function purchasesError(cause: unknown): PurchasesError | null {
  if (typeof cause !== "object" || cause === null) return null
  const candidate = cause as Partial<PurchasesError>
  return typeof candidate.code === "string" && typeof candidate.message === "string"
    ? (candidate as PurchasesError)
    : null
}

export function revenueCatErrorMessage(cause: unknown) {
  const error = purchasesError(cause)
  if (!error)
    return cause instanceof Error ? cause.message : translate("account:billing.errors.unexpected")
  const code: string = error.code
  switch (code) {
    case ERROR_CODE.NETWORK_ERROR:
    case ERROR_CODE.OFFLINE_CONNECTION_ERROR:
      return translate("account:billing.errors.offline")
    case ERROR_CODE.PURCHASE_NOT_ALLOWED_ERROR:
      return translate("account:billing.errors.notAllowed")
    case ERROR_CODE.PRODUCT_NOT_AVAILABLE_FOR_PURCHASE_ERROR:
      return translate("account:billing.errors.productUnavailable")
    case ERROR_CODE.PAYMENT_PENDING_ERROR:
      return translate("account:billing.errors.pending")
    case ERROR_CODE.CONFIGURATION_ERROR:
    case ERROR_CODE.INVALID_CREDENTIALS_ERROR:
      return translate("account:billing.errors.misconfigured")
    default:
      return error.message || translate("account:billing.errors.failed")
  }
}

export function hasStore(customerInfo: CustomerInfo | null) {
  const entitlement = customerInfo?.entitlements.active[STORE_ENTITLEMENT_ID]
  return Boolean(entitlement && entitlement.verification !== "FAILED")
}

export function hasVendor(customerInfo: CustomerInfo | null) {
  const entitlement = customerInfo?.entitlements.active[VENDOR_ENTITLEMENT_ID]
  return Boolean(entitlement && entitlement.verification !== "FAILED") || hasStore(customerInfo)
}

export function hasCountPro(customerInfo: CustomerInfo | null) {
  const entitlement = customerInfo?.entitlements.active[COUNT_PRO_ENTITLEMENT_ID]
  return Boolean(entitlement && entitlement.verification !== "FAILED") || hasVendor(customerInfo)
}

/** why: Foil sells the same Pro entitlement as a different product, so only the product tells a Foil supporter apart. */
export function hasFoil(customerInfo: CustomerInfo | null) {
  return (
    hasCountPro(customerInfo) &&
    customerInfo?.entitlements.active[COUNT_PRO_ENTITLEMENT_ID]?.productIdentifier ===
      FOIL_PRODUCT_ID
  )
}

const YEARLY_PRODUCTS = new Set<string>([
  COUNT_PRODUCT_IDS.yearly,
  FOIL_PRODUCT_ID,
  VENDOR_PRODUCT_IDS.yearly,
  STORE_PRODUCT_IDS.yearly,
])

export function renewsYearly(customerInfo: CustomerInfo | null) {
  const active = customerInfo?.entitlements.active
  const entitlements = [
    active?.[STORE_ENTITLEMENT_ID],
    active?.[VENDOR_ENTITLEMENT_ID],
    active?.[COUNT_PRO_ENTITLEMENT_ID],
  ]
  return entitlements.some((entitlement) => {
    // why: Play product ids carry a `:base-plan` suffix that App Store ids don't.
    const product = entitlement?.productIdentifier.split(":")[0]
    return Boolean(entitlement?.willRenew && product && YEARLY_PRODUCTS.has(product))
  })
}

function showPaywallFailure(message: string) {
  const title = translate("account:billing.paywallFailedTitle")
  // why: react-native-web's Alert.alert is a no-op.
  if (Platform.OS === "web") globalThis.alert(`${title}\n\n${message}`)
  else Alert.alert(title, message)
}

export type ProSubscriptionManagement =
  { store: "app_store" | "play_store" | "unknown" } | { store: "web"; url?: string }

export function proSubscriptionManagement(
  customerInfo: CustomerInfo | null,
): ProSubscriptionManagement {
  const active = customerInfo?.entitlements.active
  const entitlement =
    active?.[STORE_ENTITLEMENT_ID] ??
    active?.[VENDOR_ENTITLEMENT_ID] ??
    active?.[COUNT_PRO_ENTITLEMENT_ID]
  switch (entitlement?.store) {
    case "APP_STORE":
    case "MAC_APP_STORE":
      return { store: "app_store" }
    case "PLAY_STORE":
      return { store: "play_store" }
    case "RC_BILLING": {
      const url =
        customerInfo?.subscriptionsByProductIdentifier[entitlement.productIdentifier]?.managementURL
      return { store: "web", url: url?.startsWith("https://") ? url : undefined }
    }
    default:
      return { store: "unknown" }
  }
}

function mostRecentlyFetchedCustomerInfo(current: CustomerInfo | null, next: CustomerInfo) {
  return current && Date.parse(current.requestDate) > Date.parse(next.requestDate) ? current : next
}

type Purchases = Awaited<ReturnType<typeof loadPurchases>>

async function isCurrentUser(Purchases: Purchases, appUserID: string | null) {
  return appUserID === null
    ? await Purchases.isAnonymous()
    : (await Purchases.getAppUserID()) === appUserID
}

/** why: logging in from the anonymous player moves its purchases onto the account, but RevenueCat merges only an account's first anonymous player, so a later anonymous buyer's store purchase is synced over instead. */
/** why: offline, iOS switches to the anonymous player and then rejects logOut when it can't fetch that player's CustomerInfo. */
async function logOut(Purchases: Purchases) {
  await Purchases.logOut().catch(async (cause: unknown) => {
    if (!(await Purchases.isAnonymous())) throw cause
  })
}

async function switchUser(
  apiKey: string,
  appUserID: string | null,
): Promise<{ Purchases: Purchases; linkError?: string }> {
  const Purchases = await loadPurchases()
  const configured = await Purchases.isConfigured()
  if (!configured) {
    if (__DEV__) await Purchases.setLogLevel(Purchases.LOG_LEVEL.DEBUG)
    Purchases.configure({
      apiKey,
      appUserID,
      entitlementVerificationMode: Purchases.ENTITLEMENT_VERIFICATION_MODE.INFORMATIONAL,
    })
    // why: configuring without an ID reuses the SDK's saved one, which earlier builds left on the account after sign out.
    if (appUserID === null && !(await Purchases.isAnonymous())) await logOut(Purchases)
    return { Purchases }
  }

  if (await isCurrentUser(Purchases, appUserID)) return { Purchases }
  if (appUserID === null) {
    await logOut(Purchases)
    return { Purchases }
  }
  const anonymousPro =
    (await Purchases.isAnonymous()) && hasCountPro(await Purchases.getCustomerInfo())
  const { customerInfo } = await Purchases.logIn(appUserID)
  if (!anonymousPro || hasCountPro(customerInfo)) return { Purchases }
  try {
    await Purchases.syncPurchasesForResult()
    return { Purchases }
  } catch (cause) {
    return { Purchases, linkError: revenueCatErrorMessage(cause) }
  }
}

let identityChange: Promise<unknown> = Promise.resolve()

/** why: a sign out while a logIn is still pending would otherwise see the SDK as anonymous, skip logOut, and leave it on the account once logIn lands. */
function configureForUser(apiKey: string, appUserID: string | null) {
  const run = identityChange.then(() => switchUser(apiKey, appUserID))
  identityChange = run.catch(() => undefined)
  return run
}

function offerAccountForPro(signIn: () => void) {
  Alert.alert(
    translate("account:billing.signInPrompt.title"),
    translate("account:billing.signInPrompt.body"),
    [
      { text: translate("account:billing.signInPrompt.notNow"), style: "cancel" },
      { text: translate("account:signIn"), onPress: signIn },
    ],
  )
}

function packageForProduct(offering: PurchasesOffering | null, productId: CountProductId) {
  const packageId = COUNT_PACKAGE_IDS[productId]
  return offering?.availablePackages.find((candidate) => candidate.identifier === packageId) ?? null
}

export function packageForCommercialProduct(
  offering: PurchasesOffering | null,
  productId: CommercialProductId,
) {
  if (!offering) return null
  const packageId = COMMERCIAL_PACKAGE_IDS[productId]
  return (
    offering.availablePackages.find(
      (candidate) => candidate.identifier === packageId || candidate.identifier === productId,
    ) ?? null
  )
}

export function RevenueCatProvider({
  apiKey,
  appUserID,
  configurationMessage,
  signIn,
  children,
}: {
  apiKey?: string
  appUserID?: string | null
  configurationMessage?: string
  signIn?: () => void
  children: ReactNode
}) {
  const [customerInfo, setCustomerInfo] = useState<CustomerInfo | null>(null)
  const [currentOffering, setCurrentOffering] = useState<PurchasesOffering | null>(null)
  const [vendorOffering, setVendorOffering] = useState<PurchasesOffering | null>(null)
  const [storeOffering, setStoreOffering] = useState<PurchasesOffering | null>(null)
  const [isLoading, setIsLoading] = useState(Boolean(apiKey && appUserID !== undefined))
  const [error, setError] = useState<string>()
  const [configuredUserId, setConfiguredUserId] = useState<string | null>()
  const [configureAttempt, setConfigureAttempt] = useState(0)
  const configured = Boolean(apiKey)
  const isReady = Boolean(apiKey && appUserID !== undefined && configuredUserId === appUserID)
  const acceptCustomerInfo = useCallback((next: CustomerInfo) => {
    setCustomerInfo((current) => mostRecentlyFetchedCustomerInfo(current, next))
  }, [])

  const refreshCustomerInfo = useCallback(
    async (force = false) => {
      if (!apiKey || appUserID === undefined) return null
      try {
        const Purchases = await loadPurchases()
        if (force && Platform.OS !== "web") await Purchases.invalidateCustomerInfoCache()
        const next = await Purchases.getCustomerInfo()
        acceptCustomerInfo(next)
        setError(undefined)
        return next
      } catch (cause) {
        setError(revenueCatErrorMessage(cause))
        return null
      }
    },
    [acceptCustomerInfo, apiKey, appUserID],
  )

  useEffect(() => {
    setConfiguredUserId(undefined)
    if (!apiKey || appUserID === undefined) {
      setCustomerInfo(null)
      setCurrentOffering(null)
      setVendorOffering(null)
      setStoreOffering(null)
      setIsLoading(false)
      return
    }

    let cancelled = false
    let retry: ReturnType<typeof setTimeout> | undefined
    let subscribedSdk: Awaited<ReturnType<typeof loadPurchases>> | undefined
    setCustomerInfo(null)
    const listener: CustomerInfoUpdateListener = (next) => {
      if (!cancelled) acceptCustomerInfo(next)
    }
    setIsLoading(true)
    setError(undefined)

    void configureForUser(apiKey, appUserID)
      .catch((cause: unknown) => {
        const delay = Math.min(1_000 * 2 ** configureAttempt, 30_000)
        if (!cancelled) retry = setTimeout(() => setConfigureAttempt((n) => n + 1), delay)
        throw cause
      })
      .then(async ({ Purchases, linkError }) => {
        if (cancelled) return
        setConfiguredUserId(appUserID)
        if (linkError) setError(linkError)
        Purchases.addCustomerInfoUpdateListener(listener)
        subscribedSdk = Purchases
        const [, offerings] = await Promise.all([
          Purchases.getCustomerInfo().then((next) => {
            if (!cancelled) acceptCustomerInfo(next)
          }),
          Purchases.getOfferings(),
        ])
        if (!cancelled) {
          setCurrentOffering(offerings.current)
          setVendorOffering(offerings.all[VENDOR_OFFERING_ID] ?? null)
          setStoreOffering(offerings.all[STORE_OFFERING_ID] ?? null)
        }
      })
      .catch((cause) => {
        if (!cancelled) setError(revenueCatErrorMessage(cause))
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false)
      })

    return () => {
      cancelled = true
      clearTimeout(retry)
      subscribedSdk?.removeCustomerInfoUpdateListener(listener)
    }
  }, [acceptCustomerInfo, apiKey, appUserID, configureAttempt])

  const purchase = useCallback(
    async (productId: BillingProductId): Promise<PurchaseResult> => {
      try {
        setError(undefined)
        if (!isReady) throw new Error(translate("account:billing.errors.waitForBilling"))
        const Purchases = await loadPurchases()
        if (productId === FOIL_PRODUCT_ID) {
          if (Platform.OS !== "web")
            throw new Error(translate("account:billing.errors.foilWebOnly"))
          if (hasCountPro(await Purchases.getCustomerInfo()))
            throw new Error(translate("account:billing.errors.manageBeforeFoil"))
        } else if (isCommercialProductId(productId)) {
          if (Platform.OS !== "web")
            throw new Error(translate("account:billing.errors.commercialWebOnly"))
          const latestInfo = await Purchases.getCustomerInfo()
          if (hasStore(latestInfo))
            throw new Error(translate("account:billing.errors.alreadyStore"))
          if (isVendorProductId(productId) && hasVendor(latestInfo))
            throw new Error(translate("account:billing.errors.alreadyVendor"))
          if (hasCountPro(latestInfo))
            throw new Error(translate("account:billing.errors.manageBeforeCommercial"))
        }
        let selectedPackage: PurchasesPackage | null | undefined
        if (productId === FOIL_PRODUCT_ID) {
          selectedPackage = (await Purchases.getOfferings()).all[
            FOIL_SUPPORTER_OFFERING_ID
          ]?.availablePackages.find((candidate) => candidate.identifier === FOIL_PRODUCT_ID)
        } else if (isCommercialProductId(productId)) {
          const offering = isStoreProductId(productId)
            ? (storeOffering ?? (await Purchases.getOfferings()).all[STORE_OFFERING_ID] ?? null)
            : (vendorOffering ?? (await Purchases.getOfferings()).all[VENDOR_OFFERING_ID] ?? null)
          selectedPackage = packageForCommercialProduct(offering, productId)
        } else {
          selectedPackage = packageForProduct(currentOffering, productId)
        }
        if (!selectedPackage)
          throw new Error(translate("account:billing.errors.productNotInStore", { productId }))
        if (!(await isCurrentUser(Purchases, appUserID ?? null)))
          throw new Error(translate("account:billing.errors.waitForBilling"))
        const result = await Purchases.purchasePackage(selectedPackage)
        acceptCustomerInfo(result.customerInfo)
        return { status: "purchased", customerInfo: result.customerInfo }
      } catch (cause) {
        const error = purchasesError(cause)
        if (error && String(error.code) === ERROR_CODE.PURCHASE_CANCELLED_ERROR)
          return { status: "cancelled" }
        const message = revenueCatErrorMessage(cause)
        setError(message)
        return { status: "failed", message }
      }
    },
    [acceptCustomerInfo, appUserID, currentOffering, isReady, storeOffering, vendorOffering],
  )

  const restorePurchases = useCallback(async (): Promise<PurchaseResult> => {
    try {
      setError(undefined)
      const restored = await (await loadPurchases()).restorePurchases()
      acceptCustomerInfo(restored)
      return { status: "purchased", customerInfo: restored }
    } catch (cause) {
      const message = revenueCatErrorMessage(cause)
      setError(message)
      return { status: "failed", message }
    }
  }, [acceptCustomerInfo])

  const presentPaywall = useCallback(
    async (options?: PaywallOptions) => {
      const fail = (message: string) => {
        setError(message)
        if (!options?.showsErrorInline) showPaywallFailure(message)
        return "error" as const
      }
      try {
        setError(undefined)
        if (!isReady || !(await isCurrentUser(await loadPurchases(), appUserID ?? null)))
          throw new Error(translate("account:billing.errors.waitForBilling"))
        const { presentCountProPaywall } = await import("./sdk")
        const result = await presentCountProPaywall(currentOffering)
        if (result === "error") return fail(translate("account:billing.errors.paywallFailed"))
        if (result === "purchased" || result === "restored") {
          const next = await refreshCustomerInfo()
          if (appUserID === null) {
            if (signIn && hasCountPro(next)) offerAccountForPro(signIn)
          } else if (result === "purchased" && renewsYearly(next)) offerRenewalReminder()
        }
        return result
      } catch (cause) {
        return fail(revenueCatErrorMessage(cause))
      }
    },
    [appUserID, currentOffering, isReady, refreshCustomerInfo, signIn],
  )

  const presentCustomerCenter = useCallback(async () => {
    try {
      setError(undefined)
      const { presentCountCustomerCenter } = await import("./sdk")
      await presentCountCustomerCenter(customerInfo)
      const next = await refreshCustomerInfo(true)
      if (!renewsYearly(customerInfo) && renewsYearly(next)) offerRenewalReminder()
    } catch (cause) {
      setError(revenueCatErrorMessage(cause))
    }
  }, [customerInfo, refreshCustomerInfo])

  const value = useMemo<RevenueCatAccess>(
    () => ({
      configured,
      isReady,
      configurationMessage,
      isLoading,
      isCountPro: hasCountPro(customerInfo),
      isFoil: hasFoil(customerInfo),
      isVendor: hasVendor(customerInfo),
      isStore: hasStore(customerInfo),
      customerInfo,
      currentOffering,
      vendorOffering,
      storeOffering,
      error,
      refreshCustomerInfo,
      purchase,
      restorePurchases,
      presentPaywall,
      presentCustomerCenter,
    }),
    [
      configured,
      configurationMessage,
      customerInfo,
      currentOffering,
      error,
      isLoading,
      isReady,
      presentCustomerCenter,
      presentPaywall,
      purchase,
      refreshCustomerInfo,
      restorePurchases,
      storeOffering,
      vendorOffering,
    ],
  )

  return <RevenueCatContext.Provider value={value}>{children}</RevenueCatContext.Provider>
}

export function useRevenueCat() {
  return useContext(RevenueCatContext)
}
