import { useEffect, useState, useSyncExternalStore } from "react"
import { Platform } from "react-native"

import { registerMemoryPressureCleaner } from "@/utils/memoryPressure"
import { storage } from "@/utils/storage"

import { prepareSearchIndex, type ComprehensiveRules } from "./comprehensiveRules"
import type { TextRules } from "./gameRules"
import { extractPdfTextSliced } from "./pdfText"
import { readPlayerQuestions } from "./playerQuestions"
import type { RemoteTextRules } from "./rulesCatalog"
import { finish, runInSlices, type Sliced } from "./slices"
import { extractHttpValidator } from "../../../convex/lib/rulesSources"

type RulesStore = {
  getString(key: string): string | undefined
  set(key: string, value: string): void
}
type Fetcher = (
  url: string,
  init?: { headers: Record<string, string> },
) => Promise<
  Pick<Response, "ok" | "status" | "text"> & {
    arrayBuffer?: () => Promise<ArrayBuffer>
    headers?: Pick<Headers, "get">
  }
>
type Loaded = { url: string; rules: ComprehensiveRules }
export type LiveRulesPointer = { url: string; version: string }

const loaded = new WeakMap<RulesStore, Map<string, Loaded>>()
const downloads = new WeakMap<RulesStore, Map<string, Promise<ComprehensiveRules>>>()
const checked = new WeakMap<RulesStore, Map<string, true>>()
const livePointers = new Map<string, LiveRulesPointer>()
const liveListeners = new Set<() => void>()
let liveRevision = 0

function notifyLiveListeners() {
  liveRevision += 1
  for (const listener of liveListeners) listener()
}

function subscribeLive(listener: () => void) {
  liveListeners.add(listener)
  return () => {
    liveListeners.delete(listener)
  }
}

registerMemoryPressureCleaner(() => {
  loaded.delete(storage)
})

function entries<T>(map: WeakMap<RulesStore, Map<string, T>>, store: RulesStore) {
  const existing = map.get(store)
  if (existing) return existing
  const created = new Map<string, T>()
  map.set(store, created)
  return created
}

function read(store: RulesStore, key: string) {
  try {
    return store.getString(key)
  } catch {
    return undefined
  }
}

function storedUrl(source: RemoteTextRules, store: RulesStore) {
  return read(store, `${source.cacheKey}.url.v1`)
}

function storedVersion(source: RemoteTextRules, store: RulesStore) {
  return read(store, `${source.cacheKey}.version.v1`)
}

const DATED_RULES_RE = /(\d{8})\.txt$/i

function bundledIsNewer(bundledUrl: string, candidateUrl: string) {
  const bundledDate = DATED_RULES_RE.exec(bundledUrl)?.[1]
  const candidateDate = DATED_RULES_RE.exec(candidateUrl)?.[1]
  return Boolean(bundledDate && candidateDate && bundledDate > candidateDate)
}

function persistedLivePointer(
  source: RemoteTextRules,
  store: RulesStore,
): LiveRulesPointer | undefined {
  const url = read(store, `${source.cacheKey}.liveUrl.v1`)
  const version = read(store, `${source.cacheKey}.liveVersion.v1`)
  if (!url || !version) return undefined
  if (bundledIsNewer(source.url, url)) return undefined
  return { url, version }
}

function effectivePointer(source: RemoteTextRules, store: RulesStore) {
  const candidate = livePointers.get(source.cacheKey) ?? persistedLivePointer(source, store)
  const live = candidate && !bundledIsNewer(source.url, candidate.url) ? candidate : undefined
  return { url: live?.url ?? source.url, version: live?.version }
}

function isCurrent(source: RemoteTextRules, store: RulesStore) {
  const { url, version } = effectivePointer(source, store)
  if (storedUrl(source, store) !== url) return false
  if (version !== undefined) return storedVersion(source, store) === version
  return !source.revalidate || entries(checked, store).has(source.cacheKey)
}

const questionReads = new Map<string, ReturnType<typeof readPlayerQuestions>>()
const completed = new WeakMap<ComprehensiveRules, ComprehensiveRules>()

function sharedPlayerQuestions(game: NonNullable<RemoteTextRules["playerQuestions"]>) {
  const reading = questionReads.get(game)
  if (reading) return reading
  const read = readPlayerQuestions(game).finally(() => questionReads.delete(game))
  questionReads.set(game, read)
  return read
}

/** why: the questions are a separate file, so callers show and search the rules first and swap these in when they arrive. */
export async function withPlayerQuestions(
  source: TextRules,
  rules: ComprehensiveRules,
  store: RulesStore = storage,
) {
  const game = source.format === "bundled" ? undefined : source.playerQuestions
  if (!game || rules.questions) return rules
  const questions = await sharedPlayerQuestions(game).catch(() => undefined)
  if (!questions) return rules
  const next = completed.get(rules) ?? { ...rules, questions }
  completed.set(rules, next)
  const cache = entries(loaded, store)
  const cached = cache.get(source.cacheKey)
  if (cached?.rules === rules) cache.set(source.cacheKey, { url: cached.url, rules: next })
  return next
}

function* storedRules(source: RemoteTextRules, store: RulesStore): Sliced<Loaded | undefined> {
  const url = storedUrl(source, store)
  const cache = entries(loaded, store)
  const cached = cache.get(source.cacheKey)
  if (cached?.url === url) return cached
  try {
    const text = store.getString(`${source.cacheKey}.text.v1`)
    yield
    const rules = url && text ? yield* source.parse(text) : undefined
    if (!url || !rules) return undefined
    // why: Rules may have read its own copy while a board was still parsing in slices.
    const meanwhile = cache.get(source.cacheKey)
    if (meanwhile?.url === url) return meanwhile
    cache.set(source.cacheKey, { url, rules })
    return { url, rules }
  } catch {
    return undefined
  }
}

export function loadStoredRules(source: TextRules, store: RulesStore = storage) {
  if (source.format === "bundled") return { url: source.pageUrl, rules: source.bundled() }
  return finish(storedRules(source, store))
}

function validators(source: RemoteTextRules, store: RulesStore) {
  const etag = read(store, `${source.cacheKey}.etag.v1`)
  const modified = read(store, `${source.cacheKey}.modified.v1`)
  if (!etag && !modified) return undefined
  return {
    headers: {
      ...(etag ? { "If-None-Match": etag } : {}),
      ...(modified ? { "If-Modified-Since": modified } : {}),
    },
  }
}

function isStalePointer(
  source: RemoteTextRules,
  store: RulesStore,
  target: { url: string; version?: string },
) {
  const latest = effectivePointer(source, store)
  return (
    latest.url !== target.url || (latest.version !== undefined && latest.version !== target.version)
  )
}

async function fetchRules(
  source: RemoteTextRules,
  store: RulesStore,
  fetcher: Fetcher,
  target: { url: string; version?: string },
) {
  const stored = source.revalidate ? await runInSlices(storedRules(source, store)) : undefined
  const versionMatches =
    target.version === undefined || storedVersion(source, store) === target.version
  const conditional =
    stored?.url === target.url && versionMatches ? validators(source, store) : undefined
  const response = await (conditional ? fetcher(target.url, conditional) : fetcher(target.url))
  if (response.status === 304 && conditional && stored) {
    if (!isStalePointer(source, store, target)) {
      const responseValidator = response.headers
        ? extractHttpValidator(response.headers)
        : undefined
      if (target.version !== undefined && responseValidator === target.version) {
        try {
          store.set(`${source.cacheKey}.version.v1`, target.version)
        } catch {}
      }
      entries(checked, store).set(source.cacheKey, true)
    }
    return stored.rules
  }
  if (!response.ok) throw new Error(`Rules download failed with ${response.status}`)
  const text =
    source.format === "pdf"
      ? await runInSlices(extractPdfTextSliced(new Uint8Array(await response.arrayBuffer!())))
      : await response.text()
  const rules = await runInSlices(source.parse(text))
  if (!rules) throw new Error("Rules download was not the official rules")
  if (isStalePointer(source, store, target)) return rules
  const responseValidator = response.headers ? extractHttpValidator(response.headers) : undefined
  const recordedVersion = source.revalidate ? responseValidator : target.version
  try {
    store.set(`${source.cacheKey}.text.v1`, text)
    store.set(`${source.cacheKey}.url.v1`, target.url)
    if (recordedVersion !== undefined) {
      store.set(`${source.cacheKey}.version.v1`, recordedVersion)
    }
    if (source.revalidate) {
      store.set(`${source.cacheKey}.etag.v1`, response.headers?.get("ETag") ?? "")
      store.set(`${source.cacheKey}.modified.v1`, response.headers?.get("Last-Modified") ?? "")
    }
  } catch (error) {
    console.error("[rules] failed to cache the rules", error)
  }
  entries(loaded, store).set(source.cacheKey, { url: target.url, rules })
  entries(checked, store).set(source.cacheKey, true)
  return rules
}

export function downloadRules(
  source: TextRules,
  store: RulesStore = storage,
  fetcher: Fetcher = fetch,
) {
  if (source.format === "bundled") return Promise.resolve(source.bundled())
  const target = effectivePointer(source, store)
  const key = `${source.cacheKey}\u0000${target.url}\u0000${target.version ?? ""}`
  const pending = entries(downloads, store)
  const existing = pending.get(key)
  if (existing) return existing
  const next = fetchRules(source, store, fetcher, target).finally(() => pending.delete(key))
  pending.set(key, next)
  return next
}

// why: media.wizards.com and rules.fabtcg.com send no CORS header, so web links to the official page instead.
const canDownload = Platform.OS !== "web"
const BOARD_SETTLE_MS = 1000

export function applyLiveRulesPointers(
  updates: ReadonlyArray<{ source: RemoteTextRules; pointer: LiveRulesPointer }>,
  store: RulesStore = storage,
  fetcher: Fetcher = fetch,
) {
  let changed = false
  const toRefresh: RemoteTextRules[] = []
  const pending = entries(downloads, store)
  for (const { source, pointer } of updates) {
    if (bundledIsNewer(source.url, pointer.url)) continue
    const previous = livePointers.get(source.cacheKey)
    if (previous?.url !== pointer.url || previous?.version !== pointer.version) {
      livePointers.set(source.cacheKey, pointer)
      changed = true
      try {
        store.set(`${source.cacheKey}.liveUrl.v1`, pointer.url)
        store.set(`${source.cacheKey}.liveVersion.v1`, pointer.version)
      } catch {}
    }
    const hasInFlight = [...pending.keys()].some((key) =>
      key.startsWith(`${source.cacheKey}\u0000`),
    )
    if (
      canDownload &&
      (storedUrl(source, store) !== undefined || hasInFlight) &&
      !isCurrent(source, store)
    ) {
      toRefresh.push(source)
    }
  }
  if (changed) notifyLiveListeners()
  for (const source of toRefresh) {
    void downloadRules(source, store, fetcher)
      .then((next) => {
        notifyLiveListeners()
        return withPlayerQuestions(source, next, store)
      })
      .then(prepareSearchIndex)
      .catch(() => {})
  }
}

export function clearLiveRulesPointers() {
  if (livePointers.size === 0) return
  livePointers.clear()
  notifyLiveListeners()
}

// why: parsing and indexing stalled the first Rules open of each launch by over 100 ms, so a board does both ahead of time, after its own first frames, a few ms per frame.
export function prefetchRules(
  source: TextRules,
  store: RulesStore = storage,
  fetcher: Fetcher = fetch,
) {
  if (source.format === "bundled" || !canDownload) return
  setTimeout(() => {
    const stored = () => runInSlices(storedRules(source, store)).then((loaded) => loaded?.rules)
    const rules = isCurrent(source, store)
      ? stored()
      : downloadRules(source, store, fetcher).catch(stored)
    rules
      .then((next) => next && withPlayerQuestions(source, next, store))
      .then((next) => next && prepareSearchIndex(next))
      .catch(() => {})
  }, BOARD_SETTLE_MS)
}

export function useComprehensiveRules(source: TextRules) {
  const live = useSyncExternalStore(subscribeLive, () => liveRevision)
  const [rules, setRules] = useState(() => loadStoredRules(source)?.rules)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (source.format === "bundled") {
      setRules(source.bundled())
      setFailed(false)
      return
    }
    if (!canDownload) return
    const stored = isCurrent(source, storage) ? loadStoredRules(source)?.rules : undefined
    if (stored) {
      setRules(stored)
      return
    }
    let active = true
    downloadRules(source)
      .then((next) => {
        if (active) setRules(next)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [source, attempt, live])
  // why: when no board prepared the index, it builds while the rules show instead of on the first keystroke.
  useEffect(() => {
    if (!rules) return
    let active = true
    void withPlayerQuestions(source, rules).then((next) => {
      if (active) setRules(next)
      return prepareSearchIndex(next)
    })
    return () => {
      active = false
    }
  }, [rules, source])
  return {
    rules,
    failed,
    retry: () => {
      setFailed(false)
      setAttempt((count) => count + 1)
    },
  }
}
