import { useMMKVString } from "react-native-mmkv"

import type { PlaySystemId } from "@/features/game/playSystems"
import { storage } from "@/utils/storage"

export interface ToBuyEntry {
  id: string
  name: string
  /** why: the printing the player looked at when adding, so the price and art stay meaningful. */
  printingId?: string
  cardId?: string
  setCode?: string
  collectorNumber?: string
  quantity: number
  /** why: the retail price at add time; the list total stays honest even while prices sync. */
  priceCents?: number
  addedAt: number
  done: boolean
}

const KEY_PREFIX = "scryve.cards.toBuy.v1"
const keyFor = (game: PlaySystemId) => `${KEY_PREFIX}.${game}`

function parse(raw: string | undefined): ToBuyEntry[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as ToBuyEntry[]) : []
  } catch {
    return []
  }
}

export function listToBuy(game: PlaySystemId): ToBuyEntry[] {
  return parse(storage.getString(keyFor(game)))
}

// why: adding the same printing twice just wants another copy, not a second row.
function findToBuyEntry(
  list: readonly ToBuyEntry[],
  card: Pick<ToBuyEntry, "name" | "printingId">,
): ToBuyEntry | undefined {
  return card.printingId
    ? list.find((entry) => entry.printingId === card.printingId)
    : list.find((entry) => entry.name === card.name && !card.printingId)
}

export function toBuyQuantity(
  list: readonly ToBuyEntry[],
  card: Pick<ToBuyEntry, "name" | "printingId">,
): number {
  return findToBuyEntry(list, card)?.quantity ?? 0
}

export function addToToBuy(
  game: PlaySystemId,
  card: Omit<ToBuyEntry, "id" | "addedAt" | "done">,
): void {
  const list = listToBuy(game)
  const existing = findToBuyEntry(list, card)
  const next = existing
    ? list.map((entry) =>
        entry === existing
          ? { ...entry, quantity: entry.quantity + card.quantity, done: false }
          : entry,
      )
    : [
        ...list,
        {
          ...card,
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          addedAt: Date.now(),
          done: false,
        },
      ]
  storage.set(keyFor(game), JSON.stringify(next))
}

export function setToBuyDone(game: PlaySystemId, id: string, done: boolean): void {
  storage.set(
    keyFor(game),
    JSON.stringify(listToBuy(game).map((entry) => (entry.id === id ? { ...entry, done } : entry))),
  )
}

export function removeFromToBuy(game: PlaySystemId, id: string): void {
  storage.set(keyFor(game), JSON.stringify(listToBuy(game).filter((entry) => entry.id !== id)))
}

/** why: row mutations write the whole list, so a counter keyed to the JSON keeps list screens in sync. */
export function useToBuyRevision(game: PlaySystemId): number {
  const [raw] = useMMKVString(keyFor(game), storage)
  let length = 0
  let doneCount = 0
  try {
    const parsed = JSON.parse(raw ?? "[]") as ToBuyEntry[]
    length = parsed.length
    doneCount = parsed.filter((entry) => entry.done).length
  } catch {}
  return length * 8192 + doneCount
}
