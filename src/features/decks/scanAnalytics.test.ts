import { createScanAnalyticsController, type ScanAnalyticsSnapshot } from "./scanAnalytics"

function makeSnapshot(overrides: Partial<ScanAnalyticsSnapshot> = {}): ScanAnalyticsSnapshot {
  return {
    system: "pokemon",
    duration_ms: 12_000,
    added_count: 0,
    failed_count: 0,
    skipped_count: 0,
    fixed_count: 0,
    read_count: 0,
    outlined_read_count: 0,
    ...overrides,
  }
}

afterEach(() => {
  jest.useRealTimers()
})

it("emits start, cumulative periodic progress only on activity, and a single completion without double counting", () => {
  jest.useFakeTimers()
  const events: Array<{ event: string; properties: Record<string, unknown> }> = []
  let flushes = 0
  let snapshot = makeSnapshot()

  const controller = createScanAnalyticsController({
    system: "pokemon",
    getSnapshot: () => snapshot,
    checkpointIntervalMs: 30_000,
    capture: (event, properties) => {
      events.push({ event, properties: properties as Record<string, unknown> })
    },
    flush: () => {
      flushes += 1
    },
    getConsentRevision: () => 1,
  })

  controller.start()
  expect(events).toHaveLength(1)
  expect(events[0]).toEqual({
    event: "card_scan_started",
    properties: { system: "pokemon", scan_session_id: controller.sessionId },
  })

  jest.advanceTimersByTime(30_000)
  expect(events).toHaveLength(1)
  expect(flushes).toBe(0)

  snapshot = makeSnapshot({ duration_ms: 45_000, added_count: 12, read_count: 40 })
  jest.advanceTimersByTime(30_000)
  expect(events).toHaveLength(2)
  expect(flushes).toBe(1)
  expect(events[1]).toEqual({
    event: "card_scan_progress",
    properties: expect.objectContaining({
      system: "pokemon",
      scan_session_id: controller.sessionId,
      checkpoint_seq: 1,
      checkpoint_reason: "periodic",
      added_count: 12,
      read_count: 40,
    }),
  })

  jest.advanceTimersByTime(30_000)
  expect(events).toHaveLength(2)
  expect(flushes).toBe(1)

  controller.beginClose()
  expect(
    controller.complete(makeSnapshot({ duration_ms: 95_000, added_count: 54, read_count: 180 })),
  ).toBe(true)
  expect(controller.complete(makeSnapshot({ added_count: 54 }))).toBe(false)
  expect(controller.interrupt("switch_game")).toBe(false)
  controller.dispose()

  expect(events).toHaveLength(3)
  expect(events[2]).toEqual({
    event: "card_scan_completed",
    properties: expect.objectContaining({
      system: "pokemon",
      scan_session_id: controller.sessionId,
      added_count: 54,
      read_count: 180,
    }),
  })
  expect(flushes).toBe(2)
})

it("treats background then resume as one session with a background checkpoint and no fake completion", () => {
  jest.useFakeTimers()
  const events: Array<{ event: string; properties: Record<string, unknown> }> = []
  let flushes = 0
  let snapshot = makeSnapshot({ duration_ms: 20_000, added_count: 10, read_count: 25 })

  const controller = createScanAnalyticsController({
    system: "mtg",
    getSnapshot: () => snapshot,
    checkpointIntervalMs: 30_000,
    capture: (event, properties) => {
      events.push({ event, properties: properties as Record<string, unknown> })
    },
    flush: () => {
      flushes += 1
    },
    getConsentRevision: () => 1,
  })

  controller.start()
  controller.handleAppStateChange("background")
  expect(flushes).toBe(1)
  expect(events.map((e) => e.event)).toEqual(["card_scan_started", "card_scan_progress"])
  expect(events[1].properties).toEqual(
    expect.objectContaining({
      scan_session_id: controller.sessionId,
      checkpoint_seq: 1,
      checkpoint_reason: "background",
      added_count: 10,
    }),
  )

  snapshot = makeSnapshot({ duration_ms: 60_000, added_count: 10, read_count: 25 })
  jest.advanceTimersByTime(60_000)
  expect(events).toHaveLength(2)

  controller.handleAppStateChange("active")
  snapshot = makeSnapshot({ duration_ms: 80_000, added_count: 22, read_count: 60 })
  controller.complete(snapshot)

  expect(events.map((e) => e.event)).toEqual([
    "card_scan_started",
    "card_scan_progress",
    "card_scan_completed",
  ])
  expect(events[2].properties.scan_session_id).toBe(controller.sessionId)
  expect(events[2].properties.added_count).toBe(22)
})

it("ends the previous session on switch_game without double emitting on unmount", () => {
  const events: Array<{ event: string; properties: Record<string, unknown> }> = []
  const controller = createScanAnalyticsController({
    system: "mtg",
    getSnapshot: () => makeSnapshot({ system: "mtg", added_count: 3, read_count: 10 }),
    capture: (event, properties) => {
      events.push({ event, properties: properties as Record<string, unknown> })
    },
    flush: () => undefined,
    getConsentRevision: () => 1,
  })

  controller.start()
  expect(controller.interrupt("switch_game")).toBe(true)
  controller.dispose()

  expect(events.map((e) => e.event)).toEqual(["card_scan_started", "card_scan_interrupted"])
  expect(events[1].properties).toEqual(
    expect.objectContaining({
      system: "mtg",
      scan_session_id: controller.sessionId,
      exit_reason: "switch_game",
      added_count: 3,
    }),
  )
})

it("emits close_aborted if unmounted during a pending close and suppresses late completion", () => {
  const events: Array<{ event: string; properties: Record<string, unknown> }> = []
  const controller = createScanAnalyticsController({
    system: "pokemon",
    getSnapshot: () => makeSnapshot({ added_count: 54, read_count: 200 }),
    capture: (event, properties) => {
      events.push({ event, properties: properties as Record<string, unknown> })
    },
    flush: () => undefined,
    getConsentRevision: () => 1,
  })

  controller.start()
  controller.beginClose()
  controller.dispose()
  expect(controller.complete(makeSnapshot({ added_count: 54, read_count: 200 }))).toBe(false)

  expect(events.map((e) => e.event)).toEqual(["card_scan_started", "card_scan_interrupted"])
  expect(events[1].properties).toEqual(
    expect.objectContaining({
      scan_session_id: controller.sessionId,
      exit_reason: "close_aborted",
      added_count: 54,
    }),
  )
})

it("respects consent changes without pre-consent backfill", () => {
  jest.useFakeTimers()
  const events: Array<{ event: string; properties: Record<string, unknown> }> = []
  let consented = false
  let snapshot = makeSnapshot({ added_count: 5, read_count: 15 })

  const controller = createScanAnalyticsController({
    system: "pokemon",
    getSnapshot: () => snapshot,
    checkpointIntervalMs: 30_000,
    capture: (event, properties) => {
      events.push({ event, properties: properties as Record<string, unknown> })
    },
    flush: () => undefined,
    getConsentRevision: () => (consented ? 1 : undefined),
  })

  controller.start()
  jest.advanceTimersByTime(30_000)
  expect(events).toEqual([])

  consented = true
  snapshot = makeSnapshot({ added_count: 8, read_count: 20 })
  jest.advanceTimersByTime(30_000)
  expect(events).toEqual([])

  consented = false
  controller.complete(snapshot)
  expect(events).toEqual([])
})

it("does not reuse a session after opting out and back in between checkpoints", () => {
  let revision = 1
  const capture = jest.fn()
  const controller = createScanAnalyticsController({
    system: "pokemon",
    getSnapshot: () => makeSnapshot({ added_count: 5 }),
    getConsentRevision: () => revision,
    capture,
    flush: jest.fn(),
  })
  controller.start()
  revision += 2
  controller.handleAppStateChange("background")
  controller.complete(makeSnapshot({ added_count: 5 }))
  expect(capture).toHaveBeenCalledTimes(1)
})
