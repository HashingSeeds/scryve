import { openDatabaseSync } from "expo-sqlite"

import { catalogDb } from "@/storage/catalogDb"
import { localCardDb, resetLocalCardDbConnection } from "@/storage/localDb"
import type { StoredCollectionEntry } from "@/storage/localDbTypes"
import { storage } from "@/utils/storage"

import { otherStorePrice } from "./cardPricing"
import {
  addCollectionCard,
  LOCAL_COLLECTION_SCOPE,
  moveCollectionEntries,
  notifyCollection,
  removeCollectionEntry,
  setCollectionScope,
  updateCollectionEntry,
} from "./collectionStore"
import * as native from "./collectionView"
import * as web from "./collectionView.web"

const SORTS = ["value", "valueLow", "name", "recent"] as const
const GAMES = ["mtg", "pokemon"]
const NAMES = ["Sol Ring", "Éowyn, Fearless Knight", "lim-dûl's vault", "Zuran Orb", "Opt"]

function setPrices(cents: (index: number) => number) {
  for (const game of GAMES)
    catalogDb.replacePrices(
      game,
      Array.from({ length: 46 }, (_, i) => ({
        game,
        printingId: `p-${i}`,
        finish: i % 3 === 0 ? "foil" : "nonfoil",
        source: i < 40 ? "tcgplayer" : i % 2 ? "cardkingdom" : "manapool",
        currency: "USD" as const,
        retailCents: cents(i),
        updatedAt: "2026-12-01T00:00:00Z",
      })),
    )
}

function entry(i: number): StoredCollectionEntry {
  return {
    id: `entry-${String(i).padStart(5, "0")}`,
    game: GAMES[i % 5 === 0 ? 1 : 0],
    cardId: `card-${i % 25}`,
    printingId: `p-${i % 50}`,
    name: NAMES[i % NAMES.length],
    setCode: "fdn",
    collectorNumber: String(i),
    finish: i % 2 === 0 ? "foil" : "nonfoil",
    condition: i % 7 === 0 ? "LP" : "NM",
    language: "en",
    quantity: 1 + (i % 4),
    ...(i % 11 === 0 ? { printingUnconfirmed: true } : {}),
    ...(i % 3 === 0 ? {} : { binderId: `binder-${i % 3}` }),
    createdAt: i,
    updatedAt: i % 60,
  }
}

const sortedTotals = (view: typeof web) =>
  view
    .collectionTotals(GAMES)
    .sort((a, b) => (`${a.game}/${a.binderId ?? ""}` < `${b.game}/${b.binderId ?? ""}` ? -1 : 1))

function expectSameView() {
  notifyCollection()
  const totals = sortedTotals(native)
  expect(totals).toEqual(sortedTotals(web))
  for (const needle of ["", "o", "EOWYN", "dul's"])
    expect(native.collectionNames(GAMES, needle).sort()).toEqual(
      web.collectionNames(GAMES, needle).sort(),
    )
  for (const sort of SORTS)
    for (const places of [totals, totals.filter((place) => place.binderId === undefined)])
      for (const named of [
        {},
        { names: ["Opt", "Zuran Orb"] },
        { nameContains: "Dul" },
        { retailCents: { min: 125, max: 200 } },
        { unconfirmedOnly: true },
      ]) {
        const query = { places, sort, ...named, offset: named.unconfirmedOnly ? 3 : 30, limit: 50 }
        expect(native.collectionPage(query)).toEqual(web.collectionPage(query))
        if (named.names) {
          const keys = (view: typeof web) =>
            new Set(
              view
                .ownedPrintings(query)
                .map(
                  ({ entry, retailCents }) => `${entry.name}/${entry.printingId}/${retailCents}`,
                ),
            )
          expect(keys(native)).toEqual(keys(web))
        }
      }
}

const chooseOtherStores = (choice: string) => storage.set("collection.otherStorePrices", choice)

beforeEach(() => {
  chooseOtherStores("show")
  localCardDb.clearAll()
  catalogDb.clearAll()
  setCollectionScope(LOCAL_COLLECTION_SCOPE)
  setPrices((i) => 100 + ((i * 37) % 11) * 25)
})

describe("collection view", () => {
  it("answers from SQLite what the in-memory view answers, through every kind of edit", () => {
    localCardDb.upsertCollectionEntries(Array.from({ length: 400 }, (_, i) => entry(i)))
    expectSameView()

    addCollectionCard({ ...entry(3), binderId: "binder-9" })
    updateCollectionEntry("entry-00001", { quantity: 9 })
    updateCollectionEntry("entry-00002", { finish: "nonfoil", printingId: "p-7" })
    updateCollectionEntry("entry-00004", { condition: "LP" })
    removeCollectionEntry("entry-00006")
    moveCollectionEntries(["entry-00007", "entry-00008"], "binder-1")
    localCardDb.dropCollectionEntry("entry-00010")
    localCardDb.upsertCollectionEntry({ ...entry(6), name: "Opt", game: "pokemon" })
    localCardDb.moveCollectionScope(LOCAL_COLLECTION_SCOPE, "account-a")
    setCollectionScope("account-a")
    expectSameView()
  })

  it("drops an edited card's old price until the new one is known", () => {
    addCollectionCard(entry(1))
    const places = native.collectionTotals(["mtg"])
    const read = () => native.collectionPage({ places, sort: "name", offset: 0, limit: 1 })[0]
    expect(read().retailCents).toBeGreaterThan(0)

    catalogDb.clearAll()
    updateCollectionEntry(read().entry.id, { condition: "LP" })
    expect(read().retailCents).toBe(0)
    expect(native.collectionTotals(["mtg"])[0].retailCents).toBe(0)
  })

  it("leaves a guessed printing out of the value until someone names the printing", () => {
    const guess = { ...entry(1), printingUnconfirmed: true, quantity: 2 }
    const known = addCollectionCard({ ...entry(1), quantity: 1 })
    const guessed = addCollectionCard(guess)
    expect(guessed.id).not.toBe(known.id)
    expect(addCollectionCard(guess)).toMatchObject({ id: guessed.id, quantity: 4 })

    const total = () => native.collectionTotals(["mtg"])[0]
    const unit = total().retailCents
    expect(unit).toBeGreaterThan(0)
    expect(total()).toMatchObject({ cards: 5, unconfirmedCards: 4 })

    updateCollectionEntry(guessed.id, { quantity: 3 })
    expect(total()).toMatchObject({ retailCents: unit, unconfirmedCards: 3 })

    updateCollectionEntry(guessed.id, { printingId: guessed.printingId })
    expect(total()).toMatchObject({ retailCents: unit * 4, unconfirmedCards: 0 })
  })

  it("reprices the whole collection in the background after the catalog changes", () => {
    jest.useFakeTimers({ doNotFake: ["performance"] })
    const realNow = performance.now
    let clock = 0
    performance.now = () => (clock += 4)
    try {
      localCardDb.upsertCollectionEntries(
        Array.from({ length: 2_000 }, (_, i) => ({ ...entry(i), printingId: `p-${i}` })),
      )
      native.collectionTotals(GAMES)
      jest.runAllTimers()
      expect(native.collectionPricesSettling(GAMES)).toBe(false)
      expectSameView()

      setPrices((i) => 5_000 - i)
      native.collectionTotals(GAMES)
      expect(native.collectionPricesSettling(GAMES)).toBe(true)
      jest.runAllTimers()
      expectSameView()
    } finally {
      performance.now = realNow
      jest.useRealTimers()
    }
  })

  it("counts other stores' prices only while the player chooses to", () => {
    localCardDb.upsertCollectionEntries(Array.from({ length: 100 }, (_, i) => entry(i)))
    const sum = () => {
      const totals = native.collectionTotals(GAMES)
      return {
        retail: totals.reduce((cents, total) => cents + total.retailCents, 0),
        other: totals.reduce((cents, total) => cents + total.otherCents, 0),
      }
    }
    const shown = sum()
    expect(shown.other).toBeGreaterThan(0)

    chooseOtherStores("count")
    expect(sum()).toEqual({ retail: shown.retail + shown.other, other: shown.other })
    expectSameView()

    chooseOtherStores("hide")
    expect(sum()).toEqual(shown)
    expectSameView()
  })

  it("reprices every card when the player changes their mind while repricing runs", () => {
    jest.useFakeTimers({ doNotFake: ["performance"] })
    const realNow = performance.now
    let clock = 0
    performance.now = () => (clock += 4)
    try {
      localCardDb.upsertCollectionEntries(Array.from({ length: 400 }, (_, i) => entry(i)))
      const settle = () => {
        native.collectionTotals(GAMES)
        jest.runAllTimers()
      }
      settle()

      // why: cards imported just before the change are priced ahead of the walk.
      const imported = Array.from({ length: 100 }, (_, i) => ({ ...entry(i), id: `new-${i}` }))
      localCardDb.upsertCollectionEntries(imported)
      chooseOtherStores("count")
      native.collectionTotals(GAMES)
      expect(native.collectionPricesSettling(GAMES)).toBe(true)
      chooseOtherStores("show")
      settle()
      expectSameView()
    } finally {
      performance.now = realNow
      jest.useRealTimers()
    }
  })

  it("keeps another store's price out of the value", () => {
    catalogDb.replacePrices("mtg", [
      {
        game: "mtg",
        printingId: "p-1",
        finish: "nonfoil",
        source: "cardkingdom",
        currency: "USD",
        retailCents: 53_500,
        updatedAt: "2026-12-01T00:00:00Z",
      },
    ])
    addCollectionCard({ ...entry(1), quantity: 1 })
    expect(native.collectionTotals(["mtg"])).toMatchObject([
      { cards: 1, retailCents: 0, otherCards: 1, otherCents: 53_500 },
    ])
    expect(otherStorePrice("mtg", "p-1", "nonfoil")).toEqual({
      store: "cardkingdom",
      cents: 53_500,
    })
  })

  it("builds prices, totals and names for a collection saved before they existed", () => {
    localCardDb.upsertCollectionEntries(
      Array.from({ length: 100 }, (_, i) => ({ ...entry(i), printingUnconfirmed: undefined })),
    )
    removeCollectionEntry("entry-00003")
    const raw = openDatabaseSync("scryve-cards.db")
    raw.execSync(`
      DROP TRIGGER collection_entry_added; DROP TRIGGER collection_entry_removed;
      DROP TRIGGER collection_entry_counted; DROP TRIGGER collection_entry_named;
      DROP TRIGGER collection_entry_replaced;
      DROP TABLE collection_totals; DROP TABLE collection_names; DROP TABLE collection_pricing;
      ${SORTS.map((sort) => `DROP INDEX idx_collection_sort_${sort};`).join("")}
      DROP INDEX idx_collection_unpriced; DROP INDEX idx_collection_unkeyed;
      DROP INDEX idx_collection_unconfirmed; DROP INDEX idx_collection_other_store;
      ALTER TABLE collection_entries DROP COLUMN printing_unconfirmed;
      ALTER TABLE collection_entries DROP COLUMN name_key;
      ALTER TABLE collection_entries DROP COLUMN retail_cents;
      ALTER TABLE collection_entries DROP COLUMN buylist_cents;
      ALTER TABLE collection_entries DROP COLUMN other_cents;
      ALTER TABLE collection_entries DROP COLUMN priced;
      PRAGMA user_version = 5;
    `)
    resetLocalCardDbConnection()
    expectSameView()
  })

  it("recovers after an older app version wrote to the upgraded database", () => {
    localCardDb.upsertCollectionEntries(Array.from({ length: 100 }, (_, i) => entry(i)))
    expectSameView()
    openDatabaseSync("scryve-cards.db").execSync(`
      INSERT OR REPLACE INTO collection_entries
        (owner_scope, id, game, card_id, printing_id, name, set_code, collector_number, finish,
         condition, language, quantity, created_at, updated_at)
      SELECT owner_scope, id, game, card_id, printing_id, name, set_code, collector_number, finish,
        condition, language, quantity + 5, created_at, updated_at
      FROM collection_entries WHERE id < 'entry-00010';
    `)
    resetLocalCardDbConnection()
    expectSameView()
  })

  it("forgets a card an older app version changed and then deleted", () => {
    localCardDb.upsertCollectionEntries(Array.from({ length: 10 }, (_, i) => entry(i)))
    openDatabaseSync("scryve-cards.db").execSync(`
      INSERT OR REPLACE INTO collection_entries
        (owner_scope, id, game, card_id, printing_id, name, set_code, collector_number, finish,
         condition, language, quantity, created_at, updated_at)
      SELECT owner_scope, id, game, card_id, printing_id, name, set_code, collector_number, finish,
        condition, language, quantity, created_at, updated_at
      FROM collection_entries WHERE id = 'entry-00001';
      DELETE FROM collection_entries WHERE id = 'entry-00001';
    `)
    resetLocalCardDbConnection()
    expectSameView()
  })

  it("drops the prices an older app version gave guessed printings", () => {
    localCardDb.upsertCollectionEntries(Array.from({ length: 100 }, (_, i) => entry(i)))
    expectSameView()
    openDatabaseSync("scryve-cards.db").execSync(
      "UPDATE collection_entries SET retail_cents = 900, buylist_cents = 400 WHERE printing_unconfirmed = 1",
    )
    resetLocalCardDbConnection()
    expectSameView()
  })
})
