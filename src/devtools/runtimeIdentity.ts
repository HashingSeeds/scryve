import { Platform } from "react-native"
import * as Application from "expo-application"
import Constants from "expo-constants"
import * as Updates from "expo-updates"

import { buildEnvironment } from "@/utils/buildEnvironment"

export type RevenueCatKeyKind = "test" | "appl" | "goog" | "rcb" | "rcb_sb" | "none"

export interface RuntimeIdentity {
  gitSha: string | null
  gitBranch: string | null
  appVariant: string
  environment: string
  bundleId: string | null
  appVersion: string | null
  nativeBuild: string | null
  runtimeVersion: string | null
  updateId: string | null
  platform: string
  convexUrl: string | null
  clerkDomain: string | null
  revenueCatKeyKind: RevenueCatKeyKind
}

export function clerkFrontendDomain(publishableKey: string | undefined): string | null {
  if (!publishableKey || publishableKey.includes("replace_me")) return null
  const parts = publishableKey.trim().split("_")
  if (parts.length !== 3 || parts[0] !== "pk" || !["test", "live"].includes(parts[1])) return null
  try {
    const encoded = parts[2].replace(/-/g, "+").replace(/_/g, "/")
    const decoded = globalThis.atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "="))
    if (!decoded.endsWith("$")) return null
    const domain = decoded.slice(0, -1)
    return domain.includes(".") && !domain.includes("$") ? domain : null
  } catch {
    return null
  }
}

export function revenueCatKeyKind(
  env: Record<string, string | undefined>,
  platform: string,
): RevenueCatKeyKind {
  const platformKey =
    platform === "ios"
      ? env.EXPO_PUBLIC_REVENUECAT_IOS_API_KEY
      : platform === "android"
        ? env.EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY
        : platform === "web"
          ? env.EXPO_PUBLIC_REVENUECAT_WEB_API_KEY
          : undefined
  const key = platformKey?.trim() || env.EXPO_PUBLIC_REVENUECAT_API_KEY?.trim()
  if (!key || key.includes("replace_me")) return "none"
  const match = /^(test|appl|goog|rcb_sb|rcb)_/.exec(key)
  return (match?.[1] as RevenueCatKeyKind | undefined) ?? "none"
}

export function buildRuntimeIdentity(): RuntimeIdentity {
  const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>
  const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null)
  const bundleId =
    Platform.OS === "ios"
      ? str(Constants.expoConfig?.ios?.bundleIdentifier)
      : Platform.OS === "android"
        ? str(Constants.expoConfig?.android?.package)
        : null
  const env = {
    EXPO_PUBLIC_REVENUECAT_API_KEY: process.env.EXPO_PUBLIC_REVENUECAT_API_KEY,
    EXPO_PUBLIC_REVENUECAT_IOS_API_KEY: process.env.EXPO_PUBLIC_REVENUECAT_IOS_API_KEY,
    EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY: process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY,
    EXPO_PUBLIC_REVENUECAT_WEB_API_KEY: process.env.EXPO_PUBLIC_REVENUECAT_WEB_API_KEY,
  }
  return {
    gitSha:
      str(process.env.EXPO_PUBLIC_GIT_SHA) ?? str(extra.devGitSha) ?? str(extra.releaseCommit),
    gitBranch: str(process.env.EXPO_PUBLIC_GIT_BRANCH) ?? str(extra.devGitBranch),
    appVariant: str(extra.appVariant) ?? "local",
    environment: buildEnvironment(),
    bundleId: Application.applicationId ?? bundleId,
    appVersion:
      Platform.OS === "web"
        ? str(Constants.expoConfig?.version)
        : (Application.nativeApplicationVersion ?? str(Constants.expoConfig?.version)),
    nativeBuild: Application.nativeBuildVersion ?? null,
    runtimeVersion: Updates.runtimeVersion || null,
    updateId: Updates.isEnabled && !Updates.isEmbeddedLaunch ? (Updates.updateId ?? null) : null,
    platform: Platform.OS,
    convexUrl: str(process.env.EXPO_PUBLIC_CONVEX_URL),
    clerkDomain: clerkFrontendDomain(process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY),
    revenueCatKeyKind: revenueCatKeyKind(env, Platform.OS),
  }
}

/** why: dev-handoff and agents read this line from device logs or CDP to prove the running bundle matches HEAD; store and beta builds stay quiet. */
export function logRuntimeIdentity(): RuntimeIdentity | null {
  if (!["development", "preview"].includes(buildEnvironment())) return null
  const identity = buildRuntimeIdentity()
  ;(globalThis as Record<string, unknown>).__SCRYVE_RUNTIME_IDENTITY__ = identity
  console.info(`scryve-identity ${JSON.stringify(identity)}`)
  return identity
}
