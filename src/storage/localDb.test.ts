import { openDatabaseSync } from "expo-sqlite"

import { storage } from "@/utils/storage"

import { cardKvStorage } from "./cardStorage"
import { localCardDb, resetLocalCardDbConnection } from "./localDb"
import { LEGACY_COLLECTION_SCOPE, LOCAL_COLLECTION_SCOPE } from "./localDbTypes"

const solRing = {
  id: "entry-1",
  game: "mtg",
  cardId: "ora-sol",
  printingId: "cmm-410",
  name: "Sol Ring",
  setCode: "cmm",
  collectorNumber: "410",
  finish: "nonfoil",
  condition: "NM",
  language: "en",
  quantity: 2,
  createdAt: 1,
  updatedAt: 1,
}

describe("local SQLite card database", () => {
  beforeEach(() => {
    storage.clearAll()
    localCardDb.clearAll()
  })

  it("migrates legacy MMKV keys lazily into kv_entries and removes the MMKV copy", () => {
    storage.set("scryve.decks.syncShelf.v1.owner-1", '{"schemaVersion":1,"decks":[]}')
    expect(cardKvStorage.getString("scryve.decks.syncShelf.v1.owner-1")).toBe(
      '{"schemaVersion":1,"decks":[]}',
    )
    expect(storage.getString("scryve.decks.syncShelf.v1.owner-1")).toBeUndefined()
    expect(localCardDb.getKv("scryve.decks.syncShelf.v1.owner-1")).toBe(
      '{"schemaVersion":1,"decks":[]}',
    )
    expect(cardKvStorage.getAllKeys()).toContain("scryve.decks.syncShelf.v1.owner-1")
  })

  it("persists guest decks per row while keeping insertion order on updates", () => {
    localCardDb.upsertGuestDeck("d1", "k1", 10, '{"name":"First"}')
    localCardDb.upsertGuestDeck("d2", "k2", 20, '{"name":"Second"}')
    localCardDb.upsertGuestDeck("d1", "k1", 30, '{"name":"First Updated"}')

    expect(localCardDb.listGuestDecks()).toEqual([
      { localId: "d1", payload: '{"name":"First Updated"}' },
      { localId: "d2", payload: '{"name":"Second"}' },
    ])

    localCardDb.deleteGuestDeck("d1")
    expect(localCardDb.listGuestDecks()).toEqual([{ localId: "d2", payload: '{"name":"Second"}' }])
  })

  it("evicts least recently accessed card details in SQLite past the cap", () => {
    localCardDb.upsertCardDetails(
      [
        { key: "a", payload: '{"typeLine":"Artifact"}', accessedAt: 1 },
        { key: "b", payload: '{"typeLine":"Instant"}', accessedAt: 2 },
        { key: "c", payload: '{"typeLine":"Land"}', accessedAt: 3 },
      ],
      3,
    )
    localCardDb.upsertCardDetails(
      [
        { key: "a", payload: '{"typeLine":"Artifact"}', accessedAt: 4 },
        { key: "d", payload: '{"typeLine":"Creature"}', accessedAt: 5 },
      ],
      3,
    )

    expect(localCardDb.listCardDetails().map((row) => row.key)).toEqual(["c", "a", "d"])
    expect(localCardDb.getCardDetail("b")).toBeUndefined()
  })

  it("rolls back failed transactions without partial writes", () => {
    localCardDb.setKv("existing", "keep")
    expect(() =>
      localCardDb.transaction(() => {
        localCardDb.setKv("existing", "changed")
        localCardDb.setKv("transient", "nope")
        throw new Error("boom")
      }),
    ).toThrow("boom")

    expect(localCardDb.getKv("existing")).toBe("keep")
    expect(localCardDb.getKv("transient")).toBeUndefined()
  })

  it("reopens the database cleanly after resetting the connection", () => {
    localCardDb.setKv("persisted", "value")
    resetLocalCardDbConnection()
    expect(localCardDb.getKv("persisted")).toBe("value")
  })

  it("turns scan sessions into binders on upgrade, keeping their cards", () => {
    localCardDb.upsertCollectionEntry({ ...solRing, binderId: "session-1" })
    const raw = openDatabaseSync("scryve-cards.db")
    raw.runSync(
      "INSERT INTO binders (id, kind, name, created_at, updated_at) VALUES (?, 'scan_session', ?, 1, 1)",
      ["session-1", "Scan Nov 30"],
    )
    raw.execSync("PRAGMA user_version = 2")
    resetLocalCardDbConnection()

    expect(localCardDb.listBinders("binder")).toEqual([
      expect.objectContaining({ id: "session-1", name: "Scan Nov 30" }),
    ])
    expect(localCardDb.listCollectionEntries({ binderId: "session-1" })).toHaveLength(1)
  })

  it("reads one collection entry by id and hides it once deleted", () => {
    localCardDb.upsertCollectionEntry(solRing)
    expect(localCardDb.getCollectionEntry("entry-1")).toEqual(solRing)
    localCardDb.deleteCollectionEntry("entry-1", 2)
    expect(localCardDb.getCollectionEntry("entry-1")).toBeUndefined()
  })

  it("isolates binders, collection entries, and owned counts per owner scope", () => {
    localCardDb.upsertBinder(
      {
        id: "deck-1",
        kind: "deck",
        name: "Account A Deck",
        game: "mtg",
        createdAt: 1,
        updatedAt: 1,
      },
      "scope-a",
    )
    localCardDb.upsertBinder(
      {
        id: "deck-1",
        kind: "deck",
        name: "Account B Deck",
        game: "mtg",
        createdAt: 2,
        updatedAt: 2,
      },
      "scope-b",
    )
    localCardDb.upsertCollectionEntry({ ...solRing, quantity: 3, binderId: "deck-1" }, "scope-a")
    localCardDb.upsertCollectionEntry({ ...solRing, quantity: 1, binderId: "deck-1" }, "scope-b")

    expect(localCardDb.listBinders("deck", "scope-a")).toMatchObject([{ name: "Account A Deck" }])
    expect(localCardDb.listBinders("deck", "scope-b")).toMatchObject([{ name: "Account B Deck" }])
    expect(localCardDb.listBinders("deck", LOCAL_COLLECTION_SCOPE)).toEqual([])
    expect(localCardDb.ownedQuantitiesByCardId("mtg", ["ora-sol"], "scope-a")).toEqual(
      new Map([["ora-sol", 3]]),
    )
    expect(localCardDb.ownedQuantitiesByCardId("mtg", ["ora-sol"], "scope-b")).toEqual(
      new Map([["ora-sol", 1]]),
    )
    expect(localCardDb.ownedQuantitiesByCardId("mtg", ["ora-sol"], LOCAL_COLLECTION_SCOPE)).toEqual(
      new Map(),
    )

    localCardDb.deleteCollectionEntry("entry-1", 10, "scope-a")
    expect(localCardDb.getCollectionEntry("entry-1", { ownerScope: "scope-a" })).toBeUndefined()
    expect(localCardDb.getCollectionEntry("entry-1", { ownerScope: "scope-b" })).toMatchObject({
      quantity: 1,
    })
  })

  it("migrates v3 unscoped rows without sync state into the signed-out collection", () => {
    const raw = openDatabaseSync("scryve-cards.db")
    raw.execSync(`
      DROP TABLE IF EXISTS binders;
      DROP TABLE IF EXISTS collection_entries;
      CREATE TABLE binders (
        id TEXT PRIMARY KEY NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        game TEXT,
        default_set_code TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        archived_at INTEGER
      );
      CREATE TABLE collection_entries (
        id TEXT PRIMARY KEY NOT NULL,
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
        deleted_at INTEGER
      );
      INSERT INTO binders (id, kind, name, game, created_at, updated_at)
        VALUES ('b-1', 'scan_session', 'Old Scan', 'mtg', 1, 1);
      INSERT INTO collection_entries (
        id, game, card_id, printing_id, name, set_code, collector_number,
        finish, condition, language, quantity, binder_id, created_at, updated_at
      ) VALUES (
        'entry-1', 'mtg', 'ora-sol', 'cmm-410', 'Sol Ring', 'cmm', '410',
        'nonfoil', 'NM', 'en', 2, 'b-1', 1, 1
      );
      PRAGMA user_version = 3;
    `)
    resetLocalCardDbConnection()

    // why: with no sync state nothing attributes the rows to an account, so they stay promptable in the signed-out collection.
    expect(localCardDb.listBinders("binder", LOCAL_COLLECTION_SCOPE)).toMatchObject([
      { id: "b-1", kind: "binder", name: "Old Scan" },
    ])
    expect(localCardDb.listCollectionEntries({ ownerScope: LOCAL_COLLECTION_SCOPE })).toHaveLength(
      1,
    )
    expect(localCardDb.getKv("scryve.collectionSync.v1.claimMigrated")).toBeUndefined()
  })

  it("keeps single-account v3 rows local so signed-out additions are never silently assigned to a prior Pro account", () => {
    const scopeA = "https%3A%2F%2Fexample.convex.cloud.user_a"
    const raw = openDatabaseSync("scryve-cards.db")
    raw.execSync(`
      DROP TABLE IF EXISTS binders;
      DROP TABLE IF EXISTS collection_entries;
      CREATE TABLE binders (
        id TEXT PRIMARY KEY NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        game TEXT,
        default_set_code TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        archived_at INTEGER
      );
      CREATE TABLE collection_entries (
        id TEXT PRIMARY KEY NOT NULL,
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
        deleted_at INTEGER
      );
      INSERT INTO binders (id, kind, name, game, created_at, updated_at)
        VALUES ('scan-a', 'scan_session', 'Scan Box', 'mtg', 1, 2);
      INSERT INTO collection_entries (
        id, game, card_id, printing_id, name, set_code, collector_number,
        finish, condition, language, quantity, binder_id, created_at, updated_at
      ) VALUES (
        'entry-a', 'mtg', 'ora-sol', 'cmm-410', 'Sol Ring', 'cmm', '410',
        'nonfoil', 'NM', 'en', 2, 'scan-a', 1, 1
      ), (
        'entry-signed-out', 'mtg', 'ora-bolt', '2xm-141', 'Lightning Bolt', '2xm', '141',
        'nonfoil', 'NM', 'en', 4, NULL, 1, 1
      );
      PRAGMA user_version = 3;
    `)
    // why: v3 left active set after sign-out, so entry-signed-out sits beside entry-a with no owner column.
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      "scryve.collectionSync.v1.active",
      scopeA,
      1,
    ])
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.state.${scopeA}`,
      JSON.stringify({ cursor: 12, uploaded: true }),
      1,
    ])
    const neverProScope = "https%3A%2F%2Fexample.convex.cloud.user_never_pro"
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.state.${neverProScope}`,
      JSON.stringify({ cursor: 0, uploaded: false }),
      1,
    ])
    resetLocalCardDbConnection()

    expect(localCardDb.listCollectionEntries({ ownerScope: scopeA })).toEqual([])
    expect(localCardDb.listBinders(undefined, scopeA)).toEqual([])
    expect(
      localCardDb
        .listCollectionEntries({ ownerScope: LOCAL_COLLECTION_SCOPE })
        .map((entry) => entry.id)
        .sort(),
    ).toEqual(["entry-a", "entry-signed-out"])
    expect(localCardDb.listBinders("binder", LOCAL_COLLECTION_SCOPE)).toMatchObject([
      { id: "scan-a", kind: "binder", name: "Scan Box" },
    ])
    expect(JSON.parse(localCardDb.getKv(`scryve.collectionSync.v1.state.${scopeA}`) ?? "")).toEqual(
      { cursor: 0, uploaded: true },
    )
    expect(
      JSON.parse(localCardDb.getKv(`scryve.collectionSync.v1.state.${neverProScope}`) ?? ""),
    ).toEqual({ cursor: 0, uploaded: false })
    expect(
      new Set(JSON.parse(localCardDb.getKv("scryve.collectionSync.v1.claimMigrated") ?? "[]")),
    ).toEqual(
      new Set(["binder:scan-a", "collectionEntry:entry-a", "collectionEntry:entry-signed-out"]),
    )
  })

  it("rebuilds every synced scope from server and outbox when multiple accounts synced on v3", () => {
    const scopeA = "https%3A%2F%2Fexample.convex.cloud.user_a"
    const scopeB = "https%3A%2F%2Fexample.convex.cloud.user_b"
    const raw = openDatabaseSync("scryve-cards.db")
    raw.execSync(`
      DROP TABLE IF EXISTS binders;
      DROP TABLE IF EXISTS collection_entries;
      CREATE TABLE binders (
        id TEXT PRIMARY KEY NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        game TEXT,
        default_set_code TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        archived_at INTEGER
      );
      CREATE TABLE collection_entries (
        id TEXT PRIMARY KEY NOT NULL,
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
        deleted_at INTEGER
      );
      INSERT INTO binders (
        id, kind, name, created_at, updated_at
      ) VALUES ('binder-a', 'binder', 'A deck box', 1, 1);
      INSERT INTO collection_entries (
        id, game, card_id, printing_id, name, set_code, collector_number,
        finish, condition, language, edition, quantity, binder_id, created_at, updated_at
      ) VALUES (
        'entry-a', 'mtg', 'ora-sol', 'cmm-410', 'Sol Ring', 'cmm', '410',
        'nonfoil', 'NM', 'en', NULL, 2, 'binder-a', 1, 1
      ), (
        'entry-kept', 'mtg', 'ora-bolt', '2xm-141', 'Lightning Bolt', '2xm', '141',
        'nonfoil', 'NM', 'en', NULL, 1, NULL, 1, 1
      );
      PRAGMA user_version = 3;
    `)
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      "scryve.collectionSync.v1.active",
      scopeB,
      1,
    ])
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.state.${scopeA}`,
      JSON.stringify({ cursor: 12, uploaded: true }),
      1,
    ])
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.state.${scopeB}`,
      JSON.stringify({ cursor: 20, uploaded: true }),
      1,
    ])
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.outbox.${scopeA}/collectionEntry:entry-a-offline`,
      JSON.stringify({ type: "collectionEntry", ...solRing, id: "entry-a-offline", quantity: 3 }),
      1,
    ])
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.outbox.${scopeA}/collectionEntry:entry-a`,
      JSON.stringify({
        type: "collectionEntry",
        ...solRing,
        id: "entry-a",
        quantity: 9,
        updatedAt: 9,
      }),
      1,
    ])
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.outbox.${scopeB}/collectionEntry:entry-b-offline`,
      JSON.stringify({ type: "collectionEntry", ...solRing, id: "entry-b-offline", quantity: 5 }),
      1,
    ])
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      "scryve.collectionSync.v1.kept.collectionEntry:entry-kept",
      "1",
      1,
    ])
    raw.runSync(
      `INSERT INTO collection_entries (
        id, game, card_id, printing_id, name, set_code, collector_number,
        finish, condition, language, quantity, notes, created_at, updated_at
      ) VALUES (?, 'mtg', 'ora-sol', 'cmm-410', 'Sol Ring', 'cmm', '410', 'nonfoil', 'NM', 'en', 1, ?, 1, 1)`,
      ["entry-oversized", "x".repeat(5_000)],
    )
    resetLocalCardDbConnection()

    expect(localCardDb.listCollectionEntries({ ownerScope: scopeA })).toEqual([])
    expect(localCardDb.listCollectionEntries({ ownerScope: scopeB })).toEqual([])
    expect(
      localCardDb
        .listCollectionEntries({ ownerScope: LOCAL_COLLECTION_SCOPE })
        .map((entry) => entry.id)
        .sort(),
    ).toEqual(["entry-a", "entry-a-offline", "entry-b-offline", "entry-kept", "entry-oversized"])
    expect(localCardDb.listBinders(undefined, LOCAL_COLLECTION_SCOPE)).toMatchObject([
      { id: "binder-a", name: "A deck box" },
    ])
    expect(
      localCardDb.getKv(
        `scryve.collectionSync.v1.outbox.${scopeA}/collectionEntry:entry-a-offline`,
      ),
    ).toBeUndefined()
    expect(JSON.parse(localCardDb.getKv(`scryve.collectionSync.v1.state.${scopeA}`) ?? "")).toEqual(
      {
        cursor: 0,
        uploaded: true,
      },
    )
    expect(JSON.parse(localCardDb.getKv(`scryve.collectionSync.v1.state.${scopeB}`) ?? "")).toEqual(
      {
        cursor: 0,
        uploaded: true,
      },
    )
    const migratedKeys = new Set(
      JSON.parse(localCardDb.getKv("scryve.collectionSync.v1.claimMigrated") ?? "[]") as string[],
    )
    expect(migratedKeys.has("collectionEntry:entry-a")).toBe(false)
    expect(migratedKeys.has("collectionEntry:entry-kept")).toBe(true)
    expect(migratedKeys.has("collectionEntry:entry-a-offline")).toBe(false)
    expect(
      localCardDb
        .listCollectionEntries({ ownerScope: LOCAL_COLLECTION_SCOPE, includeDeleted: true })
        .find(({ id }) => id === "entry-a"),
    ).toMatchObject({ quantity: 9 })
  })

  it("reconciles binder tombstones across legacy outboxes by timestamp", () => {
    const scopeA = "https%3A%2F%2Fexample.convex.cloud.user_a2"
    const scopeB = "https%3A%2F%2Fexample.convex.cloud.user_b2"
    const raw = openDatabaseSync("scryve-cards.db")
    raw.execSync(`
      DROP TABLE IF EXISTS binders;
      DROP TABLE IF EXISTS collection_entries;
      CREATE TABLE binders (
        id TEXT PRIMARY KEY NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        game TEXT,
        default_set_code TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        archived_at INTEGER
      );
      CREATE TABLE collection_entries (
        id TEXT PRIMARY KEY NOT NULL,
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
        deleted_at INTEGER
      );
      INSERT INTO binders (id, kind, name, created_at, updated_at)
        VALUES ('binder-live', 'binder', 'Stale name', 1, 1),
               ('binder-control', 'binder', 'Untouched name', 1, 1);
      PRAGMA user_version = 3;
    `)
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.state.${scopeA}`,
      JSON.stringify({ cursor: 4, uploaded: true }),
      1,
    ])
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.state.${scopeB}`,
      JSON.stringify({ cursor: 2, uploaded: true }),
      1,
    ])
    // why: an older upsert queued under B must not resurrect the binder that A deleted later.
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.outbox.${scopeB}/binder:binder-tombstone`,
      JSON.stringify({
        type: "binder",
        id: "binder-tombstone",
        kind: "binder",
        name: "Old name",
        createdAt: 1,
        updatedAt: 2,
      }),
      1,
    ])
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.outbox.${scopeA}/binder:binder-tombstone`,
      JSON.stringify({
        type: "binder",
        id: "binder-tombstone",
        kind: "binder",
        name: "New name",
        createdAt: 1,
        updatedAt: 3,
        deletedAt: 3,
      }),
      1,
    ])
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.outbox.${scopeB}/binder:binder-live`,
      JSON.stringify({
        type: "binder",
        id: "binder-live",
        kind: "binder",
        name: "Renamed binder",
        createdAt: 1,
        updatedAt: 5,
      }),
      1,
    ])
    resetLocalCardDbConnection()

    expect(
      localCardDb
        .listBinders(undefined, LOCAL_COLLECTION_SCOPE)
        .map(({ id, name }) => ({ id, name })),
    ).toEqual([
      { id: "binder-live", name: "Renamed binder" },
      { id: "binder-control", name: "Untouched name" },
    ])
    const migratedKeys = new Set(
      JSON.parse(localCardDb.getKv("scryve.collectionSync.v1.claimMigrated") ?? "[]") as string[],
    )
    expect(migratedKeys.has("binder:binder-live")).toBe(false)
    expect(migratedKeys.has("binder:binder-control")).toBe(true)
  })

  it("marks a shared row promptable only when the replay retained the outbox value", () => {
    const scopeA = "https%3A%2F%2Fexample.convex.cloud.user_c"
    const raw = openDatabaseSync("scryve-cards.db")
    raw.execSync(`
      DROP TABLE IF EXISTS binders;
      DROP TABLE IF EXISTS collection_entries;
      CREATE TABLE binders (
        id TEXT PRIMARY KEY NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        game TEXT,
        default_set_code TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        archived_at INTEGER
      );
      CREATE TABLE collection_entries (
        id TEXT PRIMARY KEY NOT NULL,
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
        deleted_at INTEGER
      );
      INSERT INTO binders (id, kind, name, created_at, updated_at)
        VALUES ('binder-reordered', 'binder', 'Same name', 1, 5),
               ('binder-different', 'binder', 'Kept name', 1, 5);
      INSERT INTO collection_entries (
        id, game, card_id, printing_id, name, set_code, collector_number,
        finish, condition, language, quantity, created_at, updated_at
      ) VALUES
        ('entry-reordered', 'mtg', 'ora-sol', 'cmm-410', 'Sol Ring', 'cmm', '410',
         'nonfoil', 'NM', 'en', 2, 1, 5),
        ('entry-different', 'mtg', 'ora-bolt', '2xm-141', 'Lightning Bolt', '2xm', '141',
         'nonfoil', 'NM', 'en', 2, 1, 5);
      PRAGMA user_version = 3;
    `)
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.state.${scopeA}`,
      JSON.stringify({ cursor: 3, uploaded: true }),
      1,
    ])
    // why: reordered keys and equal timestamps exercise the value comparison, not just the timestamp check.
    const outboxRows: [string, object][] = [
      [
        `scryve.collectionSync.v1.outbox.${scopeA}/collectionEntry:entry-reordered`,
        {
          updatedAt: 5,
          quantity: 2,
          createdAt: 1,
          type: "collectionEntry",
          language: "en",
          condition: "NM",
          finish: "nonfoil",
          collectorNumber: "410",
          setCode: "cmm",
          printingId: "cmm-410",
          cardId: "ora-sol",
          name: "Sol Ring",
          game: "mtg",
          id: "entry-reordered",
        },
      ],
      [
        `scryve.collectionSync.v1.outbox.${scopeA}/collectionEntry:entry-different`,
        {
          type: "collectionEntry",
          id: "entry-different",
          game: "mtg",
          cardId: "ora-bolt",
          printingId: "2xm-141",
          name: "Lightning Bolt",
          setCode: "2xm",
          collectorNumber: "141",
          finish: "nonfoil",
          condition: "NM",
          language: "en",
          quantity: 7,
          createdAt: 1,
          updatedAt: 5,
        },
      ],
      [
        `scryve.collectionSync.v1.outbox.${scopeA}/binder:binder-reordered`,
        {
          updatedAt: 5,
          createdAt: 1,
          type: "binder",
          kind: "binder",
          name: "Same name",
          id: "binder-reordered",
        },
      ],
      [
        `scryve.collectionSync.v1.outbox.${scopeA}/binder:binder-different`,
        {
          type: "binder",
          id: "binder-different",
          kind: "binder",
          name: "Other name",
          createdAt: 1,
          updatedAt: 5,
        },
      ],
    ]
    for (const [key, record] of outboxRows) {
      raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
        key,
        JSON.stringify(record),
        1,
      ])
    }
    resetLocalCardDbConnection()

    const migratedKeys = new Set(
      JSON.parse(localCardDb.getKv("scryve.collectionSync.v1.claimMigrated") ?? "[]") as string[],
    )
    expect(migratedKeys.has("collectionEntry:entry-reordered")).toBe(false)
    expect(migratedKeys.has("binder:binder-reordered")).toBe(false)
    expect(migratedKeys.has("collectionEntry:entry-different")).toBe(true)
    expect(migratedKeys.has("binder:binder-different")).toBe(true)
  })

  it("rolls the upgrade back and keeps the outbox when a replay write fails", () => {
    const scopeA = "https%3A%2F%2Fexample.convex.cloud.user_d"
    const raw = openDatabaseSync("scryve-cards.db")
    raw.execSync(`
      DROP TABLE IF EXISTS binders;
      DROP TABLE IF EXISTS collection_entries;
      CREATE TABLE binders (
        id TEXT PRIMARY KEY NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        game TEXT,
        default_set_code TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        archived_at INTEGER
      );
      CREATE TABLE collection_entries (
        id TEXT PRIMARY KEY NOT NULL,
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
        deleted_at INTEGER
      );
      INSERT INTO collection_entries (
        id, game, card_id, printing_id, name, set_code, collector_number,
        finish, condition, language, quantity, created_at, updated_at
      ) VALUES (
        'entry-survivor', 'mtg', 'ora-sol', 'cmm-410', 'Sol Ring', 'cmm', '410',
        'nonfoil', 'NM', 'en', 2, 1, 1
      );
      PRAGMA user_version = 3;
    `)
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.state.${scopeA}`,
      JSON.stringify({ cursor: 1, uploaded: true }),
      1,
    ])
    const badRecord = JSON.parse(
      JSON.stringify({
        type: "collectionEntry",
        ...solRing,
        id: "entry-bad",
        quantity: { bad: true },
      }),
    )
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.outbox.${scopeA}/collectionEntry:entry-bad`,
      JSON.stringify(badRecord),
      1,
    ])
    resetLocalCardDbConnection()
    expect(() => localCardDb.getKv("scryve.test")).toThrow()

    const reopened = openDatabaseSync("scryve-cards.db")
    expect(reopened.getFirstSync<{ user_version: number }>("PRAGMA user_version")).toMatchObject({
      user_version: 3,
    })
    expect(
      reopened
        .getAllSync<{ name: string }>("PRAGMA table_info(collection_entries)")
        .some((column) => column.name === "owner_scope"),
    ).toBe(false)
    expect(
      reopened.getFirstSync<{ quantity: number }>(
        "SELECT quantity FROM collection_entries WHERE id = 'entry-survivor'",
      ),
    ).toMatchObject({ quantity: 2 })
    expect(
      reopened.getFirstSync<{ value: string }>("SELECT value FROM kv_entries WHERE key = ?", [
        `scryve.collectionSync.v1.outbox.${scopeA}/collectionEntry:entry-bad`,
      ]),
    ).toMatchObject({ value: JSON.stringify(badRecord) })
    resetLocalCardDbConnection()
    jest.requireMock("expo-sqlite").__resetMockDatabases()
  })

  it("keeps post-sync v3 rows out of legacy auto-claim when active sync was cleared by a free account", () => {
    const scopeA = "https%3A%2F%2Fexample.convex.cloud.user_a"
    const raw = openDatabaseSync("scryve-cards.db")
    raw.execSync(`
      DROP TABLE IF EXISTS binders;
      DROP TABLE IF EXISTS collection_entries;
      CREATE TABLE binders (
        id TEXT PRIMARY KEY NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        game TEXT,
        default_set_code TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        archived_at INTEGER
      );
      CREATE TABLE collection_entries (
        id TEXT PRIMARY KEY NOT NULL,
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
        deleted_at INTEGER
      );
      INSERT INTO collection_entries (
        id, game, card_id, printing_id, name, set_code, collector_number,
        finish, condition, language, quantity, created_at, updated_at
      ) VALUES (
        'entry-a', 'mtg', 'ora-sol', 'cmm-410', 'Sol Ring', 'cmm', '410',
        'nonfoil', 'NM', 'en', 2, 1, 1
      );
      PRAGMA user_version = 3;
    `)
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.state.${scopeA}`,
      JSON.stringify({ cursor: 12, uploaded: true }),
      1,
    ])
    resetLocalCardDbConnection()

    expect(localCardDb.listCollectionEntries({ ownerScope: LEGACY_COLLECTION_SCOPE })).toEqual([])
    expect(localCardDb.listCollectionEntries({ ownerScope: LOCAL_COLLECTION_SCOPE })).toMatchObject(
      [{ id: "entry-a", quantity: 2 }],
    )
    expect(JSON.parse(localCardDb.getKv(`scryve.collectionSync.v1.state.${scopeA}`) ?? "")).toEqual(
      {
        cursor: 0,
        uploaded: true,
      },
    )
  })

  it("matches cleared notes and legacy scan_session binders during multi-account outbox replay", () => {
    const scopeA = "https%3A%2F%2Fexample.convex.cloud.user_notes_a"
    const scopeB = "https%3A%2F%2Fexample.convex.cloud.user_notes_b"
    const raw = openDatabaseSync("scryve-cards.db")
    raw.execSync(`
      DROP TABLE IF EXISTS binders;
      DROP TABLE IF EXISTS collection_entries;
      CREATE TABLE binders (
        id TEXT PRIMARY KEY NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        game TEXT,
        default_set_code TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        archived_at INTEGER
      );
      CREATE TABLE collection_entries (
        id TEXT PRIMARY KEY NOT NULL,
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
        deleted_at INTEGER
      );
      INSERT INTO binders (id, kind, name, game, created_at, updated_at)
        VALUES ('scan-same', 'scan_session', 'Scan Session', 'mtg', 1, 5);
      INSERT INTO collection_entries (
        id, game, card_id, printing_id, name, set_code, collector_number,
        finish, condition, language, quantity, notes, created_at, updated_at
      ) VALUES (
        'entry-cleared-notes', 'mtg', 'ora-sol', 'cmm-410', 'Sol Ring', 'cmm', '410',
        'nonfoil', 'NM', 'en', 2, '', 1, 5
      );
      PRAGMA user_version = 3;
    `)
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.state.${scopeA}`,
      JSON.stringify({ cursor: 4, uploaded: true }),
      1,
    ])
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.state.${scopeB}`,
      JSON.stringify({ cursor: 8, uploaded: true }),
      1,
    ])
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.outbox.${scopeA}/collectionEntry:entry-cleared-notes`,
      JSON.stringify({
        type: "collectionEntry",
        ...solRing,
        id: "entry-cleared-notes",
        notes: "",
        updatedAt: 5,
      }),
      1,
    ])
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.outbox.${scopeA}/binder:scan-same`,
      JSON.stringify({
        type: "binder",
        id: "scan-same",
        kind: "scan_session",
        name: "Scan Session",
        game: "mtg",
        createdAt: 1,
        updatedAt: 5,
      }),
      1,
    ])
    raw.runSync("INSERT OR REPLACE INTO kv_entries (key, value, updated_at) VALUES (?, ?, ?)", [
      `scryve.collectionSync.v1.outbox.${scopeB}/binder:scan-new`,
      JSON.stringify({
        type: "binder",
        id: "scan-new",
        kind: "scan_session",
        name: "New Scan Session",
        game: "mtg",
        createdAt: 2,
        updatedAt: 6,
      }),
      1,
    ])
    resetLocalCardDbConnection()

    const migratedKeys = new Set(
      JSON.parse(localCardDb.getKv("scryve.collectionSync.v1.claimMigrated") ?? "[]") as string[],
    )
    expect(migratedKeys.has("collectionEntry:entry-cleared-notes")).toBe(false)
    expect(migratedKeys.has("binder:scan-same")).toBe(false)
    expect(localCardDb.getBinder("scan-same", LOCAL_COLLECTION_SCOPE)).toMatchObject({
      kind: "binder",
      name: "Scan Session",
    })
    expect(localCardDb.getBinder("scan-new", LOCAL_COLLECTION_SCOPE)).toMatchObject({
      kind: "binder",
      name: "New Scan Session",
    })
  })

  it("persists transfer_receipts atomically inside transactions and clears them in clearAll", () => {
    expect(() =>
      localCardDb.transaction(() => {
        localCardDb.setTransferReceipt("op-aborted", '[{"quantity":1}]', 10)
        throw new Error("abort tx")
      }),
    ).toThrow("abort tx")
    expect(localCardDb.getTransferReceipt("op-aborted")).toBeUndefined()

    localCardDb.transaction(() => {
      localCardDb.setTransferReceipt("op-committed", '[{"quantity":2}]', 20)
    })
    expect(localCardDb.getTransferReceipt("op-committed")).toBe('[{"quantity":2}]')

    localCardDb.deleteTransferReceipt("op-committed")
    expect(localCardDb.getTransferReceipt("op-committed")).toBeUndefined()

    localCardDb.setTransferReceipt("op-clear", "[]", 30)
    localCardDb.clearAll()
    expect(localCardDb.getTransferReceipt("op-clear")).toBeUndefined()
  })

  it("lists kv keys by prefix in ascending order using an indexed range without LIKE wildcards", () => {
    localCardDb.setKv("scryve.outbox.a/c", "1")
    localCardDb.setKv("scryve.outbox.a/a", "2")
    localCardDb.setKv("scryve.outbox.a/b", "3")
    localCardDb.setKv("scryve.outbox.a0", "4")
    localCardDb.setKv("scryve.outbox.b/a", "5")
    localCardDb.setKv("wild%card_1\\x", "6")
    localCardDb.setKv("wildXcardY1\\x", "7")

    expect(localCardDb.listKvKeysByPrefix("scryve.outbox.a/")).toEqual([
      "scryve.outbox.a/a",
      "scryve.outbox.a/b",
      "scryve.outbox.a/c",
    ])
    expect(localCardDb.listKvKeysByPrefix("scryve.outbox.a/", 2)).toEqual([
      "scryve.outbox.a/a",
      "scryve.outbox.a/b",
    ])
    expect(localCardDb.listKvKeysByPrefix("scryve.outbox.a/", 0)).toEqual([])
    expect(localCardDb.listKvKeysByPrefix("wild%card_1\\")).toEqual(["wild%card_1\\x"])

    const raw = openDatabaseSync("scryve-cards.db")
    const plan = raw.getAllSync<{ detail: string }>(
      "EXPLAIN QUERY PLAN SELECT key FROM kv_entries WHERE key >= ? AND key < ? ORDER BY key ASC LIMIT ?",
      ["scryve.outbox.a/", "scryve.outbox.a0", 2],
    )
    expect(plan.map((row) => row.detail).join(" ")).toMatch(
      /SEARCH kv_entries USING COVERING INDEX/i,
    )
  })
})
