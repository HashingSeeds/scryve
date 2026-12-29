import { openDatabaseSync, type SQLiteDatabase } from "expo-sqlite"

import { onStorageClear } from "@/utils/storage"

import { collectionNameKey } from "./collectionNameKey"
import {
  CLAIM_SETTLED_PREFIX,
  LOCAL_COLLECTION_SCOPE,
  type BinderKind,
  type CardDetailUpsert,
  type CollectionPageQuery,
  type CollectionPlaceTotal,
  type LocalCardDb,
  type OwnedPrinting,
  type PriceGroup,
  type PricedCollectionEntry,
  type StoredBinder,
  type StoredCardDetailRow,
  type StoredCollectionEntry,
  type StoredGuestDeckRow,
} from "./localDbTypes"

const DATABASE_NAME = "scryve-cards.db"
const SCHEMA_VERSION = 8
const MAX_TRANSFER_RECEIPTS = 128
const SYNC_STATE_PREFIX = "scryve.collectionSync.v1.state."
const SYNC_OUTBOX_PREFIX = "scryve.collectionSync.v1.outbox."
const SYNC_KEPT_PREFIX = "scryve.collectionSync.v1.kept."
const SYNC_CLAIM_MIGRATED_KEY = "scryve.collectionSync.v1.claimMigrated"

let cachedDb: SQLiteDatabase | undefined
let detailsRevision = 0
let decidedKeysFor: object | undefined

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

const ENTRY_COLUMNS = [
  "owner_scope",
  "id",
  "game",
  "card_id",
  "printing_id",
  "printing_unconfirmed",
  "name",
  "set_code",
  "collector_number",
  "finish",
  "condition",
  "language",
  "edition",
  "quantity",
  "binder_id",
  "acquired_cents",
  "notes",
  "image_url",
  "small_image_url",
  "created_at",
  "updated_at",
  "deleted_at",
  "name_key",
]
const SAME_PRICE = [
  "game",
  "printing_id",
  "printing_unconfirmed",
  "finish",
  "condition",
  "language",
]
  .map((column) => `${column} = excluded.${column}`)
  .join(" AND ")

// why: INSERT OR REPLACE skips the delete triggers that keep the totals right. A row keeps its price until what it is priced by changes.
const UPSERT_ENTRY_SQL = `INSERT INTO collection_entries (${ENTRY_COLUMNS.join(",")})
  VALUES (${ENTRY_COLUMNS.map(() => "?").join(",")})
  ON CONFLICT (owner_scope, id) DO UPDATE SET
    priced = priced AND ${SAME_PRICE},
    retail_cents = iif(${SAME_PRICE}, retail_cents, 0),
    buylist_cents = iif(${SAME_PRICE}, buylist_cents, 0),
    other_cents = iif(${SAME_PRICE}, other_cents, 0),
    ${ENTRY_COLUMNS.slice(2)
      .map((column) => `${column} = excluded.${column}`)
      .join(",")}`

function insertCollectionEntryRow(
  db: SQLiteDatabase,
  ownerScope: string,
  entry: StoredCollectionEntry,
) {
  db.runSync(UPSERT_ENTRY_SQL, [
    ownerScope,
    entry.id,
    entry.game,
    entry.cardId,
    entry.printingId,
    entry.printingUnconfirmed ? 1 : 0,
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
    collectionNameKey(entry.name),
  ])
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

function normalizeLegacyBinder(binder: StoredBinder): StoredBinder {
  const kind = ((binder.kind as string) === "scan_session" ? "binder" : binder.kind) as BinderKind
  return {
    id: binder.id,
    kind,
    name: binder.name,
    ...(binder.game ? { game: binder.game } : {}),
    ...(binder.defaultSetCode ? { defaultSetCode: binder.defaultSetCode } : {}),
    createdAt: binder.createdAt,
    updatedAt: binder.updatedAt,
    ...(binder.archivedAt !== undefined && binder.archivedAt !== null
      ? { archivedAt: binder.archivedAt }
      : {}),
  }
}

function normalizeLegacyEntry(entry: StoredCollectionEntry): StoredCollectionEntry {
  return {
    id: entry.id,
    game: entry.game,
    cardId: entry.cardId,
    printingId: entry.printingId,
    name: entry.name,
    setCode: entry.setCode,
    collectorNumber: entry.collectorNumber,
    finish: entry.finish,
    condition: entry.condition,
    language: entry.language,
    ...(entry.edition ? { edition: entry.edition } : {}),
    quantity: entry.quantity,
    ...(entry.binderId ? { binderId: entry.binderId } : {}),
    ...(entry.acquiredCents !== undefined && entry.acquiredCents !== null
      ? { acquiredCents: entry.acquiredCents }
      : {}),
    ...(entry.notes ? { notes: entry.notes } : {}),
    ...(entry.imageUrl ? { imageUrl: entry.imageUrl } : {}),
    ...(entry.smallImageUrl ? { smallImageUrl: entry.smallImageUrl } : {}),
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    ...(entry.deletedAt !== undefined && entry.deletedAt !== null
      ? { deletedAt: entry.deletedAt }
      : {}),
  }
}

/** why: legacy outbox rows cannot prove which account made the edit, since sign-out left the last scope active, so their records land in the signed-out collection for an explicit decision instead of pushing to that account. */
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
      continue
    }
    if (record.type === "collectionEntry") {
      const { type: _type, ...rawEntry } = record
      const entry = normalizeLegacyEntry(rawEntry)
      const normalized = { type: "collectionEntry" as const, ...entry }
      const row = db.getFirstSync<RawCollectionEntryRow>(
        "SELECT * FROM collection_entries WHERE owner_scope = ? AND id = ?",
        [LOCAL_COLLECTION_SCOPE, entry.id],
      )
      if (!row) {
        edited.add(`collectionEntry:${entry.id}`)
        insertCollectionEntryRow(db, LOCAL_COLLECTION_SCOPE, entry)
      } else {
        const retained = { type: "collectionEntry" as const, ...hydrateCollectionEntry(row) }
        if (retained.updatedAt < entry.updatedAt) {
          edited.add(`collectionEntry:${entry.id}`)
          insertCollectionEntryRow(db, LOCAL_COLLECTION_SCOPE, entry)
        } else if (stableJson(retained) === stableJson(normalized)) {
          edited.add(`collectionEntry:${entry.id}`)
        }
      }
    } else if (record.deletedAt === undefined) {
      const { type: _type, deletedAt: _deletedAt, ...rawBinder } = record
      const binder = normalizeLegacyBinder(rawBinder)
      const normalized = { type: "binder" as const, ...binder }
      const row = db.getFirstSync<RawBinderRow>(
        "SELECT * FROM binders WHERE owner_scope = ? AND id = ?",
        [LOCAL_COLLECTION_SCOPE, binder.id],
      )
      if (!row) {
        edited.add(`binder:${binder.id}`)
        insertBinderRow(db, LOCAL_COLLECTION_SCOPE, binder)
      } else {
        const retained = { type: "binder" as const, ...hydrateBinder(row) }
        if (retained.updatedAt < binder.updatedAt) {
          edited.add(`binder:${binder.id}`)
          insertBinderRow(db, LOCAL_COLLECTION_SCOPE, binder)
        } else if (stableJson(retained) === stableJson(normalized)) {
          edited.add(`binder:${binder.id}`)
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

// why: resetting affected cursors makes each account re-pull only its own server rows into its scope without marking never-synced free accounts as uploaded.
function resetSyncedScopeCursors(db: SQLiteDatabase, scopes: readonly string[]) {
  const now = Date.now()
  for (const scope of scopes) {
    const key = `${SYNC_STATE_PREFIX}${scope}`
    const row = db.getFirstSync<{ value: string }>("SELECT value FROM kv_entries WHERE key = ?", [
      key,
    ])
    let wasSynced = false
    if (row) {
      try {
        const parsed = JSON.parse(row.value) as { cursor?: number; uploaded?: boolean }
        wasSynced = Boolean(
          parsed.uploaded || (typeof parsed.cursor === "number" && parsed.cursor > 0),
        )
      } catch {
        wasSynced = false
      }
    }
    db.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      key,
      JSON.stringify({ cursor: 0, uploaded: wasSynced }),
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
      printing_unconfirmed INTEGER NOT NULL DEFAULT 0,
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
      name_key TEXT NOT NULL DEFAULT '',
      retail_cents INTEGER NOT NULL DEFAULT 0,
      buylist_cents INTEGER NOT NULL DEFAULT 0,
      other_cents INTEGER NOT NULL DEFAULT 0,
      priced INTEGER NOT NULL DEFAULT 0,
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

const UNCLAIMED_BINDER = `owner_scope = '${LOCAL_COLLECTION_SCOPE}' AND archived_at IS NULL
  AND 'binder:' || id NOT IN (SELECT key FROM temp.decided_keys)`
const UNCLAIMED_ENTRY = `owner_scope = '${LOCAL_COLLECTION_SCOPE}' AND deleted_at IS NULL
  AND 'collectionEntry:' || id NOT IN (SELECT key FROM temp.decided_keys)`

const MOVED_COLUMNS = [...ENTRY_COLUMNS, "retail_cents", "buylist_cents", "other_cents", "priced"]
const MOVED_VALUES: Record<string, string> = {
  owner_scope: "?1",
  // why: the account may have been priced from a newer catalog than the signed-out collection was.
  priced: "0",
  // why: a card whose binder is not in the account would point at nothing, so it lands in Unsorted.
  binder_id: `(SELECT id FROM binders
    WHERE owner_scope = ?1 AND id = source.binder_id AND archived_at IS NULL)`,
}

const CLEAR_SETTLED = `DELETE FROM kv_entries
  WHERE key >= '${CLAIM_SETTLED_PREFIX}' AND key < '${kvPrefixUpperBound(CLAIM_SETTLED_PREFIX)}';`
const CLAIM_REOPENED_TRIGGERS = `
  CREATE TRIGGER IF NOT EXISTS collection_claim_card_added AFTER INSERT ON collection_entries
    WHEN NEW.owner_scope = '${LOCAL_COLLECTION_SCOPE}' BEGIN ${CLEAR_SETTLED} END;
  CREATE TRIGGER IF NOT EXISTS collection_claim_card_restored
    AFTER UPDATE OF deleted_at ON collection_entries
    WHEN NEW.owner_scope = '${LOCAL_COLLECTION_SCOPE}'
      AND NEW.deleted_at IS NULL AND OLD.deleted_at IS NOT NULL BEGIN ${CLEAR_SETTLED} END;
`

const STACK_VALUE = "(retail_cents * quantity)"
const SORT_ORDER = {
  value: `${STACK_VALUE} DESC, name_key, id`,
  valueLow: `(retail_cents = 0), ${STACK_VALUE}, name_key, id`,
  name: "name_key, id",
  recent: "updated_at DESC, id",
} as const satisfies Record<CollectionPageQuery["sort"], string>

function totalsDelta(row: "NEW" | "OLD", sign: "" | "-") {
  return `
    INSERT INTO collection_totals (owner_scope, game, binder_id, entries, cards, retail_cents, buylist_cents)
    SELECT ${row}.owner_scope, ${row}.game, ifnull(${row}.binder_id, ''), ${sign}1, ${sign}${row}.quantity,
      ${sign}${row}.quantity * ${row}.retail_cents, ${sign}${row}.quantity * ${row}.buylist_cents
    WHERE ${row}.deleted_at IS NULL
    ON CONFLICT DO UPDATE SET
      entries = entries + excluded.entries,
      cards = cards + excluded.cards,
      retail_cents = retail_cents + excluded.retail_cents,
      buylist_cents = buylist_cents + excluded.buylist_cents;`
}

function namesDelta(row: "NEW" | "OLD", sign: "" | "-") {
  return `
    INSERT INTO collection_names (owner_scope, game, name_key, name, entries)
    SELECT ${row}.owner_scope, ${row}.game, ${row}.name_key, ${row}.name, ${sign}1
    WHERE ${row}.deleted_at IS NULL
    ON CONFLICT DO UPDATE SET entries = entries + excluded.entries;`
}

function createCollectionReadModel(db: SQLiteDatabase) {
  const columns = db.getAllSync<{ name: string }>("PRAGMA table_info(collection_entries)")
  if (!columns.some((column) => column.name === "name_key")) {
    db.execSync(`
      ALTER TABLE collection_entries ADD COLUMN name_key TEXT NOT NULL DEFAULT '';
      ALTER TABLE collection_entries ADD COLUMN retail_cents INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE collection_entries ADD COLUMN buylist_cents INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE collection_entries ADD COLUMN priced INTEGER NOT NULL DEFAULT 0;
    `)
  }
  if (!columns.some((column) => column.name === "printing_unconfirmed"))
    db.execSync(
      "ALTER TABLE collection_entries ADD COLUMN printing_unconfirmed INTEGER NOT NULL DEFAULT 0",
    )
  if (!columns.some((column) => column.name === "other_cents"))
    db.execSync("ALTER TABLE collection_entries ADD COLUMN other_cents INTEGER NOT NULL DEFAULT 0")
  // why: SQLite's lower() only folds ASCII.
  for (const row of db.getAllSync<{ rowid: number; name: string }>(
    "SELECT rowid, name FROM collection_entries WHERE name_key = '' AND name GLOB '*[^ -~]*'",
  ))
    db.runSync("UPDATE collection_entries SET name_key = ? WHERE rowid = ?", [
      collectionNameKey(row.name),
      row.rowid,
    ])
  db.execSync("UPDATE collection_entries SET name_key = lower(name) WHERE name_key = ''")
  const sortIndexes = Object.entries(SORT_ORDER)
    .map(
      ([sort, order]) => `
    CREATE INDEX IF NOT EXISTS idx_collection_sort_${sort}
      ON collection_entries (owner_scope, game, binder_id, ${order}, retail_cents) WHERE deleted_at IS NULL;`,
    )
    .join("")
  db.execSync(`
    ${sortIndexes}
    CREATE INDEX IF NOT EXISTS idx_collection_unpriced
      ON collection_entries (owner_scope, game) WHERE priced = 0;
    CREATE INDEX IF NOT EXISTS idx_collection_unconfirmed
      ON collection_entries (owner_scope, game, binder_id)
      WHERE printing_unconfirmed = 1 AND deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_collection_other_store
      ON collection_entries (owner_scope, game, binder_id, quantity, other_cents)
      WHERE other_cents > 0 AND deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_collection_unkeyed
      ON collection_entries (name) WHERE name_key = '';
    CREATE TABLE IF NOT EXISTS collection_pricing (
      owner_scope TEXT NOT NULL,
      game TEXT NOT NULL,
      revision TEXT NOT NULL,
      PRIMARY KEY (owner_scope, game)
    ) WITHOUT ROWID;
    DELETE FROM collection_pricing;
    DROP TABLE IF EXISTS collection_totals;
    CREATE TABLE collection_totals (
      owner_scope TEXT NOT NULL,
      game TEXT NOT NULL,
      binder_id TEXT NOT NULL,
      entries INTEGER NOT NULL,
      cards INTEGER NOT NULL,
      retail_cents INTEGER NOT NULL,
      buylist_cents INTEGER NOT NULL,
      PRIMARY KEY (owner_scope, game, binder_id)
    ) WITHOUT ROWID;
    INSERT INTO collection_totals
      SELECT owner_scope, game, ifnull(binder_id, ''), count(*), sum(quantity),
        sum(quantity * retail_cents), sum(quantity * buylist_cents)
      FROM collection_entries WHERE deleted_at IS NULL GROUP BY 1, 2, 3;
    DROP TABLE IF EXISTS collection_names;
    CREATE TABLE collection_names (
      owner_scope TEXT NOT NULL,
      game TEXT NOT NULL,
      name_key TEXT NOT NULL,
      name TEXT NOT NULL,
      entries INTEGER NOT NULL,
      PRIMARY KEY (owner_scope, game, name_key, name)
    ) WITHOUT ROWID;
    INSERT INTO collection_names
      SELECT owner_scope, game, name_key, name, count(*)
      FROM collection_entries WHERE deleted_at IS NULL GROUP BY 1, 2, 3, 4;
    CREATE TRIGGER IF NOT EXISTS collection_entry_added AFTER INSERT ON collection_entries BEGIN
      ${totalsDelta("NEW", "")}
      ${namesDelta("NEW", "")}
    END;
    CREATE TRIGGER IF NOT EXISTS collection_entry_removed AFTER DELETE ON collection_entries BEGIN
      ${totalsDelta("OLD", "-")}
      ${namesDelta("OLD", "-")}
    END;
    CREATE TRIGGER IF NOT EXISTS collection_entry_counted
      AFTER UPDATE OF game, binder_id, quantity, retail_cents, buylist_cents, deleted_at ON collection_entries BEGIN
      ${totalsDelta("OLD", "-")}
      ${totalsDelta("NEW", "")}
    END;
    CREATE TRIGGER IF NOT EXISTS collection_entry_named
      AFTER UPDATE OF game, name, deleted_at ON collection_entries
      WHEN OLD.name IS NOT NEW.name OR OLD.game IS NOT NEW.game OR OLD.deleted_at IS NOT NEW.deleted_at BEGIN
      ${namesDelta("OLD", "-")}
      ${namesDelta("NEW", "")}
    END;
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
        CREATE TABLE IF NOT EXISTS transfer_receipts (
          op_id TEXT PRIMARY KEY NOT NULL,
          result_json TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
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
          const binder = normalizeLegacyBinder(hydrateBinder(row))
          // why: v3 left active sync state set after sign-out, so shared rows have ambiguous ownership and stay local until an explicit claim.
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
          // why: rows migrated beside sync state may already sit on some account's server, so the claim prompt must not offer them to active Pro sync; an outbox edit is unproven and stays claimable immediately.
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

      createCollectionReadModel(db)
      db.execSync(`PRAGMA user_version = ${SCHEMA_VERSION}`)
    })
  }
  // why: an older bundle, after a rollback or leaving beta, writes rows without a name key and miscounts the totals.
  const writtenByOlderApp = db.getFirstSync(
    "SELECT 1 FROM collection_entries WHERE name_key = '' AND name > '' LIMIT 1",
  )
  if (writtenByOlderApp) db.withTransactionSync(() => createCollectionReadModel(db))
  // why: an older bundle also prices guessed printings, and the saved price revision would keep those prices.
  db.execSync(`
    UPDATE collection_entries SET retail_cents = 0, buylist_cents = 0
    WHERE printing_unconfirmed = 1 AND deleted_at IS NULL AND (retail_cents <> 0 OR buylist_cents <> 0)
  `)
  db.execSync(CLAIM_REOPENED_TRIGGERS)
  // why: an older bundle's INSERT OR REPLACE skips the delete trigger, so the row it replaces would stay in the totals even after that bundle deletes it.
  db.execSync(`
    CREATE TRIGGER IF NOT EXISTS collection_entry_replaced BEFORE INSERT ON collection_entries
      WHEN NEW.name_key = '' BEGIN
      DELETE FROM collection_entries WHERE owner_scope = NEW.owner_scope AND id = NEW.id;
    END;
  `)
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
  printing_unconfirmed: number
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
    ...(row.printing_unconfirmed ? { printingUnconfirmed: true } : {}),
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

function kvPrefixUpperBound(prefix: string): string | undefined {
  if (!prefix) return undefined
  const code = prefix.charCodeAt(prefix.length - 1)
  if (code < 0xd7ff || (code >= 0xe000 && code < 0xffff)) {
    return prefix.slice(0, -1) + String.fromCharCode(code + 1)
  }
  return undefined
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

  listKvKeysByPrefix(prefix, limit) {
    if (limit !== undefined && limit <= 0) return []
    const max = limit !== undefined ? Math.floor(limit) : -1
    const db = openNativeDb()
    const upperBound = kvPrefixUpperBound(prefix)
    if (upperBound) {
      return db
        .getAllSync<{ key: string }>(
          "SELECT key FROM kv_entries WHERE key >= ? AND key < ? ORDER BY key ASC LIMIT ?",
          [prefix, upperBound, max],
        )
        .map((row) => row.key)
    }
    return db
      .getAllSync<{ key: string }>(
        "SELECT key FROM kv_entries WHERE key >= ? ORDER BY key ASC LIMIT ?",
        [prefix, max],
      )
      .map((row) => row.key)
      .filter((key) => key.startsWith(prefix))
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

  getBinder(id, ownerScope = LOCAL_COLLECTION_SCOPE) {
    const row = openNativeDb().getFirstSync<RawBinderRow>(
      "SELECT * FROM binders WHERE owner_scope = ? AND id = ? AND archived_at IS NULL",
      [ownerScope, id],
    )
    return row ? hydrateBinder(row) : undefined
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
    // why: with a card given, the unary pluses keep SQLite on the card index instead of walking a whole place.
    const binderColumn = filter.cardId ? "+binder_id" : "binder_id"
    const updatedColumn = filter.cardId ? "+updated_at" : "updated_at"
    if (filter.binderId === null) {
      clauses.push(`${binderColumn} IS NULL`)
    } else if (filter.binderId !== undefined) {
      clauses.push(`${binderColumn} = ?`)
      params.push(filter.binderId)
    }
    if (filter.cardId) {
      clauses.push("card_id = ?")
      params.push(filter.cardId)
    }
    const where = `WHERE ${clauses.join(" AND ")}`
    return openNativeDb()
      .getAllSync<RawCollectionEntryRow>(
        `SELECT * FROM collection_entries ${where} ORDER BY ${updatedColumn} DESC`,
        params,
      )
      .map(hydrateCollectionEntry)
  },

  listStoredEntriesById(ownerScope, afterId, limit) {
    return openNativeDb()
      .getAllSync<RawCollectionEntryRow>(
        "SELECT * FROM collection_entries WHERE owner_scope = ? AND id > ? ORDER BY id LIMIT ?",
        [ownerScope, afterId, limit],
      )
      .map(hydrateCollectionEntry)
  },

  // why: a shop's signed-out collection holds 500,000 rows; reading them all into JS killed the app on every signed-in launch.
  unclaimedCards({ declined, migrated, settled }) {
    const db = openNativeDb()
    // why: at 500,000 declined cards, checking the list took 6 seconds of every signed-in launch.
    if (migrated && this.getKv(settled)) return { cards: 0, moveBatch: () => false, decline() {} }
    const offer = {}
    // why: offers share one temp table, so an older offer that carries on after a newer one has to put its own exclusions back or it moves cards it never offered.
    const applyOwnExclusions = () => {
      if (decidedKeysFor === offer) return
      db.execSync(`
        CREATE TEMP TABLE IF NOT EXISTS decided_keys (key TEXT PRIMARY KEY NOT NULL) WITHOUT ROWID;
        DELETE FROM temp.decided_keys;
      `)
      db.runSync(
        `INSERT OR IGNORE INTO temp.decided_keys
         SELECT item.value FROM kv_entries, json_each(kv_entries.value) AS item
         WHERE kv_entries.key IN (?, ?)`,
        [declined, migrated ?? null],
      )
      decidedKeysFor = offer
    }
    applyOwnExclusions()
    // why: adding up every row froze a phone for 2 seconds per sign-in at 500,000 entries.
    const cards =
      db.getFirstSync<{ cards: number }>(
        `SELECT
           (SELECT ifnull(sum(cards), 0) FROM collection_totals WHERE owner_scope = ?1)
           - (SELECT ifnull(sum(quantity), 0) FROM temp.decided_keys
              CROSS JOIN collection_entries ON owner_scope = ?1
                AND id = substr(key, length('collectionEntry:') + 1)
              WHERE key LIKE 'collectionEntry:%' AND deleted_at IS NULL) AS cards`,
        [LOCAL_COLLECTION_SCOPE],
      )?.cards ?? 0
    if (migrated && cards === 0) {
      try {
        this.setKv(settled, "1")
      } catch {
        // why: this only saves the next launch a check, so a full disk must not break signing in.
      }
    }
    let afterId = ""
    const placed = new Set<string>()
    return {
      cards,
      moveBatch(toScope, limit, afterMove) {
        let more = false
        applyOwnExclusions()
        let nextAfterId = afterId
        let places: StoredBinder[] = []
        localCardDb.transaction(() => {
          const last = db.getFirstSync<{ id: string | null; entries: number }>(
            `SELECT max(id) AS id, count(*) AS entries FROM (
               SELECT id FROM collection_entries WHERE ${UNCLAIMED_ENTRY} AND id > ? ORDER BY id LIMIT ?
             )`,
            [afterId, limit],
          )
          more = last?.entries === limit
          // why: a place goes with the first card in it, so a move cut short leaves the account no place it has no cards for.
          places = db
            .getAllSync<RawBinderRow>(
              more
                ? `SELECT * FROM binders WHERE ${UNCLAIMED_BINDER} AND id IN (
                       SELECT binder_id FROM collection_entries
                       WHERE ${UNCLAIMED_ENTRY} AND id > ? AND id <= ?
                     )`
                : `SELECT * FROM binders WHERE ${UNCLAIMED_BINDER}`,
              more ? [afterId, last?.id ?? ""] : [],
            )
            .map(hydrateBinder)
          const binders = places.filter((binder) => {
            if (placed.has(binder.id)) return false
            const dest = localCardDb.getBinder(binder.id, toScope)
            return !dest || dest.updatedAt < binder.updatedAt
          })
          for (const binder of binders) insertBinderRow(db, toScope, binder)
          let entries: StoredCollectionEntry[] = []
          if (last?.id) {
            entries = db
              .getAllSync<RawCollectionEntryRow>(
                `INSERT INTO collection_entries (${MOVED_COLUMNS.join(",")})
                 SELECT ${MOVED_COLUMNS.map((column) => MOVED_VALUES[column] ?? column).join(",")}
                 FROM collection_entries AS source
                 WHERE ${UNCLAIMED_ENTRY} AND id > ?2 AND id <= ?3 AND NOT EXISTS (
                   SELECT 1 FROM collection_entries AS dest
                   WHERE dest.owner_scope = ?1 AND dest.id = source.id
                     AND dest.updated_at >= source.updated_at
                 )
                 ON CONFLICT (owner_scope, id) DO UPDATE SET
                   ${MOVED_COLUMNS.slice(2)
                     .map((column) => `${column} = excluded.${column}`)
                     .join(",")}
                 RETURNING *`,
                [toScope, afterId, last.id],
              )
              .map(hydrateCollectionEntry)
            db.runSync(
              `DELETE FROM collection_entries WHERE ${UNCLAIMED_ENTRY} AND id > ? AND id <= ?`,
              [afterId, last.id],
            )
            nextAfterId = last.id
          }
          // why: a place stays signed out until its last card has moved, or a move cut short leaves the rest pointing at a missing one.
          db.runSync(
            `DELETE FROM binders WHERE ${UNCLAIMED_BINDER}
               AND id IN (SELECT value FROM json_each(?)) AND NOT EXISTS (
                 SELECT 1 FROM collection_entries AS held
                 WHERE held.owner_scope = ? AND held.binder_id = binders.id
                   AND held.deleted_at IS NULL
               )`,
            [JSON.stringify(places.map(({ id }) => id)), LOCAL_COLLECTION_SCOPE],
          )
          afterMove({ binders, entries })
        })
        // why: a batch that rolls back has to start from the same card when it is tried again.
        afterId = nextAfterId
        for (const { id } of places) placed.add(id)
        return more
      },
      decline() {
        applyOwnExclusions()
        localCardDb.transaction(() => {
          db.runSync(
            `INSERT OR REPLACE INTO kv_entries (key, value, updated_at)
             SELECT ?1, json_group_array(key), ?2 FROM (
               SELECT item.value AS key FROM kv_entries, json_each(kv_entries.value) AS item
               WHERE kv_entries.key = ?1
               UNION ALL SELECT 'binder:' || id FROM binders WHERE ${UNCLAIMED_BINDER}
               UNION ALL SELECT 'collectionEntry:' || id FROM collection_entries WHERE ${UNCLAIMED_ENTRY}
             )`,
            [declined, Date.now()],
          )
          localCardDb.setKv(settled, "1")
        })
      },
    }
  },

  findCollectionEntries(game, by, ids, ownerScope = LOCAL_COLLECTION_SCOPE) {
    return openNativeDb()
      .getAllSync<RawCollectionEntryRow>(
        `SELECT * FROM collection_entries
         WHERE owner_scope = ? AND game = ? AND deleted_at IS NULL
           AND ${by === "cardId" ? "card_id" : "printing_id"} IN (SELECT value FROM json_each(?))
         ORDER BY +updated_at DESC`,
        [ownerScope, game, JSON.stringify(ids)],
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
  dropCollectionEntry(id, ownerScope = LOCAL_COLLECTION_SCOPE) {
    openNativeDb().runSync("DELETE FROM collection_entries WHERE owner_scope = ? AND id = ?", [
      ownerScope,
      id,
    ])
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

  getTransferReceipt(opId) {
    const row = openNativeDb().getFirstSync<{ result_json: string }>(
      "SELECT result_json FROM transfer_receipts WHERE op_id = ?",
      [opId],
    )
    return row?.result_json
  },

  setTransferReceipt(opId, resultJson, createdAt = Date.now()) {
    const db = openNativeDb()
    db.runSync(
      "INSERT OR REPLACE INTO transfer_receipts (op_id, result_json, created_at) VALUES (?, ?, ?)",
      [opId, resultJson, createdAt],
    )
    db.runSync(
      `DELETE FROM transfer_receipts
       WHERE op_id NOT IN (
         SELECT op_id FROM transfer_receipts ORDER BY created_at DESC LIMIT ?
       )`,
      [MAX_TRANSFER_RECEIPTS],
    )
  },

  deleteTransferReceipt(opId) {
    openNativeDb().runSync("DELETE FROM transfer_receipts WHERE op_id = ?", [opId])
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
      db.runSync("DELETE FROM collection_totals")
      db.runSync("DELETE FROM collection_names")
      db.runSync("DELETE FROM collection_pricing")
      db.runSync("DELETE FROM binders")
      db.runSync("DELETE FROM transfer_receipts")
    })
    detailsRevision += 1
  },
}

type PricedRow = RawCollectionEntryRow & {
  retail_cents: number
  buylist_cents: number
  other_cents: number
}

// why: past this many names, walking the sort order until a page fills beats looking up every name.
const NAME_LOOKUP_LIMIT = 200
// why: SQLite rejects more than 500 queries in one UNION.
const MAX_MERGED_PLACES = 400

type PlacesQuery = Pick<
  CollectionPageQuery,
  "places" | "names" | "nameContains" | "retailCents" | "unconfirmedOnly"
>

// why: a page joins one query per place, and SQLite would rebuild an inline name list for each of them.
function fillWantedNames(ownerScope: string, { places, names, nameContains }: PlacesQuery): number {
  const db = openNativeDb()
  db.execSync(`
    CREATE TEMP TABLE IF NOT EXISTS wanted_names (name_key TEXT PRIMARY KEY NOT NULL) WITHOUT ROWID;
    DELETE FROM temp.wanted_names;
  `)
  if (names)
    return db.runSync("INSERT OR IGNORE INTO temp.wanted_names SELECT value FROM json_each(?)", [
      JSON.stringify(names.map(collectionNameKey)),
    ]).changes
  return db.runSync(
    `INSERT OR IGNORE INTO temp.wanted_names SELECT name_key FROM collection_names
     WHERE owner_scope = ? AND entries > 0
       AND game IN (SELECT value FROM json_each(?)) AND instr(name_key, ?) > 0`,
    [
      ownerScope,
      JSON.stringify(places.map(({ game }) => game)),
      collectionNameKey(nameContains ?? ""),
    ],
  ).changes
}

function placesQuery(ownerScope: string, query: PlacesQuery, columns: string, sorted: boolean) {
  const { places, names, nameContains, retailCents, unconfirmedOnly } = query
  if (places.length === 0) return undefined
  const wanted = names || nameContains ? fillWantedNames(ownerScope, query) : undefined
  if (wanted === 0) return undefined
  // why: the unary plus keeps SQLite on the sort index.
  const nameColumn = sorted && (wanted ?? 0) > NAME_LOOKUP_LIMIT ? "+name_key" : "name_key"
  const nameClause = wanted ? `AND ${nameColumn} IN (SELECT name_key FROM temp.wanted_names)` : ""
  const priceClause = retailCents ? "AND retail_cents BETWEEN ? AND ?" : ""
  const unconfirmedClause = unconfirmedOnly ? "AND printing_unconfirmed = 1" : ""
  // why: guessed copies are worth 0, so the value sort index would walk every priced card to reach them.
  const index = unconfirmedOnly ? "INDEXED BY idx_collection_unconfirmed" : ""
  const select = `SELECT ${columns} FROM collection_entries ${index} WHERE owner_scope = ? AND deleted_at IS NULL ${nameClause} ${priceClause} ${unconfirmedClause}`
  const selectParams = retailCents ? [ownerScope, retailCents.min, retailCents.max] : [ownerScope]
  if (places.length > MAX_MERGED_PLACES)
    return {
      sql: `${select} AND game || '/' || ifnull(binder_id, '') IN (SELECT value FROM json_each(?))`,
      params: [
        ...selectParams,
        JSON.stringify(places.map(({ game, binderId }) => `${game}/${binderId ?? ""}`)),
      ],
    }
  return {
    sql: places.map(() => `${select} AND game = ? AND binder_id IS ?`).join(" UNION ALL "),
    params: places.flatMap(({ game, binderId }) => [...selectParams, game, binderId ?? null]),
  }
}

export const collectionDb = {
  totals(ownerScope: string, games: readonly string[]): CollectionPlaceTotal[] {
    const unconfirmed = new Map(
      openNativeDb()
        .getAllSync<{ game: string; binder_id: string | null; cards: number }>(
          `SELECT game, binder_id, sum(quantity) AS cards FROM collection_entries
           WHERE owner_scope = ? AND printing_unconfirmed = 1 AND deleted_at IS NULL
             AND game IN (SELECT value FROM json_each(?))
           GROUP BY game, binder_id`,
          [ownerScope, JSON.stringify(games)],
        )
        .map((row) => [`${row.game}/${row.binder_id ?? ""}`, row.cards]),
    )
    const otherStores = new Map(
      openNativeDb()
        .getAllSync<{ game: string; binder_id: string | null; cards: number; cents: number }>(
          `SELECT game, binder_id, sum(quantity) AS cards, sum(quantity * other_cents) AS cents
           FROM collection_entries INDEXED BY idx_collection_other_store
           WHERE owner_scope = ? AND other_cents > 0 AND deleted_at IS NULL
             AND game IN (SELECT value FROM json_each(?))
           GROUP BY game, binder_id`,
          [ownerScope, JSON.stringify(games)],
        )
        .map((row) => [`${row.game}/${row.binder_id ?? ""}`, row]),
    )
    return openNativeDb()
      .getAllSync<{
        game: string
        binder_id: string
        entries: number
        cards: number
        retail_cents: number
        buylist_cents: number
      }>(
        `SELECT * FROM collection_totals
         WHERE owner_scope = ? AND entries > 0 AND game IN (SELECT value FROM json_each(?))`,
        [ownerScope, JSON.stringify(games)],
      )
      .map((row) => ({
        game: row.game,
        binderId: row.binder_id || undefined,
        entries: row.entries,
        cards: row.cards,
        unconfirmedCards: unconfirmed.get(`${row.game}/${row.binder_id}`) ?? 0,
        retailCents: row.retail_cents,
        otherCards: otherStores.get(`${row.game}/${row.binder_id}`)?.cards ?? 0,
        otherCents: otherStores.get(`${row.game}/${row.binder_id}`)?.cents ?? 0,
        buylistCents: row.buylist_cents,
      }))
  },

  names(ownerScope: string, games: readonly string[], needle: string): string[] {
    return openNativeDb()
      .getAllSync<{ name: string }>(
        `SELECT DISTINCT name FROM collection_names
         WHERE owner_scope = ? AND entries > 0
           AND game IN (SELECT value FROM json_each(?)) AND instr(name_key, ?) > 0`,
        [ownerScope, JSON.stringify(games), collectionNameKey(needle)],
      )
      .map((row) => row.name)
  },

  page(ownerScope: string, query: CollectionPageQuery): PricedCollectionEntry[] {
    const { sort, offset, limit } = query
    const source = placesQuery(
      ownerScope,
      query,
      `*, (retail_cents = 0) AS unvalued, ${STACK_VALUE} AS stack_value`,
      true,
    )
    if (!source) return []
    const order = SORT_ORDER[sort]
      .replace("(retail_cents = 0)", "unvalued")
      .replace(STACK_VALUE, "stack_value")
    return openNativeDb()
      .getAllSync<PricedRow>(`${source.sql} ORDER BY ${order} LIMIT ? OFFSET ?`, [
        ...source.params,
        limit,
        offset,
      ])
      .map((row) => ({
        entry: hydrateCollectionEntry(row),
        retailCents: row.retail_cents,
        otherCents: row.other_cents,
        buylistCents: row.buylist_cents,
      }))
  },

  printings(
    ownerScope: string,
    query: Pick<CollectionPageQuery, "places" | "names" | "retailCents" | "unconfirmedOnly">,
  ): OwnedPrinting[] {
    const source = placesQuery(
      ownerScope,
      query,
      "name, card_id, printing_id, set_code, collector_number, retail_cents",
      false,
    )
    if (!source) return []
    return openNativeDb()
      .getAllSync<PricedRow>(`SELECT DISTINCT * FROM (${source.sql})`, source.params)
      .map((row) => ({
        entry: {
          name: row.name,
          cardId: row.card_id,
          printingId: row.printing_id,
          setCode: row.set_code,
          collectorNumber: row.collector_number,
        },
        retailCents: row.retail_cents,
      }))
  },

  pricedRevision(ownerScope: string, game: string): string | undefined {
    return openNativeDb().getFirstSync<{ revision: string }>(
      "SELECT revision FROM collection_pricing WHERE owner_scope = ? AND game = ?",
      [ownerScope, game],
    )?.revision
  },

  setPricedRevision(ownerScope: string, game: string, revision: string) {
    openNativeDb().runSync(
      "INSERT OR REPLACE INTO collection_pricing (owner_scope, game, revision) VALUES (?, ?, ?)",
      [ownerScope, game, revision],
    )
  },

  unpricedGroups(ownerScope: string, game: string, limit: number): PriceGroup[] {
    return openNativeDb().getAllSync<PriceGroup>(
      `SELECT DISTINCT printing_id AS printingId, finish, condition, language
       FROM collection_entries INDEXED BY idx_collection_unpriced
       WHERE owner_scope = ? AND game = ? AND priced = 0 LIMIT ?`,
      [ownerScope, game, limit],
    )
  },

  priceGroupsAfter(
    ownerScope: string,
    game: string,
    after: PriceGroup | undefined,
    limit: number,
  ): PriceGroup[] {
    return openNativeDb().getAllSync<PriceGroup>(
      `SELECT DISTINCT printing_id AS printingId, finish, condition, language
       FROM collection_entries INDEXED BY idx_collection_scope_printing
       WHERE owner_scope = ? AND game = ?
         ${after ? "AND (printing_id, finish, condition, language) > (?, ?, ?, ?)" : ""}
       ORDER BY printing_id, finish, condition, language LIMIT ?`,
      [
        ownerScope,
        game,
        ...(after ? [after.printingId, after.finish, after.condition, after.language] : []),
        limit,
      ],
    )
  },

  setPrices(
    ownerScope: string,
    game: string,
    prices: readonly {
      group: PriceGroup
      retailCents: number
      otherCents: number
      buylistCents: number
    }[],
  ) {
    localCardDb.transaction(() => {
      // why: compiling this update and its triggers for every printing took most of the pricing time on a phone.
      const update = openNativeDb().prepareSync(
        `UPDATE collection_entries SET
           retail_cents = iif(printing_unconfirmed, 0, ?),
           buylist_cents = iif(printing_unconfirmed, 0, ?),
           other_cents = iif(printing_unconfirmed, 0, ?),
           priced = 1
         WHERE owner_scope = ? AND game = ?
           AND printing_id = ? AND finish = ? AND condition = ? AND language = ?
           AND (priced = 0
             OR retail_cents <> iif(printing_unconfirmed, 0, ?)
             OR buylist_cents <> iif(printing_unconfirmed, 0, ?)
             OR other_cents <> iif(printing_unconfirmed, 0, ?))`,
      )
      try {
        for (const { group, retailCents, otherCents, buylistCents } of prices)
          update.executeSync([
            retailCents,
            buylistCents,
            otherCents,
            ownerScope,
            game,
            group.printingId,
            group.finish,
            group.condition,
            group.language,
            retailCents,
            buylistCents,
            otherCents,
          ])
      } finally {
        update.finalizeSync()
      }
    })
  },
}

onStorageClear(() => {
  localCardDb.clearAll()
})
