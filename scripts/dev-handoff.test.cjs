const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const test = require("node:test")

const {
  buildDevClientDeepLink,
  findMetroStateForWorktree,
  findShellShadows,
  findTailscaleServeUrl,
  loadWorktreeEnv,
  parseRuntimeIdentityFromLog,
  revenueCatKeyKinds,
  validateHandoff,
} = require("./dev-handoff.cjs")
const { processInfo } = require("./dev-preflight.cjs")

test("parseRuntimeIdentityFromLog returns the last scryve-identity payload", () => {
  const log = [
    'info scryve-identity {"gitSha":"old1111","convexUrl":"https://old.convex.cloud"}',
    "random app log",
    'info scryve-identity {"gitSha":"new2222","convexUrl":"https://new.convex.cloud"}',
  ].join("\n")
  assert.deepEqual(parseRuntimeIdentityFromLog(log), {
    gitSha: "new2222",
    convexUrl: "https://new.convex.cloud",
  })
})

test("loadWorktreeEnv uses Expo env loader, expands shell vars, and honors EXPO_NO_DOTENV", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scryve-env-"))
  fs.writeFileSync(path.join(dir, ".env"), "EXPO_PUBLIC_CONVEX_URL=https://base.convex.cloud\n")
  fs.writeFileSync(
    path.join(dir, ".env.local"),
    "EXPO_PUBLIC_CONVEX_URL=https://${HANDOFF_CONVEX_HOST}\n",
  )
  fs.writeFileSync(
    path.join(dir, ".env.production.local"),
    "EXPO_PUBLIC_CONVEX_URL=https://prod-local.convex.cloud\n",
  )

  const prev = process.env.EXPO_NO_DOTENV
  delete process.env.EXPO_NO_DOTENV
  try {
    assert.equal(
      loadWorktreeEnv(dir, {
        variant: "development",
        shellEnv: { HANDOFF_CONVEX_HOST: "interpolated.convex.cloud" },
      }).EXPO_PUBLIC_CONVEX_URL,
      "https://interpolated.convex.cloud",
    )
    assert.equal(
      loadWorktreeEnv(dir, { variant: "preview" }).EXPO_PUBLIC_CONVEX_URL,
      "https://prod-local.convex.cloud",
    )
    process.env.EXPO_NO_DOTENV = "1"
    assert.deepEqual(loadWorktreeEnv(dir, { variant: "development" }), {})
  } finally {
    if (prev === undefined) delete process.env.EXPO_NO_DOTENV
    else process.env.EXPO_NO_DOTENV = prev
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("findShellShadows flags shell vars that differ from worktree env files including empty overrides", () => {
  assert.deepEqual(
    findShellShadows(
      {
        EXPO_PUBLIC_CONVEX_URL: "https://stale.convex.cloud",
        EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: "",
        UNRELATED: "1",
      },
      {
        EXPO_PUBLIC_CONVEX_URL: "https://worktree.convex.cloud",
        EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_abc",
      },
    ),
    ["EXPO_PUBLIC_CONVEX_URL", "EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY"],
  )
})

test("revenueCatKeyKinds checks each platform independently so valid iOS does not mask Android test key", () => {
  const kinds = revenueCatKeyKinds({
    EXPO_PUBLIC_REVENUECAT_IOS_API_KEY: "appl_ios123",
    EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY: "test_android123",
  })
  assert.deepEqual(kinds, { ios: "appl", android: "test", web: "none" })

  const result = validateHandoff({
    git: { sha: "aaaaaaa1111", branch: "feat/x", dirty: false, pushed: true },
    variant: "preview",
    buildOnly: true,
    requirePushed: false,
    fileEnv: {
      EXPO_PUBLIC_CONVEX_URL: "https://preview.convex.cloud",
      EXPO_PUBLIC_REVENUECAT_IOS_API_KEY: "appl_ios123",
      EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY: "test_android123",
    },
    convexReachable: true,
  })
  assert.equal(result.ok, false)
  assert.ok(result.errors.some((e) => e.includes("android") && e.includes("RevenueCat test key")))
})

test("findTailscaleServeUrl locates only root-mounted IPv4 loopback Serve proxies for the selected Metro port", () => {
  const status = {
    Web: {
      "macbook.potoroo-tet.ts.net:443": {
        Handlers: {
          "/": { Proxy: "http://127.0.0.1:8082" },
          "/metro": { Proxy: "http://127.0.0.1:8083" },
        },
      },
      "macbook.potoroo-tet.ts.net:8443": {
        Handlers: {
          "/": { Proxy: "http://127.0.0.1:8085" },
        },
      },
      "macbook.potoroo-tet.ts.net:9443": {
        Handlers: {
          "/": { Proxy: "http://[::1]:8086" },
        },
      },
    },
  }
  assert.equal(findTailscaleServeUrl(status, 8082), "https://macbook.potoroo-tet.ts.net")
  assert.equal(findTailscaleServeUrl(status, 8085), "https://macbook.potoroo-tet.ts.net:8443")
  assert.equal(findTailscaleServeUrl(status, 8086), null)
  assert.equal(findTailscaleServeUrl(status, 8083), null)
  assert.equal(findTailscaleServeUrl(status, 8081), null)
})

test("validateHandoff requires runtime log, reachable HTTPS Serve link, worktree ownership, and matching runtime fields", () => {
  const missingEvidence = validateHandoff({
    git: { sha: "aaaaaaa1111", branch: "feat/x", dirty: false, pushed: true },
    variant: "development",
    requirePushed: true,
    fileEnv: { EXPO_PUBLIC_CONVEX_URL: "https://dev.convex.cloud" },
    convexReachable: true,
    metro: { port: 8082, running: true, ownerMatches: false, ownerCwd: "/other/wt" },
  })
  assert.equal(missingEvidence.ok, false)
  assert.ok(missingEvidence.errors.some((e) => e.includes("Runtime identity log is required")))
  assert.ok(missingEvidence.errors.some((e) => e.includes("belongs to /other/wt")))

  const noHttps = validateHandoff({
    git: { sha: "aaaaaaa1111", branch: "feat/x", dirty: false, pushed: true },
    variant: "development",
    requirePushed: true,
    fileEnv: {
      EXPO_PUBLIC_CONVEX_URL: "https://dev.convex.cloud",
      EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: `pk_test_${globalThis.btoa("expected.clerk.accounts.dev$").replace(/=+$/, "")}`,
    },
    convexReachable: true,
    metro: { port: 8082, running: true, ownerMatches: true },
    runtimeIdentity: {
      gitSha: "aaaaaaa1111",
      convexUrl: "https://dev.convex.cloud",
      clerkDomain: "wrong.clerk.accounts.dev",
      appVariant: "preview",
      environment: "development",
      platform: "ios",
      revenueCatKeyKind: "appl",
    },
  })
  assert.equal(noHttps.ok, false)
  assert.ok(noHttps.errors.some((e) => e.includes("Tailscale Serve HTTPS proxy")))
  assert.ok(noHttps.errors.some((e) => e.includes('appVariant "preview"')))
  assert.ok(noHttps.errors.some((e) => e.includes('expected "none"')))
  assert.ok(noHttps.errors.some((e) => e.includes("Clerk domain wrong.clerk.accounts.dev")))
})

test("validateHandoff passes and emits verified Tailscale Serve deep link", () => {
  const result = validateHandoff({
    git: { sha: "aaaaaaa1111", branch: "feat/x", dirty: false, pushed: true },
    variant: "development",
    requirePushed: true,
    fileEnv: {
      EXPO_PUBLIC_CONVEX_URL: "https://dev.convex.cloud",
      EXPO_PUBLIC_REVENUECAT_IOS_API_KEY: "appl_12345",
    },
    convexReachable: true,
    metro: { port: 8082, running: true, ownerMatches: true },
    runtimeIdentity: {
      gitSha: "aaaaaaa1111",
      convexUrl: "https://dev.convex.cloud/",
      appVariant: "development",
      environment: "development",
      platform: "ios",
      revenueCatKeyKind: "appl",
    },
    tailscaleServe: {
      url: "https://macbook.potoroo-tet.ts.net",
      reachable: true,
    },
  })
  assert.equal(result.ok, true)
  assert.equal(
    result.summary.deepLink,
    buildDevClientDeepLink({
      scheme: "scryve-dev",
      metroUrl: "https://macbook.potoroo-tet.ts.net",
    }),
  )

  const buildOnlyPass = validateHandoff({
    git: { sha: "aaaaaaa1111", branch: "feat/x", dirty: false, pushed: true },
    variant: "preview",
    buildOnly: true,
    requirePushed: true,
    fileEnv: {
      EXPO_PUBLIC_CONVEX_URL: "https://preview.convex.cloud",
      EXPO_PUBLIC_REVENUECAT_IOS_API_KEY: "appl_12345",
    },
    convexReachable: true,
    runtimeIdentity: null,
  })
  assert.equal(buildOnlyPass.ok, true)
})

test("findMetroStateForWorktree rejects stale records whose process identity does not match", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scryve-handoff-"))
  const wt = path.join(dir, "wt")
  const stateDir = path.join(dir, "state")
  fs.mkdirSync(wt)
  fs.mkdirSync(stateDir)
  fs.writeFileSync(
    path.join(stateDir, "stale.json"),
    JSON.stringify({ worktree: wt, port: 8085, pid: process.pid, identity: "stale-proc" }),
  )
  assert.equal(findMetroStateForWorktree(wt, stateDir), null)

  const current = processInfo(process.pid)
  fs.writeFileSync(
    path.join(stateDir, "live.json"),
    JSON.stringify({ worktree: wt, port: 8086, pid: process.pid, identity: current?.identity }),
  )
  assert.equal(findMetroStateForWorktree(wt, stateDir)?.port, 8086)
  fs.rmSync(dir, { recursive: true, force: true })
})
