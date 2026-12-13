import { Platform } from "react-native"

import {
  computeLayoutShiftScore,
  computeMaxClsWindow,
  createAnchorTracker,
  flushWebInteractionCount,
  formatPerfProbeLine,
  getPerfSnapshot,
  installPerfObservers,
  recordAnchorLayout,
  recordColdStart,
  recordForegroundResume,
  recordInteractionLatency,
  recordWebColdStart,
  remeasureAnchors,
  resetPerfMetrics,
  startInteractionTimer,
} from "./perfMetrics"

let mockEnvironment = "development"

jest.mock("@/utils/buildEnvironment", () => ({
  buildEnvironment: () => mockEnvironment,
}))

describe("perfMetrics", () => {
  beforeEach(() => {
    mockEnvironment = "development"
    resetPerfMetrics()
  })

  afterEach(() => {
    jest.restoreAllMocks()
    delete (globalThis as Record<string, unknown>).__SCRYVE_PERF__
  })

  it("computes layout shift score and session windows", () => {
    const score = computeLayoutShiftScore(
      { x: 0, y: 100, width: 400, height: 100 },
      { x: 0, y: 180, width: 400, height: 100 },
      { width: 400, height: 800 },
    )
    expect(score.dy).toBe(80)
    expect(score.cls).toBeCloseTo(0.0225, 4)

    expect(
      computeMaxClsWindow([
        { cls: 0.03, at: 1000 },
        { cls: 0.03, at: 2000 },
      ]),
    ).toBeCloseTo(0.03, 6)
    expect(
      computeMaxClsWindow([
        { cls: 0.03, at: 1000 },
        { cls: 0.03, at: 1500 },
      ]),
    ).toBeCloseTo(0.06, 6)
  })

  it("records cold start, foreground resume, deduplicated web INP, and anchor shifts in development", () => {
    const info = jest.spyOn(console, "info").mockImplementation(() => {})
    recordColdStart(
      { coldLaunchMs: 620, warmLaunchMs: 140, firstRenderMs: 310, interactiveMs: 790 },
      { emitLog: false },
    )
    expect(info).not.toHaveBeenCalled()

    recordForegroundResume(42)
    recordInteractionLatency("web:pointerdown", 18, 9)
    recordInteractionLatency("web:click", 54, 9)

    const rafSpy = jest.spyOn(globalThis, "requestAnimationFrame").mockImplementation((cb) => {
      cb(16)
      return 1
    })
    const finish = startInteractionTimer("board.menuToggle")
    finish()
    rafSpy.mockRestore()

    recordAnchorLayout(
      "board.stage",
      { x: 0, y: 50, width: 390, height: 60 },
      { width: 390, height: 844 },
      { at: 1000 },
    )
    const shift = recordAnchorLayout(
      "board.stage",
      { x: 0, y: 90, width: 390, height: 60 },
      { width: 390, height: 844 },
      { at: 1200 },
    )
    expect(shift?.cls).toBeGreaterThan(0)

    const snapshot = getPerfSnapshot()
    expect(snapshot.coldStart?.interactiveMs).toBe(790)
    expect(snapshot.foregroundResumes).toHaveLength(1)
    expect(snapshot.interactions).toHaveLength(2)
    expect(snapshot.interactions[0]?.latencyMs).toBe(54)

    const line = formatPerfProbeLine()
    expect(line).toContain("cold=790ms")
    expect(line).toContain("warm=140ms")
    expect(line).toContain("inpMax=54ms")
    expect(line).toContain("cls=")
  })

  it("scopes anchor CLS baselines to their owner, discards stale callbacks, and preserves stacked boards", () => {
    const board1Measure = jest.fn()
    const board2Measure = jest.fn()
    const board1Seat = createAnchorTracker("life-card-seat-1", board1Measure)
    board1Seat.record(
      { x: 0, y: 50, width: 390, height: 200 },
      { width: 390, height: 844 },
      { at: 1000 },
    )

    const board2Seat = createAnchorTracker("life-card-seat-1", board2Measure)
    const stackedFirst = board2Seat.record(
      { x: 0, y: 420, width: 390, height: 200 },
      { width: 390, height: 844 },
      { at: 1050 },
    )
    expect(stackedFirst).toBeNull()

    board2Seat.dispose()
    const staleAfterUnmount = board2Seat.record(
      { x: 0, y: 10, width: 390, height: 200 },
      { width: 390, height: 844 },
      { at: 1100 },
    )
    expect(staleAfterUnmount).toBeNull()
    expect(getPerfSnapshot().cumulativeCls).toBe(0)

    remeasureAnchors()
    expect(board1Measure).toHaveBeenCalledTimes(1)
    expect(board2Measure).not.toHaveBeenCalled()
    board1Seat.dispose()

    recordColdStart(
      { coldLaunchMs: null, warmLaunchMs: 120, firstRenderMs: null, interactiveMs: 180 },
      { emitLog: false },
    )
    const line = formatPerfProbeLine()
    expect(line).not.toContain("cold=")
    expect(line).toContain("warm=120ms")
  })

  it("emits collector-ready before initial web interaction count flush", () => {
    const originalOs = Platform.OS
    const perfObj = globalThis.performance as unknown as { interactionCount?: number }
    const originalCount = perfObj.interactionCount
    const originalObserver = (globalThis as Record<string, unknown>).PerformanceObserver
    const logs: string[] = []
    jest.spyOn(console, "info").mockImplementation((msg: unknown) => {
      logs.push(String(msg))
    })
    class FakeObserver {
      static supportedEntryTypes = ["layout-shift", "event"]
      observe() {}
      disconnect() {}
    }
    try {
      ;(Platform as { OS: string }).OS = "web"
      ;(globalThis as Record<string, unknown>).PerformanceObserver = FakeObserver
      perfObj.interactionCount = 19
      const cleanup1 = installPerfObservers()
      recordWebColdStart()
      cleanup1()

      perfObj.interactionCount = 1
      const cleanup2 = installPerfObservers()
      recordWebColdStart()
      cleanup2()

      const kinds = logs
        .filter((l) => l.startsWith("scryve-perf "))
        .map((l) => JSON.parse(l.slice("scryve-perf ".length)).kind)
      expect(kinds).toEqual([
        "collector-ready",
        "web-interaction-count",
        "cold-start",
        "collector-ready",
        "web-interaction-count",
        "cold-start",
      ])
    } finally {
      ;(Platform as { OS: string }).OS = originalOs
      if (originalCount === undefined) delete perfObj.interactionCount
      else perfObj.interactionCount = originalCount
      if (originalObserver === undefined) {
        delete (globalThis as Record<string, unknown>).PerformanceObserver
      } else {
        ;(globalThis as Record<string, unknown>).PerformanceObserver = originalObserver
      }
    }
  })

  it("emits web interaction count independently of Event Timing entries", () => {
    const originalOs = Platform.OS
    const perfObj = globalThis.performance as unknown as { interactionCount?: number }
    const originalCount = perfObj.interactionCount
    const info = jest.spyOn(console, "info").mockImplementation(() => {})
    try {
      ;(Platform as { OS: string }).OS = "web"
      perfObj.interactionCount = 20
      flushWebInteractionCount()
      expect(info).toHaveBeenCalledWith(
        'scryve-perf {"kind":"web-interaction-count","interactionCount":20}',
      )
      flushWebInteractionCount()
      expect(info).toHaveBeenCalledTimes(1)
    } finally {
      ;(Platform as { OS: string }).OS = originalOs
      if (originalCount === undefined) delete perfObj.interactionCount
      else perfObj.interactionCount = originalCount
    }
  })

  it("keeps web live CLS monotonic across >200 shifts and ignores synthetic web anchor shifts", () => {
    const originalOs = Platform.OS
    const originalObserver = (globalThis as Record<string, unknown>).PerformanceObserver
    const holder: { cb: ((list: { getEntries(): Record<string, unknown>[] }) => void) | null } = {
      cb: null,
    }
    class FakeObserver {
      static supportedEntryTypes = ["layout-shift"]
      constructor(cb: (list: { getEntries(): Record<string, unknown>[] }) => void) {
        holder.cb = cb
      }
      observe() {}
      disconnect() {}
    }
    try {
      ;(Platform as { OS: string }).OS = "web"
      ;(globalThis as Record<string, unknown>).PerformanceObserver = FakeObserver
      const stop = installPerfObservers()
      holder.cb?.({ getEntries: () => [{ value: 0.08, startTime: 100, hadRecentInput: false }] })
      recordAnchorLayout(
        "life-card-seat-1",
        { x: 0, y: 0, width: 400, height: 200 },
        { width: 400, height: 800 },
        { at: 110 },
      )
      recordAnchorLayout(
        "life-card-seat-1",
        { x: 0, y: 120, width: 400, height: 200 },
        { width: 400, height: 800 },
        { at: 120 },
      )
      for (let i = 0; i < 210; i++) {
        holder.cb?.({
          getEntries: () => [{ value: 0.001, startTime: 5000 + i * 2000, hadRecentInput: false }],
        })
      }
      expect(getPerfSnapshot().cumulativeCls).toBeCloseTo(0.08, 6)
      stop()

      resetPerfMetrics()
      const stop2 = installPerfObservers()
      for (const t of [100, 300, 200, 400]) {
        holder.cb?.({ getEntries: () => [{ value: 0.015, startTime: t, hadRecentInput: false }] })
      }
      expect(getPerfSnapshot().cumulativeCls).toBeCloseTo(0.06, 6)
      stop2()
    } finally {
      ;(Platform as { OS: string }).OS = originalOs
      if (originalObserver === undefined) {
        delete (globalThis as Record<string, unknown>).PerformanceObserver
      } else {
        ;(globalThis as Record<string, unknown>).PerformanceObserver = originalObserver
      }
    }
  })

  it("captures web layout-shift sources and republishes global snapshot on reset", () => {
    const originalOs = Platform.OS
    const originalObserver = (globalThis as Record<string, unknown>).PerformanceObserver
    const holder: { cb: ((list: { getEntries(): Record<string, unknown>[] }) => void) | null } = {
      cb: null,
    }
    class FakeObserver {
      static supportedEntryTypes = ["layout-shift"]
      constructor(cb: (list: { getEntries(): Record<string, unknown>[] }) => void) {
        holder.cb = cb
      }
      observe() {}
      disconnect() {}
    }
    try {
      ;(Platform as { OS: string }).OS = "web"
      ;(globalThis as Record<string, unknown>).PerformanceObserver = FakeObserver
      const stop = installPerfObservers()
      holder.cb?.({
        getEntries: () => [
          {
            value: 0.09,
            startTime: 250,
            hadRecentInput: false,
            sources: [
              {
                node: {
                  tagName: "DIV",
                  getAttribute: (k: string) => (k === "data-testid" ? "events-list" : null),
                },
                previousRect: { x: 16, y: 120 },
                currentRect: { x: 16, y: 184 },
              },
            ],
          },
        ],
      })
      const snapshot = (globalThis as Record<string, unknown>).__SCRYVE_PERF__ as {
        cumulativeCls: number
        layoutShifts: {
          dx: number
          dy: number
          sources?: { tag: string | null; testId: string | null; dy: number }[]
        }[]
      }
      expect(snapshot.cumulativeCls).toBeCloseTo(0.09, 6)
      expect(snapshot.layoutShifts[0]).toMatchObject({
        dx: 0,
        dy: 64,
        sources: [{ tag: "div", testId: "events-list", dy: 64 }],
      })

      resetPerfMetrics()
      const afterReset = (globalThis as Record<string, unknown>).__SCRYVE_PERF__ as {
        cumulativeCls: number
        layoutShifts: unknown[]
      }
      expect(afterReset.cumulativeCls).toBe(0)
      expect(afterReset.layoutShifts).toEqual([])
      stop()
    } finally {
      ;(Platform as { OS: string }).OS = originalOs
      if (originalObserver === undefined) {
        delete (globalThis as Record<string, unknown>).PerformanceObserver
      } else {
        ;(globalThis as Record<string, unknown>).PerformanceObserver = originalObserver
      }
    }
  })

  it("stays silent and records nothing in production", () => {
    mockEnvironment = "production"
    const info = jest.spyOn(console, "info").mockImplementation(() => {})
    recordColdStart({
      coldLaunchMs: 500,
      warmLaunchMs: 100,
      firstRenderMs: 200,
      interactiveMs: 600,
    })
    recordForegroundResume(50)
    recordInteractionLatency("tap", 20)
    expect(info).not.toHaveBeenCalled()
    expect(getPerfSnapshot().coldStart).toBeNull()
  })
})
