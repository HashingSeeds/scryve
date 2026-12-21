// why: analytics imports the SDK lazily, so a cold Jest cache would transform it inside the first test's 5s timeout.
import "posthog-react-native"

import { storage } from "@/utils/storage"

const fetchMock = jest.fn()
const originalFetch = global.fetch

afterEach(() => {
  global.fetch = originalFetch
  jest.useRealTimers()
  jest.restoreAllMocks()
  delete process.env.EXPO_PUBLIC_POSTHOG_KEY
  delete process.env.EXPO_PUBLIC_POSTHOG_HOST
})

async function tick(ms = 100) {
  await jest.advanceTimersByTimeAsync(ms)
}

function requireIsolatedAnalytics() {
  const analytics: typeof import("./analytics") = require("./analytics")
  global.fetch = fetchMock
  return analytics
}

it("only uploads allowlisted, opted-in events and discards the offline queue on withdrawal", async () => {
  jest.useFakeTimers()
  global.fetch = fetchMock
  jest.spyOn(console, "error").mockImplementation(() => undefined)
  storage.clearAll()
  process.env.EXPO_PUBLIC_POSTHOG_KEY = "test-key"
  process.env.EXPO_PUBLIC_POSTHOG_HOST = "https://analytics.invalid"
  fetchMock.mockRejectedValue(new Error("offline"))
  const analytics: typeof import("./analytics") = require("./analytics")
  analytics.initAnalytics()
  analytics.captureAnalytics("game_started", { mode: "local", player_count: 2 })
  await tick(31_000)
  expect(fetchMock).not.toHaveBeenCalled()
  expect(analytics.analyticsId()).toBeNull()

  expect(analytics.setAnalyticsEnabled(true, "first_use")).toBe(true)
  await tick()
  analytics.captureGame(
    "game_started",
    { id: "private-game-id", system: "mtg", format: "commander", playerCount: 4 },
    "local",
  )
  analytics.captureGame(
    "game_started",
    { id: "private-game-id", system: "mtg", format: "commander", playerCount: 4 },
    "local",
  )
  await tick(45_000)
  expect(fetchMock).toHaveBeenCalled()
  expect(fetchMock.mock.calls.every(([url]) => url === "https://analytics.invalid/batch/")).toBe(
    true,
  )
  const queued = storage
    .getAllKeys()
    .filter((key) => key.startsWith("scryve.posthog."))
    .map((key) => storage.getString(key))
    .join("")
  expect(queued).toContain("game_started")
  expect(queued).not.toContain("private-game-id")
  expect(queued.match(/game_started/g)).toHaveLength(1)

  fetchMock.mockResolvedValue({ status: 200, text: async () => "{}", json: async () => ({}) })
  analytics.captureAnalytics("app_opened", {})
  await tick(31_000)
  const reconnectBody = String(fetchMock.mock.calls.at(-1)?.[1].body)
  expect(reconnectBody).toContain("game_started")
  expect(reconnectBody).toContain('"consent_source":"first_use"')
  expect(reconnectBody).not.toContain("private-game-id")

  fetchMock.mockRejectedValue(new Error("offline again"))
  analytics.captureGame("game_completed", { id: "private-game-id", playerCount: 4 }, "local")
  await tick(31_000)
  analytics.setAnalyticsEnabled(false)
  await tick()
  expect(storage.getAllKeys().filter((key) => key.startsWith("scryve.posthog."))).toEqual([])
  fetchMock.mockClear()
  fetchMock.mockResolvedValue({ status: 200, text: async () => "{}", json: async () => ({}) })
  await tick(60_000)
  expect(fetchMock).not.toHaveBeenCalled()
  expect(analytics.analyticsId()).toBeTruthy()

  analytics.setAnalyticsEnabled(true)
  await tick(31_000)
  const afterOptIn = storage
    .getAllKeys()
    .filter((key) => key.startsWith("scryve.posthog."))
    .map((key) => storage.getString(key))
    .join("")
  expect(afterOptIn).not.toContain("game_started")
  expect(String(fetchMock.mock.calls.at(-1)?.[1].body)).not.toContain("game_completed")
  fetchMock.mockImplementation(
    (_url, options: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(new Error("aborted")))
      }),
  )
  analytics.captureAnalytics("deck_used", { feature: "saved" })
  await tick(30_100)
  const pendingSignal: AbortSignal = fetchMock.mock.calls.at(-1)?.[1].signal
  expect(pendingSignal.aborted).toBe(false)
  analytics.setAnalyticsEnabled(false)
  expect(pendingSignal.aborted).toBe(true)
  fetchMock.mockResolvedValue({ status: 200, text: async () => "{}", json: async () => ({}) })
  analytics.setAnalyticsEnabled(true)
  await tick(31_000)
  expect(String(fetchMock.mock.calls.at(-1)?.[1].body)).not.toContain("deck_used")
  analytics.setAnalyticsEnabled(false)
  await tick()
  jest.useRealTimers()
})

it("retries loading the SDK after a failed download instead of disabling analytics", async () => {
  jest.useFakeTimers()
  global.fetch = fetchMock
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ status: 200, text: async () => "{}", json: async () => ({}) })
  jest.spyOn(console, "error").mockImplementation(() => undefined)
  process.env.EXPO_PUBLIC_POSTHOG_KEY = "test-key"
  process.env.EXPO_PUBLIC_POSTHOG_HOST = "https://analytics.invalid"
  let sdkLoads = 0
  await jest.isolateModulesAsync(async () => {
    jest.doMock("posthog-react-native", () => {
      sdkLoads += 1
      if (sdkLoads === 1) throw new Error("chunk download failed")
      return jest.requireActual("posthog-react-native")
    })
    const analytics = requireIsolatedAnalytics()
    require("@/utils/storage").storage.clearAll()
    expect(analytics.setAnalyticsEnabled(true, "first_use")).toBe(true)
    await tick()
    expect(sdkLoads).toBe(1)

    analytics.captureAnalytics("stats_viewed", { surface: "history" })
    await tick(31_000)
    expect(sdkLoads).toBe(2)
    expect(String(fetchMock.mock.calls.at(-1)?.[1].body)).toContain("stats_viewed")
  })
})

it("drops unexpected events, free text, SDK metadata, and unknown catalog values", async () => {
  const { analyticsProperties }: typeof import("./analytics") = require("./analytics")
  expect(analyticsProperties("$autocapture", { text: "private" })).toBeNull()
  expect(
    analyticsProperties("game_started", {
      system: "mtg",
      format: "my private format",
      player_count: 4,
      mode: "local",
      name: "private",
      $device_name: "private",
      $current_url: "private",
      $set: { email: "private" },
    }),
  ).toEqual(
    expect.objectContaining({ system: "mtg", format: "none", player_count: 4, mode: "local" }),
  )
  expect(
    JSON.stringify(
      analyticsProperties("game_started", {
        name: "private",
        system: "private",
        format: "private",
        player_count: 4,
        mode: "local",
      }),
    ),
  ).not.toContain("private")
})

it("drops a die it doesn't know from a roll", () => {
  const { analyticsProperties }: typeof import("./analytics") = require("./analytics")
  const unknown = analyticsProperties("dice_rolled", { tool: "d7", system: "private" })
  expect(unknown).not.toHaveProperty("tool")
  expect(unknown).toEqual(expect.objectContaining({ system: "none" }))
})

it("keeps scan counts and heat but nothing else from a finished scan", () => {
  const { analyticsProperties }: typeof import("./analytics") = require("./analytics")
  const properties = analyticsProperties("card_scan_completed", {
    system: "pokemon",
    duration_ms: 61_000.4,
    added_count: 88,
    read_count: 900,
    printing_edited_count: 3,
    finish_edited_count: 2,
    collector_fallback_count: 1,
    token_skipped_count: 4,
    size_rejected_count: 12,
    camera_add_count: 80,
    card_confirmed_count: 78,
    printing_prompt_count: 9,
    printing_auto_refined_count: 4,
    printing_prompt_edited_count: 3,
    printing_unprompted_edited_count: 1,
    processing_latency_ms: 4.6,
    processing_sample_count: 120,
    heat_change_count: 2,
    same_card_readd_after_blank_count: 1,
    same_card_readd_after_blank_explicit_count: 1,
    same_card_repeat_tap_count: 2,
    same_card_readd_under_1s_count: 0,
    same_card_readd_1_to_3s_count: 1,
    same_card_readd_3_to_6s_count: 0,
    same_card_readd_over_6s_count: 0,
    used_zoom: true,
    used_torch: false,
    peak_heat: "serious",
    name: "Sol Ring",
    printingId: "tcg:1",
    ambiguousPrintings: "tcg:1,tcg:2",
  })
  expect(properties).toEqual(
    expect.objectContaining({
      system: "pokemon",
      duration_ms: 61_000,
      added_count: 88,
      read_count: 900,
      printing_edited_count: 3,
      finish_edited_count: 2,
      collector_fallback_count: 1,
      token_skipped_count: 4,
      size_rejected_count: 12,
      camera_add_count: 80,
      card_confirmed_count: 78,
      printing_prompt_count: 9,
      printing_auto_refined_count: 4,
      printing_prompt_edited_count: 3,
      printing_unprompted_edited_count: 1,
      processing_latency_ms: 5,
      processing_sample_count: 120,
      heat_change_count: 2,
      same_card_readd_after_blank_count: 1,
      same_card_readd_after_blank_explicit_count: 1,
      same_card_repeat_tap_count: 2,
      same_card_readd_under_1s_count: 0,
      same_card_readd_1_to_3s_count: 1,
      same_card_readd_3_to_6s_count: 0,
      same_card_readd_over_6s_count: 0,
      used_zoom: true,
      used_torch: false,
      peak_heat: "serious",
    }),
  )
  expect(properties).not.toHaveProperty("name")
  expect(properties).not.toHaveProperty("printingId")
  expect(properties).not.toHaveProperty("ambiguousPrintings")
  expect(analyticsProperties("card_scan_completed", { system: "Sol Ring" })?.system).toBe("none")
  expect(analyticsProperties("card_scan_completed", { peak_heat: "melting" })).not.toHaveProperty(
    "peak_heat",
  )
})

it("keeps a printing review's outcome, candidate count, and rank but no card or printing", () => {
  const { analyticsProperties }: typeof import("./analytics") = require("./analytics")
  const properties = analyticsProperties("card_scan_printing_review", {
    system: "mtg",
    review: "changed",
    candidate_count: 3,
    rank: 2,
    name: "Sol Ring",
    printingId: "tcg:1",
  })
  expect(properties).toEqual(
    expect.objectContaining({ system: "mtg", review: "changed", candidate_count: 3, rank: 2 }),
  )
  expect(properties).not.toHaveProperty("name")
  expect(properties).not.toHaveProperty("printingId")
  expect(analyticsProperties("card_scan_printing_review", { review: "maybe" })).not.toHaveProperty(
    "review",
  )
})

it("keeps a scan error's printings, certainty, finish, and language but no card name", () => {
  const { analyticsProperties }: typeof import("./analytics") = require("./analytics")
  const properties = analyticsProperties("card_scan_error", {
    system: "pokemon",
    kind: "printing",
    scanned_printing_id: "OGN-202/298",
    corrected_printing_id: "OGN-202a/298",
    card_certainty: "confirmed",
    printing_certainty: "ambiguous",
    ambiguous_at_add: true,
    viable_printing_count: 3.6,
    finish: "reverse_holo",
    language: "ja",
    name: "Sol Ring",
    note: "private",
  })
  expect(properties).toEqual(
    expect.objectContaining({
      system: "pokemon",
      kind: "printing",
      scanned_printing_id: "OGN-202/298",
      corrected_printing_id: "OGN-202a/298",
      card_certainty: "confirmed",
      printing_certainty: "ambiguous",
      ambiguous_at_add: true,
      viable_printing_count: 4,
      finish: "reverse_holo",
      language: "ja",
    }),
  )
  expect(properties).not.toHaveProperty("name")
  expect(properties).not.toHaveProperty("note")
  const junk = analyticsProperties("card_scan_error", {
    system: "mtg",
    kind: "private",
    scanned_printing_id: "$set",
    corrected_printing_id: "private\ntext",
    card_certainty: "maybe",
    printing_certainty: "maybe",
    viable_printing_count: -1,
    finish: "shiny",
    language: "english",
  })
  expect(junk).toEqual(expect.objectContaining({ system: "mtg" }))
  for (const key of [
    "kind",
    "scanned_printing_id",
    "corrected_printing_id",
    "card_certainty",
    "printing_certainty",
    "viable_printing_count",
    "finish",
    "language",
  ])
    expect(junk).not.toHaveProperty(key)
})

it("keeps a store checkout's store and counts, and drops an unknown store", () => {
  const { analyticsProperties }: typeof import("./analytics") = require("./analytics")
  expect(
    analyticsProperties("store_checkout_opened", {
      store: "cardkingdom",
      card_count: 12,
      problem_count: 1,
      estimate_cents: 4210,
      url: "https://www.cardkingdom.com/builder?c=1%20Sol%20Ring",
    }),
  ).toEqual(
    expect.objectContaining({
      store: "cardkingdom",
      card_count: 12,
      problem_count: 1,
      estimate_cents: 4210,
    }),
  )
  expect(analyticsProperties("store_checkout_opened", { store: "ebay" })).not.toHaveProperty(
    "store",
  )
})

it("tags events with the build environment and running update's commit, and still drops SDK device metadata", () => {
  jest.doMock("@/utils/buildEnvironment", () => ({ buildEnvironment: () => "beta" }))
  jest.doMock("expo-constants", () => ({
    __esModule: true,
    default: {
      expoConfig: { extra: { releaseCommit: "0123456789abcdef0123456789abcdef01234567" } },
    },
  }))
  let properties: ReturnType<typeof import("./analytics").analyticsProperties> = null
  jest.isolateModules(() => {
    const { analyticsProperties }: typeof import("./analytics") = require("./analytics")
    properties = analyticsProperties("app_opened", { $device_id: "private" })
  })
  jest.dontMock("expo-constants")
  jest.dontMock("@/utils/buildEnvironment")
  expect(properties).toEqual(
    expect.objectContaining({ commit: "0123456789ab", environment: "beta" }),
  )
  expect(properties).not.toHaveProperty("$device_id")
})

it("allowlists completion entry points without adding them to game starts", () => {
  const { analyticsProperties }: typeof import("./analytics") = require("./analytics")
  for (const end_source of [
    "game_menu",
    "new_game_prompt",
    "stale_game_prompt",
    "standing_toast",
    "event_match",
    "unknown",
  ])
    expect(analyticsProperties("game_completed", { end_source })).toEqual(
      expect.objectContaining({ end_source }),
    )
  expect(analyticsProperties("game_completed", { end_source: "private text" })).not.toHaveProperty(
    "end_source",
  )
  expect(analyticsProperties("game_started", { end_source: "new_game_prompt" })).not.toHaveProperty(
    "end_source",
  )
})

it("sends timed sync events as sync_timing only if sharing was on when they happened", async () => {
  jest.useFakeTimers()
  global.fetch = fetchMock
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ status: 200, text: async () => "{}", json: async () => ({}) })
  jest.spyOn(Math, "random").mockReturnValue(0)
  jest.spyOn(console, "error").mockImplementation(() => undefined)
  process.env.EXPO_PUBLIC_POSTHOG_KEY = "test-key"
  process.env.EXPO_PUBLIC_POSTHOG_HOST = "https://analytics.invalid"
  await jest.isolateModulesAsync(async () => {
    const analytics = requireIsolatedAnalytics()
    const {
      emitTelemetry,
      setTelemetryAdapter,
    }: typeof import("./telemetry") = require("./telemetry")
    require("@/utils/storage").storage.clearAll()
    setTelemetryAdapter(analytics.syncTimingAdapter)
    const body = () => fetchMock.mock.calls.map(([, options]) => String(options.body)).join("")

    emitTelemetry("join.completed", { durationMs: 900, outcome: "success" })
    analytics.setAnalyticsEnabled(true, "settings")
    await tick(31_000)
    expect(body()).not.toContain("sync_timing")

    emitTelemetry("mutation.ack", {
      durationMs: 120.4,
      attemptCount: 2,
      outcome: "success",
      writeKind: "commander.claim",
    })
    emitTelemetry("outbox.drain", { acknowledgedCount: 1, outcome: "success" })
    emitTelemetry("join.completed", { outcome: "success" })
    await tick(31_000)
    expect(body().match(/"event":"sync_timing"/g)).toHaveLength(1)
    expect(body()).toContain(
      '"timing":"mutation.ack","duration_ms":120,"attempt_count":2,"write":"commander.claim"',
    )

    fetchMock.mockClear()
    fetchMock.mockRejectedValue(new Error("offline"))
    emitTelemetry("join.failed", { durationMs: 700, outcome: "rejected" })
    await tick(31_000)
    analytics.setAnalyticsEnabled(false)
    await tick()
    fetchMock.mockClear()
    fetchMock.mockResolvedValue({ status: 200, text: async () => "{}", json: async () => ({}) })
    analytics.setAnalyticsEnabled(true)
    await tick(31_000)
    expect(body()).not.toContain("join.failed")
    analytics.setAnalyticsEnabled(false)
    setTelemetryAdapter()
    await tick()
  })
})

it("allowlists deck sync actions and outcomes without accepting content or connection actions", () => {
  const { analyticsProperties }: typeof import("./analytics") = require("./analytics")
  for (const action of ["sync", "move_to_device", "add_as_new"]) {
    for (const outcome of [
      "ok",
      "conflict",
      "limit",
      "other_account",
      "kept_newer_edits",
      "failed",
    ]) {
      const properties = analyticsProperties("deck_sync", {
        action,
        outcome,
        name: "private",
        deckId: "private",
        note: "private",
      })
      expect(properties).toEqual(expect.objectContaining({ action, outcome }))
      expect(JSON.stringify(properties)).not.toContain("private")
    }
  }
  expect(
    analyticsProperties("deck_sync", { action: "create", outcome: "private" }),
  ).not.toHaveProperty("action")
  expect(
    analyticsProperties("deck_sync", { action: "private", outcome: "private" }),
  ).not.toHaveProperty("outcome")
  expect(analyticsProperties("connection_attempt", { action: "sync" })).not.toHaveProperty("action")
})

it.each(["deck_stats", "compare"])(
  "allowlists the %s stats surface without deck content",
  (surface) => {
    const { analyticsProperties }: typeof import("./analytics") = require("./analytics")
    const properties = analyticsProperties("stats_viewed", {
      surface,
      deckName: "private",
      deckKey: "private",
      cardName: "private",
    })
    expect(properties).toEqual(expect.objectContaining({ surface }))
    expect(JSON.stringify(properties)).not.toContain("private")
    expect(analyticsProperties("stats_viewed", { surface: "private" })).not.toHaveProperty(
      "surface",
    )
  },
)

it("accepts only boolean turn order coverage on game completion", () => {
  const { analyticsProperties }: typeof import("./analytics") = require("./analytics")
  for (const first_player_known of [true, false])
    expect(analyticsProperties("game_completed", { first_player_known })).toEqual(
      expect.objectContaining({ first_player_known }),
    )
  expect(
    analyticsProperties("game_completed", { first_player_known: "private" }),
  ).not.toHaveProperty("first_player_known")
  expect(analyticsProperties("game_started", { first_player_known: true })).not.toHaveProperty(
    "first_player_known",
  )
})

it("keeps how a finished or abandoned game went, and the device's local hour and weekday", () => {
  const { analyticsProperties }: typeof import("./analytics") = require("./analytics")
  const shape = {
    duration_ms: 1200.4,
    idle_ms: 30,
    result: "win",
    change_count: 12,
    undo_count: 2,
    lowest_life_pct: 0,
    seat_out: true,
    commander_damage_used: false,
    counters_used: true,
    clock_used: false,
  }
  for (const event of ["game_completed", "game_abandoned"])
    expect(analyticsProperties(event, shape)).toEqual(
      expect.objectContaining({ ...shape, duration_ms: 1200 }),
    )
  const junk = analyticsProperties("game_completed", {
    result: "private",
    undo_count: -1,
    seat_out: "yes",
  })
  for (const key of ["result", "undo_count", "seat_out"]) expect(junk).not.toHaveProperty(key)
  expect(analyticsProperties("game_started", shape)).not.toHaveProperty("undo_count")
  const now = new Date()
  expect(analyticsProperties("app_opened", {})).toEqual(
    expect.objectContaining({ local_hour: now.getHours(), weekday: now.getDay() }),
  )
})

it("keeps rule ids and shortened search text from rules lookups", () => {
  const { analyticsProperties }: typeof import("./analytics") = require("./analytics")
  expect(
    analyticsProperties("rules_search", {
      system: "mtg",
      result_count: 0,
      top_results: "",
      query: `  How   does BANDING work ${"with a really long question ".repeat(4)} `,
    }),
  ).toEqual(
    expect.objectContaining({
      system: "mtg",
      result_count: 0,
      query: "how does banding work with a really long question with a really long question wi",
    }),
  )
  const found = analyticsProperties("rules_search", {
    system: "fab",
    result_count: 3,
    top_results: "702.19,glossary,1.3.2a",
    query: "Go Again",
  })
  expect(found).toEqual(
    expect.objectContaining({ top_results: "702.19,glossary,1.3.2a", query: "go again" }),
  )
  expect(
    analyticsProperties("rules_search", { result_count: 1, top_results: "private,702.19" }),
  ).not.toHaveProperty("top_results")
  expect(analyticsProperties("keyword_viewed", { system: "mtg", rule: "702.9" })).toEqual(
    expect.objectContaining({ rule: "702.9" }),
  )
  expect(analyticsProperties("keyword_viewed", { rule: "Flying" })).not.toHaveProperty("rule")
  expect(
    analyticsProperties("rules_opened", { rank: 2, open_count: 1, rule: "509.1a", query: "Block" }),
  ).toEqual(expect.objectContaining({ rank: 2, open_count: 1, rule: "509.1a", query: "block" }))
  expect(
    analyticsProperties("rules_closed", {
      open_count: 3,
      rule: "704.5",
      rule_path: "702.19,702.19a,704.5",
      query: "Death",
      dwell_ms: 4200.4,
      last_rule_ms: 800,
    }),
  ).toEqual(
    expect.objectContaining({
      open_count: 3,
      rule: "704.5",
      rule_path: "702.19,702.19a,704.5",
      query: "death",
      dwell_ms: 4200,
      last_rule_ms: 800,
    }),
  )
  expect(analyticsProperties("rules_closed", { rule_path: "702.19,private" })).not.toHaveProperty(
    "rule_path",
  )
  expect(
    analyticsProperties("rules_opened", { rank: 1, open_count: 1, rule: "6-4-1", query: "don" }),
  ).toEqual(expect.objectContaining({ rule: "6-4-1" }))
  expect(analyticsProperties("keyword_viewed", { system: "onepiece", rule: "6-4" })).toEqual(
    expect.objectContaining({ rule: "6-4" }),
  )
})

it("keeps card results in top results, and the mid-game split on search events", () => {
  const { analyticsProperties }: typeof import("./analytics") = require("./analytics")
  expect(
    analyticsProperties("rules_search", {
      result_count: 2,
      top_results: "glossary,702.19,card",
    }),
  ).toEqual(expect.objectContaining({ top_results: "glossary,702.19,card" }))
  for (const event of [
    "rules_search",
    "rules_opened",
    "rules_closed",
    "card_search",
    "card_picked",
  ]) {
    expect(analyticsProperties(event, { mid_game: true, search_surface: "board" })).toEqual(
      expect.objectContaining({ mid_game: true, search_surface: "board" }),
    )
    expect(analyticsProperties(event, { mid_game: false, search_surface: "rules" })).toEqual(
      expect.objectContaining({ mid_game: false, search_surface: "rules" }),
    )
    expect(
      analyticsProperties(event, { mid_game: "yes", search_surface: "menu" }),
    ).not.toHaveProperty("mid_game")
    expect(
      analyticsProperties(event, { mid_game: "yes", search_surface: "menu" }),
    ).not.toHaveProperty("search_surface")
  }
})

it("keeps the picked card's name as written and the card search text shortened", () => {
  const { analyticsProperties }: typeof import("./analytics") = require("./analytics")
  expect(
    analyticsProperties("card_picked", {
      system: "mtg",
      rank: 2,
      pick_count: 1,
      card: "Atraxa, Praetors' Voice",
      query: " ATRAXA ",
    }),
  ).toEqual(
    expect.objectContaining({
      system: "mtg",
      rank: 2,
      pick_count: 1,
      card: "Atraxa, Praetors' Voice",
      query: "atraxa",
    }),
  )
})

it("sends local turn order coverage once per completed game without player or game ids", async () => {
  jest.useFakeTimers()
  global.fetch = fetchMock
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ status: 200, text: async () => "{}", json: async () => ({}) })
  process.env.EXPO_PUBLIC_POSTHOG_KEY = "test-key"
  process.env.EXPO_PUBLIC_POSTHOG_HOST = "https://analytics.invalid"
  await jest.isolateModulesAsync(async () => {
    const localStorage: typeof import("@/utils/storage") = require("@/utils/storage")
    localStorage.storage.clearAll()
    const analytics = requireIsolatedAnalytics()
    analytics.setAnalyticsEnabled(true)
    for (const firstPlayerId of ["private-player", undefined]) {
      const game = { id: `private-game-${firstPlayerId}`, firstPlayerId, playerCount: 2 }
      analytics.captureGame("game_completed", game, "local")
      analytics.captureGame("game_completed", game, "local")
    }
    analytics.captureGame(
      "game_completed",
      { id: "private-connected", playerCount: 2 },
      "connected",
    )
    await tick(31_000)
    const body = fetchMock.mock.calls.map(([, options]) => String(options.body)).join("")
    expect(body.match(/"event":"game_completed"/g)).toHaveLength(3)
    expect(body.match(/"first_player_known":true/g)).toHaveLength(1)
    expect(body.match(/"first_player_known":false/g)).toHaveLength(1)
    expect(body).not.toContain("private")
    analytics.setAnalyticsEnabled(false)
    await tick()
  })
})

it("keeps sync latency to whole milliseconds and the known transports", () => {
  const { analyticsProperties }: typeof import("./analytics") = require("./analytics")
  const properties = analyticsProperties("sync_latency", {
    transport: "nearby",
    role: "guest",
    delivery_p50: 104.4,
    delivery_count: "private",
    ping_ms: -3,
    name: "private",
  })
  expect(properties).toEqual(
    expect.objectContaining({ transport: "nearby", role: "guest", delivery_p50: 104 }),
  )
  for (const key of ["delivery_count", "ping_ms", "name"])
    expect(properties).not.toHaveProperty(key)
  expect(analyticsProperties("sync_latency", { transport: "cloud", scope: "event" })).toEqual(
    expect.objectContaining({ scope: "event" }),
  )
  expect(
    analyticsProperties("sync_latency", { transport: "cloud", scope: "lobby" }),
  ).not.toHaveProperty("scope")
})

it("allowlists scanner lifecycle events and drops invalid session ids, reasons, or private fields", () => {
  const { analyticsProperties }: typeof import("./analytics") = require("./analytics")
  expect(
    analyticsProperties("card_scan_started", {
      system: "pokemon",
      scan_session_id: "scan_abc123456789",
      name: "Pikachu",
      ocr: "raw text",
    }),
  ).toEqual(
    expect.objectContaining({
      system: "pokemon",
      scan_session_id: "scan_abc123456789",
    }),
  )
  expect(
    analyticsProperties("card_scan_started", {
      system: "pokemon",
      scan_session_id: "user_123456789",
    }),
  ).not.toHaveProperty("scan_session_id")

  const progress = analyticsProperties("card_scan_progress", {
    system: "mtg",
    scan_session_id: "scan_abc123456789",
    checkpoint_seq: 2.4,
    checkpoint_reason: "background",
    duration_ms: 45_000.6,
    added_count: 54,
    failed_count: 1,
    skipped_count: 2,
    fixed_count: 1,
    read_count: 120,
    outlined_read_count: 90,
    cardName: "Sol Ring",
  })
  expect(progress).toEqual(
    expect.objectContaining({
      system: "mtg",
      scan_session_id: "scan_abc123456789",
      checkpoint_seq: 2,
      checkpoint_reason: "background",
      duration_ms: 45_001,
      added_count: 54,
      failed_count: 1,
      skipped_count: 2,
      fixed_count: 1,
      read_count: 120,
      outlined_read_count: 90,
    }),
  )
  expect(progress).not.toHaveProperty("cardName")
  expect(
    analyticsProperties("card_scan_progress", { checkpoint_reason: "frame" }),
  ).not.toHaveProperty("checkpoint_reason")

  const interrupted = analyticsProperties("card_scan_interrupted", {
    system: "pokemon",
    scan_session_id: "scan_abc123456789",
    exit_reason: "switch_game",
    duration_ms: 10_000,
    added_count: 5,
    failed_count: 0,
    skipped_count: 0,
    fixed_count: 0,
    read_count: 12,
    outlined_read_count: 8,
  })
  expect(interrupted).toEqual(
    expect.objectContaining({
      system: "pokemon",
      scan_session_id: "scan_abc123456789",
      exit_reason: "switch_game",
      added_count: 5,
    }),
  )
  expect(
    analyticsProperties("card_scan_interrupted", { exit_reason: "force_kill" }),
  ).not.toHaveProperty("exit_reason")
})

it("retries transient HTTP 503 responses, does not retry permanent 400s, and aborts retries on opt-out", async () => {
  jest.useFakeTimers()
  global.fetch = fetchMock
  jest.spyOn(console, "error").mockImplementation(() => undefined)
  process.env.EXPO_PUBLIC_POSTHOG_KEY = "test-key"
  process.env.EXPO_PUBLIC_POSTHOG_HOST = "https://analytics.invalid"

  await jest.isolateModulesAsync(async () => {
    const localStorage: typeof import("@/utils/storage") = require("@/utils/storage")
    localStorage.storage.clearAll()
    const analytics = requireIsolatedAnalytics()

    fetchMock.mockReset()
    fetchMock
      .mockResolvedValueOnce({
        status: 503,
        text: async () => "unavailable",
        json: async () => ({}),
      })
      .mockResolvedValueOnce({ status: 200, text: async () => "{}", json: async () => ({}) })

    expect(analytics.setAnalyticsEnabled(true, "first_use")).toBe(true)
    await tick()
    analytics.captureAnalytics("card_scan_completed", {
      system: "pokemon",
      scan_session_id: "scan_retry503test",
      duration_ms: 5000,
      added_count: 54,
      failed_count: 0,
      skipped_count: 0,
      fixed_count: 0,
      read_count: 80,
      outlined_read_count: 70,
    })
    analytics.flushAnalytics()
    await tick(4_000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(String(fetchMock.mock.calls[1]?.[1].body)).toContain("scan_retry503test")

    fetchMock.mockReset()
    fetchMock.mockResolvedValue({
      status: 400,
      text: async () => "bad request",
      json: async () => ({}),
    })
    analytics.captureAnalytics("card_scan_started", {
      system: "mtg",
      scan_session_id: "scan_perm400test",
    })
    analytics.flushAnalytics()
    await tick(15_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    fetchMock.mockReset()
    fetchMock.mockResolvedValue({
      status: 503,
      text: async () => "unavailable",
      json: async () => ({}),
    })
    analytics.captureAnalytics("card_scan_started", {
      system: "mtg",
      scan_session_id: "scan_optoutretry",
    })
    analytics.flushAnalytics()
    await tick(500)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    analytics.setAnalyticsEnabled(false)
    await tick(15_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(
      localStorage.storage.getAllKeys().filter((key) => key.startsWith("scryve.posthog.")),
    ).toEqual([])

    fetchMock.mockReset()
    fetchMock.mockResolvedValue({
      status: 503,
      text: async () => "unavailable",
      json: async () => ({}),
    })
    analytics.setAnalyticsEnabled(true)
    await tick()
    analytics.captureAnalytics("card_scan_started", {
      system: "mtg",
      scan_session_id: "scan_exhaust503",
    })
    analytics.flushAnalytics()
    await tick(15_000)
    expect(fetchMock).toHaveBeenCalledTimes(4)

    fetchMock.mockReset()
    fetchMock.mockResolvedValue({ status: 200, text: async () => "{}", json: async () => ({}) })
    analytics.captureAnalytics("card_scan_started", {
      system: "pokemon",
      scan_session_id: "scan_afterexhaust",
    })
    analytics.flushAnalytics()
    await tick(1_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0]?.[1].body)).toContain("scan_afterexhaust")

    fetchMock.mockReset()
    fetchMock
      .mockResolvedValueOnce({
        status: 503,
        text: async () => "unavailable",
        json: async () => ({}),
      })
      .mockResolvedValue({ status: 200, text: async () => "{}", json: async () => ({}) })
    analytics.captureAnalytics("card_scan_started", {
      system: "mtg",
      scan_session_id: "scan_reoptinold",
    })
    analytics.flushAnalytics()
    await tick(500)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    analytics.setAnalyticsEnabled(false)
    analytics.setAnalyticsEnabled(true)
    await tick(5_000)
    const sentBodies = fetchMock.mock.calls
      .slice(1)
      .map(([, opts]) => String(opts.body))
      .join("")
    expect(sentBodies).not.toContain("scan_reoptinold")
    analytics.setAnalyticsEnabled(false)
    await tick()
  })
})
