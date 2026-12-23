import type { Href } from "expo-router"

import { benchCatalog, benchCollection, seedBenchCollection } from "@/devtools/collectionBench"
import { normalizePrintingName } from "@/features/collection/cardPricing"
import { COLLECTION_GAMES } from "@/features/collection/collectionGames"
import { notifyCollection } from "@/features/collection/collectionStore"
import { catalogDb } from "@/storage/catalogDb"

import { SeedError, type SeedParams } from "./seedTypes"

const GAME = "mtg"
const CATALOG_SIZE = 90_000
const MAX_ENTRIES = 1_000_000

/** why: seeding adds to whatever the device already holds, so run it on a test device; clear the app's data to undo it. */
export async function seedCollection(params: SeedParams): Promise<Href> {
  const count = Number(params.count ?? 500_000)
  if (!Number.isInteger(count) || count < 0 || count > MAX_ENTRIES)
    throw new SeedError(`count must be a whole number from 0 (only measure) to ${MAX_ENTRIES}.`)
  if (!catalogDb.hasPrintings(GAME)) {
    const catalog = benchCatalog(CATALOG_SIZE)
    await catalogDb.replacePrintingsAsync(GAME, catalog.printings, "bench")
    await catalogDb.replacePricesAsync(GAME, catalog.prices)
  }
  const started = performance.now()
  if (count > 0) {
    const names = catalogDb.listPrintingNames(GAME).map(normalizePrintingName)
    const printings = [...catalogDb.findPrintingsByNamesBatch(GAME, names).values()].flat()
    await seedBenchCollection(printings, count)
  }
  const seedMs = Math.round(performance.now() - started)
  const result = await benchCollection(COLLECTION_GAMES)
  notifyCollection()
  console.info(`scryve-collection-bench ${JSON.stringify({ seedMs, ...result })}`)
  return "/cards?tab=cards"
}
