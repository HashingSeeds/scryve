import { openDatabaseSync, type SQLiteDatabase } from "expo-sqlite"

import { onStorageClear } from "@/utils/storage"

import {
  LOCAL_COLLECTION_SCOPE,
  type BinderKind,
  type CardDetailUpsert,
  type LocalCardDb,
  type StoredBinder,
  type StoredCardDetailRow,
  type StoredCollectionEntry,
  type StoredGuestDeckRow,
} from "./localDbTypes"

const DATABASE_NAME = "scryve-cards.db"
const SCHEMA_VERSION = 4
const SYNC_STATE_PREFIX = "scryve.collectionSync.v1.state."
const SYNC_OUTBOX_PREFIX = "scryve.collectionSync.v1.outbox."
const SYNC_KEPT_PREFIX = "scryve.collectionSync.v1.kept."
const SYNC_CLAIM_MIGRATED_KEY = "scryve.collectionSync.v1.claimMigrated"

let cachedDb: SQLiteDatabase | undefined
let detailsRevision = 0

function insertBinderRow(db: SQLiteDatabase, ownerScope: string, binder: StoredBinder) {
  db.runSync(
    `INSERT OR REPLACE INTO binders (
      owner_scope, id, kind, name, game, default_set_code, created_at, updated_at, archived_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      ownerScope,
      binder.id,
      binder.kind,
      binder.name,
      binder.game ?? null,
      binder.defaultSetCode ?? null,
      binder.createdAt,
      binder.updatedAt,
      binder.archivedAt ?? null,
    ],
  )
}

function insertCollectionEntryRow(
  db: SQLiteDatabase,
  ownerScope: string,
  entry: StoredCollectionEntry,
) {
  db.runSync(
    `INSERT OR REPLACE INTO collection_entries (
      owner_scope, id, game, card_id, printing_id, name, set_code, collector_number,
      finish, condition, language, edition, quantity, binder_id,
      acquired_cents, notes, image_url, small_image_url, created_at, updated_at, deleted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      ownerScope,
      entry.id,
      entry.game,
      entry.cardId,
      entry.printingId,
      entry.name,
      entry.setCode,
      entry.collectorNumber,
      entry.finish,
      entry.condition,
      entry.language,
      entry.edition ?? null,
      entry.quantity,
      entry.binderId ?? null,
      entry.acquiredCents ?? null,
      entry.notes ?? null,
      entry.imageUrl ?? null,
      entry.smallImageUrl ?? null,
      entry.createdAt,
      entry.updatedAt,
      entry.deletedAt ?? null,
    ],
  )
}

interface LegacySyncInfo {
  stateScopes: string[]
}

function readLegacySyncInfo(db: SQLiteDatabase): LegacySyncInfo {
  const stateRows = db.getAllSync<{ key: string }>(
    "SELECT key FROM kv_entries WHERE substr(key, 1, ?) = ?",
    [SYNC_STATE_PREFIX.length, SYNC_STATE_PREFIX],
  )
  const stateScopes: string[] = []
  for (const { key } of stateRows) {
    const scope = key.slice(SYNC_STATE_PREFIX.length)
    if (scope) stateScopes.push(scope)
  }
  return { stateScopes }
}

/** why: legacy outbox rows cannot prove which account made the edit, since sign-out left the last scope active, so their records land in the signed-out collection for an explicit decision instead of pushing to that account. */
// why: records built from table rows and outbox JSON can order keys differently, so a matching-value comparison must ignore property order.
function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null"
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : 1))
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`
}

function applyLegacyOutboxLocally(db: SQLiteDatabase): Set<string> {
  const edited = new Set<string>()
  const binderTombstones: { id: string; deletedAt: number }[] = []
  const rows = db.getAllSync<{ key: string; value: string }>(
    "SELECT key, value FROM kv_entries WHERE substr(key, 1, ?) = ?",
    [SYNC_OUTBOX_PREFIX.length, SYNC_OUTBOX_PREFIX],
  )
  for (const { value } of rows) {
    let record:
      | ({ type: "collectionEntry" } & StoredCollectionEntry)
      | ({ type: "binder"; deletedAt?: number } & StoredBinder)
    try {
      record = JSON.parse(value)
    } catch {
      // why: a malformed row is unreadable either way, while a write failure below must abort the upgrade so the outbox survives.
      continue
    }
    if (record.type === "collectionEntry") {
      const row = db.getFirstSync<RawCollectionEntryRow>(
        "SELECT * FROM collection_entries WHERE owner_scope = ? AND id = ?",
        [LOCAL_COLLECTION_SCOPE, record.id],
      )
      if (!row) {
        edited.add(`collectionEntry:${record.id}`)
        const { type: _type, ...entry } = record
        insertCollectionEntryRow(db, LOCAL_COLLECTION_SCOPE, entry)
      } else {
        const retained = { type: "collectionEntry" as const, ...hydrateCollectionEntry(row) }
        if (retained.updatedAt < record.updatedAt) {
          edited.add(`collectionEntry:${record.id}`)
          const { type: _type, ...entry } = record
          insertCollectionEntryRow(db, LOCAL_COLLECTION_SCOPE, entry)
        } else if (stableJson(retained) === stableJson(record)) {
          edited.add(`collectionEntry:${record.id}`)
        }
      }
    } else if (record.deletedAt === undefined) {
      const row = db.getFirstSync<RawBinderRow>(
        "SELECT * FROM binders WHERE owner_scope = ? AND id = ?",
        [LOCAL_COLLECTION_SCOPE, record.id],
      )
      if (!row) {
        edited.add(`binder:${record.id}`)
        const { type: _type, deletedAt: _deletedAt, ...binder } = record
        insertBinderRow(db, LOCAL_COLLECTION_SCOPE, binder)
      } else {
        const retained = { type: "binder" as const, ...hydrateBinder(row) }
        if (retained.updatedAt < record.updatedAt) {
          edited.add(`binder:${record.id}`)
          const { type: _type, deletedAt: _deletedAt, ...binder } = record
          insertBinderRow(db, LOCAL_COLLECTION_SCOPE, binder)
        } else if (stableJson(retained) === stableJson(record)) {
          edited.add(`binder:${record.id}`)
        }
      }
    } else {
      binderTombstones.push({ id: record.id, deletedAt: record.updatedAt })
    }
  }
  // why: a deletion queued under one account must beat an older upsert queued under another, or it resurrects a deleted binder.
  for (const tombstone of binderTombstones) {
    const row = db.getFirstSync<{ updated_at: number }>(
      "SELECT updated_at FROM binders WHERE owner_scope = ? AND id = ?",
      [LOCAL_COLLECTION_SCOPE, tombstone.id],
    )
    if (row && row.updated_at <= tombstone.deletedAt) {
      db.runSync("DELETE FROM binders WHERE owner_scope = ? AND id = ?", [
        LOCAL_COLLECTION_SCOPE,
        tombstone.id,
      ])
    }
  }
  db.runSync("DELETE FROM kv_entries WHERE substr(key, 1, ?) = ?", [
    SYNC_OUTBOX_PREFIX.length,
    SYNC_OUTBOX_PREFIX,
  ])
  return edited
}

// why: resetting affected cursors makes each account re-pull only its own server rows into its scope.
function resetSyncedScopeCursors(db: SQLiteDatabase, scopes: readonly string[]) {
  const now = Date.now()
  for (const scope of scopes) {
    db.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `${SYNC_STATE_PREFIX}${scope}`,
      JSON.stringify({ cursor: 0, uploaded: true }),
      now,
    ])
  }
}

function createScopedBindersTable(db: SQLiteDatabase) {
  db.execSync(`
    CREATE TABLE IF NOT EXISTS binders (
      owner_scope TEXT NOT NULL DEFAULT '${LOCAL_COLLECTION_SCOPE}',
      id TEXT NOT NULL,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      game TEXT,
      default_set_code TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      archived_at INTEGER,
      PRIMARY KEY (owner_scope, id)
    );
    CREATE INDEX IF NOT EXISTS idx_binders_scope_kind_updated
      ON binders (owner_scope, kind, updated_at DESC);
  `)
}

function createScopedCollectionEntriesTable(db: SQLiteDatabase) {
  db.execSync(`
    CREATE TABLE IF NOT EXISTS collection_entries (
      owner_scope TEXT NOT NULL DEFAULT '${LOCAL_COLLECTION_SCOPE}',
      id TEXT NOT NULL,
      game TEXT NOT NULL,
      card_id TEXT NOT NULL,
      printing_id TEXT NOT NULL,
      name TEXT NOT NULL,
      set_code TEXT NOT NULL,
      collector_number TEXT NOT NULL,
      finish TEXT NOT NULL,
      condition TEXT NOT NULL,
      language TEXT NOT NULL,
      edition TEXT,
      quantity INTEGER NOT NULL,
      binder_id TEXT,
      acquired_cents INTEGER,
      notes TEXT,
      image_url TEXT,
      small_image_url TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER,
      PRIMARY KEY (owner_scope, id)
    );
    CREATE INDEX IF NOT EXISTS idx_collection_scope_game_card
      ON collection_entries (owner_scope, game, card_id);
    CREATE INDEX IF NOT EXISTS idx_collection_scope_binder
      ON collection_entries (owner_scope, binder_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_collection_scope_printing
      ON collection_entries (owner_scope, game, printing_id, finish, condition, language, binder_id);
  `)
}

function openNativeDb(): SQLiteDatabase {
  if (cachedDb) return cachedDb
  const db = openDatabaseSync(DATABASE_NAME)
  db.execSync("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;")
  const versionRow = db.getFirstSync<{ user_version: number }>("PRAGMA user_version")
  const version = versionRow?.user_version ?? 0
  if (version < SCHEMA_VERSION) {
    db.withTransactionSync(() => {
      db.execSync(`
        CREATE TABLE IF NOT EXISTS kv_entries (
          key TEXT PRIMARY KEY NOT NULL,
          value TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS guest_decks (
          local_id TEXT PRIMARY KEY NOT NULL,
          deck_key TEXT,
          updated_at INTEGER NOT NULL,
          payload TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS guest_deck_meta (
          key TEXT PRIMARY KEY NOT NULL,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS card_details (
          detail_key TEXT PRIMARY KEY NOT NULL,
          payload TEXT NOT NULL,
          accessed_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_card_details_accessed_at
          ON card_details (accessed_at DESC);
      `)
      const binderColumns = db.getAllSync<{ name: string }>("PRAGMA table_info(binders)")
      const entryColumns = db.getAllSync<{ name: string }>("PRAGMA table_info(collection_entries)")
      const hasLegacyBinders =
        binderColumns.length > 0 && !binderColumns.some((col) => col.name === "owner_scope")
      const hasLegacyEntries =
        entryColumns.length > 0 && !entryColumns.some((col) => col.name === "owner_scope")

      const legacySync = hasLegacyBinders || hasLegacyEntries ? readLegacySyncInfo(db) : undefined
      const migratedKeys: string[] = []

      if (hasLegacyBinders && legacySync) {
        db.execSync("ALTER TABLE binders RENAME TO binders_v3")
        createScopedBindersTable(db)
        const rows = db.getAllSync<RawBinderRow>("SELECT * FROM binders_v3")
        for (const row of rows) {
          const binder = hydrateBinder(row)
          if ((binder.kind as string) === "scan_session") binder.kind = "binder"
          // why: the shared table's rows cannot be attributed to an account, so they all land in the signed-out collection while every synced scope rebuilds from its server data and outbox.
          insertBinderRow(db, LOCAL_COLLECTION_SCOPE, binder)
          migratedKeys.push(`binder:${binder.id}`)
        }
        db.execSync("DROP TABLE binders_v3")
      } else {
        createScopedBindersTable(db)
        // why: scan sessions became places; their cards stay where they were scanned.
        db.execSync("UPDATE binders SET kind = 'binder' WHERE kind = 'scan_session'")
      }

      if (hasLegacyEntries && legacySync) {
        db.execSync("ALTER TABLE collection_entries RENAME TO collection_entries_v3")
        createScopedCollectionEntriesTable(db)
        const rows = db.getAllSync<RawCollectionEntryRow>("SELECT * FROM collection_entries_v3")
        for (const row of rows) {
          const entry = hydrateCollectionEntry(row)
          insertCollectionEntryRow(db, LOCAL_COLLECTION_SCOPE, entry)
          migratedKeys.push(`collectionEntry:${entry.id}`)
        }
        db.execSync("DROP TABLE collection_entries_v3")
      } else {
        createScopedCollectionEntriesTable(db)
      }

      if (legacySync) {
        if (legacySync.stateScopes.length > 0) {
          const outboxEdited = applyLegacyOutboxLocally(db)
          resetSyncedScopeCursors(db, legacySync.stateScopes)
          const suppressed = migratedKeys.filter((key) => !outboxEdited.has(key))
          // why: rows migrated beside sync state may already sit on some account's server, so the claim prompt must not offer them; an outbox edit is exactly the unproven case the prompt exists for.
          if (suppressed.length > 0) {
            db.runSync(
              "INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)",
              [SYNC_CLAIM_MIGRATED_KEY, JSON.stringify(suppressed), Date.now()],
            )
          }
        }
        db.runSync("DELETE FROM kv_entries WHERE substr(key, 1, ?) = ?", [
          SYNC_KEPT_PREFIX.length,
          SYNC_KEPT_PREFIX,
        ])
      }

      db.execSync(`PRAGMA user_version = ${SCHEMA_VERSION}`)
    })
  }
  cachedDb = db
  return db
}

interface RawBinderRow {
  id: string
  kind: BinderKind
  name: string
  game: string | null
  default_set_code: string | null
  created_at: number
  updated_at: number
  archived_at: number | null
}

interface RawCollectionEntryRow {
  id: string
  game: string
  card_id: string
  printing_id: string
  name: string
  set_code: string
  collector_number: string
  finish: string
  condition: string
  language: string
  edition: string | null
  quantity: number
  binder_id: string | null
  acquired_cents: number | null
  notes: string | null
  image_url: string | null
  small_image_url: string | null
  created_at: number
  updated_at: number
  deleted_at: number | null
}

function hydrateBinder(row: RawBinderRow): StoredBinder {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    ...(row.game ? { game: row.game } : {}),
    ...(row.default_set_code ? { defaultSetCode: row.default_set_code } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.archived_at !== null ? { archivedAt: row.archived_at } : {}),
  }
}

function hydrateCollectionEntry(row: RawCollectionEntryRow): StoredCollectionEntry {
  return {
    id: row.id,
    game: row.game,
    cardId: row.card_id,
    printingId: row.printing_id,
    name: row.name,
    setCode: row.set_code,
    collectorNumber: row.collector_number,
    finish: row.finish,
    condition: row.condition,
    language: row.language,
    ...(row.edition ? { edition: row.edition } : {}),
    quantity: row.quantity,
    ...(row.binder_id ? { binderId: row.binder_id } : {}),
    ...(row.acquired_cents !== null ? { acquiredCents: row.acquired_cents } : {}),
    ...(row.notes ? { notes: row.notes } : {}),
    ...(row.image_url ? { imageUrl: row.image_url } : {}),
    ...(row.small_image_url ? { smallImageUrl: row.small_image_url } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.deleted_at !== null ? { deletedAt: row.deleted_at } : {}),
  }
}

export function resetLocalCardDbConnection() {
  if (cachedDb) {
    try {
      cachedDb.closeSync()
    } catch {}
    cachedDb = undefined
  }
}

export const localCardDb: LocalCardDb = {
  sharesLegacyStorage: false,
  getKv(key) {
    const row = openNativeDb().getFirstSync<{ value: string }>(
      "SELECT value FROM kv_entries WHERE key = ?",
      [key],
    )
    return row?.value
  },

  setKv(key, value) {
    openNativeDb().runSync(
      "INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)",
      [key, value, Date.now()],
    )
  },

  deleteKv(key) {
    openNativeDb().runSync("DELETE FROM kv_entries WHERE key = ?", [key])
  },

  getAllKvKeys() {
    return openNativeDb()
      .getAllSync<{ key: string }>("SELECT key FROM kv_entries")
      .map((row) => row.key)
  },

  listGuestDecks() {
    return openNativeDb().getAllSync<StoredGuestDeckRow>(
      "SELECT local_id AS localId, payload FROM guest_decks ORDER BY rowid ASC",
    )
  },

  upsertGuestDeck(localId, deckKey, updatedAt, payload) {
    openNativeDb().runSync(
      `INSERT INTO guest_decks (local_id, deck_key, updated_at, payload)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(local_id) DO UPDATE SET
         deck_key = excluded.deck_key,
         updated_at = excluded.updated_at,
         payload = excluded.payload`,
      [localId, deckKey ?? null, updatedAt, payload],
    )
  },

  deleteGuestDeck(localId) {
    openNativeDb().runSync("DELETE FROM guest_decks WHERE local_id = ?", [localId])
  },

  clearGuestDecks() {
    const db = openNativeDb()
    db.withTransactionSync(() => {
      db.runSync("DELETE FROM guest_decks")
      db.runSync("DELETE FROM guest_deck_meta")
    })
  },

  getGuestMeta(key) {
    const row = openNativeDb().getFirstSync<{ value: string }>(
      "SELECT value FROM guest_deck_meta WHERE key = ?",
      [key],
    )
    return row?.value
  },

  setGuestMeta(key, value) {
    openNativeDb().runSync("INSERT OR REPLACE INTO guest_deck_meta (key, value) VALUES (?, ?)", [
      key,
      value,
    ])
  },

  deleteGuestMeta(key) {
    openNativeDb().runSync("DELETE FROM guest_deck_meta WHERE key = ?", [key])
  },

  listCardDetails() {
    return openNativeDb().getAllSync<StoredCardDetailRow>(
      "SELECT detail_key AS key, payload FROM card_details ORDER BY accessed_at ASC, rowid ASC",
    )
  },

  getCardDetail(key) {
    const row = openNativeDb().getFirstSync<{ payload: string }>(
      "SELECT payload FROM card_details WHERE detail_key = ?",
      [key],
    )
    return row?.payload
  },

  upsertCardDetails(entries: readonly CardDetailUpsert[], maxEntries: number) {
    if (entries.length === 0) return
    const db = openNativeDb()
    db.withTransactionSync(() => {
      for (const entry of entries) {
        db.runSync(
          "INSERT OR REPLACE INTO card_details (detail_key, payload, accessed_at) VALUES (?, ?, ?)",
          [entry.key, entry.payload, entry.accessedAt],
        )
      }
      db.runSync(
        `DELETE FROM card_details
         WHERE detail_key IN (
           SELECT detail_key FROM card_details
           ORDER BY accessed_at DESC, rowid DESC
           LIMIT -1 OFFSET ?
         )`,
        [maxEntries],
      )
    })
    detailsRevision += 1
  },

  clearCardDetails() {
    openNativeDb().runSync("DELETE FROM card_details")
    detailsRevision += 1
  },

  cardDetailsRevision() {
    return detailsRevision
  },

  listBinders(kind, ownerScope = LOCAL_COLLECTION_SCOPE) {
    const db = openNativeDb()
    const rows = kind
      ? db.getAllSync<RawBinderRow>(
          "SELECT * FROM binders WHERE owner_scope = ? AND kind = ? AND archived_at IS NULL ORDER BY updated_at DESC",
          [ownerScope, kind],
        )
      : db.getAllSync<RawBinderRow>(
          "SELECT * FROM binders WHERE owner_scope = ? AND archived_at IS NULL ORDER BY updated_at DESC",
          [ownerScope],
        )
    return rows.map(hydrateBinder)
  },

  upsertBinder(binder, ownerScope = LOCAL_COLLECTION_SCOPE) {
    insertBinderRow(openNativeDb(), ownerScope, binder)
  },

  deleteBinder(id, ownerScope = LOCAL_COLLECTION_SCOPE) {
    openNativeDb().runSync("DELETE FROM binders WHERE owner_scope = ? AND id = ?", [ownerScope, id])
  },

  listCollectionEntries(filter = {}) {
    const ownerScope = filter.ownerScope ?? LOCAL_COLLECTION_SCOPE
    const clauses: string[] = ["owner_scope = ?"]
    const params: (string | number)[] = [ownerScope]
    if (!filter.includeDeleted) clauses.push("deleted_at IS NULL")
    if (filter.game) {
      clauses.push("game = ?")
      params.push(filter.game)
    }
    if (filter.binderId === null) {
      clauses.push("binder_id IS NULL")
    } else if (filter.binderId !== undefined) {
      clauses.push("binder_id = ?")
      params.push(filter.binderId)
    }
    if (filter.cardId) {
      clauses.push("card_id = ?")
      params.push(filter.cardId)
    }
    const where = `WHERE ${clauses.join(" AND ")}`
    return openNativeDb()
      .getAllSync<RawCollectionEntryRow>(
        `SELECT * FROM collection_entries ${where} ORDER BY updated_at DESC`,
        params,
      )
      .map(hydrateCollectionEntry)
  },

  getCollectionEntry(id, options = {}) {
    const ownerScope = options.ownerScope ?? LOCAL_COLLECTION_SCOPE
    const row = openNativeDb().getFirstSync<RawCollectionEntryRow>(
      options.includeDeleted
        ? "SELECT * FROM collection_entries WHERE owner_scope = ? AND id = ?"
        : "SELECT * FROM collection_entries WHERE owner_scope = ? AND id = ? AND deleted_at IS NULL",
      [ownerScope, id],
    )
    return row ? hydrateCollectionEntry(row) : undefined
  },

  upsertCollectionEntry(entry, ownerScope = LOCAL_COLLECTION_SCOPE) {
    insertCollectionEntryRow(openNativeDb(), ownerScope, entry)
  },

  upsertCollectionEntries(entries, ownerScope = LOCAL_COLLECTION_SCOPE) {
    if (entries.length === 0) return
    const db = openNativeDb()
    db.withTransactionSync(() => {
      for (const entry of entries) {
        insertCollectionEntryRow(db, ownerScope, entry)
      }
    })
  },

  deleteCollectionEntry(id, deletedAt, ownerScope = LOCAL_COLLECTION_SCOPE) {
    openNativeDb().runSync(
      "UPDATE collection_entries SET deleted_at = ?, updated_at = ? WHERE owner_scope = ? AND id = ?",
      [deletedAt, deletedAt, ownerScope, id],
    )
  },

  ownedQuantitiesByCardId(game, cardIds, ownerScope = LOCAL_COLLECTION_SCOPE) {
    const counts = new Map<string, number>()
    const unique = [...new Set(cardIds)]
    if (unique.length === 0) return counts
    const db = openNativeDb()
    const chunkSize = 400
    for (let offset = 0; offset < unique.length; offset += chunkSize) {
      const slice = unique.slice(offset, offset + chunkSize)
      const placeholders = slice.map(() => "?").join(",")
      const rows = db.getAllSync<{ card_id: string; total: number }>(
        `SELECT card_id, SUM(quantity) AS total
         FROM collection_entries
         WHERE owner_scope = ?
           AND game = ?
           AND deleted_at IS NULL
           AND card_id IN (${placeholders})
         GROUP BY card_id`,
        [ownerScope, game, ...slice],
      )
      for (const row of rows) counts.set(row.card_id, row.total)
    }
    return counts
  },

  moveCollectionScope(fromScope, toScope, options = {}) {
    if (fromScope === toScope) return false
    let moved = false
    this.transaction(() => {
      const db = openNativeDb()
      const binders = db.getAllSync<RawBinderRow>(
        options.includeDeleted
          ? "SELECT * FROM binders WHERE owner_scope = ?"
          : "SELECT * FROM binders WHERE owner_scope = ? AND archived_at IS NULL",
        [fromScope],
      )
      for (const row of binders) {
        const existing = db.getFirstSync<{ updated_at: number }>(
          "SELECT updated_at FROM binders WHERE owner_scope = ? AND id = ?",
          [toScope, row.id],
        )
        if (!existing || row.updated_at > existing.updated_at) {
          insertBinderRow(db, toScope, hydrateBinder(row))
        }
      }
      if (binders.length > 0) {
        db.runSync(
          options.includeDeleted
            ? "DELETE FROM binders WHERE owner_scope = ?"
            : "DELETE FROM binders WHERE owner_scope = ? AND archived_at IS NULL",
          [fromScope],
        )
        moved = true
      }

      const entries = db.getAllSync<RawCollectionEntryRow>(
        options.includeDeleted
          ? "SELECT * FROM collection_entries WHERE owner_scope = ?"
          : "SELECT * FROM collection_entries WHERE owner_scope = ? AND deleted_at IS NULL",
        [fromScope],
      )
      for (const row of entries) {
        const existing = db.getFirstSync<{ updated_at: number }>(
          "SELECT updated_at FROM collection_entries WHERE owner_scope = ? AND id = ?",
          [toScope, row.id],
        )
        if (!existing || row.updated_at > existing.updated_at) {
          insertCollectionEntryRow(db, toScope, hydrateCollectionEntry(row))
        }
      }
      if (entries.length > 0) {
        db.runSync(
          options.includeDeleted
            ? "DELETE FROM collection_entries WHERE owner_scope = ?"
            : "DELETE FROM collection_entries WHERE owner_scope = ? AND deleted_at IS NULL",
          [fromScope],
        )
        moved = true
      }
    })
    return moved
  },

  transaction(run) {
    const db = openNativeDb()
    if (db.isInTransactionSync()) {
      run()
      return
    }
    db.withTransactionSync(run)
  },

  clearAll() {
    const db = openNativeDb()
    db.withTransactionSync(() => {
      db.runSync("DELETE FROM kv_entries")
      db.runSync("DELETE FROM guest_decks")
      db.runSync("DELETE FROM guest_deck_meta")
      db.runSync("DELETE FROM card_details")
      db.runSync("DELETE FROM collection_entries")
      db.runSync("DELETE FROM binders")
    })
    detailsRevision += 1
  },
}

onStorageClear(() => {
  localCardDb.clearAll()
})
