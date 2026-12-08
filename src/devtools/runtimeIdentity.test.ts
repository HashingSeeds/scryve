import {
  buildRuntimeIdentity,
  clerkFrontendDomain,
  logRuntimeIdentity,
  revenueCatKeyKind,
} from "./runtimeIdentity"

const mockExtra: Record<string, unknown> = {
  appVariant: "development",
  devGitSha: "abc1234567890",
  devGitBranch: "feat/test",
}
let mockEnvironment = "development"

jest.mock("expo-constants", () => ({
  __esModule: true,
  default: {
    get expoConfig() {
      return {
        version: "1.2.3",
        ios: { bundleIdentifier: "com.sowinghope.count.dev" },
        extra: mockExtra,
      }
    },
  },
}))

jest.mock("expo-application", () => ({
  applicationId: "com.sowinghope.count.dev",
  nativeApplicationVersion: "1.2.3",
  nativeBuildVersion: "42",
}))

jest.mock("expo-updates", () => ({
  runtimeVersion: "fp-123",
  isEnabled: false,
  isEmbeddedLaunch: true,
  updateId: null,
}))

jest.mock("@/utils/buildEnvironment", () => ({
  buildEnvironment: () => mockEnvironment,
}))

describe("runtimeIdentity", () => {
  const envKeys = [
    "EXPO_PUBLIC_GIT_SHA",
    "EXPO_PUBLIC_GIT_BRANCH",
    "EXPO_PUBLIC_CONVEX_URL",
    "EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY",
    "EXPO_PUBLIC_REVENUECAT_IOS_API_KEY",
    "EXPO_PUBLIC_REVENUECAT_API_KEY",
  ] as const
  const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]))

  beforeEach(() => {
    mockEnvironment = "development"
    delete process.env.EXPO_PUBLIC_GIT_SHA
    delete process.env.EXPO_PUBLIC_GIT_BRANCH
    process.env.EXPO_PUBLIC_CONVEX_URL = "https://dev-otter.convex.cloud"
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = `pk_test_${Buffer.from("cool-frog.clerk.accounts.dev$").toString("base64").replace(/=+$/, "")}`
    process.env.EXPO_PUBLIC_REVENUECAT_IOS_API_KEY = "appl_AbCdEf12345"
    delete process.env.EXPO_PUBLIC_REVENUECAT_API_KEY
  })

  afterEach(() => {
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
    delete (globalThis as Record<string, unknown>).__SCRYVE_RUNTIME_IDENTITY__
    jest.restoreAllMocks()
  })

  it("extracts clerk domain without exposing keys", () => {
    const key = `pk_test_${Buffer.from("foo-bar.clerk.accounts.dev$").toString("base64").replace(/=+$/, "")}`
    expect(clerkFrontendDomain(key)).toBe("foo-bar.clerk.accounts.dev")
    expect(clerkFrontendDomain("pk_test_replace_me")).toBeNull()
    expect(clerkFrontendDomain("sk_test_secret")).toBeNull()
  })

  it("classifies RevenueCat key kinds without returning raw keys", () => {
    expect(revenueCatKeyKind({ EXPO_PUBLIC_REVENUECAT_IOS_API_KEY: "test_123" }, "ios")).toBe(
      "test",
    )
    expect(revenueCatKeyKind({ EXPO_PUBLIC_REVENUECAT_IOS_API_KEY: "appl_123" }, "ios")).toBe(
      "appl",
    )
    expect(
      revenueCatKeyKind({ EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY: "goog_123" }, "android"),
    ).toBe("goog")
    expect(revenueCatKeyKind({ EXPO_PUBLIC_REVENUECAT_API_KEY: "rcb_sb_123" }, "web")).toBe(
      "rcb_sb",
    )
    expect(revenueCatKeyKind({ EXPO_PUBLIC_REVENUECAT_API_KEY: "test_replace_me" }, "ios")).toBe(
      "none",
    )
  })

  it("builds a secret-free runtime identity manifest", () => {
    const identity = buildRuntimeIdentity()
    expect(identity).toEqual(
      expect.objectContaining({
        gitSha: "abc1234567890",
        gitBranch: "feat/test",
        appVariant: "development",
        environment: "development",
        bundleId: "com.sowinghope.count.dev",
        convexUrl: "https://dev-otter.convex.cloud",
        clerkDomain: "cool-frog.clerk.accounts.dev",
        revenueCatKeyKind: "appl",
      }),
    )
    expect(JSON.stringify(identity)).not.toContain("appl_AbCdEf12345")
    expect(JSON.stringify(identity)).not.toContain("pk_test_")
  })

  it("prefers bundle-inlined EXPO_PUBLIC_GIT_SHA over Expo config extra", () => {
    process.env.EXPO_PUBLIC_GIT_SHA = "prhead9999999"
    process.env.EXPO_PUBLIC_GIT_BRANCH = "feat/pr-preview"
    const identity = buildRuntimeIdentity()
    expect(identity.gitSha).toBe("prhead9999999")
    expect(identity.gitBranch).toBe("feat/pr-preview")
  })

  it("logs scryve-identity in development and stays quiet in production", () => {
    const info = jest.spyOn(console, "info").mockImplementation(() => {})
    const emitted = logRuntimeIdentity()
    expect(emitted?.gitSha).toBe("abc1234567890")
    expect(info).toHaveBeenCalledWith(
      expect.stringContaining('scryve-identity {"gitSha":"abc1234567890"'),
    )
    expect((globalThis as Record<string, unknown>).__SCRYVE_RUNTIME_IDENTITY__).toEqual(emitted)

    info.mockClear()
    mockEnvironment = "production"
    expect(logRuntimeIdentity()).toBeNull()
    expect(info).not.toHaveBeenCalled()
  })
})
