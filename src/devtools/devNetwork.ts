import { useSyncExternalStore } from "react"

const UNREACHABLE_SYNC_URL = "wss://convex.offline.invalid/api/sync"
const MAX_DELAY_MS = 30_000
const MAX_STAGGER_MS = 10_000

const SHAPED_CONVEX_TYPES = new Set([
  "Transition",
  "TransitionChunk",
  "MutationResponse",
  "ActionResponse",
])

const INFRA_URL_PATTERN =
  /(?:^|\b)(?:\/symbolicate|\/logs|\/inspector|\/message|\/hot|\/onchange|\/open|\/status|\/_expo\/|\/\.expo\/|\/node_modules\/|\/assets\/|\.bundle(?:$|\?)|\.map(?:$|\?))/i

export interface DevNetworkConfig {
  delayMs: number
  staggerMs: number
  hold: boolean
  holdMatch: string | null
  offline: boolean
  failFetch: string | null
}

export interface DevNetworkHeldSummary {
  id: number
  transport: "convex" | "fetch"
  label: string
  heldAt: number
}

export interface DevNetworkStatus {
  enabled: boolean
  config: DevNetworkConfig
  heldCount: number
  held: DevNetworkHeldSummary[]
}

interface HeldItem extends DevNetworkHeldSummary {
  release: () => void
  cancel: () => void
}

type WebSocketCtor = typeof WebSocket

const DEFAULT_CONFIG: DevNetworkConfig = {
  delayMs: 0,
  staggerMs: 0,
  hold: false,
  holdMatch: null,
  offline: false,
  failFetch: null,
}

let config: DevNetworkConfig = { ...DEFAULT_CONFIG }
let nextHeldId = 1
let staggerIndex = 0
let lastBurstAt = 0
let fetchInstalled = false
let originalFetch: typeof globalThis.fetch | null = null

const heldQueue: HeldItem[] = []
const offlineListeners = new Set<() => void>()
const resetListeners = new Set<() => void>()
const liveSockets = new Set<WebSocket>()

export function devNetworkEnabled(): boolean {
  return Boolean(__DEV__)
}

function logDevNetwork(event: string, extra?: Record<string, unknown>) {
  if (!devNetworkEnabled()) return
  console.info(`scryve-dev-net ${JSON.stringify({ event, ...getDevNetworkStatus(), ...extra })}`)
}

export function getDevNetworkStatus(): DevNetworkStatus {
  return {
    enabled: devNetworkEnabled(),
    config: { ...config },
    heldCount: heldQueue.length,
    held: heldQueue.map(({ id, transport, label, heldAt }) => ({
      id,
      transport,
      label,
      heldAt,
    })),
  }
}

function notifyOfflineListeners() {
  for (const listener of offlineListeners) listener()
}

const subscribeOffline = (listener: () => void) => {
  offlineListeners.add(listener)
  return () => {
    offlineListeners.delete(listener)
  }
}

export function isDevNetworkOffline(): boolean {
  return devNetworkEnabled() && config.offline
}

export function useDevNetworkOffline(): boolean {
  return useSyncExternalStore(subscribeOffline, isDevNetworkOffline, isDevNetworkOffline)
}

export function isDevToolInfraUrl(rawUrl: string): boolean {
  if (!rawUrl) return true
  if (/^(?:blob|data|file|about):/i.test(rawUrl)) return true
  try {
    const parsed = new URL(rawUrl, "http://localhost")
    if (INFRA_URL_PATTERN.test(parsed.pathname)) return true
    if (
      (parsed.hostname === "localhost" ||
        parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "10.0.2.2") &&
      parsed.port === "8081"
    ) {
      return true
    }
    return false
  } catch {
    return INFRA_URL_PATTERN.test(rawUrl)
  }
}

function nextShapedDelayMs(now = Date.now()): number {
  const { delayMs, staggerMs } = config
  if (delayMs <= 0 && staggerMs <= 0) return 0
  const quietWindow = Math.max(1500, delayMs + staggerMs * 4)
  if (now - lastBurstAt > quietWindow) {
    staggerIndex = 0
  }
  const wait = delayMs + staggerIndex * staggerMs
  staggerIndex += 1
  lastBurstAt = now
  return wait
}

function matchesHold(transport: "convex" | "fetch", label: string): boolean {
  if (!config.hold) return false
  if (!config.holdMatch) return true
  const filter = config.holdMatch.toLowerCase()
  if (filter === "all" || filter === transport) return true
  return label.toLowerCase().includes(filter)
}

function matchesFetchFailure(url: string): { fail: boolean; status: number | null } {
  if (!config.failFetch) return { fail: false, status: null }
  const rule = config.failFetch.trim()
  if (!rule) return { fail: false, status: null }
  if (/^[45]\d\d$/.test(rule)) {
    return { fail: true, status: Number(rule) }
  }
  const lower = rule.toLowerCase()
  if (lower === "all" || lower === "1" || lower === "true") {
    return { fail: true, status: null }
  }
  return { fail: url.toLowerCase().includes(lower), status: null }
}

function enqueueHeld(
  transport: "convex" | "fetch",
  label: string,
  onRelease: () => void,
): HeldItem {
  const item: HeldItem = {
    id: nextHeldId++,
    transport,
    label,
    heldAt: Date.now(),
    release: onRelease,
    cancel: () => {
      const idx = heldQueue.indexOf(item)
      if (idx !== -1) heldQueue.splice(idx, 1)
    },
  }
  heldQueue.push(item)
  logDevNetwork("held", { itemId: item.id, transport, label })
  return item
}

export function releaseDevNetwork(count: number | "all" = "all"): number {
  if (!devNetworkEnabled()) return 0
  const limit = count === "all" ? heldQueue.length : Math.max(0, Math.floor(count))
  const batch = heldQueue.splice(0, limit)
  for (const item of batch) {
    item.release()
  }
  if (batch.length > 0) {
    logDevNetwork("released", { released: batch.length })
  }
  return batch.length
}

export function setDevNetworkOffline(offline: boolean) {
  if (!devNetworkEnabled()) return
  const changed = config.offline !== offline
  config = { ...config, offline }
  if (offline) {
    for (const socket of liveSockets) {
      try {
        socket.close()
      } catch {
        void 0
      }
    }
  }
  if (changed) notifyOfflineListeners()
}

export function resetDevNetwork() {
  const wasOffline = config.offline
  config = { ...DEFAULT_CONFIG }
  staggerIndex = 0
  lastBurstAt = 0
  for (const listener of [...resetListeners]) listener()
  releaseDevNetwork("all")
  if (wasOffline) notifyOfflineListeners()
  logDevNetwork("reset")
}

function parseBoolParam(raw: string): boolean | null {
  const lower = raw.trim().toLowerCase()
  if (lower === "1" || lower === "true" || lower === "on" || lower === "yes") return true
  if (lower === "0" || lower === "false" || lower === "off" || lower === "no") return false
  return null
}

function parseNonNegativeInt(raw: string, max: number): number | null {
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return null
  return Math.min(max, Math.round(n))
}

export function applyDevNetworkParams(
  params: Readonly<Record<string, string | string[] | undefined>>,
): DevNetworkStatus {
  if (!devNetworkEnabled()) return getDevNetworkStatus()

  const read = (key: string): string | undefined => {
    const value = params[key]
    return Array.isArray(value) ? value.at(-1) : value
  }

  const resetParam = read("reset")
  if (resetParam !== undefined && parseBoolParam(resetParam) !== false) {
    resetDevNetwork()
  }

  const delayParam = read("delay") ?? read("delayMs")
  if (delayParam !== undefined) {
    const parsed = parseNonNegativeInt(delayParam, MAX_DELAY_MS)
    if (parsed !== null) config = { ...config, delayMs: parsed }
  }

  const staggerParam = read("stagger") ?? read("staggerMs")
  if (staggerParam !== undefined) {
    const parsed = parseNonNegativeInt(staggerParam, MAX_STAGGER_MS)
    if (parsed !== null) config = { ...config, staggerMs: parsed }
  }

  const holdParam = read("hold")
  if (holdParam !== undefined) {
    const boolVal = parseBoolParam(holdParam)
    if (boolVal === false) {
      config = { ...config, hold: false, holdMatch: null }
      releaseDevNetwork("all")
    } else if (boolVal === true || holdParam.trim().toLowerCase() === "all") {
      config = { ...config, hold: true, holdMatch: null }
    } else if (holdParam.trim()) {
      config = { ...config, hold: true, holdMatch: holdParam.trim() }
    }
  }

  const failParam = read("fail") ?? read("failFetch")
  if (failParam !== undefined) {
    const boolVal = parseBoolParam(failParam)
    if (boolVal === false) {
      config = { ...config, failFetch: null }
    } else if (boolVal === true) {
      config = { ...config, failFetch: "all" }
    } else if (failParam.trim()) {
      config = { ...config, failFetch: failParam.trim() }
    }
  }

  const offlineParam = read("offline")
  if (offlineParam !== undefined) {
    const boolVal = parseBoolParam(offlineParam)
    if (boolVal !== null) setDevNetworkOffline(boolVal)
  }

  const releaseParam = read("release")
  if (releaseParam !== undefined) {
    const normalized = releaseParam.trim().toLowerCase()
    if (normalized === "" || normalized === "all" || normalized === "true") {
      releaseDevNetwork("all")
    } else {
      const count = parseNonNegativeInt(normalized, 1000)
      if (count !== null && count > 0) releaseDevNetwork(count)
    }
  }

  logDevNetwork("apply")
  return getDevNetworkStatus()
}

export function applyDevNetworkQuery(queryString: string): DevNetworkStatus {
  const cleaned = queryString.startsWith("?") ? queryString.slice(1) : queryString
  const search = new URLSearchParams(cleaned)
  const record: Record<string, string> = {}
  for (const [key, value] of search.entries()) {
    record[key] = value
  }
  return applyDevNetworkParams(record)
}

function waitCancellableDelay(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      resetListeners.delete(finish)
      signal?.removeEventListener("abort", finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    resetListeners.add(finish)
    signal?.addEventListener("abort", finish, { once: true })
  })
}

function extractRequestSignal(input: RequestInfo | URL, init?: RequestInit): AbortSignal | null {
  if (init?.signal) return init.signal
  if (typeof input === "object" && input !== null && "signal" in input && input.signal) {
    return input.signal
  }
  return null
}

function abortError(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason
  const error = new Error("The operation was aborted.")
  error.name = "AbortError"
  return error
}

function extractRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input
  if (input instanceof URL) return input.toString()
  if (typeof input === "object" && input !== null && "url" in input) {
    return String(input.url)
  }
  return ""
}

export function installDevNetworkFetch(): () => void {
  if (!devNetworkEnabled() || fetchInstalled || typeof globalThis.fetch !== "function") {
    return () => undefined
  }
  const baseFetch = globalThis.fetch.bind(globalThis)
  originalFetch = globalThis.fetch
  fetchInstalled = true

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = extractRequestUrl(input)
    if (isDevToolInfraUrl(url)) {
      return baseFetch(input, init)
    }
    if (config.offline) {
      throw new TypeError("Network request failed (dev/net offline)")
    }
    const signal = extractRequestSignal(input, init)
    const failRule = matchesFetchFailure(url)
    if (failRule.fail) {
      const delay = nextShapedDelayMs()
      if (delay > 0) await waitCancellableDelay(delay, signal)
      if (signal?.aborted) {
        throw abortError(signal)
      }
      if (failRule.status !== null) {
        return new Response("Simulated dev/net failure", { status: failRule.status })
      }
      throw new TypeError("Network request failed (dev/net fail)")
    }

    const shouldHold = matchesHold("fetch", url)
    const delay = shouldHold ? 0 : nextShapedDelayMs()
    const responsePromise = baseFetch(input, init)

    if (shouldHold) {
      responsePromise.catch(() => undefined)
      if (!signal?.aborted) {
        await new Promise<void>((resolve) => {
          let settled = false
          const done = () => {
            if (settled) return
            settled = true
            signal?.removeEventListener("abort", onAbort)
            resolve()
          }
          const item = enqueueHeld("fetch", url, done)
          const onAbort = () => {
            item.cancel()
            done()
          }
          signal?.addEventListener("abort", onAbort, { once: true })
        })
      }
      if (signal?.aborted) throw abortError(signal)
      return responsePromise
    }

    if (delay > 0) {
      responsePromise.catch(() => undefined)
      await waitCancellableDelay(delay, signal)
      if (signal?.aborted) throw abortError(signal)
      return responsePromise
    }

    return responsePromise
  }) as typeof globalThis.fetch

  publishGlobalController()

  return () => {
    if (fetchInstalled && originalFetch) {
      globalThis.fetch = originalFetch
      originalFetch = null
      fetchInstalled = false
    }
  }
}

interface ParsedConvexServerMessage {
  type?: string
  modifications?: { queryId?: number }[]
}

function parseConvexServerMessage(data: unknown): ParsedConvexServerMessage | null {
  if (typeof data !== "string") return null
  try {
    const parsed: unknown = JSON.parse(data)
    if (typeof parsed === "object" && parsed !== null) {
      return parsed as ParsedConvexServerMessage
    }
  } catch {
    return null
  }
  return null
}

function trackOutgoingQueries(data: unknown, queryPaths: Map<number, string>) {
  if (typeof data !== "string") return
  try {
    const parsed = JSON.parse(data) as {
      type?: string
      modifications?: { type?: string; queryId?: number; udfPath?: string }[]
    }
    if (parsed.type !== "ModifyQuerySet" || !Array.isArray(parsed.modifications)) return
    for (const mod of parsed.modifications) {
      if (typeof mod.queryId !== "number") continue
      if (mod.type === "Add" && typeof mod.udfPath === "string") {
        queryPaths.set(mod.queryId, mod.udfPath)
      } else if (mod.type === "Remove") {
        queryPaths.delete(mod.queryId)
      }
    }
  } catch {
    return
  }
}

function describeConvexMessage(
  msg: ParsedConvexServerMessage,
  queryPaths: Map<number, string>,
): string {
  const type = msg.type ?? "unknown"
  if (type === "Transition" && Array.isArray(msg.modifications)) {
    const names = new Set<string>()
    for (const mod of msg.modifications) {
      if (typeof mod.queryId === "number") {
        const udf = queryPaths.get(mod.queryId)
        if (udf) names.add(udf)
      }
    }
    if (names.size > 0) return `Transition(${[...names].join(",")})`
  }
  return type
}

interface SocketQueueEntry {
  event: MessageEvent
  label: string
  held: boolean
  deliverAt: number
  heldItem: HeldItem | null
  timer: ReturnType<typeof setTimeout> | null
}

/** why: wraps Convex's WebSocket in dev builds so agents can delay, stagger, hold/release, or drop queries while preserving strict FIFO transition ordering and Ping heartbeats. */
export function createDevNetworkWebSocket(BaseSocket: WebSocketCtor): WebSocketCtor {
  return class DevNetworkWebSocket {
    static readonly CONNECTING = 0
    static readonly OPEN = 1
    static readonly CLOSING = 2
    static readonly CLOSED = 3

    readonly CONNECTING = 0
    readonly OPEN = 1
    readonly CLOSING = 2
    readonly CLOSED = 3

    private readonly inner: WebSocket
    private readonly queryPaths = new Map<number, string>()
    private readonly queue: SocketQueueEntry[] = []
    private closed = false
    private draining = false
    private messageListeners = new Set<EventListenerOrEventListenerObject>()
    private readonly onReset = () => {
      for (const entry of this.queue) {
        if (entry.timer !== null) {
          clearTimeout(entry.timer)
          entry.timer = null
        }
        entry.deliverAt = 0
      }
      this.drainQueue()
    }

    onopen: WebSocket["onopen"] = null
    onclose: WebSocket["onclose"] = null
    onerror: WebSocket["onerror"] = null
    onmessage: WebSocket["onmessage"] = null

    constructor(url: string | URL, protocols?: string | string[]) {
      const targetUrl = config.offline ? UNREACHABLE_SYNC_URL : url
      this.inner =
        protocols !== undefined ? new BaseSocket(targetUrl, protocols) : new BaseSocket(targetUrl)
      liveSockets.add(this.inner)
      resetListeners.add(this.onReset)

      this.inner.onopen = (event) => {
        this.onopen?.call(this as unknown as WebSocket, event)
      }
      this.inner.onerror = (event) => {
        this.onerror?.call(this as unknown as WebSocket, event)
      }
      this.inner.onclose = (event) => {
        this.cleanup()
        this.onclose?.call(this as unknown as WebSocket, event)
      }
      this.inner.onmessage = (event) => {
        this.handleIncoming(event)
      }
    }

    get readyState() {
      return this.inner.readyState
    }

    get url() {
      return this.inner.url
    }

    get protocol() {
      return this.inner.protocol
    }

    get bufferedAmount() {
      return this.inner.bufferedAmount
    }

    get extensions() {
      return this.inner.extensions
    }

    get binaryType() {
      return this.inner.binaryType
    }

    set binaryType(value: BinaryType) {
      this.inner.binaryType = value
    }

    send(data: string | Blob | BufferSource) {
      trackOutgoingQueries(data, this.queryPaths)
      this.inner.send(data)
    }

    close(code?: number, reason?: string) {
      this.cleanup()
      this.inner.close(code, reason)
    }

    addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      if (type === "message") {
        this.messageListeners.add(listener)
      } else {
        this.inner.addEventListener(type, listener)
      }
    }

    removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      if (type === "message") {
        this.messageListeners.delete(listener)
      } else {
        this.inner.removeEventListener(type, listener)
      }
    }

    dispatchEvent(event: Event): boolean {
      return this.inner.dispatchEvent(event)
    }

    private cleanup() {
      this.closed = true
      liveSockets.delete(this.inner)
      resetListeners.delete(this.onReset)
      for (const entry of this.queue) {
        if (entry.timer !== null) clearTimeout(entry.timer)
        entry.heldItem?.cancel()
      }
      this.queue.length = 0
    }

    private deliver(event: MessageEvent) {
      if (this.closed) return
      this.onmessage?.call(this as unknown as WebSocket, event)
      for (const listener of this.messageListeners) {
        if (typeof listener === "function") listener(event)
        else listener.handleEvent(event)
      }
    }

    private handleIncoming(event: MessageEvent) {
      if (this.closed) return
      const parsed = parseConvexServerMessage(event.data)
      if (!parsed || !parsed.type || !SHAPED_CONVEX_TYPES.has(parsed.type)) {
        this.deliver(event)
        return
      }

      const label = describeConvexMessage(parsed, this.queryPaths)
      const shouldHold = matchesHold("convex", label)
      const hasDelay = config.delayMs > 0 || config.staggerMs > 0

      if (!shouldHold && !hasDelay && this.queue.length === 0) {
        this.deliver(event)
        return
      }

      const now = Date.now()
      const delay = shouldHold ? 0 : nextShapedDelayMs(now)
      const entry: SocketQueueEntry = {
        event,
        label,
        held: shouldHold,
        deliverAt: delay > 0 ? now + delay : 0,
        heldItem: null,
        timer: null,
      }
      this.queue.push(entry)
      if (shouldHold) {
        entry.heldItem = enqueueHeld("convex", label, () => {
          entry.held = false
          entry.heldItem = null
          this.drainQueue()
        })
      }
      this.drainQueue()
    }

    private drainQueue() {
      if (this.closed || this.draining) return
      this.draining = true
      try {
        while (!this.closed && this.queue.length > 0) {
          const head = this.queue[0]
          if (head.held || head.timer !== null) break
          const remaining = head.deliverAt > 0 ? head.deliverAt - Date.now() : 0
          if (remaining <= 0) {
            this.queue.shift()
            this.deliver(head.event)
          } else {
            head.timer = setTimeout(() => {
              head.timer = null
              if (this.closed || this.queue[0] !== head) return
              this.queue.shift()
              this.deliver(head.event)
              this.drainQueue()
            }, remaining)
            break
          }
        }
      } finally {
        this.draining = false
      }
    }
  } as unknown as WebSocketCtor
}

export function publishGlobalController() {
  if (!devNetworkEnabled()) return
  ;(globalThis as Record<string, unknown>).__SCRYVE_DEV_NET__ = {
    apply: (queryOrParams: string | Record<string, string>) =>
      typeof queryOrParams === "string"
        ? applyDevNetworkQuery(queryOrParams)
        : applyDevNetworkParams(queryOrParams),
    release: (count?: number | "all") => releaseDevNetwork(count),
    setOffline: (offline: boolean) => setDevNetworkOffline(offline),
    reset: () => resetDevNetwork(),
    status: () => getDevNetworkStatus(),
  }
}

if (devNetworkEnabled()) {
  publishGlobalController()
}
