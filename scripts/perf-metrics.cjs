const fs = require("node:fs")
const path = require("node:path")

const DEFAULT_BUDGETS = {
  coldStartMs: 1500,
  warmStartMs: 300,
  interactionP95Ms: 100,
  cls: 0.05,
}

const CLS_SESSION_GAP_MS = 1000
const CLS_SESSION_MAX_SPAN_MS = 5000

const PERF_CATALOG = [
  {
    metric: "Render counts (local/connected board & card filters)",
    command: "pnpm test test/perf",
    budget: "Zero budget growth (lower budget if under)",
    surface: "Jest (fast, <5s)",
  },
  {
    metric: "Convex lobby websocket payload bytes",
    command: "pnpm test convex/lobbyProjection.perf.test.ts",
    budget: "Within projection byte budget",
    surface: "Jest (fast, <3s)",
  },
  {
    metric: "Cold start, native warm start, interaction latency (INP), and layout shift (CLS)",
    command: "pnpm perf:summary --log <app-log-path>",
    budget: "cold <= 1500ms, native warm <= 300ms, INP p95 <= 100ms, CLS session window <= 0.05",
    surface:
      "iOS / Android / Web dev & preview logs (scryve-perf / scryve-launch; web has no warm launch)",
  },
  {
    metric: "Live UI/JS frame hitches + cold/warm/INP/CLS overlay",
    command: "EXPO_PUBLIC_FRAME_PROBE=1 pnpm start:expo (read testID=frame-probe)",
    budget: "0 unexpected hitches, max gap < 25ms",
    surface: "iOS / Android / Revyl dev client",
  },
  {
    metric: "Android hardware JS/UI CPU & dropped frames (before vs after)",
    command:
      "node .agents/skills/verify-perf/run.mjs <out.json> && node .agents/skills/verify-perf/compare.mjs <before> <after>",
    budget: "No regression at p <= 0.01",
    surface: "Pixel 6a on mini (Perfetto)",
  },
  {
    metric: "Android cold & hot native launch time (before vs after)",
    command:
      "node .agents/skills/verify-perf/launch.mjs <out.json> && node .agents/skills/verify-perf/compare.mjs <before> <after>",
    budget: "No regression at p <= 0.01",
    surface: "Pixel 6a preview APK (Perfetto)",
  },
  {
    metric: "JS bundle size",
    command:
      "pnpm export:check && node scripts/bundle-size.cjs measure dist-export-check > /tmp/head.json && node scripts/bundle-size.cjs check /tmp/head.json <base.json> /tmp/report.json",
    budget: "Within scripts/bundle-size-budget.json (automated in .github/workflows/checks.yml)",
    surface: "Expo export",
  },
]

function median(values) {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function percentile(values, p) {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
  return sorted[Math.max(0, index)]
}

function percentileWithZeroPadding(values, zeroCount, p) {
  const total = values.length + zeroCount
  if (total === 0) return null
  const rank = Math.max(0, Math.min(total - 1, Math.ceil((p / 100) * total) - 1))
  if (rank < zeroCount) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[rank - zeroCount]
}

function parseSafeCount(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null
  const floored = Math.floor(value)
  return Number.isSafeInteger(floored) && floored > 0 ? floored : null
}

function computeMaxClsWindow(shifts) {
  if (shifts.length === 0) return 0
  const bySession = new Map()
  for (const entry of shifts) {
    const key = entry.session ?? 0
    const list = bySession.get(key) ?? []
    list.push(entry)
    bySession.set(key, list)
  }
  let maxWindow = 0
  for (const group of bySession.values()) {
    const sorted = [...group].sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
    let windowStart = sorted[0].at ?? 0
    let prevAt = windowStart
    let windowSum = 0
    for (const entry of sorted) {
      const at = typeof entry.at === "number" ? entry.at : prevAt
      if (at - prevAt >= CLS_SESSION_GAP_MS || at - windowStart >= CLS_SESSION_MAX_SPAN_MS) {
        windowStart = at
        windowSum = 0
      }
      windowSum += entry.cls || 0
      prevAt = at
      if (windowSum > maxWindow) maxWindow = windowSum
    }
  }
  return maxWindow
}

function parsePerfLog(logText) {
  const lines = (logText || "").split(/\r?\n/)
  const hasCollectorBoundaries = lines.some(
    (line) => line.includes("scryve-perf {") && line.includes('"collector-ready"'),
  )

  const coldStarts = []
  const warmStarts = []
  const foregroundResumes = []
  const rawInteractions = []
  const sessionInteractionCounts = new Map()
  const layoutShifts = []
  const collectors = new Set()
  const revisions = new Set()
  const platforms = new Set()
  const sessionRevisions = new Map()
  const evidenceSessions = new Set()
  let layoutAnchorReady = false
  let platform = null
  let latestRevision = null
  let latestBranch = null
  let lastLaunchSignature = null
  let session = 0
  let sessionSeenCollector = false
  let sessionHasActivity = false
  let sessionHasLaunch = false
  let hasNativeLaunch = false

  const recordRevision = (rev, branch = null, targetSession = session) => {
    if (typeof rev === "string" && rev.trim()) {
      const trimmed = rev.trim()
      revisions.add(trimmed)
      latestRevision = trimmed
      const set = sessionRevisions.get(targetSession) ?? new Set()
      set.add(trimmed)
      sessionRevisions.set(targetSession, set)
    }
    if (typeof branch === "string" && branch.trim()) {
      latestBranch = branch.trim()
    }
  }

  for (const line of lines) {
    const idIdx = line.indexOf("scryve-identity {")
    if (idIdx !== -1) {
      try {
        const parsed = JSON.parse(line.slice(idIdx + "scryve-identity ".length))
        if (sessionSeenCollector || evidenceSessions.has(session)) {
          session++
          sessionSeenCollector = false
          sessionHasActivity = false
          sessionHasLaunch = false
          lastLaunchSignature = null
        }
        recordRevision(parsed.gitSha, parsed.gitBranch)
        if (typeof parsed.platform === "string" && parsed.platform.trim()) {
          const p = parsed.platform.trim()
          platforms.add(p)
          if (!platform) platform = p
        }
      } catch {
        continue
      }
      continue
    }

    const launchIdx = line.indexOf("scryve-launch {")
    if (launchIdx !== -1) {
      try {
        const raw = JSON.parse(line.slice(launchIdx + "scryve-launch ".length))
        if (!raw || typeof raw !== "object") continue
        hasNativeLaunch = true
        const cold =
          typeof raw.coldLaunchTime === "number" && Number.isFinite(raw.coldLaunchTime)
            ? Math.round(raw.coldLaunchTime * 1000)
            : null
        const warm =
          typeof raw.warmLaunchTime === "number" && Number.isFinite(raw.warmLaunchTime)
            ? Math.round(raw.warmLaunchTime * 1000)
            : null
        const tti =
          typeof raw.timeToInteractive === "number" && Number.isFinite(raw.timeToInteractive)
            ? Math.round(raw.timeToInteractive * 1000)
            : null
        const hasColdComplete = cold !== null && tti !== null
        if (!hasColdComplete && warm === null) continue
        if (sessionHasLaunch || (!hasCollectorBoundaries && sessionHasActivity)) {
          session++
          sessionSeenCollector = false
          sessionHasActivity = false
          sessionHasLaunch = false
          lastLaunchSignature = null
        }
        sessionHasLaunch = true
        if (hasColdComplete) {
          const interactive = cold + tti
          evidenceSessions.add(session)
          coldStarts.push({
            kind: "cold-start",
            source: "native-launch",
            coldLaunchMs: cold,
            warmLaunchMs: warm,
            firstRenderMs:
              typeof raw.timeToFirstRender === "number" && Number.isFinite(raw.timeToFirstRender)
                ? Math.round(raw.timeToFirstRender * 1000)
                : null,
            interactiveMs: interactive,
            session,
          })
          lastLaunchSignature = `${cold}:${interactive}`
        }
        if (warm !== null) {
          evidenceSessions.add(session)
          warmStarts.push(warm)
        }
      } catch {
        continue
      }
      continue
    }

    const perfIdx = line.indexOf("scryve-perf {")
    if (perfIdx !== -1) {
      try {
        const entry = JSON.parse(line.slice(perfIdx + "scryve-perf ".length))
        if (entry.kind === "collector-ready") {
          if (sessionSeenCollector || evidenceSessions.has(session)) {
            session++
            sessionHasActivity = false
            sessionHasLaunch = false
            lastLaunchSignature = null
          }
          sessionSeenCollector = true
          if (typeof entry.platform === "string" && entry.platform.trim()) {
            const p = entry.platform.trim()
            platforms.add(p)
            platform = p
          }
          recordRevision(entry.revision)
          if (Array.isArray(entry.collectors)) {
            for (const c of entry.collectors) {
              const name = String(c)
              collectors.add(name)
              if (name === "web-layout-shift") evidenceSessions.add(session)
            }
          }
        } else if (entry.kind === "layout-anchor-ready") {
          layoutAnchorReady = true
          evidenceSessions.add(session)
        } else if (entry.kind === "cold-start") {
          const sig = `${entry.coldLaunchMs ?? null}:${entry.interactiveMs ?? null}`
          if (sig !== lastLaunchSignature) {
            if (sessionHasLaunch || (!hasCollectorBoundaries && sessionHasActivity)) {
              session++
              sessionSeenCollector = false
              sessionHasActivity = false
              sessionHasLaunch = false
            }
            sessionHasLaunch = true
            evidenceSessions.add(session)
            coldStarts.push({ ...entry, source: "perf-cold-start", session })
            if (typeof entry.warmLaunchMs === "number") warmStarts.push(entry.warmLaunchMs)
          }
          lastLaunchSignature = null
        } else if (
          entry.kind === "foreground-resume" &&
          typeof entry.resumeToPaintMs === "number"
        ) {
          sessionHasActivity = true
          evidenceSessions.add(session)
          foregroundResumes.push(entry.resumeToPaintMs)
        } else if (entry.kind === "interaction" && typeof entry.latencyMs === "number") {
          sessionHasActivity = true
          evidenceSessions.add(session)
          rawInteractions.push({
            name: String(entry.name || "unknown"),
            latencyMs: entry.latencyMs,
            interactionId:
              typeof entry.interactionId === "number" && entry.interactionId > 0
                ? entry.interactionId
                : null,
            interactionCount: parseSafeCount(entry.interactionCount),
            session,
          })
        } else if (entry.kind === "web-interaction-count") {
          const count = parseSafeCount(entry.interactionCount)
          if (count !== null) {
            sessionHasActivity = true
            evidenceSessions.add(session)
            const prevCount = sessionInteractionCounts.get(session) ?? 0
            if (count > prevCount) {
              sessionInteractionCounts.set(session, count)
            }
          }
        } else if (entry.kind === "layout-shift" && typeof entry.cls === "number") {
          sessionHasActivity = true
          evidenceSessions.add(session)
          layoutShifts.push({
            ...entry,
            at: typeof entry.at === "number" ? entry.at : 0,
            session,
          })
        }
      } catch {
        continue
      }
    }
  }

  const byInteractionKey = new Map()
  const interactionsByName = new Map()
  for (const item of rawInteractions) {
    if (item.interactionCount !== null) {
      const prevCount = sessionInteractionCounts.get(item.session) ?? 0
      const count = Math.floor(item.interactionCount)
      if (count > prevCount) {
        sessionInteractionCounts.set(item.session, count)
      }
    }
    if (item.interactionId !== null) {
      const key = `${item.session}:${item.interactionId}`
      const prev = byInteractionKey.get(key)
      if (!prev || item.latencyMs > prev.latencyMs) {
        byInteractionKey.set(key, item)
      }
    } else {
      const list = interactionsByName.get(item.name) ?? []
      list.push(item.latencyMs)
      interactionsByName.set(item.name, list)
    }
  }
  const browserBySession = new Map()
  for (const item of byInteractionKey.values()) {
    if (item.name.startsWith("web:")) {
      const list = browserBySession.get(item.session) ?? []
      list.push(item.latencyMs)
      browserBySession.set(item.session, list)
    }
    const list = interactionsByName.get(item.name) ?? []
    list.push(item.latencyMs)
    interactionsByName.set(item.name, list)
  }

  const browserSessions = new Set([...browserBySession.keys(), ...sessionInteractionCounts.keys()])
  const browserRecorded = []
  let browserFastCount = 0
  for (const sessionId of browserSessions) {
    const recorded = browserBySession.get(sessionId) ?? []
    const reported = sessionInteractionCounts.get(sessionId) ?? 0
    browserFastCount += Math.max(0, reported - recorded.length)
    browserRecorded.push(...recorded)
  }

  return {
    revisions: [...revisions],
    platforms: [...platforms].sort(),
    sessionRevisions,
    evidenceSessions: [...evidenceSessions],
    latestRevision,
    latestBranch,
    platform,
    collectors: [...collectors].sort(),
    layoutAnchorReady,
    hasNativeLaunch,
    coldStarts,
    warmStarts,
    foregroundResumes,
    interactionsByName,
    browserInteractions: {
      recorded: browserRecorded,
      fastCount: browserFastCount,
      totalSamples: browserRecorded.length + browserFastCount,
    },
    layoutShifts,
  }
}

function revisionsMatch(a, b) {
  if (a === b) return true
  const minLen = Math.min(a.length, b.length)
  return minLen >= 7 && (a.startsWith(b) || b.startsWith(a))
}

function collapseRevisions(revisions) {
  const groups = []
  for (const rev of revisions) {
    const idx = groups.findIndex((existing) => revisionsMatch(existing, rev))
    if (idx === -1) {
      groups.push(rev)
    } else if (rev.length > groups[idx].length) {
      groups[idx] = rev
    }
  }
  return groups
}

function summarizePerfLog(logText, budgets = DEFAULT_BUDGETS, options = {}) {
  const parsed = parsePerfLog(logText)
  const resolvedPlatform = parsed.platform ?? null
  const isWeb = resolvedPlatform === "web"

  const coldInteractive = parsed.coldStarts
    .filter((c) => !isWeb || c.source !== "native-launch")
    .map((c) => c.interactiveMs ?? c.coldLaunchMs)
    .filter((v) => typeof v === "number")

  const allInteractions = []
  const interactions = {}
  for (const [name, list] of parsed.interactionsByName.entries()) {
    allInteractions.push(...list)
    interactions[name] = {
      count: list.length,
      p50Ms: percentile(list, 50),
      p95Ms: percentile(list, 95),
      maxMs: Math.max(...list),
    }
  }

  const budgetInteractionValues = isWeb ? parsed.browserInteractions.recorded : allInteractions
  const budgetInteractionFastCount = isWeb ? parsed.browserInteractions.fastCount : 0
  const budgetInteractionTotal = budgetInteractionValues.length + budgetInteractionFastCount
  const budgetShifts = isWeb
    ? parsed.layoutShifts.filter((s) => s.id === "web-cls")
    : parsed.layoutShifts
  const maxSessionCls = computeMaxClsWindow(budgetShifts)

  const layoutObserved = isWeb
    ? parsed.collectors.includes("web-layout-shift")
    : parsed.layoutShifts.length > 0 || parsed.layoutAnchorReady

  const warmStartSupported = !isWeb
  const hasAnyEvidence =
    parsed.collectors.length > 0 ||
    parsed.layoutAnchorReady ||
    coldInteractive.length > 0 ||
    parsed.warmStarts.length > 0 ||
    parsed.foregroundResumes.length > 0 ||
    allInteractions.length > 0 ||
    parsed.browserInteractions.totalSamples > 0 ||
    parsed.layoutShifts.length > 0

  const missingEvidence = []
  if (!hasAnyEvidence) {
    missingEvidence.push("no scryve-perf or scryve-launch records")
  } else {
    if (coldInteractive.length === 0) missingEvidence.push("cold-start")
    if (warmStartSupported && parsed.warmStarts.length === 0) missingEvidence.push("warm-start")
    if (isWeb) {
      if (parsed.browserInteractions.totalSamples === 0) missingEvidence.push("web-inp")
    } else if (allInteractions.length === 0) {
      missingEvidence.push("interaction")
    }
    if (!layoutObserved) {
      missingEvidence.push(isWeb ? "web-layout-shift" : "layout-shift-observer")
    }
  }

  const requestedRevision =
    typeof options.revision === "string" && options.revision.trim() ? options.revision.trim() : null
  const canonicalRevisions = collapseRevisions(parsed.revisions)
  const canonicalLatest =
    canonicalRevisions.find(
      (r) => parsed.latestRevision && revisionsMatch(r, parsed.latestRevision),
    ) ??
    parsed.latestRevision ??
    null

  const summary = {
    gitSha: canonicalLatest,
    revisions: canonicalRevisions,
    branch: parsed.latestBranch ?? null,
    platform: resolvedPlatform,
    collectors: parsed.collectors,
    coldStart: {
      samples: coldInteractive.length,
      medianMs: median(coldInteractive),
      maxMs: coldInteractive.length ? Math.max(...coldInteractive) : null,
    },
    warmStart: {
      supported: warmStartSupported,
      samples: parsed.warmStarts.length,
      medianMs: median(parsed.warmStarts),
      maxMs: parsed.warmStarts.length ? Math.max(...parsed.warmStarts) : null,
    },
    foregroundResume: {
      samples: parsed.foregroundResumes.length,
      medianMs: median(parsed.foregroundResumes),
      maxMs: parsed.foregroundResumes.length ? Math.max(...parsed.foregroundResumes) : null,
    },
    interactions: {
      totalSamples: budgetInteractionTotal,
      browserSamples: parsed.browserInteractions.totalSamples,
      p95Ms: percentileWithZeroPadding(budgetInteractionValues, budgetInteractionFastCount, 95),
      maxMs:
        budgetInteractionValues.length > 0
          ? Math.max(...budgetInteractionValues)
          : budgetInteractionFastCount > 0
            ? 0
            : null,
      byName: interactions,
    },
    layoutShift: {
      observed: layoutObserved,
      events: budgetShifts.length,
      maxSessionCls,
      shifts: budgetShifts,
    },
  }

  const violations = []
  if (parsed.platforms.length > 1) {
    violations.push(
      `Mixed platforms in log (${parsed.platforms.join(", ")}); measure one platform per log`,
    )
  }
  if (isWeb && parsed.hasNativeLaunch) {
    violations.push("Native scryve-launch record found in web log; measure one platform per log")
  }
  if (canonicalRevisions.length > 1) {
    violations.push(
      `Mixed revisions in log (${canonicalRevisions.map((r) => r.slice(0, 7)).join(", ")}); measure one revision per log`,
    )
  }
  if (requestedRevision) {
    if (canonicalRevisions.length === 0) {
      violations.push(
        `Requested revision ${requestedRevision.slice(0, 7)} cannot be verified: log contains no revision`,
      )
    } else if (canonicalRevisions.some((rev) => !revisionsMatch(rev, requestedRevision))) {
      violations.push(
        `Requested revision ${requestedRevision.slice(0, 7)} does not match log revision (${canonicalRevisions.map((r) => r.slice(0, 7)).join(", ")})`,
      )
    } else {
      const unverifiedSessions = parsed.evidenceSessions.filter((s) => {
        const revs = parsed.sessionRevisions.get(s)
        return (
          !revs || revs.size === 0 || [...revs].some((r) => !revisionsMatch(r, requestedRevision))
        )
      })
      if (unverifiedSessions.length > 0) {
        violations.push(
          `Launch session(s) ${unverifiedSessions.join(", ")} contributed metrics without a matching revision for ${requestedRevision.slice(0, 7)}`,
        )
      }
    }
  }
  if (missingEvidence.length > 0) {
    violations.push(`Incomplete log: missing ${missingEvidence.join(", ")}`)
  }
  if (summary.coldStart.medianMs !== null && summary.coldStart.medianMs > budgets.coldStartMs) {
    violations.push(
      `Cold start median ${summary.coldStart.medianMs}ms exceeds ${budgets.coldStartMs}ms budget`,
    )
  }
  if (summary.warmStart.medianMs !== null && summary.warmStart.medianMs > budgets.warmStartMs) {
    violations.push(
      `Warm start median ${summary.warmStart.medianMs}ms exceeds ${budgets.warmStartMs}ms budget`,
    )
  }
  if (
    summary.interactions.p95Ms !== null &&
    summary.interactions.p95Ms > budgets.interactionP95Ms
  ) {
    violations.push(
      `Interaction latency p95 ${summary.interactions.p95Ms}ms exceeds ${budgets.interactionP95Ms}ms budget`,
    )
  }
  if (summary.layoutShift.maxSessionCls > budgets.cls) {
    violations.push(
      `Max CLS session window ${summary.layoutShift.maxSessionCls} exceeds ${budgets.cls} budget`,
    )
  }

  return {
    ok: violations.length === 0,
    incomplete: missingEvidence.length > 0,
    missingEvidence,
    budgets,
    violations,
    summary,
  }
}

function parseArgs(argv) {
  const [command = "catalog", ...rest] = argv
  const opts = { command, logPath: null, revision: null, json: false, help: false }
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]
    if (arg === "--log") {
      const value = rest[++i]
      const trimmed = typeof value === "string" ? value.trim() : ""
      if (!trimmed || trimmed.startsWith("-")) {
        throw new Error("--log requires a file path")
      }
      opts.logPath = value
    } else if (arg === "--revision") {
      const value = rest[++i]
      const trimmed = typeof value === "string" ? value.trim() : ""
      if (!trimmed || trimmed.startsWith("-")) {
        throw new Error("--revision requires a non-empty SHA")
      }
      opts.revision = trimmed
    } else if (arg === "--json") opts.json = true
    else if (arg === "--help" || arg === "-h") opts.help = true
    else throw new Error(`Unknown option: ${arg}`)
  }
  return opts
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    console.log(
      "Usage: node scripts/perf-metrics.cjs <catalog|summary> [--log <path>] [--revision <sha>] [--json]",
    )
    return
  }
  if (opts.command === "catalog") {
    if (opts.json) {
      console.log(JSON.stringify({ budgets: DEFAULT_BUDGETS, catalog: PERF_CATALOG }, null, 2))
      return
    }
    console.log("Scryve discoverable user-facing perf metrics:")
    for (const item of PERF_CATALOG) {
      console.log(
        `- ${item.metric}\n  cmd: ${item.command}\n  budget: ${item.budget} (${item.surface})`,
      )
    }
    return
  }
  if (opts.command === "summary") {
    if (!opts.logPath) throw new Error("summary requires --log <app-log-path>")
    const resolved = path.resolve(opts.logPath)
    const result = summarizePerfLog(fs.readFileSync(resolved, "utf8"), DEFAULT_BUDGETS, {
      revision: opts.revision,
    })
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2))
    } else {
      const status = !result.ok ? "FAIL" : "PASS"
      const formatMs = (value) => (value === null ? "n/a" : `${value}ms`)
      console.log(
        `Perf summary (${result.summary.gitSha?.slice(0, 7) ?? "unknown-rev"}): ${status}`,
      )
      console.log(
        `- Cold start: median=${formatMs(result.summary.coldStart.medianMs)} (n=${result.summary.coldStart.samples})`,
      )
      console.log(
        `- Warm start: ${result.summary.warmStart.supported ? `median=${formatMs(result.summary.warmStart.medianMs)} (n=${result.summary.warmStart.samples})` : "unsupported on web"}`,
      )
      if (result.summary.foregroundResume.samples > 0) {
        console.log(
          `- Foreground resume callback (native JS): median=${formatMs(result.summary.foregroundResume.medianMs)} (n=${result.summary.foregroundResume.samples})`,
        )
      }
      console.log(
        `- Interaction latency: p95=${formatMs(result.summary.interactions.p95Ms)} max=${formatMs(result.summary.interactions.maxMs)} (n=${result.summary.interactions.totalSamples})`,
      )
      console.log(
        `- Layout shift: maxSessionCLS=${Number(result.summary.layoutShift.maxSessionCls.toFixed(4))} (observed=${result.summary.layoutShift.observed}, events=${result.summary.layoutShift.events})`,
      )
      if (result.missingEvidence.length > 0) {
        console.log(`- Missing evidence: ${result.missingEvidence.join(", ")}`)
      }
      for (const v of result.violations) console.error(`- Violation: ${v}`)
    }
    if (!result.ok) process.exitCode = 1
    return
  }
  throw new Error(`Unknown command: ${opts.command}`)
}

if (require.main === module) {
  main()
}

module.exports = {
  DEFAULT_BUDGETS,
  PERF_CATALOG,
  computeMaxClsWindow,
  parseArgs,
  parsePerfLog,
  summarizePerfLog,
}
