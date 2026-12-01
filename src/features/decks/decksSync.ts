import { useEffect, useMemo } from "react"
import { useValue } from "@legendapp/state/react"
import { useConvex, type ConvexReactClient } from "convex/react"
import type { FunctionReturnType } from "convex/server"

import { createSnapshotStore, type SnapshotStore } from "@/features/sync/snapshotStore"
import { cardKvStorage } from "@/storage/cardStorage"
import { storage } from "@/utils/storage"

import { api } from "../../../convex/_generated/api"

type ChangesPage = FunctionReturnType<typeof api.decks.changesSince>
export type SyncedDeck = ChangesPage["page"][number]
export type MineDeck = FunctionReturnType<typeof api.decks.listMine>["decks"][number]
export type DeckShelfItem = Pick<MineDeck, "_id" | "name" | "format"> & Partial<MineDeck>

export interface DeckSyncStorage {
  getString(key: string): string | undefined
  set(key: string, value: string): void
}

interface StoredMetadata {
  schemaVersion: 1
  decks: SyncedDeck[]
  // why: the deck head this device has pulled through. Stored with the decks so neither is saved without the other.
  cursor?: number
}

interface StoredShelf {
  schemaVersion: 1
  decks: readonly MineDeck[]
}

export interface DeckSyncSnapshot {
  decks: DeckShelfItem[]
  metadata: SyncedDeck[]
  loading: boolean
  unavailable?: boolean
}

const READ_FLAG_KEY = "scryve.decks.syncRead.v1"
const PAGE_SIZE = 100

export function scopedOwnerId(ownerId: string, deploymentUrl?: string) {
  return deploymentUrl ? `${encodeURIComponent(new URL(deploymentUrl).origin)}.${ownerId}` : ownerId
}

function metadataKey(ownerId: string, deploymentUrl?: string) {
  return `scryve.decks.syncMetadata.v1.${scopedOwnerId(ownerId, deploymentUrl)}`
}

function shelfKey(ownerId: string, deploymentUrl?: string) {
  return `scryve.decks.syncShelf.v1.${scopedOwnerId(ownerId, deploymentUrl)}`
}

function parseJson(value: string | undefined): unknown {
  if (!value) return null
  try {
    return JSON.parse(value) as unknown
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function isSyncedDeck(value: unknown): value is SyncedDeck {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.deckId === "string" &&
    Number.isSafeInteger(value.revision) &&
    typeof value.name === "string" &&
    typeof value.format === "string" &&
    typeof value.game === "string" &&
    typeof value.note === "string" &&
    typeof value.deleted === "boolean" &&
    typeof value.createdAt === "number" &&
    typeof value.updatedAt === "number"
  )
}

function isMineDeck(value: unknown): value is MineDeck {
  return (
    isRecord(value) &&
    typeof value._id === "string" &&
    typeof value.name === "string" &&
    typeof value.format === "string"
  )
}

function storedDecks<T>(value: unknown, guard: (item: unknown) => item is T): T[] {
  if (!isRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.decks)) return []
  return value.decks.filter(guard)
}

export function isDeckSyncEnabled() {
  return storage.getBoolean(READ_FLAG_KEY) ?? true
}

export function setDeckSyncEnabled(enabled: boolean) {
  storage.set(READ_FLAG_KEY, enabled)
}

export class DeckSyncRepository {
  constructor(
    readonly ownerId: string,
    private readonly local: DeckSyncStorage = cardKvStorage,
    private readonly deploymentUrl?: string,
  ) {}

  private loadStored() {
    return parseJson(this.local.getString(metadataKey(this.ownerId, this.deploymentUrl)))
  }

  loadMetadata(): SyncedDeck[] {
    return this.load().decks
  }

  loadCursor(): number {
    return this.load().cursor
  }

  // why: decks and cursor come from one read, so another tab's write can't pair a newer cursor with older decks.
  load(): { decks: SyncedDeck[]; cursor: number } {
    const stored = this.loadStored()
    const cursor = isRecord(stored) ? stored.cursor : undefined
    return {
      decks: storedDecks(stored, isSyncedDeck),
      cursor: typeof cursor === "number" && Number.isSafeInteger(cursor) ? cursor : 0,
    }
  }

  /** why: `known` is the caller's own decks, which match the `cursor` it passes. Another tab's stale write can roll storage back, so storage alone can't vouch for that cursor. */
  mergeMetadata(
    incoming: readonly SyncedDeck[],
    cursor = 0,
    known: readonly SyncedDeck[] = [],
  ): SyncedDeck[] {
    const stored = this.load()
    const byId = new Map(stored.decks.map((deck) => [deck.deckId, deck]))
    for (const deck of [...known, ...incoming]) {
      const current = byId.get(deck.deckId)
      // why: a replayed write receipt carries an older updatedAt at the same revision, and a delta pull won't resend it.
      if (
        !current ||
        deck.revision > current.revision ||
        (deck.revision === current.revision && deck.updatedAt >= current.updatedAt)
      )
        byId.set(deck.deckId, deck)
    }
    const decks = [...byId.values()]
    this.local.set(
      metadataKey(this.ownerId, this.deploymentUrl),
      JSON.stringify({
        schemaVersion: 1,
        decks,
        cursor: Math.max(cursor, stored.cursor),
      } satisfies StoredMetadata),
    )
    return decks
  }

  loadShelf(): MineDeck[] {
    return storedDecks(
      parseJson(this.local.getString(shelfKey(this.ownerId, this.deploymentUrl))),
      isMineDeck,
    )
  }

  saveShelf(decks: readonly MineDeck[]): void {
    this.local.set(
      shelfKey(this.ownerId, this.deploymentUrl),
      JSON.stringify({ schemaVersion: 1, decks } satisfies StoredShelf),
    )
  }
}

// why: only the deck head is watched and pulls are one-shot. Watching every page re-sent whole pages to every device on each deck write.
export class DeckSyncController {
  private unwatch?: () => void
  private head?: number
  // why: web tabs share the stored cursor, so each tab pulls from what it has itself merged.
  private cursor: number
  private metadata: SyncedDeck[]
  private shelf: MineDeck[]
  private readonly store: SnapshotStore<DeckSyncSnapshot>
  private users = 0
  private generation = 0
  private refreshing = false
  private refreshAgain = false
  private headFailed = false

  constructor(
    private readonly client: Pick<ConvexReactClient, "query" | "watchQuery">,
    private readonly repository: DeckSyncRepository,
  ) {
    const { decks, cursor } = repository.load()
    this.metadata = decks
    this.cursor = cursor
    this.shelf = repository.loadShelf()
    this.store = createSnapshotStore(this.buildSnapshot(true))
  }

  get state$() {
    return this.store.state$
  }

  get subscribe() {
    return this.store.subscribe
  }

  get getSnapshot() {
    return this.store.getSnapshot
  }

  private get snapshot() {
    return this.store.getSnapshot()
  }

  start(): () => void {
    this.users += 1
    if (this.users === 1) {
      this.generation += 1
      this.watchHead()
      void this.refresh()
    }
    return () => this.stop()
  }

  stop(): void {
    this.users = Math.max(0, this.users - 1)
    if (this.users > 0) return
    this.generation += 1
    this.unwatch?.()
    this.unwatch = undefined
    this.head = undefined
    this.headFailed = false
  }

  saveShelf(decks: readonly MineDeck[]): void {
    this.shelf = [...decks]
    this.repository.saveShelf(decks)
    this.publish(this.snapshot.loading, this.snapshot.unavailable)
  }

  acceptMetadata(decks: readonly SyncedDeck[]): void {
    this.metadata = this.repository.mergeMetadata(decks, this.cursor, this.metadata)
    this.publish(this.snapshot.loading, this.snapshot.unavailable)
  }

  async refresh(): Promise<void> {
    if (this.refreshing) {
      this.refreshAgain = true
      return
    }
    const generation = this.generation
    this.refreshing = true
    try {
      const since = this.cursor
      const decks: SyncedDeck[] = []
      let head: number | undefined
      let cursor: string | null = null
      for (;;) {
        const result: ChangesPage = await this.client.query(api.decks.changesSince, {
          expectedOwnerId: this.repository.ownerId,
          since,
          paginationOpts: { cursor, numItems: PAGE_SIZE },
        })
        if (generation !== this.generation || this.users === 0) return
        head ??= result.head
        decks.push(...result.page)
        if (result.isDone) break
        cursor = result.continueCursor
      }
      const next = Math.max(this.cursor, head ?? 0)
      this.metadata = this.repository.mergeMetadata(decks, next, this.metadata)
      this.cursor = next
      this.publish(false)
    } catch {
      if (generation === this.generation && this.users > 0) this.publish(false, true)
    } finally {
      this.refreshing = false
      if (this.refreshAgain && this.users > 0) {
        this.refreshAgain = false
        // why: the head usually lands while the first pull runs, and that pull already reached it.
        if (this.behind()) void this.refresh()
      }
    }
  }

  private watchHead(): void {
    const generation = this.generation
    const watch = this.client.watchQuery(api.decks.syncHead, {
      expectedOwnerId: this.repository.ownerId,
    })
    this.unwatch = watch.onUpdate(() => {
      if (generation !== this.generation || this.users === 0) return
      let head: number | undefined
      try {
        head = watch.localQueryResult()
      } catch {
        this.headFailed = true
        this.publish(this.snapshot.loading, true)
        return
      }
      if (head === undefined) return
      this.headFailed = false
      this.head = head
      if (this.behind()) void this.refresh()
    })
  }

  private behind(): boolean {
    return (
      this.head === undefined ||
      this.head > this.cursor ||
      this.snapshot.loading ||
      this.snapshot.unavailable === true
    )
  }

  private buildSnapshot(loading: boolean): DeckSyncSnapshot {
    const summaries = new Map(this.shelf.map((deck) => [String(deck._id), deck]))
    const decks = [...this.metadata]
      .sort((left, right) => right.updatedAt - left.updatedAt)
      .flatMap((metadata) => {
        if (metadata.deleted) return []
        const summary = summaries.get(metadata.deckId)
        return [
          summary
            ? { ...summary, name: metadata.name, format: metadata.format, game: metadata.game }
            : {
                _id: metadata.deckId,
                name: metadata.name,
                format: metadata.format,
                game: metadata.game,
              },
        ]
      })
    return { decks, metadata: [...this.metadata], loading }
  }

  private publish(loading: boolean, unavailable = false): void {
    this.store.set({ ...this.buildSnapshot(loading), unavailable: unavailable || this.headFailed })
  }
}

const controllers = new WeakMap<object, Map<string, DeckSyncController>>()

export function getDeckSyncController(
  client: Pick<ConvexReactClient, "query" | "watchQuery" | "url">,
  ownerId: string,
  repository = new DeckSyncRepository(ownerId, cardKvStorage, client.url),
) {
  let byOwner = controllers.get(client)
  if (!byOwner) {
    byOwner = new Map()
    controllers.set(client, byOwner)
  }
  const existing = byOwner.get(ownerId)
  if (existing) return existing
  const controller = new DeckSyncController(client, repository)
  byOwner.set(ownerId, controller)
  return controller
}

const emptySnapshot: DeckSyncSnapshot = { decks: [], metadata: [], loading: true }

export function useDeckSync(
  enabled: boolean,
  ownerId: string | undefined,
  ready: boolean,
  shelf?: { ownerId: string; decks: readonly MineDeck[] },
) {
  const client = useConvex()
  const controller = useMemo(
    () => (enabled && ownerId ? getDeckSyncController(client, ownerId) : undefined),
    [client, enabled, ownerId],
  )
  useEffect(() => (ready ? controller?.start() : undefined), [controller, ready])
  useEffect(() => {
    if (shelf && shelf.ownerId === ownerId) controller?.saveShelf(shelf.decks)
  }, [controller, ownerId, shelf])
  const snapshot = useValue(() => controller?.state$.get() ?? emptySnapshot)
  return { ...snapshot, retry: () => (ready ? controller?.refresh() : undefined) }
}
