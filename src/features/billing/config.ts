import type { PlatformOSType } from "react-native"
import { Platform } from "react-native"

import { translate } from "@/i18n/translate"

export const COUNT_PRO_ENTITLEMENT_ID = "Count Pro"
export const VENDOR_ENTITLEMENT_ID = "Scryve Vendor"
export const STORE_ENTITLEMENT_ID = "Scryve Store"
export const FOIL_SUPPORTER_OFFERING_ID = "foil_supporter"
export const FOIL_PRODUCT_ID = "foil_yearly"
export const VENDOR_OFFERING_ID = "vendor"
export const STORE_OFFERING_ID = "store"

export const COUNT_PRODUCT_IDS = {
  yearly: "yearly",
  monthly: "monthly",
} as const

export const VENDOR_PRODUCT_IDS = {
  monthly: "vendor_monthly",
  yearly: "vendor_yearly",
} as const

export const STORE_PRODUCT_IDS = {
  monthly: "store_monthly",
  yearly: "store_yearly",
} as const

/** why: an anonymous web purchase has no store receipt to restore, so clearing site data would lose it. */
export const SIGNED_OUT_PURCHASES = Platform.OS !== "web"

export type CountProductId = (typeof COUNT_PRODUCT_IDS)[keyof typeof COUNT_PRODUCT_IDS]
export type VendorProductId = (typeof VENDOR_PRODUCT_IDS)[keyof typeof VENDOR_PRODUCT_IDS]
export type StoreProductId = (typeof STORE_PRODUCT_IDS)[keyof typeof STORE_PRODUCT_IDS]
export type CommercialProductId = VendorProductId | StoreProductId

export const COUNT_PACKAGE_IDS: Record<CountProductId, string> = {
  yearly: "$rc_annual",
  monthly: "$rc_monthly",
}

export const VENDOR_PACKAGE_IDS: Record<VendorProductId, string> = {
  vendor_monthly: "$rc_monthly",
  vendor_yearly: "$rc_annual",
}

export const STORE_PACKAGE_IDS: Record<StoreProductId, string> = {
  store_monthly: "$rc_monthly",
  store_yearly: "$rc_annual",
}

export const COMMERCIAL_PACKAGE_IDS: Record<CommercialProductId, string> = {
  ...VENDOR_PACKAGE_IDS,
  ...STORE_PACKAGE_IDS,
}

export function isVendorProductId(value: string): value is VendorProductId {
  return value === VENDOR_PRODUCT_IDS.monthly || value === VENDOR_PRODUCT_IDS.yearly
}

export function isStoreProductId(value: string): value is StoreProductId {
  return value === STORE_PRODUCT_IDS.monthly || value === STORE_PRODUCT_IDS.yearly
}

export function isCommercialProductId(value: string): value is CommercialProductId {
  return isVendorProductId(value) || isStoreProductId(value)
}

export interface RevenueCatConfig {
  apiKey: string
}

export type RevenueCatConfigResult =
  { configured: true; value: RevenueCatConfig } | { configured: false; message: string }

function validPublicApiKey(value: string | undefined): value is string {
  if (!value || value.includes("replace_me")) return false
  return /^(test|appl|goog|rcb(?:_sb)?)_[A-Za-z0-9]+$/.test(value)
}

export function validateRevenueCatConfig(
  env: Record<string, string | undefined>,
  platform: PlatformOSType,
): RevenueCatConfigResult {
  const platformKey =
    platform === "ios"
      ? env.EXPO_PUBLIC_REVENUECAT_IOS_API_KEY
      : platform === "android"
        ? env.EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY
        : platform === "web"
          ? env.EXPO_PUBLIC_REVENUECAT_WEB_API_KEY
          : undefined
  const apiKey = platformKey?.trim() || env.EXPO_PUBLIC_REVENUECAT_API_KEY?.trim()

  if (!validPublicApiKey(apiKey)) {
    return {
      configured: false,
      message: translate("account:billing.missingApiKey"),
    }
  }

  return { configured: true, value: { apiKey } }
}

export function readRevenueCatConfig(): RevenueCatConfigResult {
  return validateRevenueCatConfig(
    {
      EXPO_PUBLIC_REVENUECAT_API_KEY: process.env.EXPO_PUBLIC_REVENUECAT_API_KEY,
      EXPO_PUBLIC_REVENUECAT_IOS_API_KEY: process.env.EXPO_PUBLIC_REVENUECAT_IOS_API_KEY,
      EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY: process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY,
      EXPO_PUBLIC_REVENUECAT_WEB_API_KEY: process.env.EXPO_PUBLIC_REVENUECAT_WEB_API_KEY,
    },
    Platform.OS,
  )
}
