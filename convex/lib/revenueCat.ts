import { PREMIUM_FEATURES } from "./entitlements"
import type { RenewalPlan } from "./notifications"
import type { Doc } from "../_generated/dataModel"
import type { MutationCtx } from "../_generated/server"

export const COUNT_PRO_ENTITLEMENT_ID = "Count Pro"
export const VENDOR_ENTITLEMENT_ID = "Scryve Vendor"
export const STORE_ENTITLEMENT_ID = "Scryve Store"
/** why: Foil sells the same entitlement as Pro, so only its product tells a Foil supporter apart. */
export const FOIL_PRODUCT_ID = "foil_yearly"
export const REVENUECAT_SOURCE = "revenuecat"
export const REVENUECAT_ENVIRONMENTS = ["PRODUCTION", "SANDBOX"] as const

export type RevenueCatEnvironment = (typeof REVENUECAT_ENVIRONMENTS)[number]

type RevenueCatSnapshot = {
  enabled: boolean
  foil: boolean
  vendor: boolean
  store: boolean
  observedAt: number
  renewsAt?: number
  renewalPlan?: RenewalPlan
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function revenueCatEnvironment(value: string | undefined): RevenueCatEnvironment | null {
  if (value === undefined || value === "PRODUCTION") return "PRODUCTION"
  return value === "SANDBOX" ? value : null
}

function isActiveDate(value: unknown, observedAt: number) {
  if (value === null) return true
  return typeof value === "string" && Date.parse(value) > observedAt
}

function subscriptionFor(subscriber: Record<string, unknown>, productIdentifier: unknown) {
  const subscriptions = asRecord(subscriber.subscriptions)
  return subscriptions && typeof productIdentifier === "string"
    ? asRecord(subscriptions[productIdentifier])
    : null
}

function renewalTime(subscription: Record<string, unknown>, expiresDate: unknown) {
  if (typeof expiresDate !== "string" || subscription.store === "promotional") return undefined
  if (subscription.unsubscribe_detected_at || subscription.billing_issues_detected_at)
    return undefined
  const renewsAt = Date.parse(expiresDate)
  return Number.isFinite(renewsAt) ? renewsAt : undefined
}

function readEntitlement(
  subscriber: Record<string, unknown>,
  entitlements: Record<string, unknown>,
  entitlementId: string,
  observedAt: number,
  environment: RevenueCatEnvironment,
) {
  const entitlement = asRecord(entitlements[entitlementId])
  if (!entitlement)
    return { enabled: false as const, productIdentifier: undefined, renewsAt: undefined }
  const productIdentifier = entitlement.product_identifier
  const active =
    isActiveDate(entitlement.expires_date, observedAt) ||
    (entitlement.grace_period_expires_date !== null &&
      isActiveDate(entitlement.grace_period_expires_date, observedAt))
  const subscription = subscriptionFor(subscriber, productIdentifier)
  const enabled = active && subscription?.is_sandbox === (environment === "SANDBOX")
  return {
    enabled,
    productIdentifier,
    renewsAt:
      enabled && subscription ? renewalTime(subscription, entitlement.expires_date) : undefined,
  }
}

export function readRevenueCatSnapshot(
  value: unknown,
  environment: RevenueCatEnvironment,
): RevenueCatSnapshot | null {
  const body = asRecord(value)
  const subscriber = body ? asRecord(body.subscriber) : null
  const observedAt = body?.request_date_ms
  const entitlements = subscriber ? asRecord(subscriber.entitlements) : null
  if (
    !subscriber ||
    typeof observedAt !== "number" ||
    !Number.isFinite(observedAt) ||
    !entitlements
  )
    return null
  const countPro = readEntitlement(
    subscriber,
    entitlements,
    COUNT_PRO_ENTITLEMENT_ID,
    observedAt,
    environment,
  )
  const vendor = readEntitlement(
    subscriber,
    entitlements,
    VENDOR_ENTITLEMENT_ID,
    observedAt,
    environment,
  )
  const store = readEntitlement(
    subscriber,
    entitlements,
    STORE_ENTITLEMENT_ID,
    observedAt,
    environment,
  )
  const vendorEnabled = vendor.enabled || store.enabled
  const enabled = countPro.enabled || vendorEnabled
  const foil = countPro.enabled && countPro.productIdentifier === FOIL_PRODUCT_ID
  const renewal =
    store.renewsAt !== undefined
      ? { renewsAt: store.renewsAt, renewalPlan: "store" as const }
      : vendor.renewsAt !== undefined
        ? { renewsAt: vendor.renewsAt, renewalPlan: "vendor" as const }
        : countPro.renewsAt !== undefined
          ? {
              renewsAt: countPro.renewsAt,
              renewalPlan: foil ? ("foil" as const) : ("pro" as const),
            }
          : { renewsAt: undefined, renewalPlan: undefined }
  return {
    enabled,
    foil,
    vendor: vendorEnabled,
    store: store.enabled,
    observedAt,
    ...renewal,
  }
}

async function fetchSubscriber(
  appUserId: string,
  apiKey: string,
  environment: RevenueCatEnvironment,
) {
  const response = await fetch(
    `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`,
    {
      headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    },
  )
  if (!response.ok) throw new Error(`RevenueCat subscriber fetch failed with ${response.status}`)
  const body: unknown = await response.json()
  const snapshot = readRevenueCatSnapshot(body, environment)
  if (!snapshot) throw new Error("RevenueCat returned an invalid subscriber response")
  return { body, snapshot }
}

export async function fetchRevenueCatSnapshot(
  appUserId: string,
  apiKey: string,
  environment: RevenueCatEnvironment,
) {
  return (await fetchSubscriber(appUserId, apiKey, environment)).snapshot
}

/** why: a webhook body can name any app user IDs, so only the IDs RevenueCat's own response links to the customer receive its state. */
export async function fetchRevenueCatCustomer(
  appUserId: string,
  apiKey: string,
  environment: RevenueCatEnvironment,
) {
  const { body, snapshot } = await fetchSubscriber(appUserId, apiKey, environment)
  const original = asRecord(asRecord(body)?.subscriber)?.original_app_user_id
  const appUserIds = typeof original === "string" && original ? [appUserId, original] : [appUserId]
  return { appUserIds: [...new Set(appUserIds)], ...snapshot }
}

export async function applyRevenueCatState(
  ctx: MutationCtx,
  user: Doc<"users">,
  state: Pick<
    Doc<"revenueCatCustomerStates">,
    "enabled" | "foil" | "vendor" | "store" | "observedAt"
  >,
) {
  const features = Object.values(PREMIUM_FEATURES)
  const storeActive = state.enabled && state.store === true
  const vendorActive = state.enabled && (state.vendor === true || state.store === true)
  await Promise.all(
    features.map(async (feature) => {
      const existing = await ctx.db
        .query("userEntitlements")
        .withIndex("by_user_and_feature", (q) => q.eq("userId", user._id).eq("feature", feature))
        .unique()
      const enabled =
        feature === PREMIUM_FEATURES.foil
          ? state.enabled && state.foil === true
          : feature === PREMIUM_FEATURES.store
            ? storeActive
            : feature === PREMIUM_FEATURES.vendor
              ? vendorActive
              : state.enabled
      const value = {
        enabled,
        source: REVENUECAT_SOURCE,
        updatedAt: state.observedAt,
      }
      if (
        existing?.enabled === value.enabled &&
        existing.source === value.source &&
        existing.updatedAt === value.updatedAt
      )
        return existing._id
      if (existing) return await ctx.db.patch(existing._id, value)
      return await ctx.db.insert("userEntitlements", { userId: user._id, feature, ...value })
    }),
  )
}

export async function applyStoredRevenueCatState(ctx: MutationCtx, user: Doc<"users">) {
  const state = await ctx.db
    .query("revenueCatCustomerStates")
    .withIndex("by_app_user_id", (q) => q.eq("appUserId", user.clerkUserId))
    .unique()
  if (state) await applyRevenueCatState(ctx, user, state)
}
