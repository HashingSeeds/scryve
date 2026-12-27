export const LOCAL_COLLECTION_SCOPE = "local"
export const LEGACY_COLLECTION_SCOPE = ""

export interface StoredGuestDeckRow {
  localId: string
  payload: string
}

export interface StoredCardDetailRow {
  key: string
  payload: string
}

export interface CardDetailUpsert {
  key: string
  payload: string
  accessedAt: number
}

export type BinderKind = "binder" | "deck" | "trade_list" | "want_list"

export interface StoredBinder {
  id: string
  kind: BinderKind
  name: string
  game?: string
  defaultSetCode?: string
  createdAt: number
  updatedAt: number
  archivedAt?: number
}

export interface StoredCollectionEntry {
  id: string
  game: string
  cardId: string
  printingId: string
  printingUnconfirmed?: boolean
  name: string
  setCode: string
  collectorNumber: string
  finish: string
  condition: string
  language: string
  edition?: string
  quantity: number
  binderId?: string
  acquiredCents?: number
  notes?: string
  imageUrl?: string
  smallImageUrl?: string
  createdAt: number
  updatedAt: number
  deletedAt?: number
}

export interface PricedCollectionEntry {
  entry: StoredCollectionEntry
  retailCents: number
  /** why: another store's price for a card TCGplayer has none for, whether or not `retailCents` counts it. */
  otherCents: number
  buylistCents: number
}

export interface OwnedPrinting {
  entry: Pick<
    StoredCollectionEntry,
    "name" | "cardId" | "printingId" | "setCode" | "collectorNumber"
  >
  retailCents: number
}

export type PriceGroup = Pick<
  StoredCollectionEntry,
  "printingId" | "finish" | "condition" | "language"
>

export interface CollectionPlaceKey {
  game: string
  binderId?: string
}

export interface CollectionPlaceTotal extends CollectionPlaceKey {
  entries: number
  cards: number
  unconfirmedCards: number
  retailCents: number
  otherCards: number
  otherCents: number
  buylistCents: number
}

export interface CollectionPageQuery {
  places: readonly CollectionPlaceKey[]
  sort: "value" | "valueLow" | "name" | "recent"
  names?: readonly string[]
  nameContains?: string
  /** why: a card without a price matches no price range, so `min` is at least 1. */
  retailCents?: { min: number; max: number }
  unconfirmedOnly?: boolean
  offset: number
  limit: number
}

export interface MovedCards {
  binders: StoredBinder[]
  entries: StoredCollectionEntry[]
}

export interface UnclaimedCards {
  cards: number
  /** why: `afterMove` runs inside the batch's transaction, so a moved card and its queued upload are saved together. Returns whether more are left. */
  moveBatch(toScope: string, limit: number, afterMove: (moved: MovedCards) => void): boolean
  decline(): void
}

export const CLAIM_SETTLED_PREFIX = "scryve.collectionSync.v1.claimSettled."

export interface ClaimKeys {
  declined: string
  migrated?: string
  /** why: says this account has decided about every signed-out card. The database clears it when one is added, even by an older app version. */
  settled: string
}

export interface LocalCardDb {
  readonly sharesLegacyStorage: boolean
  getKv(key: string): string | undefined
  setKv(key: string, value: string): void
  deleteKv(key: string): void
  getAllKvKeys(): string[]
  listKvKeysByPrefix(prefix: string, limit?: number): string[]
  listGuestDecks(): StoredGuestDeckRow[]
  upsertGuestDeck(
    localId: string,
    deckKey: string | undefined,
    updatedAt: number,
    payload: string,
  ): void
  deleteGuestDeck(localId: string): void
  clearGuestDecks(): void
  getGuestMeta(key: string): string | undefined
  setGuestMeta(key: string, value: string): void
  deleteGuestMeta(key: string): void
  listCardDetails(): StoredCardDetailRow[]
  getCardDetail(key: string): string | undefined
  upsertCardDetails(entries: readonly CardDetailUpsert[], maxEntries: number): void
  clearCardDetails(): void
  cardDetailsRevision(): number
  listBinders(kind?: BinderKind, ownerScope?: string): StoredBinder[]
  getBinder(id: string, ownerScope?: string): StoredBinder | undefined
  upsertBinder(binder: StoredBinder, ownerScope?: string): void
  deleteBinder(id: string, ownerScope?: string): void
  listCollectionEntries(filter?: {
    game?: string
    binderId?: string | null
    cardId?: string
    includeDeleted?: boolean
    ownerScope?: string
  }): StoredCollectionEntry[]
  listStoredEntriesById(ownerScope: string, afterId: string, limit: number): StoredCollectionEntry[]
  unclaimedCards(keys: ClaimKeys): UnclaimedCards
  findCollectionEntries(
    game: string,
    by: "cardId" | "printingId",
    ids: readonly string[],
    ownerScope?: string,
  ): StoredCollectionEntry[]
  getCollectionEntry(
    id: string,
    options?: { includeDeleted?: boolean; ownerScope?: string },
  ): StoredCollectionEntry | undefined
  upsertCollectionEntry(entry: StoredCollectionEntry, ownerScope?: string): void
  upsertCollectionEntries(entries: readonly StoredCollectionEntry[], ownerScope?: string): void
  deleteCollectionEntry(id: string, deletedAt: number, ownerScope?: string): void
  /** why: an adopted row leaves the signed-out scope with its content moved to the account, so it is removed outright instead of tombstoned. */
  dropCollectionEntry(id: string, ownerScope?: string): void
  ownedQuantitiesByCardId(
    game: string,
    cardIds: readonly string[],
    ownerScope?: string,
  ): Map<string, number>
  moveCollectionScope(
    fromScope: string,
    toScope: string,
    options?: { includeDeleted?: boolean },
  ): boolean
  getTransferReceipt(opId: string): string | undefined
  setTransferReceipt(opId: string, resultJson: string, createdAt?: number): void
  deleteTransferReceipt(opId: string): void
  transaction(run: () => void): void
  clearAll(): void
}
