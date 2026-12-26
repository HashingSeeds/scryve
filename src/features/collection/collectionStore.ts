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

import { valueCollectionEntries, type ValuedCollectionEntry } from "./cardPricing"
import { catalogVersion } from "./catalogSync"
import {
  binderRecord,
  catalogPrintingsForPulledRecords,
  claimRestrictionOf,
  dropPendingSyncRecord,
  enqueueSyncRecords,
  entryRecord,
  localRecordMatches,
  localRecordVersions,
  pendingSyncRecord,
  readClaimRestrictions,
  readSyncState,
  restrictClaimLike,
  syncKey,
  type ClaimRestrictions,
  type PulledRecord,
  type SyncRecord,
} from "./collectionOutbox"

export type { BinderKind, StoredBinder, StoredCollectionEntry }
export { LOCAL_COLLECTION_SCOPE }

const listeners = new Set<() => void>()
let revision = 0
let activeScope = LOCAL_COLLECTION_SCOPE

export function notifyCollection() {
  revision += 1
  for (const listener of listeners) listener()
}

export function currentCollectionScope(): string {
  return activeScope
}

export function setCollectionScope(scope: string): void {
  const changed = activeScope !== scope
  activeScope = scope
  if (changed) notifyCollection()
}

/** why: legacy rows are unattributed, so every confirmed auth state gathers them into the signed-out collection; the claim prompt handles any move into an account. */
export function claimLegacyIntoLocal(): void {
  if (
    localCardDb.moveCollectionScope(LEGACY_COLLECTION_SCOPE, LOCAL_COLLECTION_SCOPE, {
      includeDeleted: true,
    })
  ) {
    notifyCollection()
  }
}

export function adoptLocalCollection(
  scope: string,
  offered: readonly SyncRecord[],
  afterMove?: (written: readonly SyncRecord[]) => void,
): boolean {
  const versions = localRecordVersions()
  const destBinders = new Map(
    localCardDb.listBinders(undefined, scope).map((binder) => [binder.id, binder]),
  )
  const written: SyncRecord[] = []
  localCardDb.transaction(() => {
    for (const record of offered) {
      // why: another tab can rewrite the row between the offer and the adopt; only move the version this adopt read.
      if (!localRecordMatches(record, versions)) continue
      if (record.type === "binder") {
        const { type: _type, ...binder } = record
        // why: the pushed record type widens kind to string; the row came from a StoredBinder on this device.
        const stored = { ...binder, kind: binder.kind as BinderKind }
        const dest = destBinders.get(record.id)
        if (dest && dest.updatedAt >= stored.updatedAt) {
          deleteAdoptedLocal(record)
          continue
        }
        localCardDb.upsertBinder(stored, scope)
        destBinders.set(record.id, stored)
        deleteAdoptedLocal(record)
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
          deleteAdoptedLocal(record)
          continue
        }
        localCardDb.upsertCollectionEntry(entry, scope)
        deleteAdoptedLocal(record)
        written.push(entryRecord(entry))
      }
    }
    afterMove?.(written)
  })
  if (written.length > 0 && scope === activeScope) notifyCollection()
  return written.length > 0
}

/** why: the version check and the move are separate steps on web, where another tab writes between them; the delete only removes a row that still holds the version this adopt read, and a write after that re-read can still be removed, since Web Storage has no compare-and-delete. */
function deleteAdoptedLocal(record: SyncRecord): void {
  if (!liveLocalRowMatches(record)) return
  if (record.type === "binder") {
    localCardDb.deleteBinder(record.id, LOCAL_COLLECTION_SCOPE)
  } else {
    // why: the content moved to the account, so the signed-out row is removed outright — a larger tombstone write could fail on a full store and strand the entry.
    localCardDb.dropCollectionEntry(record.id, LOCAL_COLLECTION_SCOPE)
  }
}

function liveLocalRowMatches(record: SyncRecord): boolean {
  if (record.type === "binder") {
    const binder = localCardDb.getBinder(record.id, LOCAL_COLLECTION_SCOPE)
    return binder !== undefined && JSON.stringify(binderRecord(binder)) === JSON.stringify(record)
  }
  const entry = localCardDb.getCollectionEntry(record.id, {
    includeDeleted: true,
    ownerScope: LOCAL_COLLECTION_SCOPE,
  })
  return entry !== undefined && JSON.stringify(entryRecord(entry)) === JSON.stringify(record)
}
// why: clearing storage empties the collection tables without a write here, so shelves and valuedCollection kept showing the old cards.
onStorageClear(notifyCollection)
// why: on web another tab writes the collection to localStorage without a write here, so a cached list would let a stepper tap overwrite that tab's newer quantity.
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", notifyCollection)
}

export function subscribeCollection(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const NOOP_SUBSCRIBE = () => () => {}

export function useCollectionRevision(enabled = true): number {
  return useSyncExternalStore(
    enabled ? subscribeCollection : NOOP_SUBSCRIBE,
    () => (enabled ? revision : 0),
    () => (enabled ? revision : 0),
  )
}

export function listBinders(kind?: BinderKind): StoredBinder[] {
  return localCardDb.listBinders(kind, activeScope)
}

function queueOrEnqueue(scope: string, record: SyncRecord, queued?: Map<string, SyncRecord>) {
  if (queued) queued.set(syncKey(record), record)
  else enqueueSyncRecords(scope, [record])
}

// why: each write and its queued record commit together, or an interrupted write stays on the device and never syncs.
function putBinder(binder: StoredBinder, queued?: Map<string, SyncRecord>) {
  const scope = activeScope
  localCardDb.transaction(() => {
    localCardDb.upsertBinder(binder, scope)
    queueOrEnqueue(scope, binderRecord(binder), queued)
  })
}

function dropBinder(id: string, now: number, queued?: Map<string, SyncRecord>) {
  const scope = activeScope
  localCardDb.transaction(() => {
    const binder = localCardDb.getBinder(id, scope)
    localCardDb.deleteBinder(id, scope)
    if (binder) {
      queueOrEnqueue(scope, { ...binderRecord(binder), deletedAt: now, updatedAt: now }, queued)
    }
  })
}

function putEntry(entry: StoredCollectionEntry, queued?: Map<string, SyncRecord>) {
  const scope = activeScope
  localCardDb.transaction(() => {
    localCardDb.upsertCollectionEntry(entry, scope)
    queueOrEnqueue(scope, entryRecord(entry), queued)
  })
}

function dropEntry(entry: StoredCollectionEntry, now: number, queued?: Map<string, SyncRecord>) {
  const scope = activeScope
  localCardDb.transaction(() => {
    localCardDb.deleteCollectionEntry(entry.id, now, scope)
    queueOrEnqueue(scope, { ...entryRecord(entry), deletedAt: now, updatedAt: now }, queued)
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
  notifyCollection()
  return binder
}

export function renameBinder(id: string, name: string, now = Date.now()): StoredBinder | undefined {
  const existing = localCardDb.getBinder(id, activeScope)
  if (!existing) return undefined
  const updated: StoredBinder = { ...existing, name: name.trim(), updatedAt: now }
  putBinder(updated)
  notifyCollection()
  return updated
}

export function deleteBinderKeepingCards(
  id: string,
  to: string | undefined = undefined,
  now = Date.now(),
): void {
  const scope = activeScope
  const queued = new Map<string, SyncRecord>()
  localCardDb.transaction(() => {
    const moves = localCardDb
      .listCollectionEntries({ binderId: id, ownerScope: scope })
      .map(({ id }) => ({ id }))
    moveEntries(moves, to, now, queued)
    dropBinder(id, now, queued)
    enqueueSyncRecords(scope, [...queued.values()])
  })
  notifyCollection()
}

/** why: keyed by deckKey, since moving a deck between this device and the account changes its id and would strand its cards. */
export function deckPlace(deckKey: string): StoredBinder | undefined {
  const binder = localCardDb.getBinder(deckKey, activeScope)
  return binder?.kind === "deck" ? binder : undefined
}

export function buildDeck(
  deck: { deckKey: string; name: string; game: string },
  moves: readonly CopyMove[],
  now = Date.now(),
): void {
  const scope = activeScope
  const queued = new Map<string, SyncRecord>()
  localCardDb.transaction(() => {
    putBinder(
      {
        id: deck.deckKey,
        kind: "deck",
        name: deck.name.trim(),
        game: deck.game,
        createdAt: now,
        updatedAt: now,
      },
      queued,
    )
    moveEntries(moves, deck.deckKey, now, queued)
    enqueueSyncRecords(scope, [...queued.values()])
  })
  notifyCollection()
}

export function addCardsToDeck(
  deck: { deckKey: string; name: string; game: string },
  inputs: readonly AddCollectionCardInput[],
  now = Date.now(),
  withinTransaction?: () => void,
): void {
  if (inputs.length === 0) return
  const scope = activeScope
  const restrictions = scope === LOCAL_COLLECTION_SCOPE ? readClaimRestrictions() : undefined
  const queued = new Map<string, SyncRecord>()
  localCardDb.transaction(() => {
    const existingByKey = indexBatchCopies(
      localCardDb.listCollectionEntries({ binderId: deck.deckKey, ownerScope: scope }),
      restrictions,
    )
    if (!deckPlace(deck.deckKey)) {
      putBinder(
        {
          id: deck.deckKey,
          kind: "deck",
          name: deck.name.trim(),
          game: deck.game,
          createdAt: now,
          updatedAt: now,
        },
        queued,
      )
    }
    for (const input of inputs) {
      putCollectionCard(
        { ...input, binderId: deck.deckKey, now: input.now ?? now },
        restrictions,
        queued,
        existingByKey,
      )
    }
    enqueueSyncRecords(scope, [...queued.values()])
    withinTransaction?.()
  })
  notifyCollection()
}

export interface AddCollectionCardInput {
  game: string
  cardId: string
  printingId: string
  printingUnconfirmed?: boolean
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
  notifyCollection()
  return entry
}

// why: an import of 1,000 lines notified once per line, and each notify re-rendered every collection subscriber.
export function addCollectionCards(
  inputs: readonly AddCollectionCardInput[],
  withinTransaction?: () => void,
): void {
  if (inputs.length === 0) return
  const scope = activeScope
  const restrictions = scope === LOCAL_COLLECTION_SCOPE ? readClaimRestrictions() : undefined
  const queued = new Map<string, SyncRecord>()
  const cardIdsByGame = new Map<string, Set<string>>()
  for (const { game, cardId } of inputs)
    cardIdsByGame.set(game, (cardIdsByGame.get(game) ?? new Set()).add(cardId))
  localCardDb.transaction(() => {
    const existingByKey = indexBatchCopies(
      [...cardIdsByGame].flatMap(([game, cardIds]) =>
        localCardDb.findCollectionEntries(game, "cardId", [...cardIds], scope),
      ),
      restrictions,
    )
    for (const input of inputs) putCollectionCard(input, restrictions, queued, existingByKey)
    enqueueSyncRecords(scope, [...queued.values()])
    withinTransaction?.()
  })
  notifyCollection()
}

function putCollectionCard(
  input: AddCollectionCardInput,
  restrictions?: ClaimRestrictions,
  queued?: Map<string, SyncRecord>,
  existingByKey?: Map<string, StoredCollectionEntry>,
): StoredCollectionEntry {
  const now = input.now ?? Date.now()
  const finish = input.finish ?? "nonfoil"
  const condition = input.condition ?? "NM"
  const language = input.language ?? "en"
  const qty = Math.max(1, Math.floor(input.quantity ?? 1))
  const copy = { ...input, finish, condition, language }
  const lookupKey = existingByKey
    ? copyIdentity(input.game, input.binderId, input.cardId, copy, undefined)
    : undefined
  const existing = existingByKey
    ? existingByKey.get(lookupKey!)
    : findSameCopy(input.game, input.binderId, input.cardId, copy, undefined, restrictions)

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
        ...(input.printingUnconfirmed ? { printingUnconfirmed: true } : {}),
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

  putEntry(entry, queued)
  if (existingByKey && lookupKey) existingByKey.set(lookupKey, entry)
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
    notifyCollection()
    return undefined
  }
  const updated: StoredCollectionEntry = {
    ...current,
    ...patch,
    // why: only a person or a scan of the card changes a saved printing, so naming one confirms it.
    ...(patch.printingId !== undefined ? { printingUnconfirmed: undefined } : {}),
    ...(patch.setCode !== undefined ? { setCode: patch.setCode.toLowerCase() } : {}),
    ...(patch.collectorNumber !== undefined
      ? { collectorNumber: patch.collectorNumber.toLowerCase() }
      : {}),
    updatedAt: now,
  }
  putEntry(updated)
  notifyCollection()
  return updated
}

export function removeCollectionEntry(id: string, now = Date.now()): void {
  const entry = localCardDb.getCollectionEntry(id, { ownerScope: activeScope })
  if (!entry) return
  dropEntry(entry, now)
  notifyCollection()
}

type CopyKey = Pick<
  StoredCollectionEntry,
  | "printingId"
  | "printingUnconfirmed"
  | "finish"
  | "condition"
  | "language"
  | "edition"
  | "acquiredCents"
  | "notes"
>

function copyIdentity(
  game: string,
  binderId: string | undefined,
  cardId: string,
  copy: CopyKey,
  restricted: string | undefined,
): string {
  return JSON.stringify([
    game,
    binderId ?? null,
    cardId,
    copy.printingId,
    Boolean(copy.printingUnconfirmed),
    copy.finish,
    copy.condition,
    copy.language,
    copy.edition ?? "",
    copy.acquiredCents ?? null,
    copy.notes ?? "",
    restricted ?? null,
  ])
}

function indexBatchCopies(
  entries: readonly StoredCollectionEntry[],
  restrictions: ClaimRestrictions | undefined,
): Map<string, StoredCollectionEntry> {
  const byKey = new Map<string, StoredCollectionEntry>()
  const checkClaim = activeScope === LOCAL_COLLECTION_SCOPE
  for (const entry of entries) {
    const restricted = checkClaim ? claimRestrictionOf(entry.id, restrictions) : undefined
    const key = copyIdentity(entry.game, entry.binderId, entry.cardId, entry, restricted)
    if (!byKey.has(key)) byKey.set(key, entry)
  }
  return byKey
}

/** why: merging must not cross claim decisions, so a decided stack never absorbs undecided copies and vice versa, and stacks decided by different accounts stay apart. */
function findSameCopy(
  game: string,
  binderId: string | undefined,
  cardId: string,
  copy: CopyKey,
  restricted: string | undefined,
  restrictions?: ClaimRestrictions,
): StoredCollectionEntry | undefined {
  const checkClaim = activeScope === LOCAL_COLLECTION_SCOPE
  let snapshot = restrictions
  return localCardDb
    .listCollectionEntries({ game, binderId: binderId ?? null, cardId, ownerScope: activeScope })
    .find((entry) => {
      if (
        entry.printingId !== copy.printingId ||
        Boolean(entry.printingUnconfirmed) !== Boolean(copy.printingUnconfirmed) ||
        entry.finish !== copy.finish ||
        entry.condition !== copy.condition ||
        entry.language !== copy.language ||
        (entry.edition ?? "") !== (copy.edition ?? "") ||
        (entry.acquiredCents ?? null) !== (copy.acquiredCents ?? null) ||
        (entry.notes ?? "") !== (copy.notes ?? "")
      ) {
        return false
      }
      if (!checkClaim) return true
      snapshot ??= readClaimRestrictions()
      return claimRestrictionOf(entry.id, snapshot) === restricted
    })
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
  notifyCollection()
}

function isMovedCollectionCopy(value: unknown): value is MovedCollectionCopy {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.sourceEntryId === "string" &&
    typeof record.targetEntryId === "string" &&
    typeof record.quantity === "number" &&
    Number.isSafeInteger(record.quantity) &&
    record.quantity > 0 &&
    (record.fromBinderId === undefined || typeof record.fromBinderId === "string") &&
    (record.toBinderId === undefined || typeof record.toBinderId === "string")
  )
}

export function loadCollectionTransferReceipt(
  operationId: string,
): MovedCollectionCopy[] | undefined {
  const raw = localCardDb.getTransferReceipt(operationId)
  if (!raw) return undefined
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed) || !parsed.every(isMovedCollectionCopy)) return undefined
    return parsed
  } catch {
    return undefined
  }
}

export function moveCollectionCopies(
  moves: readonly CopyMove[],
  binderId: string | undefined,
  now = Date.now(),
  operationId?: string,
): MovedCollectionCopy[] {
  if (!operationId) {
    if (moves.length === 0) return []
    const moved = moveEntries(moves, binderId, now)
    if (moved.length > 0) notifyCollection()
    return moved
  }
  let moved: MovedCollectionCopy[] = []
  let replayed = false
  localCardDb.transaction(() => {
    const existing = loadCollectionTransferReceipt(operationId)
    if (existing !== undefined) {
      moved = existing
      replayed = true
      return
    }
    moved = moves.length > 0 ? moveEntries(moves, binderId, now) : []
    localCardDb.setTransferReceipt(operationId, JSON.stringify(moved), now)
  })
  if (!replayed && moved.length > 0) notifyCollection()
  return moved
}

export interface CopyMove {
  id: string
  quantity?: number
}

export interface MovedCollectionCopy {
  sourceEntryId: string
  targetEntryId: string
  quantity: number
  fromBinderId: string | undefined
  toBinderId: string | undefined
}

export function revertMovedCollectionCopies(
  moved: readonly MovedCollectionCopy[],
  now = Date.now(),
  operationId?: string,
): boolean {
  if (moved.length === 0) return false
  const scope = activeScope
  let reverted = false
  let replayed = false
  try {
    localCardDb.transaction(() => {
      if (operationId && localCardDb.getTransferReceipt(operationId) === "reverted") {
        reverted = true
        replayed = true
        return
      }
      const neededByTarget = new Map<string, number>()
      let expectedTotal = 0
      for (const delta of moved) {
        if (delta.quantity <= 0 || delta.fromBinderId === delta.toBinderId) return
        expectedTotal += delta.quantity
        neededByTarget.set(
          delta.targetEntryId,
          (neededByTarget.get(delta.targetEntryId) ?? 0) + delta.quantity,
        )
      }
      if (expectedTotal <= 0) return
      for (const delta of moved) {
        const current = localCardDb.getCollectionEntry(delta.targetEntryId, { ownerScope: scope })
        if (!current || current.binderId !== delta.toBinderId) return
        if (current.quantity < (neededByTarget.get(delta.targetEntryId) ?? 0)) return
      }
      const byDestination = new Map<string | undefined, CopyMove[]>()
      for (const delta of moved) {
        const list = byDestination.get(delta.fromBinderId) ?? []
        list.push({ id: delta.targetEntryId, quantity: delta.quantity })
        byDestination.set(delta.fromBinderId, list)
      }
      const queued = new Map<string, SyncRecord>()
      let restoredTotal = 0
      for (const [destination, moves] of byDestination) {
        const restored = moveEntries(moves, destination, now, queued)
        restoredTotal += restored.reduce((sum, item) => sum + item.quantity, 0)
      }
      if (restoredTotal !== expectedTotal) {
        throw new Error("Incomplete collection rollback")
      }
      enqueueSyncRecords(scope, [...queued.values()])
      if (operationId) {
        localCardDb.setTransferReceipt(operationId, "reverted", now)
      }
      reverted = true
    })
  } catch {
    return false
  }
  if (reverted && !replayed) notifyCollection()
  return reverted
}

function moveEntries(
  moves: readonly CopyMove[],
  binderId: string | undefined,
  now: number,
  sharedQueued?: Map<string, SyncRecord>,
): MovedCollectionCopy[] {
  const scope = activeScope
  const isLocal = scope === LOCAL_COLLECTION_SCOPE
  const restrictions = isLocal ? readClaimRestrictions() : undefined
  const synced = !isLocal && !!readSyncState(scope)
  const queued = sharedQueued ?? new Map<string, SyncRecord>()
  const moved: MovedCollectionCopy[] = []
  localCardDb.transaction(() => {
    for (const move of moves) {
      const entry = localCardDb.getCollectionEntry(move.id, { ownerScope: scope })
      if (!entry || entry.binderId === binderId) continue
      const quantity = Math.min(move.quantity ?? entry.quantity, entry.quantity)
      if (quantity <= 0) continue
      // why: sync resolves conflicts per row. Merging two stacks lets a concurrent edit undo only the deletion or only the quantity increase.
      if (synced && quantity === entry.quantity) {
        putEntry({ ...entry, binderId, updatedAt: now }, queued)
        moved.push({
          sourceEntryId: entry.id,
          targetEntryId: entry.id,
          quantity,
          fromBinderId: entry.binderId,
          toBinderId: binderId,
        })
        continue
      }
      const restricted = isLocal ? claimRestrictionOf(entry.id, restrictions) : undefined
      const stack = findSameCopy(
        entry.game,
        binderId,
        entry.cardId,
        entry,
        restricted,
        restrictions,
      )
      const rest = entry.quantity - quantity
      if (stack) {
        putEntry(
          {
            ...stack,
            quantity: stack.quantity + quantity,
            updatedAt: now,
          },
          queued,
        )
        moved.push({
          sourceEntryId: entry.id,
          targetEntryId: stack.id,
          quantity,
          fromBinderId: entry.binderId,
          toBinderId: binderId,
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
        if (isLocal) restrictClaimLike(entry.id, split.id, restrictions)
        putEntry(split, queued)
        moved.push({
          sourceEntryId: entry.id,
          targetEntryId: split.id,
          quantity,
          fromBinderId: entry.binderId,
          toBinderId: binderId,
        })
      } else {
        putEntry({ ...entry, binderId, updatedAt: now }, queued)
        moved.push({
          sourceEntryId: entry.id,
          targetEntryId: entry.id,
          quantity,
          fromBinderId: entry.binderId,
          toBinderId: binderId,
        })
        continue
      }
      if (rest > 0) putEntry({ ...entry, quantity: rest, updatedAt: now }, queued)
      else dropEntry(entry, now, queued)
    }
    if (!sharedQueued) enqueueSyncRecords(scope, [...queued.values()])
  })
  return moved
}

/** why: the newest `updatedAt` wins and a tie goes to the server, as in `sync.push`, so every device keeps the same copy. Returns the keys that now match the server. */
export function applySyncedRecords(scope: string, records: readonly PulledRecord[]): Set<string> {
  const matched = new Set<string>()
  if (records.length === 0) return matched
  const printingsByRecord = catalogPrintingsForPulledRecords(records)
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
        const { type: _type, revision: _revision, ...rawEntry } = record
        const printing = printingsByRecord.get(record)
        const entry: StoredCollectionEntry =
          !rawEntry.imageUrl && !rawEntry.smallImageUrl && printing
            ? {
                ...rawEntry,
                ...(printing.imageUrl ? { imageUrl: printing.imageUrl } : {}),
                ...(printing.smallImageUrl ? { smallImageUrl: printing.smallImageUrl } : {}),
              }
            : rawEntry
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
  if (matched.size > 0 && scope === activeScope) notifyCollection()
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

export function findCollectionEntries(
  game: string,
  by: "cardId" | "printingId",
  ids: readonly string[],
) {
  return localCardDb.findCollectionEntries(game, by, ids, activeScope)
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
