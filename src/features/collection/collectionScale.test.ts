import { openDatabaseSync } from "expo-sqlite"

import { benchCollection, seedBenchCollection } from "@/devtools/collectionBench"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"
import { localCardDb } from "@/storage/localDb"

import {
  findCollectionEntries,
  listCollectionEntries,
  LOCAL_COLLECTION_SCOPE,
  setCollectionScope,
} from "./collectionStore"
import { collectionPage, collectionTotals } from "./collectionView"
import { __queriedSql } from "../../../test/support/mockExpoSqlite"

const WORDS = ["Sol", "Ring", "Dragon", "Storm", "Élan", "Knight", "of", "Ash", "River", "Oath"]

function catalog(size: number): CatalogPrinting[] {
  return Array.from({ length: size }, (_, i) => {
    const card = Math.floor(i / 3)
    const name = `${WORDS[card % 10]} ${WORDS[Math.floor(card / 10) % 10]} ${card}`
    return {
      game: "mtg",
      printingId: `p-${i}`,
      cardId: `c-${card}`,
      name,
      nameNormalized: name.toLowerCase(),
      setCode: `s${i % 300}`,
      collectorNumber: String(i),
      finishes: ["nonfoil", "foil"],
    }
  })
}

async function seed(entries: number, printingCount: number) {
  localCardDb.clearAll()
  catalogDb.clearAll()
  setCollectionScope(LOCAL_COLLECTION_SCOPE)
  const printings = catalog(printingCount)
  catalogDb.replacePrices(
    "mtg",
    printings.flatMap(({ printingId }, i) =>
      (["nonfoil", "foil"] as const).map((finish) => ({
        game: "mtg",
        printingId,
        finish,
        source: "tcgplayer",
        currency: "USD" as const,
        retailCents: ((i * 7_919) % 9_000) + (finish === "foil" ? 50 : 0),
        updatedAt: "2026-12-01T00:00:00Z",
      })),
    ),
  )
  await seedBenchCollection(printings, entries)
}

describe("collection at scale", () => {
  // why: a sort or a table scan here costs seconds at 500,000 cards but passes unnoticed in a small collection.
  it("reads every page from an index, without sorting or scanning the collection", async () => {
    await seed(2_000, 300)
    const places = collectionTotals(["mtg"])
    __queriedSql.length = 0
    for (const sort of ["value", "valueLow", "name", "recent"] as const)
      collectionPage({ places, sort, offset: 0, limit: 200 })
    listCollectionEntries({ game: "mtg", binderId: null, cardId: "c-1" })
    findCollectionEntries("mtg", "cardId", ["c-1"])
    findCollectionEntries("mtg", "printingId", ["p-1"])
    const queries = [...__queriedSql]
    expect(queries).toHaveLength(7)
    const raw = openDatabaseSync("scryve-cards.db")
    for (const sql of queries) {
      const plan = raw
        .getAllSync<{ detail: string }>(
          `EXPLAIN QUERY PLAN ${sql}`,
          (sql.match(/\?/g) ?? []).map(() => null),
        )
        .map(({ detail }) => detail)
      const sorts = sql.includes("+updated_at")
        ? /SCAN collection_entries/
        : /SCAN collection_entries|TEMP B-TREE/
      expect(plan.filter((step) => sorts.test(step))).toEqual([])
      if (sql.includes("+updated_at"))
        expect(plan.join()).toMatch(/idx_collection_scope_(game_card|printing)/)
    }
  })

  const benchmark = process.env.COLLECTION_BENCH ? it : it.skip
  benchmark(
    "benchmarks COLLECTION_BENCH entries",
    async () => {
      const started = performance.now()
      await seed(Number(process.env.COLLECTION_BENCH), 90_000)
      const seedMs = Math.round(performance.now() - started)
      const result = await benchCollection(["mtg", "pokemon", "yugioh"])
      process.stderr.write(`${JSON.stringify({ seedMs, ...result }, null, 1)}\n`)
    },
    600_000,
  )
})
