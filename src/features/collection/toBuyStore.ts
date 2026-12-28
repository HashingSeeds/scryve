import { useMemo, useSyncExternalStore } from "react"

import { onStorageClear, storage } from "@/utils/storage"

import type { CardPrice, OtherStore } from "./cardPricing"
import { COLLECTION_GAMES } from "./collectionGames"
import {
  currentCollectionScope,
  LOCAL_COLLECTION_SCOPE,
  subscribeCollection,
} from "./collectionStore"
import type { CollectionGame } from "./systemCapabilities"
import type { CardCondition } from "../../../convex/lib/cardPricing"
import { nameSearchKey } from "../../../convex/lib/games/cards"

export interface ToBuyEntry {
  id: string
  name: string
  /** why: the printing the player looked at when adding, so the price and art stay meaningful. */
  printingId?: string
  cardId?: string
  setCode?: string
  collectorNumber?: string
  condition?: CardCondition
  quantity: number
  /** why: the retail price at add time; the list total stays honest even while prices sync. */
  priceCents?: number
  /** why: set when that price is not TCGplayer's, so the row names the store and the total follows the player's choice. */
  priceStore?: OtherStore
  addedAt: number
  done: boolean
}

const KEY_PREFIX = "scryve.cards.toBuy.v1"
const APPLIED_KEY_PREFIX = "scryve.cards.toBuyApplied.v1"
const MAX_APPLIED_DEDUCTION_BATCH_IDS = 64
const keyFor = (game: CollectionGame, scope = currentCollectionScope()) =>
  scope === LOCAL_COLLECTION_SCOPE ? `${KEY_PREFIX}.${game}` : `${KEY_PREFIX}.${scope}.${game}`
const appliedKeyFor = (game: CollectionGame, scope = currentCollectionScope()) =>
  scope === LOCAL_COLLECTION_SCOPE
    ? `${APPLIED_KEY_PREFIX}.${game}`
    : `${APPLIED_KEY_PREFIX}.${scope}.${game}`

const listeners = new Set<() => void>()
let globalRevision = 0
let anyRevision = 0
const gameRevisions = new Map<string, number>()
let lastScope = currentCollectionScope()

function notify(game?: string) {
  anyRevision += 1
  if (game) gameRevisions.set(game, (gameRevisions.get(game) ?? 0) + 1)
  else globalRevision += 1
  for (const listener of listeners) listener()
}

subscribeCollection(() => {
  const scope = currentCollectionScope()
  if (scope === lastScope) return
  lastScope = scope
  notify()
})
onStorageClear(() => notify())
storage.addOnValueChangedListener((key) => {
  if (!key.startsWith(`${KEY_PREFIX}.`)) return
  notify(key.slice(key.lastIndexOf(".") + 1))
})
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (event) => {
    if (!event.key || event.key.includes(`${KEY_PREFIX}.`)) notify()
  })
}

function subscribeToBuy(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function parseJson(raw: string | undefined): unknown {
  if (!raw) return undefined
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return undefined
  }
}

function parse(raw: string | undefined): ToBuyEntry[] {
  const parsed = parseJson(raw)
  if (Array.isArray(parsed)) return parsed as ToBuyEntry[]
  if (
    parsed &&
    typeof parsed === "object" &&
    Array.isArray((parsed as { entries?: unknown }).entries)
  ) {
    return (parsed as { entries: ToBuyEntry[] }).entries
  }
  return []
}

function readAppliedBatchIds(game: CollectionGame): string[] {
  const ids: string[] = []
  const parsedApplied = parseJson(storage.getString(appliedKeyFor(game)))
  if (Array.isArray(parsedApplied)) {
    for (const id of parsedApplied) {
      if (typeof id === "string" && id.length > 0 && !ids.includes(id)) ids.push(id)
    }
  }
  const mainRaw = storage.getString(keyFor(game))
  if (mainRaw && mainRaw.startsWith("{")) {
    const parsedMain = parseJson(mainRaw) as { appliedBatchIds?: unknown } | undefined
    if (Array.isArray(parsedMain?.appliedBatchIds)) {
      for (const id of parsedMain.appliedBatchIds) {
        if (typeof id === "string" && id.length > 0 && !ids.includes(id)) ids.push(id)
      }
    }
  }
  return ids
}

function writeAppliedBatchIds(game: CollectionGame, ids: readonly string[]): void {
  const bounded = ids.slice(-MAX_APPLIED_DEDUCTION_BATCH_IDS)
  storage.set(appliedKeyFor(game), JSON.stringify(bounded))
}

export function listToBuy(game: CollectionGame, scope?: string): ToBuyEntry[] {
  return parse(storage.getString(keyFor(game, scope)))
}

// why: adding the same printing twice just wants another copy, not a second row; prefer an open row over a bought one with the same printing.
function findToBuyEntry(
  list: readonly ToBuyEntry[],
  card: Pick<ToBuyEntry, "name" | "printingId">,
): ToBuyEntry | undefined {
  return (
    findOpenToBuyEntry(list, card) ??
    (card.printingId
      ? list.find((entry) => entry.printingId === card.printingId)
      : list.find((entry) => entry.name === card.name && !entry.printingId))
  )
}

export function toBuyPrice(entry: ToBuyEntry): CardPrice | undefined {
  return entry.priceCents ? { cents: entry.priceCents, store: entry.priceStore } : undefined
}

export function toBuyQuantity(
  list: readonly ToBuyEntry[],
  card: Pick<ToBuyEntry, "name" | "printingId">,
): number {
  const entry = findToBuyEntry(list, card)
  return entry && !entry.done ? entry.quantity : 0
}

function outstandingCopies(
  list: readonly ToBuyEntry[],
  card: Pick<ToBuyEntry, "name" | "cardId">,
): number {
  let total = 0
  for (const entry of list) {
    if (entry.done) continue
    const sameCard =
      card.cardId && entry.cardId ? entry.cardId === card.cardId : entry.name === card.name
    if (sameCard) total += entry.quantity
  }
  return total
}

function findOpenToBuyEntry(
  list: readonly ToBuyEntry[],
  card: Pick<ToBuyEntry, "name" | "printingId">,
): ToBuyEntry | undefined {
  return card.printingId
    ? list.find((entry) => !entry.done && entry.printingId === card.printingId)
    : list.find((entry) => !entry.done && entry.name === card.name && !entry.printingId)
}

export function addMissingToToBuy(
  game: CollectionGame,
  cards: readonly Omit<ToBuyEntry, "id" | "addedAt" | "done">[],
): number {
  const list = listToBuy(game).slice()
  let added = 0
  for (const card of cards) {
    if (card.quantity <= 0) continue
    const need = Math.max(0, card.quantity - outstandingCopies(list, card))
    if (need <= 0) continue
    added += need
    const open = findOpenToBuyEntry(list, card)
    if (open) {
      list[list.indexOf(open)] = { ...open, quantity: open.quantity + need }
      continue
    }
    const priceCents =
      card.priceCents !== undefined && card.priceCents > 0 ? card.priceCents : undefined
    const entry: ToBuyEntry = {
      ...card,
      quantity: need,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      addedAt: Date.now(),
      done: false,
    }
    if (priceCents === undefined) {
      delete entry.priceCents
      delete entry.priceStore
    } else entry.priceCents = priceCents
    if (card.condition === undefined) delete entry.condition
    list.push(entry)
  }
  if (added > 0) storage.set(keyFor(game), JSON.stringify(list))
  return added
}

export function addToToBuy(
  game: CollectionGame,
  card: Omit<ToBuyEntry, "id" | "addedAt" | "done">,
): void {
  const list = listToBuy(game)
  const existing = findToBuyEntry(list, card)
  const next = existing
    ? list.map((entry) => {
        if (entry !== existing) return entry
        if (!existing.done)
          return { ...entry, quantity: entry.quantity + card.quantity, done: false }
        const reopened: ToBuyEntry = { ...entry, ...card, done: false }
        if (card.condition === undefined) delete reopened.condition
        return reopened
      })
    : [
        ...list,
        (() => {
          const entry: ToBuyEntry = {
            ...card,
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            addedAt: Date.now(),
            done: false,
          }
          if (card.condition === undefined) delete entry.condition
          return entry
        })(),
      ]
  storage.set(keyFor(game), JSON.stringify(next))
}

export function setToBuyCondition(
  game: CollectionGame,
  id: string,
  condition: CardCondition | undefined,
  price?: CardPrice,
): void {
  storage.set(
    keyFor(game),
    JSON.stringify(
      listToBuy(game).map((entry) => {
        if (entry.id !== id) return entry
        const next: ToBuyEntry = { ...entry }
        if (condition === undefined) delete next.condition
        else next.condition = condition
        if (price) {
          next.priceCents = price.cents
          next.priceStore = price.store
        }
        return next
      }),
    ),
  )
}

export function setToBuyDone(game: CollectionGame, id: string, done: boolean): void {
  storage.set(
    keyFor(game),
    JSON.stringify(listToBuy(game).map((entry) => (entry.id === id ? { ...entry, done } : entry))),
  )
}

// why: moving bought copies into the collection drops every moved row in one write, so mid-batch notifies can't show a half-moved list.
export function removeToBuyEntries(game: CollectionGame, ids: ReadonlySet<string>): void {
  const list = listToBuy(game)
  const next = list.filter((entry) => !ids.has(entry.id))
  if (next.length === list.length) return
  storage.set(keyFor(game), JSON.stringify(next))
}

// why: stepping down to zero is removing, so the list needs no separate remove control.
export function changeToBuyQuantity(game: CollectionGame, id: string, delta: number): void {
  storage.set(
    keyFor(game),
    JSON.stringify(
      listToBuy(game).flatMap((entry) => {
        if (entry.id !== id) return [entry]
        const quantity = entry.quantity + delta
        return quantity > 0 ? [{ ...entry, quantity }] : []
      }),
    ),
  )
}

export interface ToBuyDeduction {
  id?: string
  name: string
  cardId?: string
  printingId?: string
  setCode?: string
  collectorNumber?: string
  quantity: number
}

function toBuyRequiresSpecificPrinting(entry: ToBuyEntry): boolean {
  return Boolean(entry.printingId || entry.setCode || entry.collectorNumber)
}

/** why: importing pulled cards deducts only imported copies, consumes exact source rows even if marked bought, and records batchId under a separate key before updating the bare entries array so rollbacks stay compatible and crash-retries never double-deduct. */
export function deductToBuyQuantities(
  game: CollectionGame,
  deductions: readonly ToBuyDeduction[],
  batchId?: string,
): void {
  const normalizedBatchId = batchId?.trim() || undefined
  if (deductions.length === 0 && !normalizedBatchId) return
  const appliedBatchIds = normalizedBatchId ? readAppliedBatchIds(game) : []
  if (normalizedBatchId && appliedBatchIds.includes(normalizedBatchId)) return
  const list = listToBuy(game).map((entry) => ({ ...entry }))

  let changed = false
  for (const deduction of deductions) {
    let remaining = Math.floor(deduction.quantity)
    if (remaining <= 0) continue

    const deductionNameKey = nameSearchKey(deduction.name)
    const deductionSet = deduction.setCode?.trim().toLowerCase()
    const deductionCollector = deduction.collectorNumber?.trim().toLowerCase()
    const passes: Array<{ allowDone: boolean; matches: (entry: ToBuyEntry) => boolean }> = [
      {
        allowDone: true,
        matches: (entry) => Boolean(deduction.id) && entry.id === deduction.id,
      },
      {
        allowDone: false,
        matches: (entry) =>
          Boolean(deduction.printingId) && entry.printingId === deduction.printingId,
      },
      {
        allowDone: false,
        matches: (entry) =>
          Boolean(deductionSet && deductionCollector) &&
          !entry.printingId &&
          entry.setCode?.trim().toLowerCase() === deductionSet &&
          entry.collectorNumber?.trim().toLowerCase() === deductionCollector,
      },
      {
        allowDone: false,
        matches: (entry) =>
          !toBuyRequiresSpecificPrinting(entry) &&
          Boolean(deduction.cardId) &&
          entry.cardId === deduction.cardId,
      },
      {
        allowDone: false,
        matches: (entry) =>
          !toBuyRequiresSpecificPrinting(entry) &&
          Boolean(deductionNameKey) &&
          nameSearchKey(entry.name) === deductionNameKey,
      },
    ]

    for (const pass of passes) {
      if (remaining <= 0) break
      for (const entry of list) {
        if (remaining <= 0) break
        if ((!pass.allowDone && entry.done) || entry.quantity <= 0 || !pass.matches(entry)) continue
        const take = Math.min(entry.quantity, remaining)
        entry.quantity -= take
        remaining -= take
        changed = true
      }
    }
  }

  if (normalizedBatchId) {
    writeAppliedBatchIds(game, [...appliedBatchIds, normalizedBatchId])
  }
  if (!changed) return
  const next = list.filter((entry) => entry.quantity > 0)
  storage.set(keyFor(game), JSON.stringify(next))
}

export function useToBuyRevision(game: CollectionGame | "all"): number {
  return useSyncExternalStore(
    subscribeToBuy,
    () => (game === "all" ? anyRevision : globalRevision + (gameRevisions.get(game) ?? 0)),
    () => (game === "all" ? anyRevision : globalRevision + (gameRevisions.get(game) ?? 0)),
  )
}

export interface ToBuyClaim {
  scope: string
  entries: { game: CollectionGame; entry: ToBuyEntry }[]
}

const KEPT_KEY_PREFIX = "scryve.cards.toBuyKept.v1"
// why: kept in memory, so Decide later asks again only on the next launch, like the prompt for cards.
const deferredClaims = new Set<string>()

/** why: an account that started its own list is asked again only about cards saved signed out since. */
export function unclaimedToBuy(scope = currentCollectionScope()): ToBuyClaim | undefined {
  if (scope === LOCAL_COLLECTION_SCOPE || deferredClaims.has(scope)) return undefined
  const keptAt = storage.getNumber(`${KEPT_KEY_PREFIX}.${scope}`) ?? 0
  const entries = COLLECTION_GAMES.flatMap((game) =>
    listToBuy(game, LOCAL_COLLECTION_SCOPE)
      .filter((entry) => entry.addedAt > keptAt)
      .map((entry) => ({ game, entry })),
  )
  return entries.length > 0 ? { scope, entries } : undefined
}

export function decideToBuyClaim(
  { scope, entries }: ToBuyClaim,
  decision: "add" | "keep" | "later",
): void {
  if (decision === "later") deferredClaims.add(scope)
  else if (decision === "keep")
    storage.set(
      `${KEPT_KEY_PREFIX}.${scope}`,
      Math.max(...entries.map(({ entry }) => entry.addedAt)),
    )
  else
    for (const game of new Set(entries.map((offered) => offered.game))) {
      const moved = entries.filter((offered) => offered.game === game).map(({ entry }) => entry)
      const list = listToBuy(game, scope)
      for (const entry of moved) {
        const open = entry.done
          ? undefined
          : findOpenToBuyEntry(
              list.filter(({ condition }) => condition === entry.condition),
              entry,
            )
        if (open) list[list.indexOf(open)] = { ...open, quantity: open.quantity + entry.quantity }
        else list.push(entry)
      }
      const ids = new Set(moved.map(({ id }) => id))
      storage.set(keyFor(game, scope), JSON.stringify(list))
      storage.set(
        keyFor(game, LOCAL_COLLECTION_SCOPE),
        JSON.stringify(
          listToBuy(game, LOCAL_COLLECTION_SCOPE).filter((entry) => !ids.has(entry.id)),
        ),
      )
    }
  notify()
}

export function useToBuyClaim(): ToBuyClaim | undefined {
  const revision = useToBuyRevision("all")
  return useMemo(() => {
    void revision
    return unclaimedToBuy()
  }, [revision])
}
