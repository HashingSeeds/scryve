import { onStorageClear, storage } from "@/utils/storage"

import {
  LEGACY_COLLECTION_SCOPE,
  LOCAL_COLLECTION_SCOPE,
  type BinderKind,
  type CardDetailUpsert,
  type LocalCardDb,
  type MovedCards,
  type StoredBinder,
  type StoredCardDetailRow,
  type StoredCollectionEntry,
  type StoredGuestDeckRow,
} from "./localDbTypes"

// why: web avoids expo-sqlite's WASM/OPFS COOP+COEP headers (which break Clerk, Stripe, and card images) and keeps synchronous cross-tab durability over browser storage.
const GUEST_DECK_PREFIX = "scryve.cardDb.guestDeck.v1."
const GUEST_META_PREFIX = "scryve.cardDb.guestMeta.v1."
const LEGACY_BINDER_PREFIX = "scryve.cardDb.binder.v1."
const LEGACY_COLLECTION_PREFIX = "scryve.cardDb.collection.v1."
const BINDER_PREFIX = "scryve.cardDb.binder.v2."
const COLLECTION_PREFIX = "scryve.cardDb.collection.v2."
const TRANSFER_RECEIPT_PREFIX = "scryve.cardDb.transferReceipt.v1."
const MAX_TRANSFER_RECEIPTS = 128
const SYNC_KV_PREFIX = "scryve.collectionSync.v1."
const DETAILS_MAP_KEY = "scryve.cardDb.cardDetails.v1"

type StoredTransferReceipt = { resultJson: string; createdAt: number }

function parseTransferReceipt(raw: string | undefined): StoredTransferReceipt | undefined {
  if (raw === undefined) return undefined
  try {
    const parsed = JSON.parse(raw) as unknown
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      typeof (parsed as Record<string, unknown>).resultJson === "string" &&
      typeof (parsed as Record<string, unknown>).createdAt === "number"
    ) {
      return parsed as StoredTransferReceipt
    }
  } catch {}
  return { resultJson: raw, createdAt: 0 }
}

const scopePrefix = (prefix: string, ownerScope: string) =>
  `${prefix}${encodeURIComponent(ownerScope)}/`
const binderKey = (ownerScope: string, id: string) =>
  `${scopePrefix(BINDER_PREFIX, ownerScope)}${id}`
const collectionKey = (ownerScope: string, id: string) =>
  `${scopePrefix(COLLECTION_PREFIX, ownerScope)}${id}`

function parseStoredJson<T>(raw: string | undefined): T | undefined {
  if (!raw) return undefined
  try {
    return JSON.parse(raw) as T
  } catch {
    return undefined
  }
}

function normalizeBinder(binder: StoredBinder): StoredBinder {
  // why: scan sessions became places; the native database renames them in its schema upgrade.
  return (binder.kind as string) === "scan_session" ? { ...binder, kind: "binder" } : binder
}

let detailsRevision = 0
let txDepth = 0
let txUndo: { key: string; previous: string | undefined }[] | undefined

function recordUndo(key: string) {
  if (txUndo) {
    txUndo.push({ key, previous: storage.getString(key) })
  }
}

function writeKey(key: string, value: string) {
  recordUndo(key)
  storage.set(key, value)
}

function deleteKey(key: string) {
  recordUndo(key)
  storage.remove(key)
}

function moveRecord(
  sourceKey: string,
  sourceValue: string | undefined,
  targetKey: string,
  value: string,
) {
  if (sourceValue === undefined || storage.getString(sourceKey) !== sourceValue) return false
  writeKey(targetKey, value)
  deleteKey(sourceKey)
  return true
}

function createdAtOf(payload: string): number {
  try {
    const parsed: unknown = JSON.parse(payload)
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as { createdAt?: unknown }).createdAt === "number"
    ) {
      return (parsed as { createdAt: number }).createdAt
    }
  } catch {}
  return Number.MAX_SAFE_INTEGER
}

function readDetailsRecord(): Record<string, { payload: string; accessedAt: number }> {
  const raw = storage.getString(DETAILS_MAP_KEY)
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== "object" || parsed === null) return {}
    const out: Record<string, { payload: string; accessedAt: number }> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (
        typeof value === "object" &&
        value !== null &&
        typeof (value as { payload?: unknown }).payload === "string" &&
        typeof (value as { accessedAt?: unknown }).accessedAt === "number"
      ) {
        out[key] = value as { payload: string; accessedAt: number }
      }
    }
    return out
  } catch {
    return {}
  }
}

const isSameRecord = (left: unknown, right: unknown) =>
  JSON.stringify(left) === JSON.stringify(right)

export const localCardDb: LocalCardDb = {
  sharesLegacyStorage: true,

  getKv(key) {
    return storage.getString(key)
  },

  setKv(key, value) {
    writeKey(key, value)
  },

  deleteKv(key) {
    deleteKey(key)
  },

  getAllKvKeys() {
    return storage.getAllKeys()
  },

  listKvKeysByPrefix(prefix, limit) {
    if (limit !== undefined && limit <= 0) return []
    const keys = storage
      .getAllKeys()
      .filter((key) => key.startsWith(prefix))
      .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
    return limit === undefined ? keys : keys.slice(0, Math.floor(limit))
  },

  listGuestDecks(): StoredGuestDeckRow[] {
    const rows: { localId: string; payload: string; createdAt: number }[] = []
    for (const key of storage.getAllKeys()) {
      if (!key.startsWith(GUEST_DECK_PREFIX)) continue
      const localId = key.slice(GUEST_DECK_PREFIX.length)
      const payload = storage.getString(key)
      if (payload !== undefined) rows.push({ localId, payload, createdAt: createdAtOf(payload) })
    }
    rows.sort(
      (left, right) =>
        left.createdAt - right.createdAt || left.localId.localeCompare(right.localId),
    )
    return rows.map(({ localId, payload }) => ({ localId, payload }))
  },

  upsertGuestDeck(localId, _deckKey, _updatedAt, payload) {
    writeKey(`${GUEST_DECK_PREFIX}${localId}`, payload)
  },

  deleteGuestDeck(localId) {
    deleteKey(`${GUEST_DECK_PREFIX}${localId}`)
  },

  clearGuestDecks() {
    for (const key of storage.getAllKeys()) {
      if (key.startsWith(GUEST_DECK_PREFIX) || key.startsWith(GUEST_META_PREFIX)) {
        deleteKey(key)
      }
    }
  },

  getGuestMeta(key) {
    return storage.getString(`${GUEST_META_PREFIX}${key}`)
  },

  setGuestMeta(key, value) {
    writeKey(`${GUEST_META_PREFIX}${key}`, value)
  },

  deleteGuestMeta(key) {
    deleteKey(`${GUEST_META_PREFIX}${key}`)
  },

  listCardDetails(): StoredCardDetailRow[] {
    return Object.entries(readDetailsRecord())
      .sort(([, left], [, right]) => left.accessedAt - right.accessedAt)
      .map(([key, entry]) => ({ key, payload: entry.payload }))
  },

  getCardDetail(key) {
    return readDetailsRecord()[key]?.payload
  },

  upsertCardDetails(entries: readonly CardDetailUpsert[], maxEntries: number) {
    if (entries.length === 0) return
    const record = readDetailsRecord()
    for (const entry of entries) {
      record[entry.key] = { payload: entry.payload, accessedAt: entry.accessedAt }
    }
    const sorted = Object.entries(record).sort(
      ([, left], [, right]) => right.accessedAt - left.accessedAt,
    )
    const trimmed = Object.fromEntries(sorted.slice(0, maxEntries))
    writeKey(DETAILS_MAP_KEY, JSON.stringify(trimmed))
    detailsRevision += 1
  },

  clearCardDetails() {
    deleteKey(DETAILS_MAP_KEY)
    detailsRevision += 1
  },

  cardDetailsRevision() {
    return detailsRevision
  },

  listBinders(kind?: BinderKind, ownerScope = LOCAL_COLLECTION_SCOPE): StoredBinder[] {
    const binders: StoredBinder[] = []
    const prefix = scopePrefix(BINDER_PREFIX, ownerScope)
    for (const key of storage.getAllKeys()) {
      if (!key.startsWith(prefix)) continue
      const raw = storage.getString(key)
      if (!raw) continue
      try {
        const parsed = JSON.parse(raw) as StoredBinder
        const binder = normalizeBinder(parsed)
        if (binder !== parsed) writeKey(key, JSON.stringify(binder))
        if (binder.archivedAt !== undefined) continue
        if (kind && binder.kind !== kind) continue
        binders.push(binder)
      } catch {}
    }
    return binders.sort((left, right) => right.updatedAt - left.updatedAt)
  },

  getBinder(id, ownerScope = LOCAL_COLLECTION_SCOPE) {
    const key = binderKey(ownerScope, id)
    const raw = storage.getString(key)
    if (!raw) return undefined
    try {
      const parsed = JSON.parse(raw) as StoredBinder
      const binder = normalizeBinder(parsed)
      if (binder !== parsed) writeKey(key, JSON.stringify(binder))
      return binder.archivedAt === undefined ? binder : undefined
    } catch {
      return undefined
    }
  },

  upsertBinder(binder, ownerScope = LOCAL_COLLECTION_SCOPE) {
    writeKey(binderKey(ownerScope, binder.id), JSON.stringify(binder))
  },

  deleteBinder(id, ownerScope = LOCAL_COLLECTION_SCOPE) {
    deleteKey(binderKey(ownerScope, id))
  },

  listCollectionEntries(filter = {}): StoredCollectionEntry[] {
    const entries: StoredCollectionEntry[] = []
    const prefix = scopePrefix(COLLECTION_PREFIX, filter.ownerScope ?? LOCAL_COLLECTION_SCOPE)
    for (const key of storage.getAllKeys()) {
      if (!key.startsWith(prefix)) continue
      const raw = storage.getString(key)
      if (!raw) continue
      try {
        const entry = JSON.parse(raw) as StoredCollectionEntry
        if (!filter.includeDeleted && entry.deletedAt !== undefined) continue
        if (filter.game && entry.game !== filter.game) continue
        if (filter.binderId === null && entry.binderId !== undefined) continue
        if (
          filter.binderId !== undefined &&
          filter.binderId !== null &&
          entry.binderId !== filter.binderId
        )
          continue
        if (filter.cardId && entry.cardId !== filter.cardId) continue
        entries.push(entry)
      } catch {}
    }
    return entries.sort((left, right) => right.updatedAt - left.updatedAt)
  },

  listStoredEntriesById(ownerScope, afterId, limit) {
    return this.listCollectionEntries({ includeDeleted: true, ownerScope })
      .filter(({ id }) => id > afterId)
      .sort((left, right) => (left.id < right.id ? -1 : 1))
      .slice(0, limit)
  },

  // why: another tab can add or change signed-out cards while the prompt is open, so a decision covers only what this offer saw.
  unclaimedCards({ declined, migrated }) {
    const keysAt = (key: string) => parseStoredJson<string[]>(this.getKv(key)) ?? []
    const decided = new Set([...keysAt(declined), ...(migrated ? keysAt(migrated) : [])])
    const binders = this.listBinders().filter(({ id }) => !decided.has(`binder:${id}`))
    const entries = this.listCollectionEntries().filter(
      ({ id }) => !decided.has(`collectionEntry:${id}`),
    )
    let taken = 0
    const placed = new Set<string>()
    return {
      cards: entries.reduce((sum, entry) => sum + entry.quantity, 0),
      moveBatch: (toScope, limit, afterMove) => {
        const batch = entries.slice(taken, taken + limit)
        const more = taken + limit < entries.length
        const batchPlaces = new Set(batch.map(({ binderId }) => binderId))
        // why: a place goes with the first card in it, so a move cut short leaves the account no place it has no cards for.
        const due = binders.filter(({ id }) => !more || batchPlaces.has(id))
        this.transaction(() => {
          const moved: MovedCards = { binders: [], entries: [] }
          const places = new Set(this.listBinders(undefined, toScope).map(({ id }) => id))
          for (const binder of due) {
            if (placed.has(binder.id) || !isSameRecord(this.getBinder(binder.id), binder)) continue
            const dest = this.getBinder(binder.id, toScope)
            if (!dest || dest.updatedAt < binder.updatedAt) {
              this.upsertBinder(binder, toScope)
              places.add(binder.id)
              moved.binders.push(binder)
            }
          }
          for (const offered of batch) {
            const isLive = () => isSameRecord(this.getCollectionEntry(offered.id), offered)
            if (!isLive()) continue
            const dest = this.getCollectionEntry(offered.id, {
              ownerScope: toScope,
              includeDeleted: true,
            })
            if (!dest || dest.updatedAt < offered.updatedAt) {
              // why: a card whose binder is not in the account would point at nothing, so it lands in Unsorted.
              const entry =
                offered.binderId && !places.has(offered.binderId)
                  ? { ...offered, binderId: undefined }
                  : offered
              this.upsertCollectionEntry(entry, toScope)
              moved.entries.push(entry)
            }
            // why: Web Storage has no compare-and-delete, so re-reading right before the delete is as close as this gets to keeping another tab's edit.
            if (isLive()) this.dropCollectionEntry(offered.id)
          }
          // why: a place stays signed out until its last card has moved, or a move cut short leaves the rest pointing at a missing one.
          const ahead = new Set(entries.slice(taken + limit).map(({ binderId }) => binderId))
          const emptied = due.filter(({ id }) => !ahead.has(id))
          if (emptied.length > 0) {
            const used = new Set(this.listCollectionEntries().map(({ binderId }) => binderId))
            for (const binder of emptied)
              if (!used.has(binder.id) && isSameRecord(this.getBinder(binder.id), binder))
                this.deleteBinder(binder.id)
          }
          afterMove(moved)
        })
        for (const { id } of due) placed.add(id)
        taken += limit
        return more
      },
      decline: () => {
        const unchanged = [
          ...binders
            .filter((binder) => isSameRecord(this.getBinder(binder.id), binder))
            .map(({ id }) => `binder:${id}`),
          ...entries
            .filter((entry) => isSameRecord(this.getCollectionEntry(entry.id), entry))
            .map(({ id }) => `collectionEntry:${id}`),
        ]
        this.setKv(declined, JSON.stringify([...new Set([...keysAt(declined), ...unchanged])]))
      },
    }
  },

  findCollectionEntries(game, by, ids, ownerScope = LOCAL_COLLECTION_SCOPE) {
    const wanted = new Set(ids)
    return this.listCollectionEntries({ game, ownerScope }).filter((entry) => wanted.has(entry[by]))
  },

  getCollectionEntry(id, options = {}) {
    const ownerScope = options.ownerScope ?? LOCAL_COLLECTION_SCOPE
    const raw = storage.getString(collectionKey(ownerScope, id))
    if (!raw) return undefined
    try {
      const entry = JSON.parse(raw) as StoredCollectionEntry
      return options.includeDeleted || entry.deletedAt === undefined ? entry : undefined
    } catch {
      return undefined
    }
  },

  upsertCollectionEntry(entry, ownerScope = LOCAL_COLLECTION_SCOPE) {
    writeKey(collectionKey(ownerScope, entry.id), JSON.stringify(entry))
  },

  upsertCollectionEntries(entries, ownerScope = LOCAL_COLLECTION_SCOPE) {
    for (const entry of entries) this.upsertCollectionEntry(entry, ownerScope)
  },

  deleteCollectionEntry(id, deletedAt, ownerScope = LOCAL_COLLECTION_SCOPE) {
    const key = collectionKey(ownerScope, id)
    const raw = storage.getString(key)
    if (!raw) return
    try {
      const entry = JSON.parse(raw) as StoredCollectionEntry
      writeKey(key, JSON.stringify({ ...entry, deletedAt, updatedAt: deletedAt }))
    } catch {}
  },
  dropCollectionEntry(id, ownerScope = LOCAL_COLLECTION_SCOPE) {
    deleteKey(collectionKey(ownerScope, id))
  },

  ownedQuantitiesByCardId(game, cardIds, ownerScope = LOCAL_COLLECTION_SCOPE) {
    const wanted = new Set(cardIds)
    const counts = new Map<string, number>()
    for (const entry of this.listCollectionEntries({ game, ownerScope })) {
      if (!wanted.has(entry.cardId)) continue
      counts.set(entry.cardId, (counts.get(entry.cardId) ?? 0) + entry.quantity)
    }
    return counts
  },

  moveCollectionScope(fromScope, toScope, options = {}) {
    if (fromScope === toScope) return false
    let moved = false
    const fromBinderPrefix =
      fromScope === LEGACY_COLLECTION_SCOPE
        ? LEGACY_BINDER_PREFIX
        : scopePrefix(BINDER_PREFIX, fromScope)
    const fromCollectionPrefix =
      fromScope === LEGACY_COLLECTION_SCOPE
        ? LEGACY_COLLECTION_PREFIX
        : scopePrefix(COLLECTION_PREFIX, fromScope)

    for (const key of storage.getAllKeys()) {
      if (key.startsWith(fromBinderPrefix)) {
        const raw = storage.getString(key)
        const parsed = parseStoredJson<StoredBinder>(raw)
        if (!parsed) continue
        const binder = normalizeBinder(parsed)
        if (!options.includeDeleted && binder.archivedAt !== undefined) continue
        const targetKey = binderKey(toScope, binder.id)
        const existing = parseStoredJson<StoredBinder>(storage.getString(targetKey))
        if (!existing || binder.updatedAt > existing.updatedAt) {
          try {
            this.transaction(() => {
              moved = moveRecord(key, raw, targetKey, JSON.stringify(binder)) || moved
            })
          } catch {}
        } else if (storage.getString(key) === raw) {
          deleteKey(key)
          moved = true
        }
      } else if (key.startsWith(fromCollectionPrefix)) {
        const raw = storage.getString(key)
        const entry = parseStoredJson<StoredCollectionEntry>(raw)
        if (!entry) continue
        if (!options.includeDeleted && entry.deletedAt !== undefined) continue
        const targetKey = collectionKey(toScope, entry.id)
        const existing = parseStoredJson<StoredCollectionEntry>(storage.getString(targetKey))
        if (!existing || entry.updatedAt > existing.updatedAt) {
          try {
            this.transaction(() => {
              moved = moveRecord(key, raw, targetKey, JSON.stringify(entry)) || moved
            })
          } catch {}
        } else if (storage.getString(key) === raw) {
          deleteKey(key)
          moved = true
        }
      }
    }
    return moved
  },

  getTransferReceipt(opId) {
    return parseTransferReceipt(storage.getString(`${TRANSFER_RECEIPT_PREFIX}${opId}`))?.resultJson
  },

  setTransferReceipt(opId, resultJson, createdAt = Date.now()) {
    writeKey(`${TRANSFER_RECEIPT_PREFIX}${opId}`, JSON.stringify({ resultJson, createdAt }))
    const receiptKeys = storage
      .getAllKeys()
      .filter((key) => key.startsWith(TRANSFER_RECEIPT_PREFIX))
    if (receiptKeys.length <= MAX_TRANSFER_RECEIPTS) return
    const entries = receiptKeys.map((key) => ({
      key,
      createdAt: parseTransferReceipt(storage.getString(key))?.createdAt ?? 0,
    }))
    entries.sort((a, b) => b.createdAt - a.createdAt)
    for (const stale of entries.slice(MAX_TRANSFER_RECEIPTS)) {
      deleteKey(stale.key)
    }
  },

  deleteTransferReceipt(opId) {
    deleteKey(`${TRANSFER_RECEIPT_PREFIX}${opId}`)
  },

  transaction(run) {
    const isOuter = txDepth === 0
    if (isOuter) {
      txUndo = []
    }
    txDepth += 1
    try {
      run()
    } catch (error) {
      if (isOuter && txUndo) {
        for (const { key, previous } of [...txUndo].reverse()) {
          if (previous === undefined) storage.remove(key)
          else storage.set(key, previous)
        }
        if (txUndo.some(({ key }) => key === DETAILS_MAP_KEY)) detailsRevision += 1
      }
      throw error
    } finally {
      txDepth -= 1
      if (isOuter) {
        txUndo = undefined
      }
    }
  },

  clearAll() {
    this.clearGuestDecks()
    this.clearCardDetails()
    for (const key of storage.getAllKeys()) {
      if (
        key.startsWith(BINDER_PREFIX) ||
        key.startsWith(COLLECTION_PREFIX) ||
        key.startsWith(LEGACY_BINDER_PREFIX) ||
        key.startsWith(LEGACY_COLLECTION_PREFIX) ||
        key.startsWith(TRANSFER_RECEIPT_PREFIX) ||
        key.startsWith(SYNC_KV_PREFIX)
      ) {
        deleteKey(key)
      }
    }
  },
}

onStorageClear(() => {
  detailsRevision += 1
})
