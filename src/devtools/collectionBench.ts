import { normalizePrintingName } from "@/features/collection/cardPricing"
import {
  addCollectionCard,
  addCollectionCards,
  currentCollectionScope,
  removeCollectionEntry,
  updateCollectionEntry,
} from "@/features/collection/collectionStore"
import {
  collectionNames,
  collectionPage,
  collectionPricesSettling,
  collectionTotals,
} from "@/features/collection/collectionView"
import { ownedAmong } from "@/features/collection/useOwnedCards"
import type { CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"
import { localCardDb } from "@/storage/localDb"
import type { StoredCollectionEntry } from "@/storage/localDbTypes"

const SEED_BATCH = 2_000
const PLACES = 40
const CONDITIONS = ["NM", "NM", "NM", "LP", "MP"]
const REPEATS = 20

const pause = () => new Promise((resolve) => setTimeout(resolve, 0))
const benchId = (index: number) => `bench-${String(index).padStart(7, "0")}`

const WORDS = ["Sol", "Ring", "Dragon", "Storm", "Élan", "Knight", "of", "Ash", "River", "Oath"]

export function benchCatalog(size: number): {
  printings: CatalogPrinting[]
  prices: CatalogPrice[]
} {
  const printings = Array.from({ length: size }, (_, i): CatalogPrinting => {
    const card = Math.floor(i / 3)
    const name = `${WORDS[card % 10]} ${WORDS[Math.floor(card / 10) % 10]} ${card}`
    return {
      game: "mtg",
      printingId: `bench-p-${i}`,
      cardId: `bench-c-${card}`,
      name,
      nameNormalized: normalizePrintingName(name),
      setCode: `s${i % 300}`,
      collectorNumber: String(i),
      finishes: ["nonfoil", "foil"],
    }
  })
  const prices = printings.flatMap(({ game, printingId, finishes }, i) =>
    finishes.map((finish): CatalogPrice => ({
      game,
      printingId,
      finish,
      source: "tcgplayer",
      currency: "USD",
      retailCents: ((i * 7_919) % 9_000) + (finish === "foil" ? 50 : 0),
      updatedAt: "2026-12-01T00:00:00Z",
    })),
  )
  return { printings, prices }
}

function benchEntry(printing: CatalogPrinting, index: number): StoredCollectionEntry {
  const place = index % (PLACES * 2)
  return {
    id: benchId(index),
    game: printing.game,
    cardId: printing.cardId,
    printingId: printing.printingId,
    name: printing.name,
    setCode: printing.setCode,
    collectorNumber: printing.collectorNumber,
    finish: printing.finishes[index % Math.max(1, printing.finishes.length)] ?? "nonfoil",
    condition: CONDITIONS[index % CONDITIONS.length],
    language: "en",
    quantity: 1 + (index % 3),
    ...(place < PLACES ? { binderId: `bench-place-${place}` } : {}),
    imageUrl: printing.imageUrl,
    smallImageUrl: printing.smallImageUrl,
    createdAt: index,
    updatedAt: index,
  }
}

export async function seedBenchCollection(printings: readonly CatalogPrinting[], count: number) {
  const scope = currentCollectionScope()
  for (let place = 0; place < PLACES; place += 1)
    localCardDb.upsertBinder(
      {
        id: `bench-place-${place}`,
        kind: "binder",
        name: `Case ${place + 1}`,
        createdAt: place,
        updatedAt: place,
      },
      scope,
    )
  for (let start = 0; start < count; start += SEED_BATCH) {
    const length = Math.min(SEED_BATCH, count - start)
    localCardDb.upsertCollectionEntries(
      Array.from({ length }, (_, i) =>
        benchEntry(printings[(start + i) % printings.length], start + i),
      ),
      scope,
    )
    await pause()
  }
}

export async function benchCollection(games: readonly string[]) {
  const timings: Record<string, number> = {}
  const time = <T>(name: string, run: () => T): T => {
    const started = performance.now()
    const result = run()
    timings[name] = Math.round((performance.now() - started) * 10) / 10
    return result
  }
  const p95 = (name: string, run: (index: number) => void) => {
    const samples = Array.from({ length: REPEATS }, (_, index) => {
      const started = performance.now()
      run(index)
      return performance.now() - started
    }).sort((a, b) => a - b)
    timings[name] = Math.round(samples[Math.ceil(REPEATS * 0.95) - 1] * 10) / 10
  }

  const priced = performance.now()
  collectionTotals(games)
  let longestStep = 0
  while (collectionPricesSettling(games)) {
    const started = performance.now()
    await pause()
    longestStep = Math.max(longestStep, performance.now() - started)
  }
  timings.priceAll = Math.round(performance.now() - priced)
  timings.priceAllLongestStep = Math.round(longestStep)

  const places = collectionTotals(games)
  const page = (
    sort: "value" | "valueLow" | "name" | "recent",
    offset = 0,
    nameContains?: string,
  ) => collectionPage({ places, sort, nameContains, offset, limit: 200 })
  p95("totals", () => collectionTotals(games))
  p95("pageByValue", () => page("value"))
  p95("pageByLowValue", () => page("valueLow"))
  p95("pageByName", () => page("name"))
  p95("pageByRecent", () => page("recent"))
  p95("onePlace", (index) =>
    collectionPage({
      places: [places[index % places.length]],
      sort: "value",
      offset: 0,
      limit: 200,
    }),
  )
  p95("pageAfter10k", () => page("value", 10_000))
  const allNames = time("searchEveryName", () => collectionNames(games, ""))
  for (const needle of ["sol ring", "dragon", "a", "zzzz"])
    p95(`search:${needle}`, () => page("value", 0, needle))
  for (const [name, retailCents] of [
    ["priceUpTo5", { min: 1, max: 500 }],
    ["priceNoMatch", { min: 1_000_000_000, max: 2_000_000_000 }],
  ] as const)
    p95(name, () => collectionPage({ places, sort: "value", retailCents, offset: 0, limit: 200 }))
  time("ownedAmong175Results", () =>
    ownedAmong(
      { view: "bench", places, sort: "value" },
      { matchesCard: ({ retailCents }) => retailCents >= 5_000 },
      allNames.slice(0, 175),
    ),
  )

  const [sample] = page("name")
  const added: string[] = []
  p95("addThenRefresh", (index) => {
    added.push(addCollectionCard({ ...sample.entry, notes: `bench ${index}` }).id)
    collectionTotals(games)
    page("value")
  })
  p95("editThenRefresh", (index) => {
    updateCollectionEntry(added[index], { quantity: 5 })
    collectionTotals(games)
    page("value")
  })
  const importing = page("name").map(({ entry }) => entry)
  time("import1000", () =>
    addCollectionCards(
      importing
        .flatMap((entry) => Array.from({ length: 5 }, () => entry))
        .map((entry) => ({ ...entry, notes: "bench import" })),
    ),
  )
  const imported = localCardDb
    .findCollectionEntries(
      sample.entry.game,
      "cardId",
      importing.map((entry) => entry.cardId),
      currentCollectionScope(),
    )
    .filter((entry) => entry.notes === "bench import")
  localCardDb.transaction(() => {
    for (const id of [...added, ...imported.map((entry) => entry.id)]) removeCollectionEntry(id)
  })
  return { entries: places.reduce((sum, place) => sum + place.entries, 0), timings }
}
