import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"
import { localCardDb } from "@/storage/localDb"
import type { StoredCollectionEntry } from "@/storage/localDbTypes"

import * as cardPricing from "./cardPricing"
import { resolveCardRowMeta, resolveDeckCardRowMeta } from "./cardRowMeta"
import {
  catalogPrintingsForPulledRecords,
  enqueueSyncRecords,
  entryRecord,
  pendingSyncRecords,
  type PulledRecord,
  writeSyncState,
} from "./collectionOutbox"
import {
  addCollectionCard,
  getCollectionEntry,
  LOCAL_COLLECTION_SCOPE,
  setCollectionScope,
} from "./collectionStore"
import { computeDeckOwnership } from "./deckOwnership"
import {
  addScannedCopy,
  changeScannedCopy,
  removeScannedCopy,
  restoreScannedCopy,
} from "./scannedCopies"
import {
  createScanSession,
  recordScannedItem,
  removeScannedItem,
  repriceScanSession,
} from "./scanSession"

describe("collection SQLite scale benchmark (30,000 cards)", () => {
  beforeEach(() => {
    localCardDb.clearAll()
    catalogDb.clearAll()
  })

  it("queries, values, and checks 100-card deck ownership against 30,000 stored cards smoothly", () => {
    const totalEntries = 30_000
    const now = Date.now()
    const entries: StoredCollectionEntry[] = new Array(totalEntries)
    const printings: CatalogPrinting[] = new Array(2_000)
    const prices: CatalogPrice[] = new Array(2_000)

    for (let i = 0; i < 2_000; i += 1) {
      printings[i] = {
        game: "mtg",
        printingId: `p-${i}`,
        cardId: `card-${i}`,
        name: `Card ${i}`,
        nameNormalized: `card ${i}`,
        setCode: i % 2 === 0 ? "fdn" : "cmm",
        collectorNumber: String(i + 1),
        finishes: ["nonfoil"],
      }
      prices[i] = {
        game: "mtg",
        printingId: `p-${i}`,
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 100 + (i % 500),
        updatedAt: "2026-11-24T00:00:00Z",
      }
    }
    catalogDb.replacePrintings("mtg", printings, "bench-v1")
    catalogDb.replacePrices("mtg", prices)

    for (let i = 0; i < totalEntries; i += 1) {
      const cardIndex = i % 2_000
      entries[i] = {
        id: `entry-${i}`,
        game: "mtg",
        cardId: `card-${cardIndex}`,
        printingId: `p-${cardIndex}`,
        name: `Card ${cardIndex}`,
        setCode: cardIndex % 2 === 0 ? "fdn" : "cmm",
        collectorNumber: String(cardIndex + 1),
        finish: "nonfoil",
        condition: "NM",
        language: "en",
        quantity: 1,
        binderId: i < 5_000 ? "binder-1" : undefined,
        createdAt: now,
        updatedAt: now - i,
      }
    }
    localCardDb.upsertCollectionEntries(entries)

    // why: the first read also pays for garbage collecting the setup above, over a second on a busy CI runner, so the fastest read counts.
    const binderReadsMs = Array.from({ length: 3 }, () => {
      const start = performance.now()
      const rows = localCardDb.listCollectionEntries({ game: "mtg", binderId: "binder-1" })
      const ms = performance.now() - start
      expect(rows).toHaveLength(5_000)
      return ms
    })
    expect(Math.min(...binderReadsMs)).toBeLessThan(1_000)

    const allRows = localCardDb.listCollectionEntries({ game: "mtg" })
    const batchSpy = jest.spyOn(catalogDb, "getPricesBatch")
    const perRowSpy = jest.spyOn(catalogDb, "getPricesForPrinting")
    const tValueStart = performance.now()
    const valued = cardPricing.valueCollectionEntries("mtg", allRows)
    const tValueMs = performance.now() - tValueStart
    expect(batchSpy).toHaveBeenCalledTimes(1)
    expect(perRowSpy).not.toHaveBeenCalled()
    batchSpy.mockRestore()
    perRowSpy.mockRestore()
    expect(valued.items).toHaveLength(totalEntries)
    expect(valued.totals.cards).toBe(totalEntries)
    expect(valued.totals.retailCents).toBeGreaterThan(0)
    expect(tValueMs).toBeLessThan(1_000)

    const deckCards = Array.from({ length: 100 }, (_, i) => ({
      name: `Card ${i}`,
      quantity: 1,
      oracleId: `card-${i}`,
      scryfallId: `p-${i}`,
    }))
    const tOwnStart = performance.now()
    const ownership = computeDeckOwnership("mtg", deckCards)
    const tOwnMs = performance.now() - tOwnStart

    expect(ownership.totalCards).toBe(100)
    expect(ownership.ownedCards).toBe(100)
    expect(ownership.missingCards).toBe(0)
    expect(tOwnMs).toBeLessThan(250)

    const metaBatchSpy = jest.spyOn(catalogDb, "getPricesBatch")
    const metaPerRowSpy = jest.spyOn(catalogDb, "getPricesForPrinting")
    const tDeckMetaStart = performance.now()
    const deckMeta = resolveDeckCardRowMeta("mtg", deckCards, ownership)
    const tDeckMetaMs = performance.now() - tDeckMetaStart
    expect(metaBatchSpy).toHaveBeenCalledTimes(1)
    expect(metaPerRowSpy).not.toHaveBeenCalled()
    expect(deckMeta.size).toBe(100)
    expect(deckMeta.get(deckCards[0])).toEqual({ price: { cents: 100 }, owned: 15, needed: 1 })
    expect(tDeckMetaMs).toBeLessThan(250)

    const tSearchMetaStart = performance.now()
    const searchMeta = resolveCardRowMeta("mtg", deckCards.slice(0, 60))
    const tSearchMetaMs = performance.now() - tSearchMetaStart
    expect(metaBatchSpy).toHaveBeenCalledTimes(2)
    expect(metaPerRowSpy).not.toHaveBeenCalled()
    expect(searchMeta.size).toBe(60)
    expect(searchMeta.get(deckCards[0])).toEqual({ price: { cents: 100 }, owned: 15 })
    expect(tSearchMetaMs).toBeLessThan(250)
    metaBatchSpy.mockRestore()
    metaPerRowSpy.mockRestore()
  })

  it("tracks 500 high-volume scans incrementally without O(N^2) re-reads or full re-valuations", () => {
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    const printings: CatalogPrinting[] = []
    const prices: CatalogPrice[] = []
    for (let i = 0; i < 500; i += 1) {
      printings.push({
        game: "mtg",
        printingId: `scan-p-${i}`,
        cardId: `scan-c-${i}`,
        name: `Scan Card ${i}`,
        nameNormalized: `scan card ${i}`,
        setCode: "fdn",
        collectorNumber: String(i + 1),
        finishes: ["nonfoil", "foil"],
        imageUrl: `https://cards.scryfall.io/normal/front/a/b/scan-p-${i}.jpg`,
        smallImageUrl: `https://cards.scryfall.io/small/front/a/b/scan-p-${i}.jpg`,
      })
      prices.push(
        {
          game: "mtg",
          printingId: `scan-p-${i}`,
          finish: "nonfoil",
          source: "tcgplayer",
          currency: "USD",
          retailCents: 100 + i,
          updatedAt: "2026-12-01T00:00:00Z",
        },
        {
          game: "mtg",
          printingId: `scan-p-${i}`,
          finish: "foil",
          source: "tcgplayer",
          currency: "USD",
          retailCents: 500 + i,
          updatedAt: "2026-12-01T00:00:00Z",
        },
      )
    }
    catalogDb.replacePrintings("mtg", printings, "scan-v1")
    catalogDb.replacePrices("mtg", prices)

    const fullValuations = jest.spyOn(cardPricing, "valueCollectionEntries")
    const session = createScanSession()
    const tScanStart = performance.now()
    for (let i = 0; i < 500; i += 1) {
      const binderId = i % 2 === 0 ? "binder-a" : "binder-b"
      const entryId = addScannedCopy(
        "mtg",
        {
          name: `Scan Card ${i}`,
          cardId: `scan-c-${i}`,
          printingId: `scan-p-${i}`,
          setCode: "fdn",
          collectorNumber: String(i + 1),
          finish: "nonfoil",
          condition: "NM",
          language: "en",
        },
        binderId,
      )
      const entry = getCollectionEntry(entryId)!
      recordScannedItem(session, i + 1, {
        entryId,
        binderId: entry.binderId,
        cents: cardPricing.unitRetailCents("mtg", entry),
      })
    }
    const editedId = changeScannedCopy("mtg", session.items.get(1)!.entryId, {
      name: "Scan Card 0",
      printingId: "scan-p-0",
      setCode: "fdn",
      collectorNumber: "1",
      finish: "foil",
      condition: "NM",
    })!
    const editedEntry = getCollectionEntry(editedId)!
    recordScannedItem(session, 1, {
      entryId: editedId,
      binderId: editedEntry.binderId,
      cents: cardPricing.unitRetailCents("mtg", editedEntry),
    })
    const removedItem = removeScannedItem(session, 2)!
    const removedSnapshot = removeScannedCopy(removedItem.entryId)!
    const restoredId = restoreScannedCopy(removedSnapshot)
    const restoredEntry = getCollectionEntry(restoredId)!
    recordScannedItem(session, 2, {
      entryId: restoredId,
      binderId: restoredEntry.binderId,
      cents: cardPricing.unitRetailCents("mtg", restoredEntry),
    })
    const tScanMs = performance.now() - tScanStart

    expect(fullValuations).not.toHaveBeenCalled()
    expect(session.countsByBinder.get("binder-a")).toBe(250)
    expect(session.countsByBinder.get("binder-b")).toBe(250)
    expect(tScanMs).toBeLessThan(1_000)

    const expectedTotal = session.totalCents
    const batchSpy = jest.spyOn(catalogDb, "getPricesBatch")
    const repricedTotal = repriceScanSession(session, "mtg", getCollectionEntry)
    expect(batchSpy).toHaveBeenCalledTimes(1)
    expect(repricedTotal).toBe(expectedTotal)
    fullValuations.mockRestore()
    batchSpy.mockRestore()
  })

  it("reads pending outbox batches through indexed prefix lookup without full KV scans", () => {
    const scope = "scope-outbox-perf"
    writeSyncState(scope, { cursor: 0, uploaded: true })
    localCardDb.transaction(() => {
      for (let i = 0; i < 10_000; i += 1) {
        localCardDb.setKv(`unrelated.cache.v1.${String(i).padStart(5, "0")}`, "x")
      }
    })
    const records = Array.from({ length: 1_000 }, (_, i) =>
      entryRecord({
        id: `entry-${String(i).padStart(4, "0")}`,
        game: "mtg",
        cardId: `card-${i}`,
        printingId: `p-${i}`,
        name: `Card ${i}`,
        setCode: "fdn",
        collectorNumber: String(i + 1),
        finish: "nonfoil",
        condition: "NM",
        language: "en",
        quantity: 1,
        createdAt: 100,
        updatedAt: 100,
      }),
    )
    enqueueSyncRecords(scope, records)

    const fullScanSpy = jest.spyOn(localCardDb, "getAllKvKeys")
    const prefixSpy = jest.spyOn(localCardDb, "listKvKeysByPrefix")
    const tStart = performance.now()
    const batch = pendingSyncRecords(scope, 500)
    const tMs = performance.now() - tStart

    expect(fullScanSpy).not.toHaveBeenCalled()
    expect(prefixSpy).toHaveBeenCalledTimes(1)
    expect(batch).toHaveLength(500)
    expect(batch[0].id).toBe("entry-0000")
    expect(batch[499].id).toBe("entry-0499")
    expect(tMs).toBeLessThan(250)
    fullScanSpy.mockRestore()
    prefixSpy.mockRestore()
  })

  it("hydrates 500 URL-less pulled collection entries in a single batch catalog query", () => {
    const printings: CatalogPrinting[] = Array.from({ length: 500 }, (_, i) => ({
      game: "mtg",
      printingId: `scryfall-uuid-${String(i).padStart(4, "0")}`,
      cardId: `oracle-${i}`,
      name: `Card ${i}`,
      nameNormalized: `card ${i}`,
      setCode: "fdn",
      collectorNumber: String(i + 1),
      finishes: ["nonfoil"],
      imageUrl: `https://cards.scryfall.io/normal/front/a/b/scryfall-uuid-${String(i).padStart(4, "0")}.jpg?1731691234`,
      smallImageUrl: `https://cards.scryfall.io/small/front/a/b/scryfall-uuid-${String(i).padStart(4, "0")}.jpg?1731691234`,
    }))
    catalogDb.replacePrintings("mtg", printings, "img-v1")

    const pulled: PulledRecord[] = printings.map((printing, i) => ({
      ...entryRecord(
        addCollectionCard({
          game: "mtg",
          cardId: printing.cardId,
          printingId: printing.printingId,
          name: printing.name,
          setCode: printing.setCode,
          collectorNumber: printing.collectorNumber,
          now: 100 + i,
        }),
      ),
      revision: i + 1,
    }))

    const batchSpy = jest.spyOn(catalogDb, "getPrintingsBatch")
    const singleSpy = jest.spyOn(catalogDb, "getPrinting")
    const hydrated = catalogPrintingsForPulledRecords(pulled)

    expect(batchSpy).toHaveBeenCalledTimes(1)
    expect(singleSpy).not.toHaveBeenCalled()
    expect(hydrated.size).toBe(500)
    expect(hydrated.get(pulled[0])?.smallImageUrl).toBe(printings[0].smallImageUrl)
    batchSpy.mockRestore()
    singleSpy.mockRestore()
  })
})
