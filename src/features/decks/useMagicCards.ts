import { useEffect, useSyncExternalStore } from "react"

import { registerMemoryPressureCleaner } from "@/utils/memoryPressure"
import { loadString, saveString } from "@/utils/storage"

import { parseMagicCards, type MagicCards } from "./localMagicSearch"
import { saveMagicCards, savedMagicCards } from "./magicCardsFile"
import { MAGIC_DATASET_URL } from "../../../convex/lib/magicDataset"
import { systemDefinition } from "../../../convex/lib/systems"

const META_KEY = "scryve.cards.mtg-dataset.v1"
const MAX_AGE_MS = 7 * 86_400_000

function savedMeta() {
  try {
    const value: unknown = JSON.parse(loadString(META_KEY) ?? "null")
    return value &&
      typeof value === "object" &&
      "checkedAt" in value &&
      typeof value.checkedAt === "number"
      ? {
          checkedAt: value.checkedAt,
          etag: "etag" in value && typeof value.etag === "string" ? value.etag : undefined,
        }
      : undefined
  } catch {
    return undefined
  }
}

/** why: `onOutdated` gets a saved file that only lacks effects, so cards show at once instead of waiting for the newer file. */
export async function fetchMagicCards(
  fetcher: typeof fetch = fetch,
  onOutdated?: (cards: MagicCards) => void,
): Promise<MagicCards> {
  const meta = savedMeta()
  const readSaved = meta && savedMagicCards()
  let saved: MagicCards | undefined
  if (readSaved && Date.now() - meta.checkedAt < MAX_AGE_MS) {
    saved = parseMagicCards(await readSaved())
    // why: a file saved before legality, card text or effects were added keeps those searches off the device, so look for a newer one now.
    if (saved.knowsLegality && saved.textCards.length > 0) {
      if (saved.effectIndex.size > 0) return saved
      onOutdated?.(saved)
    }
  }
  const response = await fetcher(
    MAGIC_DATASET_URL,
    readSaved && meta.etag ? { headers: { "If-None-Match": meta.etag } } : undefined,
  ).catch(() => undefined)
  if (readSaved && (response?.status === 304 || !response?.ok)) {
    if (response?.status === 304)
      saveString(META_KEY, JSON.stringify({ ...meta, checkedAt: Date.now() }))
    return saved ?? parseMagicCards(await readSaved())
  }
  if (!response?.ok)
    throw new Error(`Magic card file unavailable (${response?.status ?? "offline"})`)
  const text = await response.text()
  const cards = parseMagicCards(text)
  await saveMagicCards(text)
  saveString(
    META_KEY,
    JSON.stringify({ checkedAt: Date.now(), etag: response.headers.get("etag") ?? undefined }),
  )
  return cards
}

let loading: Promise<MagicCards> | undefined
let loaded: MagicCards | undefined
let failed = false
// why: a clear during a load drops that load, so the bump lets enabled hooks start a replacement.
let cleared = 0
const listeners = new Set<() => void>()

function notifyListeners() {
  for (const listener of listeners) listener()
}

export function clearMagicCardsCache() {
  cleared++
  loading = undefined
  loaded = undefined
  notifyListeners()
}

registerMemoryPressureCleaner(clearMagicCardsCache)

export function loadedMagicCards(): MagicCards | undefined {
  return loaded
}

export function subscribeMagicCards(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** why: the parsed file is tens of MB, so a session keeps one copy and every search screen shares it. */
function loadMagicCards() {
  if (loading) return loading
  const show = (cards: MagicCards) => {
    if (loading !== pending) return
    loaded = cards
    notifyListeners()
  }
  const pending = fetchMagicCards(fetch, show)
  loading = pending
  failed = false
  void pending.then(show, () => {
    if (loading !== pending) return
    loading = undefined
    failed = loaded === undefined
    notifyListeners()
  })
  return pending
}

export function useMagicCards(game: string) {
  const scryfallCatalog =
    systemDefinition(game)?.integration.capabilities.cardCatalog.provider === "scryfall"
  const cards = useSyncExternalStore(subscribeMagicCards, () =>
    scryfallCatalog ? loaded : undefined,
  )
  const clears = useSyncExternalStore(subscribeMagicCards, () => cleared)

  useEffect(() => {
    if (!scryfallCatalog || cards) return
    void loadMagicCards().catch(() => {})
  }, [cards, scryfallCatalog, clears])

  return cards
}

/** why: a screen can offer what needs the card file while it loads, and stop once it can't load. */
export function useMagicCardsFailed() {
  return useSyncExternalStore(subscribeMagicCards, () => failed)
}
