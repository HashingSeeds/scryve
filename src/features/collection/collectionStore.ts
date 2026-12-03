import { useSyncExternalStore } from "react"
import { randomUUID } from "expo-crypto"

import { localCardDb } from "@/storage/localDb"
import {
  LEGACY_COLLECTION_SCOPE,
  LOCAL_COLLECTION_SCOPE,
  type BinderKind,
  type StoredBinder,
  type StoredCollectionEntry,
} from "@/storage/localDbTypes"
import { onStorageClear } from "@/utils/storage"

import { catalogVersion, valueCollectionEntries, type ValuedCollectionEntry } from "./catalogSync"
import {
  binderRecord,
  claimRestrictionOf,
  dropPendingSyncRecord,
  enqueueSyncRecords,
  entryRecord,
  localRecordMatches,
  localRecordVersions,
  pendingSyncRecord,
  restrictClaimLike,
  syncKey,
  unclaimedLocalRecords,
  type PulledRecord,
  type SyncRecord,
} from "./collectionOutbox"

export type { BinderKind, StoredBinder, StoredCollectionEntry }
export { LOCAL_COLLECTION_SCOPE }

const listeners = new Set<() => void>()
let revision = 0
let activeScope = LOCAL_COLLECTION_SCOPE

function notify() {
  revision += 1
  for (const listener of listeners) listener()
}

export function currentCollectionScope(): string {
  return activeScope
}

export function setCollectionScope(scope: string): void {
  const changed = activeScope !== scope
  activeScope = scope
  if (changed) notify()
}

/** why: legacy rows are unattributed, so every confirmed auth state gathers them into the signed-out collection; the claim prompt handles any move into an account. */
export function claimLegacyIntoLocal(): void {
  if (
    localCardDb.moveCollectionScope(LEGACY_COLLECTION_SCOPE, LOCAL_COLLECTION_SCOPE, {
      includeDeleted: true,
    })
  ) {
    notify()
  }
}

/** why: adopts only cards the player has not decided about; kept or migrated rows stay in the signed-out collection, and an offer that changed since it was shown moves only what it offered. */
export function adoptLocalCollection(
  scope: string,
  only?: ReadonlySet<string>,
  afterMove?: (written: readonly SyncRecord[]) => void,
): boolean {
  const records = unclaimedLocalRecords(scope).filter(
    (record) => !only || only.has(syncKey(record)),
  )
  const versions = localRecordVersions()
  const destBinders = new Map(
    localCardDb.listBinders(undefined, scope).map((binder) => [binder.id, binder]),
  )
  const written: SyncRecord[] = []
  localCardDb.transaction(() => {
    for (const record of records) {
      // why: another tab can rewrite the row between the offer and the adopt; only move the version this adopt read.
      if (!localRecordMatches(record, versions)) continue
      if (record.type === "binder") {
        const { type: _type, ...binder } = record
        // why: the pushed record type widens kind to string; the row came from a StoredBinder on this device.
        const stored = { ...binder, kind: binder.kind as BinderKind }
        const dest = destBinders.get(record.id)
        if (dest && dest.updatedAt >= stored.updatedAt) {
          // why: the account already holds this binder at least as new; the signed-out copy has nothing to add.
          localCardDb.deleteBinder(record.id, LOCAL_COLLECTION_SCOPE)
          continue
        }
        localCardDb.upsertBinder(stored, scope)
        destBinders.set(record.id, stored)
        deleteAdoptedLocal(record, true)
        written.push(binderRecord(stored))
      } else {
        // why: an entry whose binder is not joining the account would carry an unresolved binderId; land it in Unsorted instead.
        const { type: _type, ...stored } = record
        const entry: StoredCollectionEntry =
          stored.binderId && !destBinders.has(stored.binderId)
            ? { ...stored, binderId: undefined }
            : stored
        const dest = localCardDb.getCollectionEntry(record.id, {
          ownerScope: scope,
          includeDeleted: true,
        })
        if (dest && dest.updatedAt >= entry.updatedAt) {
          localCardDb.deleteCollectionEntry(record.id, Date.now(), LOCAL_COLLECTION_SCOPE)
          continue
        }
        localCardDb.upsertCollectionEntry(entry, scope)
        deleteAdoptedLocal(record, true)
        written.push(entryRecord(entry))
      }
    }
    afterMove?.(written)
  })
  if (written.length > 0 && scope === activeScope) notify()
  return written.length > 0
}

/** why: the version check and the move are separate steps on web, where another tab writes between them; the delete only removes the row it saw, so a foreign write survives locally and the next claim reconciles it. */
function deleteAdoptedLocal(record: SyncRecord, guarded: boolean): void {
  if (guarded && !liveLocalRowMatches(record)) return
  if (record.type === "binder") {
    localCardDb.deleteBinder(record.id, LOCAL_COLLECTION_SCOPE)
  } else {
    localCardDb.deleteCollectionEntry(record.id, Date.now(), LOCAL_COLLECTION_SCOPE)
  }
}

function liveLocalRowMatches(record: SyncRecord): boolean {
  if (record.type === "binder") {
    const binder = localCardDb
      .listBinders(undefined, LOCAL_COLLECTION_SCOPE)
      .find((candidate) => candidate.id === record.id)
    return binder !== undefined && JSON.stringify(binderRecord(binder)) === JSON.stringify(record)
  }
  const entry = localCardDb.getCollectionEntry(record.id, {
    includeDeleted: true,
    ownerScope: LOCAL_COLLECTION_SCOPE,
  })
  return entry !== undefined && JSON.stringify(entryRecord(entry)) === JSON.stringify(record)
}
// why: clearing storage empties the collection tables without a write here, so shelves and valuedCollection kept showing the old cards.
onStorageClear(notify)
// why: on web another tab writes the collection to localStorage without a write here, so a cached list would let a stepper tap overwrite that tab's newer quantity.
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", notify)
}

export function subscribeCollection(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useCollectionRevision(): number {
  return useSyncExternalStore(
    subscribeCollection,
    () => revision,
    () => revision,
  )
}

export function listBinders(kind?: BinderKind): StoredBinder[] {
  return localCardDb.listBinders(kind, activeScope)
}

// why: each write and its queued record commit together, or an interrupted write stays on the device and never syncs.
function putBinder(binder: StoredBinder) {
  const scope = activeScope
  localCardDb.transaction(() => {
    localCardDb.upsertBinder(binder, scope)
    enqueueSyncRecords(scope, [binderRecord(binder)])
  })
}

function dropBinder(id: string, now: number) {
  const scope = activeScope
  localCardDb.transaction(() => {
    const binder = localCardDb
      .listBinders(undefined, scope)
      .find((candidate) => candidate.id === id)
    localCardDb.deleteBinder(id, scope)
    if (binder)
      enqueueSyncRecords(scope, [{ ...binderRecord(binder), deletedAt: now, updatedAt: now }])
  })
}

function putEntry(entry: StoredCollectionEntry) {
  const scope = activeScope
  localCardDb.transaction(() => {
    localCardDb.upsertCollectionEntry(entry, scope)
    enqueueSyncRecords(scope, [entryRecord(entry)])
  })
}

function dropEntry(entry: StoredCollectionEntry, now: number) {
  const scope = activeScope
  localCardDb.transaction(() => {
    localCardDb.deleteCollectionEntry(entry.id, now, scope)
    enqueueSyncRecords(scope, [{ ...entryRecord(entry), deletedAt: now, updatedAt: now }])
  })
}

export function createBinder(input: {
  kind: BinderKind
  name: string
  game?: string
  defaultSetCode?: string
  now?: number
}): StoredBinder {
  const now = input.now ?? Date.now()
  const binder: StoredBinder = {
    id: randomUUID(),
    kind: input.kind,
    name: input.name.trim(),
    ...(input.game ? { game: input.game } : {}),
    ...(input.defaultSetCode ? { defaultSetCode: input.defaultSetCode.toLowerCase() } : {}),
    createdAt: now,
    updatedAt: now,
  }
  putBinder(binder)
  notify()
  return binder
}

export function renameBinder(id: string, name: string, now = Date.now()): StoredBinder | undefined {
  const existing = localCardDb
    .listBinders(undefined, activeScope)
    .find((binder) => binder.id === id)
  if (!existing) return undefined
  const updated: StoredBinder = { ...existing, name: name.trim(), updatedAt: now }
  putBinder(updated)
  notify()
  return updated
}

export function deleteBinderKeepingCards(
  id: string,
  to: string | undefined = undefined,
  now = Date.now(),
): void {
  localCardDb.transaction(() => {
    const moves = localCardDb
      .listCollectionEntries({ binderId: id, ownerScope: activeScope })
      .map(({ id }) => ({ id }))
    moveEntries(moves, to, now)
    dropBinder(id, now)
  })
  notify()
}

/** why: keyed by deckKey, since moving a deck between this device and the account changes its id and would strand its cards. */
export function deckPlace(deckKey: string): StoredBinder | undefined {
  return localCardDb.listBinders("deck", activeScope).find((binder) => binder.id === deckKey)
}

export function buildDeck(
  deck: { deckKey: string; name: string; game: string },
  moves: readonly CopyMove[],
  now = Date.now(),
): void {
  localCardDb.transaction(() => {
    putBinder({
      id: deck.deckKey,
      kind: "deck",
      name: deck.name.trim(),
      game: deck.game,
      createdAt: now,
      updatedAt: now,
    })
    moveEntries(moves, deck.deckKey, now)
  })
  notify()
}

export function addCardsToDeck(
  deck: { deckKey: string; name: string; game: string },
  inputs: readonly AddCollectionCardInput[],
  now = Date.now(),
): void {
  if (inputs.length === 0) return
  localCardDb.transaction(() => {
    if (!deckPlace(deck.deckKey)) {
      putBinder({
        id: deck.deckKey,
        kind: "deck",
        name: deck.name.trim(),
        game: deck.game,
        createdAt: now,
        updatedAt: now,
      })
    }
    for (const input of inputs) {
      putCollectionCard({ ...input, binderId: deck.deckKey, now: input.now ?? now })
    }
  })
  notify()
}

export interface AddCollectionCardInput {
  game: string
  cardId: string
  printingId: string
  name: string
  setCode: string
  collectorNumber: string
  finish?: string
  condition?: string
  language?: string
  edition?: string
  quantity?: number
  binderId?: string
  acquiredCents?: number
  notes?: string
  imageUrl?: string
  smallImageUrl?: string
  now?: number
}

export function addCollectionCard(input: AddCollectionCardInput): StoredCollectionEntry {
  const entry = putCollectionCard(input)
  notify()
  return entry
}

// why: an import of 1,000 lines notified once per line, and each notify re-rendered every collection subscriber.
export function addCollectionCards(inputs: readonly AddCollectionCardInput[]): void {
  if (inputs.length === 0) return
  localCardDb.transaction(() => {
    for (const input of inputs) putCollectionCard(input)
  })
  notify()
}

function putCollectionCard(input: AddCollectionCardInput): StoredCollectionEntry {
  const now = input.now ?? Date.now()
  const finish = input.finish ?? "nonfoil"
  const condition = input.condition ?? "NM"
  const language = input.language ?? "en"
  const qty = Math.max(1, Math.floor(input.quantity ?? 1))
  const existing = findSameCopy(
    input.game,
    input.binderId,
    input.cardId,
    { ...input, finish, condition, language },
    undefined,
  )

  const entry: StoredCollectionEntry = existing
    ? {
        ...existing,
        quantity: existing.quantity + qty,
        ...(input.imageUrl && !existing.imageUrl ? { imageUrl: input.imageUrl } : {}),
        ...(input.smallImageUrl && !existing.smallImageUrl
          ? { smallImageUrl: input.smallImageUrl }
          : {}),
        updatedAt: now,
      }
    : {
        id: randomUUID(),
        game: input.game,
        cardId: input.cardId,
        printingId: input.printingId,
        name: input.name,
        setCode: input.setCode.toLowerCase(),
        collectorNumber: input.collectorNumber.toLowerCase(),
        finish,
        condition,
        language,
        ...(input.edition ? { edition: input.edition } : {}),
        quantity: qty,
        ...(input.binderId ? { binderId: input.binderId } : {}),
        ...(input.acquiredCents !== undefined ? { acquiredCents: input.acquiredCents } : {}),
        ...(input.notes ? { notes: input.notes } : {}),
        ...(input.imageUrl ? { imageUrl: input.imageUrl } : {}),
        ...(input.smallImageUrl ? { smallImageUrl: input.smallImageUrl } : {}),
        createdAt: now,
        updatedAt: now,
      }

  putEntry(entry)
  return entry
}

export function updateCollectionEntry(
  id: string,
  patch: Partial<
    Pick<
      StoredCollectionEntry,
      | "cardId"
      | "printingId"
      | "setCode"
      | "collectorNumber"
      | "finish"
      | "condition"
      | "language"
      | "quantity"
      | "binderId"
      | "acquiredCents"
      | "notes"
      | "imageUrl"
      | "smallImageUrl"
    >
  >,
  now = Date.now(),
): StoredCollectionEntry | undefined {
  const current = localCardDb.getCollectionEntry(id, { ownerScope: activeScope })
  if (!current) return undefined
  if (patch.quantity !== undefined && patch.quantity <= 0) {
    dropEntry(current, now)
    notify()
    return undefined
  }
  const updated: StoredCollectionEntry = {
    ...current,
    ...patch,
    ...(patch.setCode !== undefined ? { setCode: patch.setCode.toLowerCase() } : {}),
    ...(patch.collectorNumber !== undefined
      ? { collectorNumber: patch.collectorNumber.toLowerCase() }
      : {}),
    updatedAt: now,
  }
  putEntry(updated)
  notify()
  return updated
}

export function removeCollectionEntry(id: string, now = Date.now()): void {
  const entry = localCardDb.getCollectionEntry(id, { ownerScope: activeScope })
  if (!entry) return
  dropEntry(entry, now)
  notify()
}

type CopyKey = Pick<
  StoredCollectionEntry,
  "printingId" | "finish" | "condition" | "language" | "edition" | "acquiredCents" | "notes"
>

/** why: merging must not cross claim decisions, so a decided stack never absorbs undecided copies and vice versa, and stacks decided by different accounts stay apart. */
function findSameCopy(
  game: string,
  binderId: string | undefined,
  cardId: string,
  copy: CopyKey,
  restricted: string | undefined,
): StoredCollectionEntry | undefined {
  return localCardDb
    .listCollectionEntries({ game, binderId: binderId ?? null, cardId, ownerScope: activeScope })
    .find(
      (entry) =>
        claimRestrictionOf(entry.id) === restricted &&
        entry.printingId === copy.printingId &&
        entry.finish === copy.finish &&
        entry.condition === copy.condition &&
        entry.language === copy.language &&
        (entry.edition ?? "") === (copy.edition ?? "") &&
        (entry.acquiredCents ?? null) === (copy.acquiredCents ?? null) &&
        (entry.notes ?? "") === (copy.notes ?? ""),
    )
}

export function moveCollectionEntries(
  ids: readonly string[],
  binderId: string | undefined,
  now = Date.now(),
): void {
  moveEntries(
    ids.map((id) => ({ id })),
    binderId,
    now,
  )
  notify()
}

export interface CopyMove {
  id: string
  quantity?: number
}

function moveEntries(moves: readonly CopyMove[], binderId: string | undefined, now: number) {
  localCardDb.transaction(() => {
    for (const move of moves) {
      const entry = localCardDb.getCollectionEntry(move.id, { ownerScope: activeScope })
      if (!entry || entry.binderId === binderId) continue
      const quantity = Math.min(move.quantity ?? entry.quantity, entry.quantity)
      if (quantity <= 0) continue
      const stack = findSameCopy(
        entry.game,
        binderId,
        entry.cardId,
        entry,
        claimRestrictionOf(entry.id),
      )
      const rest = entry.quantity - quantity
      if (stack) {
        putEntry({
          ...stack,
          quantity: stack.quantity + quantity,
          updatedAt: now,
        })
      } else if (rest > 0) {
        const split: StoredCollectionEntry = {
          ...entry,
          id: randomUUID(),
          quantity,
          binderId,
          createdAt: now,
          updatedAt: now,
        }
        // why: a split is a copy of the stack it came from, so it inherits its claim decision.
        restrictClaimLike(entry.id, split.id)
        putEntry(split)
      } else {
        putEntry({ ...entry, binderId, updatedAt: now })
        continue
      }
      if (rest > 0) putEntry({ ...entry, quantity: rest, updatedAt: now })
      else dropEntry(entry, now)
    }
  })
}

/** why: the newest `updatedAt` wins and a tie goes to the server, as in `sync.push`, so every device keeps the same copy. Returns the keys that now match the server. */
export function applySyncedRecords(scope: string, records: readonly PulledRecord[]): Set<string> {
  const matched = new Set<string>()
  if (records.length === 0) return matched
  localCardDb.transaction(() => {
    const binders = new Map(
      localCardDb.listBinders(undefined, scope).map((binder) => [binder.id, binder]),
    )
    for (const record of records) {
      const key = syncKey(record)
      const local =
        pendingSyncRecord(scope, key) ??
        (record.type === "binder"
          ? binders.get(record.id)
          : localCardDb.getCollectionEntry(record.id, { includeDeleted: true, ownerScope: scope }))
      if (local && local.updatedAt > record.updatedAt) continue
      matched.add(key)
      dropPendingSyncRecord(scope, key)
      if (record.type === "collectionEntry") {
        const { type: _type, revision: _revision, ...entry } = record
        localCardDb.upsertCollectionEntry(entry, scope)
      } else if (record.deletedAt !== undefined) {
        localCardDb.deleteBinder(record.id, scope)
      } else {
        const { type: _type, revision: _revision, deletedAt: _deletedAt, kind, ...binder } = record
        // why: a newer build may sync a kind of place this one doesn't know; storing it keeps its cards' place intact.
        localCardDb.upsertBinder({ ...binder, kind: kind as BinderKind }, scope)
      }
    }
  })
  if (matched.size > 0 && scope === activeScope) notify()
  return matched
}

export function getCollectionEntry(id: string): StoredCollectionEntry | undefined {
  return localCardDb.getCollectionEntry(id, { ownerScope: activeScope })
}

export function listCollectionEntries(filter?: {
  game?: string
  binderId?: string | null
  cardId?: string
}): StoredCollectionEntry[] {
  return localCardDb.listCollectionEntries({ ...filter, ownerScope: activeScope })
}

let valuedCache:
  | {
      game: string
      revision: number
      catalogVersion: number
      items: ValuedCollectionEntry<StoredCollectionEntry>[]
    }
  | undefined

// why: DecksScreen remounts the shelf on every segment switch; without this one-slot cache each remount re-listed and re-valued the whole collection.
export function valuedCollection(game: string): ValuedCollectionEntry<StoredCollectionEntry>[] {
  const version = catalogVersion(game)
  if (
    valuedCache?.game === game &&
    valuedCache.revision === revision &&
    valuedCache.catalogVersion === version
  ) {
    return valuedCache.items
  }
  const items = valueCollectionEntries(
    game,
    localCardDb.listCollectionEntries({ game, ownerScope: activeScope }),
  ).items
  valuedCache = { game, revision, catalogVersion: version, items }
  return items
}

export function ownedQuantitiesByCardId(game: string, cardIds: readonly string[]) {
  return localCardDb.ownedQuantitiesByCardId(game, cardIds, activeScope)
}
