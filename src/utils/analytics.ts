import { AppState, Platform } from "react-native"
import * as Application from "expo-application"
import Constants from "expo-constants"
import type PostHog from "posthog-react-native"

import { DICE_TOOLS, type DiceTool } from "@/features/game/dice"
import { createClientId, MAX_PLAYERS, MIN_PLAYERS } from "@/features/game/domain"
import type { GameShape } from "@/features/game/gameShape"
import { isPlaySystemId, playSystemFormats } from "@/features/game/playSystems"
import { buildEnvironment } from "@/utils/buildEnvironment"
import { loadString, saveString, storage } from "@/utils/storage"
import type { TelemetryAdapter } from "@/utils/telemetry"

import { CATALOG_MANIFEST_GAMES } from "../../convex/lib/catalogManifest"

const CONSENT_KEY = "scryve.analytics.consent.v1"
const SOURCE_KEY = "scryve.analytics.source.v1"
const ID_KEY = "scryve.analytics.id.v1"
const SDK_PREFIX = "scryve.posthog."
const GAMES_KEY = "scryve.analytics.games.v1"

const values = {
  mode: ["local", "connected"],
  action: ["create", "join"],
  stage: ["started", "succeeded", "failed"],
  reason: ["offline", "access", "profile", "input", "request", "unknown"],
  feature: ["library", "saved", "assigned"],
  surface: ["history", "deck", "deck_stats", "compare"],
  deck_sync_action: ["sync", "move_to_device", "add_as_new"],
  outcome: ["ok", "conflict", "limit", "other_account", "kept_newer_edits", "failed"],
  end_source: [
    "game_menu",
    "new_game_prompt",
    "stale_game_prompt",
    "standing_toast",
    "logged",
    "event_match",
    "unknown",
  ],
  timing: ["join.completed", "join.failed", "mutation.ack"],
  write: ["life", "table", "commander.claim", "commander.resolve"],
  tool: DICE_TOOLS,
  status: ["ready", "unsupported", "refreshing", "rate_limited", "unavailable"],
  transport: ["cloud", "nearby"],
  role: ["host", "guest"],
  scope: ["event"],
  peak_heat: ["nominal", "fair", "serious", "critical"],
  result: ["win", "draw", "none"],
  store: ["tcgplayer", "manapool", "cardkingdom"],
  step: ["shown", "opened", "rate", "feedback", "later"],
  search_surface: ["board", "rules", "cards"],
  review: ["confirmed", "changed", "dismissed"],
  dimension: ["card", "printing", "finish"],
  kind: ["flag", "wrong_card", "printing", "finish", "language"],
  card_certainty: ["confirmed", "ambiguous"],
  printing_certainty: ["confirmed", "ambiguous", "default", "none"],
  finish: ["nonfoil", "foil", "etched", "reverse_holo", "first_ed"],
  label_source: ["confirmed", "changed", "foil_star", "variant_tag", "single_finish"],
  exit_reason: ["switch_game", "unmount", "close_aborted"],
  checkpoint_reason: ["periodic", "background"],
  catalog_sync_mode: ["manifest", "legacy"],
  catalog_sync_outcome: ["ok", "error"],
} as const

const LATENCY_KEYS = [
  "delivery_count",
  "delivery_p50",
  "delivery_p90",
  "delivery_p99",
  "delivery_over_500",
  "delivery_over_1000",
  "ack_count",
  "ack_p50",
  "ack_p90",
  "ack_p99",
  "ping_ms",
] as const
const SCAN_COUNT_KEYS = [
  "added_count",
  "skipped_count",
  "fixed_count",
  "failed_count",
  "read_count",
  "outlined_read_count",
  "printing_edited_count",
  "finish_edited_count",
  "collector_fallback_count",
  "energy_symbol_add_count",
  "token_skipped_count",
  "size_rejected_count",
  "camera_add_count",
  "card_confirmed_count",
  "printing_prompt_count",
  "printing_auto_refined_count",
  "printing_prompt_edited_count",
  "printing_unprompted_edited_count",
  "card_amber_count",
  "card_red_count",
  "card_prompted_count",
  "printing_amber_count",
  "printing_red_count",
  "printing_prompted_count",
  "finish_amber_count",
  "finish_red_count",
  "finish_prompted_count",
  "processing_sample_count",
  "first_outline_sample_count",
  "first_band0_ocr_sample_count",
  "first_band1_ocr_sample_count",
  "accept_latency_sample_count",
  "heat_change_count",
  "same_card_readd_after_blank_count",
  "same_card_readd_after_blank_explicit_count",
  "same_card_repeat_tap_count",
  "same_card_readd_under_1s_count",
  "same_card_readd_1_to_3s_count",
  "same_card_readd_3_to_6s_count",
  "same_card_readd_over_6s_count",
] as const
const SCAN_BOOLEAN_KEYS = ["used_zoom", "used_torch"] as const
const FOIL_FEATURE_NUMBER_KEYS = [
  "sample_frames",
  "card_tilt_x10",
  "art_luma_mean",
  "body_luma_mean",
  "border_luma_mean",
  "art_luma_std",
  "body_luma_std",
  "art_glare_permille",
  "body_glare_permille",
  "border_glare_permille",
  "art_p95_p50",
  "body_p95_p50",
  "art_grad_mean",
  "body_grad_mean",
  "art_flicker_x10",
  "body_flicker_x10",
  "border_flicker_x10",
  "art_flicker_p90_x10",
  "body_flicker_p90_x10",
  "badge_luma",
  "badge_ref_luma",
] as const
const GAME_SHAPE_NUMBER_KEYS = ["idle_ms", "change_count", "undo_count", "lowest_life_pct"] as const
const GAME_SHAPE_KEYS = [
  "duration_ms",
  ...GAME_SHAPE_NUMBER_KEYS,
  "result",
  "seat_out",
  "commander_damage_used",
  "counters_used",
  "clock_used",
] as const satisfies readonly (keyof GameShape)[]
const BOOLEAN_KEYS = new Set<string>([
  "first_player_known",
  "turns_enabled",
  "seat_out",
  "commander_damage_used",
  "counters_used",
  "clock_used",
  "mid_game",
  "ambiguous_at_add",
  "has_variant",
  "printingsUpdated",
  "pricesUpdated",
  ...SCAN_BOOLEAN_KEYS,
])
const NUMBER_KEYS = new Set<string>([
  "duration_ms",
  "processing_latency_ms",
  "first_outline_latency_ms",
  "first_band0_ocr_latency_ms",
  "first_band1_ocr_latency_ms",
  "accept_latency_ms",
  "viable_printing_count",
  "result_count",
  "rank",
  "open_count",
  "pick_count",
  "dwell_ms",
  "last_rule_ms",
  ...GAME_SHAPE_NUMBER_KEYS,
  "attempt_count",
  "pass_count",
  ...LATENCY_KEYS,
  ...SCAN_COUNT_KEYS,
  ...FOIL_FEATURE_NUMBER_KEYS,
  "card_count",
  "problem_count",
  "estimate_cents",
  "candidate_count",
  "checkpoint_seq",
  "fetchMs",
  "sqliteMs",
  "totalMs",
])

export type GameEndSource = (typeof values.end_source)[number]
type SyncTiming = (typeof values.timing)[number]
export type SearchSurface = (typeof values.search_surface)[number]

type GameProperties = {
  system?: string
  format?: string
  player_count: number
  mode: "local" | "connected"
}
export type CardScanSummaryProperties = {
  system: string
  scan_session_id?: string
  duration_ms: number
  processing_latency_ms?: number
  first_outline_latency_ms?: number
  first_band0_ocr_latency_ms?: number
  first_band1_ocr_latency_ms?: number
  accept_latency_ms?: number
  peak_heat?: (typeof values.peak_heat)[number]
} & Partial<Record<(typeof SCAN_COUNT_KEYS)[number], number>> &
  Partial<Record<(typeof SCAN_BOOLEAN_KEYS)[number], boolean>> & {
    added_count: number
    skipped_count: number
    fixed_count: number
    failed_count: number
    read_count: number
    outlined_read_count: number
  }
type Events = {
  app_opened: Record<string, never>
  game_started: GameProperties
  game_completed: GameProperties &
    Partial<GameShape> & { end_source?: GameEndSource; first_player_known?: boolean }
  game_abandoned: GameProperties & Partial<GameShape> & { end_source?: GameEndSource }
  connection_attempt: {
    action: "create" | "join"
    stage: "started" | "succeeded" | "failed"
    reason?: (typeof values.reason)[number]
  }
  deck_used: { feature: "library" | "saved" | "assigned" }
  stats_viewed: { surface: (typeof values.surface)[number] }
  deck_sync: {
    action: (typeof values.deck_sync_action)[number]
    outcome: (typeof values.outcome)[number]
  }
  sync_timing: {
    timing: SyncTiming
    duration_ms: number
    attempt_count?: number
    write?: (typeof values.write)[number]
  }
  dice_rolled: { tool: DiceTool; system?: string }
  deck_browse_empty: { system: string; format: string; status: (typeof values.status)[number] }
  sync_latency: {
    transport: (typeof values.transport)[number]
    role?: (typeof values.role)[number]
    scope?: (typeof values.scope)[number]
  } & Partial<Record<(typeof LATENCY_KEYS)[number], number>>
  card_scan_started: {
    system: string
    scan_session_id: string
  }
  card_scan_progress: {
    system: string
    scan_session_id: string
    checkpoint_seq: number
    checkpoint_reason: (typeof values.checkpoint_reason)[number]
    duration_ms: number
    added_count: number
    failed_count: number
    skipped_count: number
    fixed_count: number
    read_count: number
    outlined_read_count: number
  }
  card_scan_completed: CardScanSummaryProperties
  card_scan_interrupted: CardScanSummaryProperties & {
    exit_reason: (typeof values.exit_reason)[number]
  }
  card_scan_printing_review: {
    system: string
    review: (typeof values.review)[number]
    candidate_count: number
    rank?: number
  }
  card_scan_review_prompt: {
    system: string
    dimension: (typeof values.dimension)[number]
    review: (typeof values.review)[number]
    candidate_count?: number
    rank?: number
  }
  card_scan_error: {
    system: string
    kind: (typeof values.kind)[number]
    scanned_printing_id?: string
    corrected_printing_id?: string
    card_certainty?: (typeof values.card_certainty)[number]
    printing_certainty?: (typeof values.printing_certainty)[number]
    ambiguous_at_add?: boolean
    viable_printing_count?: number
    finish: (typeof values.finish)[number]
    language: string
  }
  card_scan_finish_sample: {
    system: string
    scanned_printing_id?: string
    predicted_finish: (typeof values.finish)[number]
    final_finish: (typeof values.finish)[number]
    label_source: (typeof values.label_source)[number]
    used_torch: boolean
    has_variant: boolean
  } & Record<(typeof FOIL_FEATURE_NUMBER_KEYS)[number], number>
  rules_search: {
    system: string
    result_count: number
    top_results: string
    query?: string
    mid_game?: boolean
    search_surface?: SearchSurface
  }
  rules_opened: {
    system: string
    rank: number
    open_count: number
    rule: string
    query: string
    mid_game?: boolean
    search_surface?: SearchSurface
  }
  rules_closed: {
    system: string
    open_count: number
    rule: string
    rule_path: string
    query: string
    dwell_ms: number
    last_rule_ms: number
    mid_game?: boolean
    search_surface?: SearchSurface
  }
  keyword_viewed: { system: string; rule: string }
  card_search: {
    system: string
    result_count: number
    query: string
    mid_game?: boolean
    search_surface?: SearchSurface
  }
  card_picked: {
    system: string
    rank: number
    pick_count: number
    card: string
    query: string
    mid_game?: boolean
    search_surface?: SearchSurface
  }
  store_checkout_opened: {
    store: (typeof values.store)[number]
    card_count: number
    problem_count: number
    estimate_cents: number
    picked_count: number
  }
  turns_game_ended: {
    turns_enabled: boolean
    pass_count: number
    player_count: number
    mode: "local" | "connected"
  }
  recap_share_tapped: Record<string, never>
  recap_shared: Record<string, never>
  rating_ask: { step: (typeof values.step)[number] }
  catalog_sync_completed: {
    game: string
    mode: (typeof values.catalog_sync_mode)[number]
    printingsUpdated: boolean
    pricesUpdated: boolean
    fetchMs: number
    sqliteMs: number
    totalMs: number
    outcome: (typeof values.catalog_sync_outcome)[number]
  }
}

const eventKeys: Record<keyof Events, readonly string[]> = {
  app_opened: [],
  game_started: ["system", "format", "player_count", "mode"],
  game_completed: [
    "system",
    "format",
    "player_count",
    "mode",
    "end_source",
    "first_player_known",
    ...GAME_SHAPE_KEYS,
  ],
  game_abandoned: ["system", "format", "player_count", "mode", "end_source", ...GAME_SHAPE_KEYS],
  connection_attempt: ["action", "stage", "reason"],
  deck_used: ["feature"],
  stats_viewed: ["surface"],
  deck_sync: ["action", "outcome"],
  sync_timing: ["timing", "duration_ms", "attempt_count", "write"],
  dice_rolled: ["tool", "system"],
  deck_browse_empty: ["system", "format", "status"],
  sync_latency: ["transport", "role", "scope", ...LATENCY_KEYS],
  card_scan_started: ["system", "scan_session_id"],
  card_scan_progress: [
    "system",
    "scan_session_id",
    "checkpoint_seq",
    "checkpoint_reason",
    "duration_ms",
    "added_count",
    "failed_count",
    "skipped_count",
    "fixed_count",
    "read_count",
    "outlined_read_count",
  ],
  card_scan_completed: [
    "system",
    "scan_session_id",
    "duration_ms",
    "processing_latency_ms",
    "first_outline_latency_ms",
    "first_band0_ocr_latency_ms",
    "first_band1_ocr_latency_ms",
    "accept_latency_ms",
    "peak_heat",
    ...SCAN_COUNT_KEYS,
    ...SCAN_BOOLEAN_KEYS,
  ],
  card_scan_interrupted: [
    "system",
    "scan_session_id",
    "exit_reason",
    "duration_ms",
    "processing_latency_ms",
    "first_outline_latency_ms",
    "first_band0_ocr_latency_ms",
    "first_band1_ocr_latency_ms",
    "accept_latency_ms",
    "peak_heat",
    ...SCAN_COUNT_KEYS,
    ...SCAN_BOOLEAN_KEYS,
  ],
  card_scan_printing_review: ["system", "review", "candidate_count", "rank"],
  card_scan_review_prompt: ["system", "dimension", "review", "candidate_count", "rank"],
  card_scan_error: [
    "system",
    "kind",
    "scanned_printing_id",
    "corrected_printing_id",
    "card_certainty",
    "printing_certainty",
    "ambiguous_at_add",
    "viable_printing_count",
    "finish",
    "language",
  ],
  card_scan_finish_sample: [
    "system",
    "scanned_printing_id",
    "predicted_finish",
    "final_finish",
    "label_source",
    "used_torch",
    "has_variant",
    ...FOIL_FEATURE_NUMBER_KEYS,
  ],
  rules_search: ["system", "result_count", "top_results", "query", "mid_game", "search_surface"],
  rules_opened: ["system", "rank", "open_count", "rule", "query", "mid_game", "search_surface"],
  rules_closed: [
    "system",
    "open_count",
    "rule",
    "rule_path",
    "query",
    "dwell_ms",
    "last_rule_ms",
    "mid_game",
    "search_surface",
  ],
  keyword_viewed: ["system", "rule"],
  card_search: ["system", "result_count", "query", "mid_game", "search_surface"],
  card_picked: ["system", "rank", "pick_count", "card", "query", "mid_game", "search_surface"],
  store_checkout_opened: ["store", "card_count", "problem_count", "estimate_cents", "picked_count"],
  turns_game_ended: ["turns_enabled", "pass_count", "player_count", "mode"],
  recap_share_tapped: [],
  recap_shared: [],
  rating_ask: ["step"],
  catalog_sync_completed: [
    "game",
    "mode",
    "printingsUpdated",
    "pricesUpdated",
    "fetchMs",
    "sqliteMs",
    "totalMs",
    "outcome",
  ],
}

const RULE_ID = /^(?:\d{1,3}(?:\.\d{1,3}){0,2}[a-z]{0,2}|\d{1,2}-\d{1,2}(?:-\d{1,2})*)$/
const PRINTING_ID = /^[A-Za-z0-9][A-Za-z0-9 :_./-]{0,79}$/
const SCAN_SESSION_ID = /^scan_[A-Za-z0-9_-]{8,48}$/
const LANGUAGE = /^[a-z]{2,3}$/
const QUERY_LIMIT = 80
export const RULE_PATH_LIMIT = 10

let enabled = loadString(CONSENT_KEY) === "yes"
let revision = 0
let transportEnabled = enabled
let cleanup = Promise.resolve()
let pendingCapture = Promise.resolve()
let clearQueue: (() => void) | undefined
let loading: Promise<PostHog> | undefined
let listening = false
const requests = new Set<AbortController>()
const requestRevisions = new WeakMap<object, number>()

export function analyticsConsentRevision() {
  return enabled ? revision : undefined
}

export function analyticsEnabled() {
  return enabled
}

export function analyticsId() {
  return loadString(ID_KEY)
}

export function analyticsConfigured() {
  return Boolean(process.env.EXPO_PUBLIC_POSTHOG_KEY && process.env.EXPO_PUBLIC_POSTHOG_HOST)
}

export function analyticsProperties(event: string, properties: Record<string, unknown>) {
  if (!Object.hasOwn(eventKeys, event)) return null
  const result: Record<string, string | number | boolean> = {
    $geoip_disable: true,
    $process_person_profile: false,
  }
  for (const key of eventKeys[event as keyof Events]) {
    const value = properties[key]
    if (key === "system") result.system = isPlaySystemId(value) ? value : "none"
    else if (key === "format") {
      result.format =
        isPlaySystemId(properties.system) &&
        playSystemFormats(properties.system).some(({ id }) => id === value)
          ? String(value)
          : "none"
    } else if (key === "player_count") {
      if (
        typeof value === "number" &&
        Number.isInteger(value) &&
        value >= MIN_PLAYERS &&
        value <= MAX_PLAYERS
      )
        result[key] = value
    } else if (NUMBER_KEYS.has(key)) {
      if (typeof value === "number" && Number.isFinite(value) && value >= 0)
        result[key] = Math.round(value)
    } else if (key === "rule") {
      if (typeof value === "string" && RULE_ID.test(value)) result[key] = value
    } else if (key === "top_results") {
      const ids = typeof value === "string" ? value.split(",").filter(Boolean) : []
      if (
        ids.length <= 3 &&
        ids.every((id) => id === "glossary" || id === "card" || RULE_ID.test(id))
      )
        result[key] = ids.join(",")
    } else if (key === "rule_path") {
      const ids = typeof value === "string" ? value.split(",").filter(Boolean) : []
      if (ids.length > 0 && ids.length <= RULE_PATH_LIMIT && ids.every((id) => RULE_ID.test(id)))
        result[key] = ids.join(",")
    } else if (key === "card") {
      if (typeof value === "string" && value) result[key] = value
    } else if (key === "scanned_printing_id" || key === "corrected_printing_id") {
      if (typeof value === "string" && PRINTING_ID.test(value)) result[key] = value
    } else if (key === "scan_session_id") {
      if (typeof value === "string" && SCAN_SESSION_ID.test(value)) result[key] = value
    } else if (key === "language") {
      if (typeof value === "string" && LANGUAGE.test(value)) result[key] = value
    } else if (key === "query") {
      const text = typeof value === "string" ? value.trim().toLowerCase().replace(/\s+/g, " ") : ""
      if (text) result[key] = text.slice(0, QUERY_LIMIT)
    } else if (BOOLEAN_KEYS.has(key)) {
      if (typeof value === "boolean") result[key] = value
    } else if (key === "game") {
      if (typeof value === "string" && (isPlaySystemId(value) || CATALOG_MANIFEST_GAMES.has(value)))
        result[key] = value
    } else if (event === "catalog_sync_completed" && key === "mode") {
      if (typeof value === "string" && values.catalog_sync_mode.some((mode) => mode === value))
        result[key] = value
    } else if (event === "catalog_sync_completed" && key === "outcome") {
      if (
        typeof value === "string" &&
        values.catalog_sync_outcome.some((outcome) => outcome === value)
      )
        result[key] = value
    } else if (event === "deck_sync" && key === "action") {
      if (typeof value === "string" && values.deck_sync_action.some((action) => action === value))
        result[key] = value
    } else if (key === "predicted_finish" || key === "final_finish") {
      if (typeof value === "string" && (values.finish as readonly string[]).includes(value))
        result[key] = value
    } else if (
      Object.hasOwn(values, key) &&
      typeof value === "string" &&
      (values[key as keyof typeof values] as readonly string[]).includes(value)
    )
      result[key] = value
  }
  for (const key of ["token", "distinct_id", "$lib", "$lib_version"])
    if (typeof properties[key] === "string") result[key] = properties[key]
  result.consent_source = loadString(SOURCE_KEY) === "first_use" ? "first_use" : "settings"
  result.platform = Platform.OS
  // why: timestamps are UTC and geoip is off, so the device's own clock is the only way to see when people play.
  const now = new Date()
  result.local_hour = now.getHours()
  result.weekday = now.getDay()
  // why: beta and production share one PostHog project; this is the same value Sentry tags as environment.
  result.environment = buildEnvironment()
  // why: an OTA update carries the newer config version; the binary's own version is the one installed.
  result.app_version =
    Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? "unknown"
  // why: OTA releases keep the binary's app_version; the commit is what tells two updates apart.
  const releaseCommit: unknown = Constants.expoConfig?.extra?.releaseCommit
  if (typeof releaseCommit === "string" && releaseCommit) result.commit = releaseCommit.slice(0, 12)
  return result
}

async function getClient() {
  if (!loading) {
    const attempt = (async () => {
      const { default: SDK, PostHogPersistedProperty } = await import("posthog-react-native")
      // eslint-disable-next-line self-explanatory-code/prefer-self-explanatory-code
      // The SDK's optOut/reset retain queued events. Gate the transport too, including retries.
      class ConsentedPostHog extends SDK {
        async fetch(url: string, options: Parameters<PostHog["fetch"]>[1]) {
          const retryKey =
            options.headers && typeof options.headers === "object" ? options.headers : undefined
          const batchRevision = retryKey ? (requestRevisions.get(retryKey) ?? revision) : revision
          if (retryKey) requestRevisions.set(retryKey, batchRevision)
          const disabledResponse = {
            status: 400,
            text: async () => "Analytics disabled",
            json: async () => ({}),
          }
          if (!enabled || !transportEnabled || batchRevision !== revision) return disabledResponse
          // eslint-disable-next-line self-explanatory-code/prefer-self-explanatory-code
          // Remote config cannot be disabled in this SDK version. Only event batches may leave.
          if (new URL(url).pathname !== "/batch/")
            return { status: 200, text: async () => "{}", json: async () => ({}) }
          const request = new AbortController()
          const abort = () => request.abort()
          if (options.signal?.aborted) request.abort()
          options.signal?.addEventListener("abort", abort)
          requests.add(request)
          try {
            const response = await super.fetch(url, {
              ...options,
              signal: request.signal,
              credentials: "omit",
            })
            if (revision !== batchRevision || !enabled || !transportEnabled) return disabledResponse
            return response
          } catch (error) {
            if (revision !== batchRevision || !enabled || !transportEnabled) return disabledResponse
            throw error
          } finally {
            requests.delete(request)
            options.signal?.removeEventListener("abort", abort)
          }
        }
      }
      let id = analyticsId()
      if (!id) {
        id = createClientId("analytics")
        if (!saveString(ID_KEY, id)) throw new Error("Could not save analytics identifier")
      }
      const sdk = new ConsentedPostHog(process.env.EXPO_PUBLIC_POSTHOG_KEY!, {
        host: process.env.EXPO_PUBLIC_POSTHOG_HOST!,
        bootstrap: { distinctId: id, isIdentifiedId: false },
        customStorage: {
          getItem: (key) => (enabled ? loadString(SDK_PREFIX + key) : null),
          setItem: (key, value) => {
            // why: a client replaced by resetAnalyticsId still saves its old ID each time the app returns to the foreground.
            if (enabled && transportEnabled && analyticsId() === id)
              saveString(SDK_PREFIX + key, value)
          },
        },
        defaultOptIn: false,
        captureAppLifecycleEvents: false,
        enableSessionReplay: false,
        capturePushNotificationOpened: false,
        capturePushNotificationSubscriptions: false,
        errorTracking: { autocapture: false },
        disableRemoteFeatureFlags: true,
        preloadFeatureFlags: false,
        disableSurveys: true,
        setDefaultPersonProperties: false,
        personProfiles: "never",
        disableGeoip: true,
        disableCompression: true,
        customAppProperties: {},
        flushAt: 20,
        flushInterval: 30_000,
        maxBatchSize: 50,
        maxQueueSize: 200,
        fetchRetryCount: 3,
        fetchRetryDelay: 3_000,
        requestTimeout: 5000,
        before_send: (event) => {
          if (!enabled || !event) return null
          const properties = analyticsProperties(event.event, event.properties ?? {})
          return properties
            ? { event: event.event, uuid: event.uuid, timestamp: event.timestamp, properties }
            : null
        },
      })
      await sdk.ready()
      clearQueue = () => sdk.setPersistedProperty(PostHogPersistedProperty.Queue, [])
      return sdk
    })()
    loading = attempt
    // why: on web the SDK is a separate download; a failed fetch must not disable analytics for the whole session.
    attempt.catch(() => {
      if (loading === attempt) loading = undefined
    })
  }
  return loading
}

export function setAnalyticsEnabled(next: boolean) {
  if (next && !analyticsId()) {
    try {
      if (!saveString(SOURCE_KEY, "settings") || !saveString(ID_KEY, createClientId("analytics")))
        return false
    } catch {
      return false
    }
  }
  if (!next) enabled = false
  const saved = saveString(CONSENT_KEY, next ? "yes" : "no")
  if (next && !saved) return false
  enabled = next
  revision += 1
  if (!next) {
    transportEnabled = false
    requests.forEach((request) => request.abort())
    clearQueue?.()
    try {
      storage
        .getAllKeys()
        .filter((key) => key.startsWith(SDK_PREFIX) || key === GAMES_KEY)
        .forEach((key) => storage.remove(key))
    } catch {}
    if (loading)
      cleanup = loading
        .then(async (sdk) => {
          await sdk.optOut()
          await sdk.flush().catch(() => undefined)
          clearQueue?.()
        })
        .catch(() => undefined)
  } else captureAnalytics("app_opened", {})
  return saved
}

/** why: an SDK client keeps its ID for life, so account deletion needs a new client, not just a new saved ID. */
export function resetAnalyticsId() {
  const wasEnabled = enabled
  if (wasEnabled) setAnalyticsEnabled(false)
  storage.remove(ID_KEY)
  loading = undefined
  clearQueue = undefined
  if (wasEnabled && saveString(ID_KEY, createClientId("analytics"))) setAnalyticsEnabled(true)
}

export function captureAnalytics<E extends keyof Events>(event: E, properties: Events[E]) {
  if (!enabled || !analyticsConfigured()) return
  const capturedRevision = revision
  const timestamp = new Date()
  const captureWork = new Promise<void>((resolve) => {
    setTimeout(() => {
      if (!enabled || revision !== capturedRevision) {
        resolve()
        return
      }
      void getClient()
        .then(async (sdk) => {
          if (!enabled || revision !== capturedRevision) return
          await cleanup
          if (!enabled || revision !== capturedRevision) return
          transportEnabled = true
          await sdk.optIn()
          if (enabled && revision === capturedRevision)
            sdk.capture(event, properties, { timestamp })
        })
        .catch(() => undefined)
        .finally(resolve)
    }, 0)
  })
  pendingCapture = pendingCapture.then(() => captureWork)
}

export function flushAnalytics() {
  if (!enabled || !analyticsConfigured()) return
  const capturedRevision = revision
  const afterCapture = pendingCapture
  void afterCapture.then(() => {
    if (!enabled || revision !== capturedRevision || !loading) return
    void loading
      .then((sdk) =>
        enabled && revision === capturedRevision ? sdk.flush().catch(() => undefined) : undefined,
      )
      .catch(() => undefined)
  })
}

const isSyncTiming = (name: string): name is SyncTiming =>
  (values.timing as readonly string[]).includes(name)

const MUTATION_ACK_KEEP_PROBABILITY = 0.05

/** why: consent is checked when the event happens, so nothing recorded while sharing is off uploads after opting in. */
export const syncTimingAdapter: TelemetryAdapter = {
  emit({ name, metadata }) {
    if (!enabled || !isSyncTiming(name) || metadata.durationMs === undefined) return
    if (name === "mutation.ack" && Math.random() >= MUTATION_ACK_KEEP_PROBABILITY) return
    captureAnalytics("sync_timing", {
      timing: name,
      duration_ms: metadata.durationMs,
      ...(metadata.attemptCount !== undefined && { attempt_count: metadata.attemptCount }),
      ...(metadata.writeKind !== undefined && { write: metadata.writeKind }),
    })
  },
}

export function initAnalytics() {
  if (listening) return
  listening = true
  captureAnalytics("app_opened", {})
  let previous = AppState.currentState
  AppState.addEventListener("change", (state) => {
    if (state === "active" && previous !== "active") captureAnalytics("app_opened", {})
    // why: a short scan session queues only 1-2 events (below flushAt=20), so backgrounding flushes them before the OS suspends the app.
    else if (state !== "active" && previous === "active" && enabled && loading)
      void loading.then((sdk) => (enabled ? sdk.flush().catch(() => undefined) : undefined))
    previous = state
  })
}

export function captureGame(
  event: "game_started" | "game_completed" | "game_abandoned",
  game: {
    id: string
    system?: string
    format?: string
    playerCount: number
    firstPlayerId?: string
    shape?: GameShape
  },
  mode: GameProperties["mode"],
  endSource: GameEndSource = "unknown",
) {
  if (!enabled || !analyticsConfigured()) return
  const capturedRevision = revision
  setTimeout(() => {
    if (!enabled || capturedRevision !== revision) return
    try {
      const raw: unknown = JSON.parse(loadString(GAMES_KEY) ?? "[]")
      const seen = Array.isArray(raw)
        ? raw.filter((entry): entry is string => typeof entry === "string")
        : []
      const key = `${mode}:${game.id}:${event}`
      if (seen.includes(key)) return
      // eslint-disable-next-line self-explanatory-code/prefer-self-explanatory-code
      // ponytail: retain 100 observations; very old connected games reopened after eviction may count again.
      if (!saveString(GAMES_KEY, JSON.stringify([...seen, key].slice(-100)))) return
      captureAnalytics(event, {
        system: game.system,
        format: game.format,
        player_count: game.playerCount,
        mode,
        ...(event === "game_started" ? {} : { end_source: endSource, ...game.shape }),
        ...(event === "game_completed" && mode === "local"
          ? { first_player_known: Boolean(game.firstPlayerId) }
          : {}),
      })
    } catch {}
  }, 0)
}
