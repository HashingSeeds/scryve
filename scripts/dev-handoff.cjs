const { isEnabled: isExpoDotenvEnabled, parseEnvFiles, parseProjectEnv } = require("@expo/env")
const { execFileSync, spawnSync } = require("node:child_process")
const fs = require("node:fs")
const path = require("node:path")
const { URL } = require("node:url")

const { liveRecords, processInfo, stateDir: defaultStateDir } = require("./dev-preflight.cjs")
const { OPEN_PATH } = require("./metro-open-middleware.cjs")

const GUARDED_ENV_KEYS = [
  "EXPO_PUBLIC_CONVEX_URL",
  "CONVEX_DEPLOYMENT",
  "EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY",
  "EXPO_PUBLIC_REVENUECAT_API_KEY",
  "EXPO_PUBLIC_REVENUECAT_IOS_API_KEY",
  "EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY",
  "EXPO_PUBLIC_REVENUECAT_WEB_API_KEY",
]

const GUARDED_SET = new Set(GUARDED_ENV_KEYS)

function expoModeForVariant(variant = "development") {
  return variant === "development" ? "development" : "production"
}

function loadWorktreeEnv(
  cwd,
  { variant = "development", envFiles = null, shellEnv = process.env } = {},
) {
  if (!isExpoDotenvEnabled()) return {}
  if (Array.isArray(envFiles) && envFiles.length > 0) {
    const paths = envFiles
      .map((rel) => (path.isAbsolute(rel) ? rel : path.join(cwd, rel)))
      .reverse()
    return parseEnvFiles(paths, { systemEnv: shellEnv }).env
  }
  return parseProjectEnv(cwd, { mode: expoModeForVariant(variant), systemEnv: shellEnv }).env
}

function loadShadowBaselineEnv(
  cwd,
  { variant = "development", envFiles = null, shellEnv = process.env } = {},
) {
  const expandEnv = Object.fromEntries(
    Object.entries(shellEnv).filter(([key]) => !GUARDED_SET.has(key)),
  )
  return loadWorktreeEnv(cwd, { variant, envFiles, shellEnv: expandEnv })
}

function clerkFrontendDomain(publishableKey) {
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

function findShellShadows(shellEnv, fileEnv) {
  const shadows = []
  for (const key of GUARDED_ENV_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(shellEnv, key) || shellEnv[key] === undefined) {
      continue
    }
    const shellValue = String(shellEnv[key]).trim()
    const fileValue = fileEnv[key]?.trim()
    if (fileValue && shellValue !== fileValue) {
      shadows.push(key)
    }
  }
  return shadows
}

function classifyRevenueCatKey(value) {
  const trimmed = value?.trim()
  if (!trimmed || trimmed.includes("replace_me")) return "none"
  const match = /^(test|appl|goog|rcb_sb|rcb)_/.exec(trimmed)
  return match ? match[1] : "none"
}

function revenueCatKeyKinds(env) {
  const fallback = env.EXPO_PUBLIC_REVENUECAT_API_KEY
  return {
    ios: classifyRevenueCatKey(env.EXPO_PUBLIC_REVENUECAT_IOS_API_KEY?.trim() || fallback),
    android: classifyRevenueCatKey(env.EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY?.trim() || fallback),
    web: classifyRevenueCatKey(env.EXPO_PUBLIC_REVENUECAT_WEB_API_KEY?.trim() || fallback),
  }
}

function parseRuntimeIdentityFromLog(logText) {
  if (!logText) return null
  const lines = logText.split(/\r?\n/)
  for (let i = lines.length - 1; i >= 0; i--) {
    const marker = lines[i].indexOf("scryve-identity {")
    if (marker === -1) continue
    try {
      return JSON.parse(lines[i].slice(marker + "scryve-identity ".length))
    } catch {
      return null
    }
  }
  return null
}

function findMetroStateForWorktree(cwd, dir = defaultStateDir, records = null) {
  const resolved = fs.existsSync(cwd) ? fs.realpathSync(cwd) : path.resolve(cwd)
  const live = records ?? liveRecords(dir)
  for (const record of live) {
    if (!record?.worktree || !record?.port) continue
    const target = fs.existsSync(record.worktree)
      ? fs.realpathSync(record.worktree)
      : path.resolve(record.worktree)
    if (target === resolved) return record
  }
  return null
}

function ipv4ListenerPids(port) {
  const exactV4 = []
  const wildV4 = []
  const wildV6 = []
  if (process.platform === "linux") {
    const out = spawnSync("ss", ["-ltnp", `sport = :${port}`], { encoding: "utf8" }).stdout ?? ""
    for (const line of out.split(/\r?\n/)) {
      const pidMatch = /pid=(\d+)/.exec(line)
      if (!pidMatch) continue
      const pid = Number(pidMatch[1])
      if (line.includes(`127.0.0.1:${port}`)) exactV4.push(pid)
      else if (line.includes(`0.0.0.0:${port}`) || line.includes(`*:${port}`)) wildV4.push(pid)
      else if (line.includes(`[::]:${port}`) || line.includes(`:::${port}`)) wildV6.push(pid)
    }
    return [...exactV4, ...wildV4, ...wildV6]
  }
  const out =
    spawnSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fptn"], { encoding: "utf8" })
      .stdout ?? ""
  let curPid = null
  let curType = null
  for (const line of out.split(/\r?\n/)) {
    if (line.startsWith("p")) {
      curPid = Number(line.slice(1))
      curType = null
    } else if (line.startsWith("t")) {
      curType = line.slice(1)
    } else if (line.startsWith("n") && curPid) {
      const addr = line.slice(1)
      if (curType === "IPv4") {
        if (addr === `127.0.0.1:${port}`) exactV4.push(curPid)
        else if (addr === `*:${port}` || addr === `0.0.0.0:${port}`) wildV4.push(curPid)
      } else if (curType === "IPv6") {
        if (addr === `*:${port}` || addr === `[::]:${port}`) wildV6.push(curPid)
      }
    }
  }
  return [...exactV4, ...wildV4, ...wildV6]
}

function listenerCwdForPort(port) {
  if (!Number.isFinite(port) || port <= 0) return null
  for (const pid of ipv4ListenerPids(port)) {
    const info = processInfo(pid)
    if (info?.cwd) {
      return fs.existsSync(info.cwd) ? fs.realpathSync(info.cwd) : path.resolve(info.cwd)
    }
  }
  return null
}

function findTailscaleServeUrl(serveStatus, metroPort) {
  if (!serveStatus || !metroPort || typeof serveStatus !== "object") return null
  const web = serveStatus.Web
  if (!web || typeof web !== "object") return null
  const targets = new Set([`http://127.0.0.1:${metroPort}`, `127.0.0.1:${metroPort}`])
  for (const [hostPort, config] of Object.entries(web)) {
    const rootHandler = config?.Handlers?.["/"]
    const proxy =
      typeof rootHandler?.Proxy === "string" ? rootHandler.Proxy.trim().replace(/\/$/, "") : ""
    if (!targets.has(proxy)) continue
    const cleanHostPort = hostPort.replace(/:443$/, "")
    return `https://${cleanHostPort}`
  }
  return null
}

function buildDevClientDeepLink({ scheme, metroUrl }) {
  return `${scheme}://expo-development-client/?url=${encodeURIComponent(metroUrl)}`
}

function buildOpenUrl({ scheme, metroUrl }) {
  const cleanBase = String(metroUrl).replace(/\/$/, "")
  return scheme === "scryve-dev"
    ? `${cleanBase}${OPEN_PATH}`
    : `${cleanBase}${OPEN_PATH}?scheme=${encodeURIComponent(scheme)}`
}

function parseManifestLaunchOrigin(manifestText, expectedBaseUrl) {
  let expectedOrigin = null
  try {
    expectedOrigin = new URL(expectedBaseUrl).origin
  } catch {
    expectedOrigin = null
  }
  let parsed = null
  try {
    parsed = JSON.parse(manifestText)
  } catch {
    return {
      ok: false,
      launchAssetUrl: null,
      launchAssetOrigin: null,
      expectedOrigin,
      originMatches: false,
      reason: "Expo manifest response was not valid JSON",
    }
  }
  const launchAssetUrl =
    typeof parsed?.launchAsset?.url === "string" ? parsed.launchAsset.url.trim() : null
  if (!launchAssetUrl) {
    return {
      ok: false,
      launchAssetUrl: null,
      launchAssetOrigin: null,
      expectedOrigin,
      originMatches: false,
      reason: "Expo manifest is missing launchAsset.url",
    }
  }
  let launchAssetOrigin = null
  try {
    launchAssetOrigin = new URL(launchAssetUrl).origin
  } catch {
    launchAssetOrigin = null
  }
  return {
    ok: true,
    launchAssetUrl,
    launchAssetOrigin,
    expectedOrigin,
    originMatches: Boolean(
      launchAssetOrigin && expectedOrigin && launchAssetOrigin === expectedOrigin,
    ),
    reason: null,
  }
}

function validateHandoff({
  git,
  variant = "development",
  buildOnly = false,
  requirePushed = true,
  fileEnv,
  shadowBaselineEnv = fileEnv,
  shellEnv = {},
  convexReachable = null,
  metro = null,
  runtimeIdentity = null,
  tailscaleServe = null,
  allowHttp = false,
}) {
  const errors = []
  const warnings = []
  const effectiveEnv = { ...fileEnv, ...shellEnv }
  const expectedConvexUrl = effectiveEnv.EXPO_PUBLIC_CONVEX_URL?.trim()?.replace(/\/$/, "") || null
  const expectedClerkDomain = clerkFrontendDomain(effectiveEnv.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY)

  if (requirePushed && git) {
    if (!git.pushed) {
      errors.push(
        `HEAD (${git.sha?.slice(0, 7) ?? "unknown"}) is not pushed to origin/${git.branch}. Push before asking Matthew to test.`,
      )
    }
    if (git.dirty) {
      errors.push(
        "Working tree has uncommitted changes not reflected in HEAD. Commit and push before handoff, or pass --local for local-only checks.",
      )
    }
  } else if (git?.dirty) {
    warnings.push("Working tree has uncommitted changes not reflected in HEAD.")
  }

  const shadows = findShellShadows(shellEnv, shadowBaselineEnv)
  if (shadows.length > 0) {
    errors.push(
      `Shell environment overrides worktree env files for: ${shadows.join(", ")}. Unset them before launching Metro or testing.`,
    )
  }

  const rcKinds = revenueCatKeyKinds(effectiveEnv)
  if (variant !== "development") {
    const testPlatforms = Object.entries(rcKinds)
      .filter(([, kind]) => kind === "test")
      .map(([platform]) => platform)
    if (testPlatforms.length > 0) {
      errors.push(
        `RevenueCat test key (test_*) is configured for variant "${variant}" on ${testPlatforms.join(", ")}, which crashes non-development builds on launch.`,
      )
    }
  }

  if (!expectedConvexUrl) {
    errors.push("EXPO_PUBLIC_CONVEX_URL is missing from the worktree environment.")
  } else if (convexReachable === false) {
    errors.push(
      `Convex deployment at ${expectedConvexUrl} did not answer /instance_name with HTTP 200.`,
    )
  }

  if (!buildOnly) {
    if (!metro?.port) {
      errors.push(
        "No live Metro server found for this worktree. Start Metro with pnpm start (or pass --port <port>), or pass --build-only for non-Metro builds.",
      )
    } else if (metro.ownerMatches === false) {
      errors.push(
        `Metro listener on port ${metro.port} belongs to ${metro.ownerCwd ?? "another process"}, not this worktree.`,
      )
    } else if (!metro.running) {
      errors.push(`Metro on port ${metro.port} is not running (${metro.reason ?? "no status"}).`)
    }
  }

  if (requirePushed && !buildOnly && !runtimeIdentity) {
    errors.push(
      "Runtime identity log is required for a verified handoff. Pass --log <app-log-path> (or --local for pre-launch local checks, or --build-only for non-Metro builds).",
    )
  }

  if (runtimeIdentity) {
    const runtimeSha =
      typeof runtimeIdentity.gitSha === "string" && runtimeIdentity.gitSha.trim()
        ? runtimeIdentity.gitSha.trim()
        : null
    if (git?.sha && !runtimeSha) {
      errors.push("Runtime identity log is missing gitSha; cannot prove the device matches HEAD.")
    } else if (git?.sha && runtimeSha && runtimeSha !== git.sha) {
      errors.push(
        `Device is running gitSha ${runtimeSha.slice(0, 7)}, not HEAD ${git.sha.slice(0, 7)}. Reload or reinstall before handoff.`,
      )
    }
    const runtimeConvex = runtimeIdentity.convexUrl?.trim()?.replace(/\/$/, "") || null
    if (expectedConvexUrl && !runtimeConvex) {
      errors.push(`Runtime identity log is missing convexUrl; expected ${expectedConvexUrl}.`)
    } else if (expectedConvexUrl && runtimeConvex && runtimeConvex !== expectedConvexUrl) {
      errors.push(`Device is pointed at Convex ${runtimeConvex}, expected ${expectedConvexUrl}.`)
    }
    const loggedClerk =
      typeof runtimeIdentity.clerkDomain === "string" && runtimeIdentity.clerkDomain.trim()
        ? runtimeIdentity.clerkDomain.trim()
        : null
    if (expectedClerkDomain && !loggedClerk) {
      errors.push(`Runtime identity log is missing clerkDomain; expected ${expectedClerkDomain}.`)
    } else if (expectedClerkDomain && loggedClerk && loggedClerk !== expectedClerkDomain) {
      errors.push(`Device is using Clerk domain ${loggedClerk}, expected ${expectedClerkDomain}.`)
    }
    const loggedVariant =
      typeof runtimeIdentity.appVariant === "string" && runtimeIdentity.appVariant.trim()
        ? runtimeIdentity.appVariant.trim()
        : null
    const loggedEnv =
      typeof runtimeIdentity.environment === "string" && runtimeIdentity.environment.trim()
        ? runtimeIdentity.environment.trim()
        : null
    if (!loggedVariant) {
      errors.push(`Runtime identity log is missing appVariant; expected "${variant}".`)
    } else if (loggedVariant !== variant) {
      errors.push(`Device is running appVariant "${loggedVariant}", expected "${variant}".`)
    }
    if (!loggedEnv) {
      errors.push(`Runtime identity log is missing environment; expected "${variant}".`)
    } else if (loggedEnv !== variant) {
      errors.push(`Device is running environment "${loggedEnv}", expected "${variant}".`)
    }
    const loggedPlatform =
      typeof runtimeIdentity.platform === "string" && runtimeIdentity.platform.trim()
        ? runtimeIdentity.platform.trim()
        : null
    const loggedRc =
      typeof runtimeIdentity.revenueCatKeyKind === "string" &&
      runtimeIdentity.revenueCatKeyKind.trim()
        ? runtimeIdentity.revenueCatKeyKind.trim()
        : null
    if (!loggedPlatform || !Object.prototype.hasOwnProperty.call(rcKinds, loggedPlatform)) {
      errors.push("Runtime identity log is missing a valid platform (ios, android, or web).")
    }
    if (!loggedRc) {
      errors.push("Runtime identity log is missing revenueCatKeyKind.")
    } else {
      if (variant !== "development" && loggedRc === "test") {
        errors.push(`Device log reports RevenueCat test key (test_*) on variant "${variant}".`)
      }
      if (
        loggedPlatform &&
        Object.prototype.hasOwnProperty.call(rcKinds, loggedPlatform) &&
        loggedRc !== rcKinds[loggedPlatform]
      ) {
        errors.push(
          `Device log reports RevenueCat key kind "${loggedRc}" on ${loggedPlatform}, expected "${rcKinds[loggedPlatform]}".`,
        )
      }
    }
  }

  const scheme = variant === "preview" ? "scryve-preview" : "scryve-dev"
  let metroUrl = null
  let openUrl = null
  let deepLink = null
  if (!buildOnly && metro?.port && metro.ownerMatches !== false) {
    if (tailscaleServe?.url && tailscaleServe.reachable) {
      metroUrl = tailscaleServe.url
      if (tailscaleServe.manifest) {
        if (!tailscaleServe.manifest.ok) {
          errors.push(
            `Expo manifest at ${tailscaleServe.url} failed verification (${tailscaleServe.manifest.reason ?? "unreachable"}).`,
          )
        } else if (!tailscaleServe.manifest.originMatches) {
          errors.push(
            `Expo manifest launchAsset URL (${tailscaleServe.manifest.launchAssetOrigin ?? tailscaleServe.manifest.launchAssetUrl}) does not match Tailscale Serve URL (${tailscaleServe.url}). Serve Tailscale HTTPS on the matching Metro port (tailscale serve --bg --https=${metro.port} http://127.0.0.1:${metro.port}) or set EXPO_PACKAGER_PROXY_URL=${tailscaleServe.url}.`,
          )
        }
      }
      if (tailscaleServe.openReachable === false) {
        warnings.push(
          `Metro ${OPEN_PATH} redirect endpoint is not active on ${tailscaleServe.url}${OPEN_PATH}; restart Metro to pick up metro.config.js or share the raw Metro URL.`,
        )
      }
    } else if (tailscaleServe?.url && tailscaleServe.reachable === false) {
      errors.push(
        `Tailscale Serve URL ${tailscaleServe.url} did not return packager-status:running (${tailscaleServe.reason ?? "unreachable"}).`,
      )
    } else if (allowHttp) {
      metroUrl = `http://127.0.0.1:${metro.port}`
    } else {
      const message = `No reachable root-mounted Tailscale Serve HTTPS proxy found for port ${metro.port}. Run "tailscale serve --bg --https=${metro.port} http://127.0.0.1:${metro.port}" (matching Metro's port so launchAsset URLs resolve, never raw http://<tailscale-ip>) before handoff, or pass --allow-http for local simulator checks.`
      if (requirePushed) errors.push(message)
      else warnings.push(message)
    }
    if (metroUrl) {
      openUrl = buildOpenUrl({ scheme, metroUrl })
      deepLink = buildDevClientDeepLink({ scheme, metroUrl })
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    summary: {
      gitSha: git?.sha ?? null,
      branch: git?.branch ?? null,
      pushed: git?.pushed ?? null,
      dirty: git?.dirty ?? null,
      variant,
      buildOnly,
      convexUrl: expectedConvexUrl,
      revenueCatKeyKinds: rcKinds,
      metroPort: metro?.port ?? null,
      metroRunning: metro?.running ?? null,
      metroUrl,
      openUrl,
      deepLink,
      runtimeIdentity,
    },
  }
}

function runGit(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 5000,
  }).trim()
}

function readGitState(cwd, { skipNetwork = false } = {}) {
  const sha = runGit(cwd, ["rev-parse", "HEAD"])
  const branch = runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"])
  const dirty = runGit(cwd, ["status", "--porcelain"]).length > 0
  let pushed = false
  if (branch && branch !== "HEAD") {
    try {
      if (skipNetwork) {
        const remoteSha = runGit(cwd, ["rev-parse", `refs/remotes/origin/${branch}`])
        pushed = remoteSha === sha
      } else {
        const out = runGit(cwd, ["ls-remote", "origin", `refs/heads/${branch}`])
        const remoteSha = out.split(/\s+/)[0] || ""
        pushed = remoteSha === sha
      }
    } catch {
      pushed = false
    }
  }
  return { sha, branch, dirty, pushed }
}

function readTailscaleServeStatus() {
  try {
    const out = execFileSync("tailscale", ["serve", "status", "--json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3000,
    })
    return JSON.parse(out)
  } catch {
    return null
  }
}

async function probeUrl(url, timeoutMs = 4000, headers = undefined) {
  try {
    const signal =
      typeof globalThis.AbortSignal?.timeout === "function"
        ? globalThis.AbortSignal.timeout(timeoutMs)
        : undefined
    const res = await fetch(url, { method: "GET", headers, signal })
    return { ok: res.ok, status: res.status, text: await res.text().catch(() => "") }
  } catch (error) {
    return { ok: false, status: 0, text: error instanceof Error ? error.message : String(error) }
  }
}

async function probeExpoManifest(baseUrl, timeoutMs = 3000) {
  const response = await probeUrl(baseUrl, timeoutMs, { "expo-platform": "ios" })
  if (!response.ok) {
    return {
      ok: false,
      launchAssetUrl: null,
      launchAssetOrigin: null,
      expectedOrigin: null,
      originMatches: false,
      reason: `HTTP ${response.status || response.text}`,
    }
  }
  return parseManifestLaunchOrigin(response.text, baseUrl)
}

function parseArgs(argv) {
  const opts = {
    variant: process.env.APP_VARIANT || "development",
    buildOnly: false,
    requirePushed: true,
    skipNetwork: false,
    allowHttp: false,
    json: false,
    port: null,
    logPath: null,
    envFiles: null,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--local") opts.requirePushed = false
    else if (arg === "--require-pushed") opts.requirePushed = true
    else if (arg === "--build-only") opts.buildOnly = true
    else if (arg === "--skip-network") opts.skipNetwork = true
    else if (arg === "--allow-http") opts.allowHttp = true
    else if (arg === "--json") opts.json = true
    else if (arg === "--variant") opts.variant = argv[++i]
    else if (arg === "--port") opts.port = Number(argv[++i])
    else if (arg === "--log") opts.logPath = argv[++i]
    else if (arg === "--env-file") {
      opts.envFiles = opts.envFiles ?? []
      opts.envFiles.push(argv[++i])
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true
    } else {
      throw new Error(`Unknown option: ${arg}`)
    }
  }
  return opts
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    console.log(
      "Usage: pnpm dev:handoff [--local] [--build-only] [--variant development|preview] [--port <port>] [--log <app-log-path>] [--skip-network] [--allow-http] [--json]",
    )
    return
  }
  const cwd = fs.realpathSync(process.cwd())
  const git = readGitState(cwd, { skipNetwork: opts.skipNetwork })
  const fileEnv = loadWorktreeEnv(cwd, {
    variant: opts.variant,
    envFiles: opts.envFiles,
    shellEnv: process.env,
  })
  const shadowBaselineEnv = loadShadowBaselineEnv(cwd, {
    variant: opts.variant,
    envFiles: opts.envFiles,
    shellEnv: process.env,
  })
  const effectiveConvexUrl = (
    process.env.EXPO_PUBLIC_CONVEX_URL ||
    fileEnv.EXPO_PUBLIC_CONVEX_URL ||
    ""
  )
    .trim()
    .replace(/\/$/, "")

  let convexReachable = null
  if (!opts.skipNetwork && effectiveConvexUrl) {
    const probe = await probeUrl(`${effectiveConvexUrl}/instance_name`)
    convexReachable = probe.ok
  }

  let metro = null
  let tailscaleServe = null
  if (!opts.buildOnly) {
    const state = findMetroStateForWorktree(cwd)
    const metroPort = opts.port || state?.port || null
    if (metroPort) {
      const ownerCwd = listenerCwdForPort(metroPort)
      const ownerMatches = ownerCwd === cwd
      if (opts.skipNetwork) {
        metro = { port: metroPort, running: true, ownerMatches, ownerCwd }
      } else {
        const status = await probeUrl(`http://127.0.0.1:${metroPort}/status`, 2000)
        metro = {
          port: metroPort,
          running: status.ok && status.text.includes("packager-status:running"),
          ownerMatches,
          ownerCwd,
          reason: status.ok
            ? status.text.trim().slice(0, 80)
            : `HTTP ${status.status || status.text}`,
        }
        if (ownerMatches) {
          const serveUrl = findTailscaleServeUrl(readTailscaleServeStatus(), metroPort)
          if (serveUrl) {
            const serveStatus = await probeUrl(`${serveUrl}/status`, 3000)
            const reachable = serveStatus.ok && serveStatus.text.includes("packager-status:running")
            let manifest = null
            let openReachable = null
            if (reachable) {
              const [manifestProbe, openProbe] = await Promise.all([
                probeExpoManifest(serveUrl, 3000),
                probeUrl(`${serveUrl}${OPEN_PATH}`, 3000),
              ])
              manifest = manifestProbe
              openReachable = openProbe.ok && openProbe.text.includes("expo-development-client")
            }
            tailscaleServe = {
              url: serveUrl,
              reachable,
              manifest,
              openReachable,
              reason: serveStatus.ok
                ? serveStatus.text.trim().slice(0, 80)
                : `HTTP ${serveStatus.status || serveStatus.text}`,
            }
          }
        }
      }
    }
  }

  let runtimeIdentity = null
  if (opts.logPath) {
    if (!fs.existsSync(opts.logPath)) {
      throw new Error(`Log file not found: ${opts.logPath}`)
    }
    runtimeIdentity = parseRuntimeIdentityFromLog(fs.readFileSync(opts.logPath, "utf8"))
    if (!runtimeIdentity) {
      throw new Error(`No scryve-identity line found in ${opts.logPath}`)
    }
  }

  const result = validateHandoff({
    git,
    variant: opts.variant,
    buildOnly: opts.buildOnly,
    requirePushed: opts.requirePushed,
    fileEnv,
    shadowBaselineEnv,
    shellEnv: process.env,
    convexReachable,
    metro,
    runtimeIdentity,
    tailscaleServe,
    allowHttp: opts.allowHttp,
  })

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    const s = result.summary
    console.log(`Handoff check: ${result.ok ? "PASS" : "FAIL"}`)
    console.log(
      `- Commit: ${s.gitSha?.slice(0, 7)} (${s.branch}, pushed=${s.pushed}, dirty=${s.dirty})`,
    )
    console.log(
      `- Variant: ${s.variant} | Convex: ${s.convexUrl ?? "missing"} | RevenueCat: ios=${s.revenueCatKeyKinds.ios}, android=${s.revenueCatKeyKinds.android}, web=${s.revenueCatKeyKinds.web}`,
    )
    if (!s.buildOnly && s.metroPort) {
      console.log(`- Metro: port ${s.metroPort} (running=${s.metroRunning})`)
    }
    if (s.openUrl) {
      console.log(`- Open in dev client: ${s.openUrl}`)
    }
    if (s.metroUrl) {
      console.log(`- Raw Metro URL: ${s.metroUrl}`)
    }
    if (s.deepLink) {
      console.log(`- Deep link: ${s.deepLink}`)
    }
    for (const warning of result.warnings) console.log(`- Warning: ${warning}`)
    for (const error of result.errors) console.error(`- Error: ${error}`)
  }

  if (!result.ok) process.exitCode = 1
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}

module.exports = {
  buildDevClientDeepLink,
  buildOpenUrl,
  expoModeForVariant,
  findMetroStateForWorktree,
  findShellShadows,
  findTailscaleServeUrl,
  listenerCwdForPort,
  loadWorktreeEnv,
  parseManifestLaunchOrigin,
  parseRuntimeIdentityFromLog,
  revenueCatKeyKinds,
  validateHandoff,
}
