import { createContext, useCallback, useContext, useLayoutEffect, useRef } from "react"
import { AppState, type AppStateStatus, Dimensions, Platform, type View } from "react-native"
import Constants from "expo-constants"

import { buildEnvironment } from "@/utils/buildEnvironment"

export const BoardLayoutEpochContext = createContext("")

export interface ColdStartMetrics {
  coldLaunchMs: number | null
  warmLaunchMs: number | null
  firstRenderMs: number | null
  interactiveMs: number | null
}

export interface ForegroundResumeSample {
  resumeToPaintMs: number
  at: number
}

export interface InteractionSample {
  name: string
  latencyMs: number
  interactionId?: number
  at: number
}

export interface LayoutShiftSourceSummary {
  tag: string | null
  testId: string | null
  dx: number
  dy: number
}

export interface LayoutShiftSample {
  id: string
  dx: number
  dy: number
  cls: number
  at: number
  sources?: LayoutShiftSourceSummary[]
}

export interface AnchorRect {
  x: number
  y: number
  width: number
  height: number
}

export interface PerfSnapshot {
  coldStart: ColdStartMetrics | null
  foregroundResumes: ForegroundResumeSample[]
  interactions: InteractionSample[]
  layoutShifts: LayoutShiftSample[]
  cumulativeCls: number
}

export const PERF_BUDGETS = {
  coldStartMs: 1500,
  warmStartMs: 300,
  interactionP95Ms: 100,
  cls: 0.05,
} as const

const MAX_SAMPLES = 200
const CLS_SESSION_GAP_MS = 1000
const CLS_SESSION_MAX_SPAN_MS = 5000

const store: PerfSnapshot = {
  coldStart: null,
  foregroundResumes: [],
  interactions: [],
  layoutShifts: [],
  cumulativeCls: 0,
}

const anchors = new Map<string, AnchorRect>()
const anchorMeasurers = new Map<string, () => void>()
const webInteractionMax = new Map<number, number>()
let lastReportedWebInteractionCount = 0
let nextAnchorOwnerSeq = 0
let clsWindowStart = 0
let clsPrevAt: number | null = null
let clsWindowSum = 0
const NOOP = () => {}

export interface AnchorTracker {
  record: (
    rect: AnchorRect,
    viewport: { width: number; height: number },
    options?: { expectedMove?: boolean; at?: number },
  ) => LayoutShiftSample | null
  dispose: () => void
}

const NOOP_TRACKER: AnchorTracker = {
  record: () => null,
  dispose: NOOP,
}

export function perfMetricsEnabled() {
  return ["development", "preview"].includes(buildEnvironment())
}

function nowMs() {
  return typeof globalThis.performance?.now === "function"
    ? globalThis.performance.now()
    : Date.now()
}

function publishGlobal() {
  const globalObj = globalThis as Record<string, unknown>
  globalObj.__SCRYVE_PERF__ = getPerfSnapshot()
  globalObj.__SCRYVE_PERF_RESET__ = resetPerfMetrics
}

function emitPerfEvent(kind: string, payload: Record<string, unknown>) {
  if (!perfMetricsEnabled()) return
  publishGlobal()
  console.info(`scryve-perf ${JSON.stringify({ kind, ...payload })}`)
}

function pushBounded<T>(list: T[], item: T) {
  list.push(item)
  if (list.length > MAX_SAMPLES) list.shift()
}

export function currentBundleRevision(): string | null {
  const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>
  const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null)
  return (
    str(process.env.EXPO_PUBLIC_GIT_SHA) ?? str(extra.devGitSha) ?? str(extra.releaseCommit) ?? null
  )
}

function computeClsWindowState(shifts: readonly Pick<LayoutShiftSample, "cls" | "at">[]) {
  if (shifts.length === 0) {
    return { maxWindow: 0, windowStart: 0, prevAt: null as number | null, windowSum: 0 }
  }
  const sorted = [...shifts].sort((a, b) => a.at - b.at)
  let maxWindow = 0
  let windowStart = sorted[0].at
  let prevAt = sorted[0].at
  let windowSum = 0
  for (const entry of sorted) {
    const gap = entry.at - prevAt
    const span = entry.at - windowStart
    if (gap >= CLS_SESSION_GAP_MS || span >= CLS_SESSION_MAX_SPAN_MS) {
      windowStart = entry.at
      windowSum = 0
    }
    windowSum += entry.cls
    prevAt = entry.at
    if (windowSum > maxWindow) maxWindow = windowSum
  }
  return { maxWindow, windowStart, prevAt, windowSum }
}

export function computeMaxClsWindow(
  shifts: readonly Pick<LayoutShiftSample, "cls" | "at">[],
): number {
  return computeClsWindowState(shifts).maxWindow
}

export function resetPerfMetrics() {
  store.coldStart = null
  store.foregroundResumes = []
  store.interactions = []
  store.layoutShifts = []
  store.cumulativeCls = 0
  anchors.clear()
  anchorMeasurers.clear()
  webInteractionMax.clear()
  lastReportedWebInteractionCount = 0
  nextAnchorOwnerSeq = 0
  clsWindowStart = 0
  clsPrevAt = null
  clsWindowSum = 0
  if (perfMetricsEnabled()) publishGlobal()
}

function recordLiveCls(cls: number, at: number) {
  if (clsPrevAt !== null && at < clsPrevAt) {
    const relevant =
      Platform.OS === "web"
        ? store.layoutShifts.filter((s) => s.id === "web-cls")
        : store.layoutShifts
    const state = computeClsWindowState(relevant)
    clsWindowStart = state.windowStart
    clsPrevAt = state.prevAt
    clsWindowSum = state.windowSum
    if (state.maxWindow > store.cumulativeCls) {
      store.cumulativeCls = state.maxWindow
    }
    return
  }
  if (
    clsPrevAt === null ||
    at - clsPrevAt >= CLS_SESSION_GAP_MS ||
    at - clsWindowStart >= CLS_SESSION_MAX_SPAN_MS
  ) {
    clsWindowStart = at
    clsWindowSum = 0
  }
  clsWindowSum += cls
  clsPrevAt = at
  if (clsWindowSum > store.cumulativeCls) {
    store.cumulativeCls = clsWindowSum
  }
}

export function flushWebInteractionCount() {
  if (Platform.OS !== "web" || !perfMetricsEnabled()) return
  const count = (globalThis.performance as unknown as { interactionCount?: number } | undefined)
    ?.interactionCount
  if (typeof count === "number" && Number.isFinite(count)) {
    const floored = Math.floor(count)
    if (floored > lastReportedWebInteractionCount) {
      lastReportedWebInteractionCount = floored
      emitPerfEvent("web-interaction-count", { interactionCount: floored })
    }
  }
}

export function createAnchorTracker(id: string, measure: () => void): AnchorTracker {
  if (!perfMetricsEnabled()) return NOOP_TRACKER
  const ownerKey = `${id}#${++nextAnchorOwnerSeq}`
  let disposed = false
  anchorMeasurers.set(ownerKey, measure)
  return {
    record(rect, viewport, options) {
      if (disposed) return null
      return recordAnchorLayout(id, rect, viewport, { ...options, ownerKey })
    },
    dispose() {
      if (disposed) return
      disposed = true
      anchorMeasurers.delete(ownerKey)
      anchors.delete(ownerKey)
    },
  }
}

export function remeasureAnchors() {
  if (!perfMetricsEnabled()) return
  for (const measure of anchorMeasurers.values()) measure()
}

export function useSeatAnchorTracker(id: string) {
  const boardLayoutKey = useContext(BoardLayoutEpochContext)
  const viewRef = useRef<View | null>(null)
  const trackerRef = useRef<AnchorTracker | null>(null)
  const hasMountedRef = useRef(false)

  const measureInWindowNow = useCallback(() => {
    if (!perfMetricsEnabled() || typeof viewRef.current?.measureInWindow !== "function") return
    const tracker = trackerRef.current
    if (!tracker) return
    const viewport = Dimensions.get("window")
    viewRef.current.measureInWindow((x, y, w, h) => {
      tracker.record({ x, y, width: w, height: h }, viewport)
    })
  }, [])

  useLayoutEffect(() => {
    const tracker = createAnchorTracker(id, measureInWindowNow)
    trackerRef.current = tracker
    let frameId: number | null = null
    if (hasMountedRef.current && perfMetricsEnabled()) {
      const settle = () => {
        frameId = null
        if (trackerRef.current === tracker) measureInWindowNow()
      }
      if (typeof globalThis.requestAnimationFrame === "function") {
        frameId = globalThis.requestAnimationFrame(settle)
      } else {
        settle()
      }
    }
    hasMountedRef.current = true
    return () => {
      if (frameId !== null && typeof globalThis.cancelAnimationFrame === "function") {
        globalThis.cancelAnimationFrame(frameId)
      }
      if (trackerRef.current === tracker) trackerRef.current = null
      tracker.dispose()
    }
  }, [id, boardLayoutKey, measureInWindowNow])

  const onCardLayout = useCallback(
    (layout: AnchorRect) => {
      if (!perfMetricsEnabled()) return
      if (typeof viewRef.current?.measureInWindow === "function") {
        measureInWindowNow()
      } else {
        trackerRef.current?.record(layout, Dimensions.get("window"))
      }
    },
    [measureInWindowNow],
  )

  return { viewRef, onCardLayout }
}

export function getPerfSnapshot(): PerfSnapshot {
  return {
    coldStart: store.coldStart ? { ...store.coldStart } : null,
    foregroundResumes: [...store.foregroundResumes],
    interactions: [...store.interactions],
    layoutShifts: [...store.layoutShifts],
    cumulativeCls: store.cumulativeCls,
  }
}

export function recordColdStart(metrics: ColdStartMetrics, options: { emitLog?: boolean } = {}) {
  if (!perfMetricsEnabled()) return
  store.coldStart = { ...metrics }
  publishGlobal()
  if (options.emitLog !== false) {
    emitPerfEvent("cold-start", { ...metrics })
  }
}

export function recordWebColdStart() {
  if (Platform.OS !== "web" || !perfMetricsEnabled()) return
  const readyMs = Math.round(nowMs())
  const nav = globalThis.performance?.getEntriesByType?.("navigation")?.[0] as
    { domContentLoadedEventEnd?: number } | undefined
  recordColdStart({
    coldLaunchMs: readyMs,
    warmLaunchMs: null,
    firstRenderMs:
      typeof nav?.domContentLoadedEventEnd === "number"
        ? Math.round(nav.domContentLoadedEventEnd)
        : null,
    interactiveMs: readyMs,
  })
}

export function recordForegroundResume(resumeToPaintMs: number) {
  if (!perfMetricsEnabled() || !Number.isFinite(resumeToPaintMs) || resumeToPaintMs < 0) return
  const rounded = Math.round(resumeToPaintMs)
  const at = Math.round(nowMs())
  pushBounded(store.foregroundResumes, { resumeToPaintMs: rounded, at })
  emitPerfEvent("foreground-resume", { resumeToPaintMs: rounded, at })
}

export function recordInteractionLatency(
  name: string,
  latencyMs: number,
  interactionId?: number,
  interactionCount?: number,
) {
  if (!perfMetricsEnabled() || !Number.isFinite(latencyMs) || latencyMs < 0) return
  const rounded = Math.round(latencyMs)
  if (typeof interactionId === "number" && interactionId > 0) {
    const prev = webInteractionMax.get(interactionId)
    if (prev !== undefined && rounded <= prev) return
    if (prev === undefined && webInteractionMax.size >= MAX_SAMPLES) {
      const oldestKey = webInteractionMax.keys().next().value
      if (oldestKey !== undefined) webInteractionMax.delete(oldestKey)
    }
    webInteractionMax.set(interactionId, rounded)
    const existing = store.interactions.find((s) => s.interactionId === interactionId)
    if (existing) {
      existing.latencyMs = rounded
      existing.name = name
    } else {
      pushBounded(store.interactions, {
        name,
        latencyMs: rounded,
        interactionId,
        at: Math.round(nowMs()),
      })
    }
    const payload: Record<string, unknown> = { name, latencyMs: rounded, interactionId }
    if (typeof interactionCount === "number" && interactionCount > 0) {
      const floored = Math.floor(interactionCount)
      if (floored > lastReportedWebInteractionCount) {
        lastReportedWebInteractionCount = floored
      }
      payload.interactionCount = floored
    }
    emitPerfEvent("interaction", payload)
    return
  }
  pushBounded(store.interactions, { name, latencyMs: rounded, at: Math.round(nowMs()) })
  emitPerfEvent("interaction", { name, latencyMs: rounded })
}

export function startInteractionTimer(name: string): () => void {
  if (!perfMetricsEnabled()) return NOOP
  const startedAt = nowMs()
  let finished = false
  return () => {
    if (finished) return
    finished = true
    const complete = () => recordInteractionLatency(name, nowMs() - startedAt)
    if (typeof globalThis.requestAnimationFrame === "function") {
      globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(complete))
    } else {
      complete()
    }
  }
}

export function computeLayoutShiftScore(
  prev: AnchorRect,
  next: AnchorRect,
  viewport: { width: number; height: number },
): { dx: number; dy: number; cls: number } {
  const dx = next.x - prev.x
  const dy = next.y - prev.y
  const moved = Math.hypot(dx, dy)
  if (moved < 1 || viewport.width <= 0 || viewport.height <= 0) {
    return { dx, dy, cls: 0 }
  }
  const maxDim = Math.max(viewport.width, viewport.height)
  const distanceFraction = Math.min(1, Math.max(Math.abs(dx), Math.abs(dy)) / maxDim)
  const unionArea = Math.max(prev.x + prev.width, next.x + next.width) - Math.min(prev.x, next.x)
  const unionHeight =
    Math.max(prev.y + prev.height, next.y + next.height) - Math.min(prev.y, next.y)
  const impactFraction = Math.min(
    1,
    Math.max(0, (unionArea * unionHeight) / (viewport.width * viewport.height)),
  )
  return { dx, dy, cls: impactFraction * distanceFraction }
}

export function recordAnchorLayout(
  id: string,
  rect: AnchorRect,
  viewport: { width: number; height: number },
  options: { expectedMove?: boolean; at?: number; ownerKey?: string } = {},
) {
  if (!perfMetricsEnabled() || rect.width <= 0 || rect.height <= 0) return null
  const storageKey = options.ownerKey ?? id
  const prev = anchors.get(storageKey)
  anchors.set(storageKey, rect)
  if (!prev) {
    emitPerfEvent("layout-anchor-ready", { id })
    return null
  }
  if (options.expectedMove) return null
  const shift = computeLayoutShiftScore(prev, rect, viewport)
  if (shift.cls <= 0) return null
  const at = typeof options.at === "number" ? options.at : nowMs()
  const sample: LayoutShiftSample = { id, ...shift, at }
  pushBounded(store.layoutShifts, sample)
  if (Platform.OS !== "web") {
    recordLiveCls(sample.cls, sample.at)
  }
  emitPerfEvent("layout-shift", { id, dx: shift.dx, dy: shift.dy, cls: shift.cls, at })
  return sample
}

export function formatPerfProbeLine(): string {
  const parts: string[] = []
  const coldMs =
    store.coldStart?.coldLaunchMs != null
      ? (store.coldStart.interactiveMs ?? store.coldStart.coldLaunchMs)
      : null
  if (coldMs != null) {
    parts.push(`cold=${Math.round(coldMs)}ms`)
  }
  if (store.coldStart?.warmLaunchMs != null) {
    parts.push(`warm=${Math.round(store.coldStart.warmLaunchMs)}ms`)
  } else {
    const lastResume = store.foregroundResumes.at(-1)
    if (lastResume) {
      parts.push(`resume=${lastResume.resumeToPaintMs}ms`)
    }
  }
  if (store.interactions.length > 0) {
    const worst = Math.max(...store.interactions.map((s) => s.latencyMs))
    parts.push(`inpMax=${worst}ms`)
  }
  parts.push(`cls=${store.cumulativeCls.toFixed(3)}`)
  return `perf ${parts.join(" ")}`
}

/** why: dev and preview builds observe foreground resume callbacks and supported web CLS/INP observers automatically so agents can verify them without custom instrumentation. */
export function installPerfObservers(): () => void {
  if (!perfMetricsEnabled()) return NOOP
  const cleanups: (() => void)[] = []
  const collectors: string[] = []

  if (Platform.OS !== "web") {
    collectors.push("native-launch", "foreground-resume", "board-interaction")
    let lastState: AppStateStatus = AppState.currentState
    const sub = AppState.addEventListener("change", (nextState) => {
      const resumed =
        (lastState === "background" || lastState === "inactive") && nextState === "active"
      lastState = nextState
      if (!resumed) return
      const resumedAt = nowMs()
      if (typeof globalThis.requestAnimationFrame === "function") {
        globalThis.requestAnimationFrame(() =>
          globalThis.requestAnimationFrame(() => recordForegroundResume(nowMs() - resumedAt)),
        )
      } else {
        recordForegroundResume(0)
      }
    })
    cleanups.push(() => sub.remove())
  } else {
    collectors.push("web-cold-start")
    const Observer = (
      globalThis as unknown as {
        PerformanceObserver?: {
          new (cb: (list: { getEntries(): Record<string, unknown>[] }) => void): {
            observe(opts: Record<string, unknown>): void
            disconnect(): void
          }
          supportedEntryTypes?: readonly string[]
        }
      }
    ).PerformanceObserver
    if (typeof Observer === "function" && Array.isArray(Observer.supportedEntryTypes)) {
      const supported = Observer.supportedEntryTypes
      if (supported.includes("layout-shift")) {
        try {
          const clsObserver = new Observer((list) => {
            for (const entry of list.getEntries()) {
              if (entry.hadRecentInput) continue
              const value = typeof entry.value === "number" ? entry.value : 0
              if (value <= 0) continue
              const at = typeof entry.startTime === "number" ? entry.startTime : nowMs()
              const rawSources = Array.isArray(entry.sources) ? entry.sources : []
              const sources: LayoutShiftSourceSummary[] = []
              for (const src of rawSources.slice(0, 4)) {
                if (!src || typeof src !== "object") continue
                const s = src as {
                  node?: { tagName?: string; getAttribute?: (k: string) => string | null } | null
                  previousRect?: { x?: number; y?: number }
                  currentRect?: { x?: number; y?: number }
                }
                const prevX = typeof s.previousRect?.x === "number" ? s.previousRect.x : 0
                const prevY = typeof s.previousRect?.y === "number" ? s.previousRect.y : 0
                const currX = typeof s.currentRect?.x === "number" ? s.currentRect.x : 0
                const currY = typeof s.currentRect?.y === "number" ? s.currentRect.y : 0
                sources.push({
                  tag: typeof s.node?.tagName === "string" ? s.node.tagName.toLowerCase() : null,
                  testId:
                    typeof s.node?.getAttribute === "function"
                      ? (s.node.getAttribute("data-testid") ?? s.node.getAttribute("id"))
                      : null,
                  dx: Math.round(currX - prevX),
                  dy: Math.round(currY - prevY),
                })
              }
              const sample: LayoutShiftSample = {
                id: "web-cls",
                dx: sources[0]?.dx ?? 0,
                dy: sources[0]?.dy ?? 0,
                cls: value,
                at,
                ...(sources.length > 0 ? { sources } : {}),
              }
              pushBounded(store.layoutShifts, sample)
              recordLiveCls(sample.cls, sample.at)
              emitPerfEvent("layout-shift", {
                id: "web-cls",
                dx: sample.dx,
                dy: sample.dy,
                cls: sample.cls,
                at,
                ...(sources.length > 0 ? { sources } : {}),
              })
            }
          })
          clsObserver.observe({ type: "layout-shift", buffered: true })
          collectors.push("web-layout-shift")
          cleanups.push(() => clsObserver.disconnect())
        } catch {
          void 0
        }
      }
      if (supported.includes("event")) {
        try {
          const eventObserver = new Observer((list) => {
            for (const entry of list.getEntries()) {
              const interactionId =
                typeof entry.interactionId === "number" ? entry.interactionId : 0
              if (interactionId <= 0) continue
              const duration = typeof entry.duration === "number" ? entry.duration : 0
              const name = typeof entry.name === "string" ? entry.name : "event"
              const totalCount = (
                globalThis.performance as unknown as { interactionCount?: number } | undefined
              )?.interactionCount
              if (duration > 0) {
                recordInteractionLatency(`web:${name}`, duration, interactionId, totalCount)
              }
            }
          })
          eventObserver.observe({ type: "event", buffered: true, durationThreshold: 16 })
          collectors.push("web-inp")
          lastReportedWebInteractionCount = 0
          let flushTimer: ReturnType<typeof setTimeout> | null = null
          const scheduleCountFlush = () => {
            flushWebInteractionCount()
            if (flushTimer !== null) return
            flushTimer = setTimeout(() => {
              flushTimer = null
              flushWebInteractionCount()
            }, 0)
          }
          const listenerOpts = { capture: true, passive: true } as const
          const win = globalThis as unknown as {
            addEventListener?: (
              type: string,
              listener: () => void,
              options?: { capture?: boolean; passive?: boolean },
            ) => void
            removeEventListener?: (
              type: string,
              listener: () => void,
              options?: { capture?: boolean; passive?: boolean },
            ) => void
          }
          const doc = (
            globalThis as unknown as {
              document?: {
                visibilityState?: string
                addEventListener?: (
                  type: string,
                  listener: () => void,
                  options?: { capture?: boolean; passive?: boolean },
                ) => void
                removeEventListener?: (
                  type: string,
                  listener: () => void,
                  options?: { capture?: boolean; passive?: boolean },
                ) => void
              }
            }
          ).document
          const inputTarget =
            typeof doc?.addEventListener === "function"
              ? doc
              : typeof win.addEventListener === "function"
                ? win
                : null
          const inputEvents = ["pointerup", "keyup", "click"] as const
          for (const type of inputEvents) {
            inputTarget?.addEventListener?.(type, scheduleCountFlush, listenerOpts)
          }
          const onVisibilityChange = () => {
            if (doc?.visibilityState === "hidden") flushWebInteractionCount()
          }
          doc?.addEventListener?.("visibilitychange", onVisibilityChange, listenerOpts)
          win.addEventListener?.("pagehide", flushWebInteractionCount, listenerOpts)
          cleanups.push(() => {
            if (flushTimer !== null) {
              clearTimeout(flushTimer)
              flushTimer = null
            }
            for (const type of inputEvents) {
              inputTarget?.removeEventListener?.(type, scheduleCountFlush, listenerOpts)
            }
            doc?.removeEventListener?.("visibilitychange", onVisibilityChange, listenerOpts)
            win.removeEventListener?.("pagehide", flushWebInteractionCount, listenerOpts)
            flushWebInteractionCount()
            eventObserver.disconnect()
          })
        } catch {
          void 0
        }
      }
    }
  }

  emitPerfEvent("collector-ready", {
    platform: Platform.OS,
    revision: currentBundleRevision(),
    collectors,
  })
  if (collectors.includes("web-inp")) {
    flushWebInteractionCount()
  }
  return () => {
    for (const cleanup of cleanups) cleanup()
  }
}
