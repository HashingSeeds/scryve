import type { Href } from "expo-router"

import { benchCollection, seedBenchCollection } from "@/devtools/collectionBench"
import { normalizePrintingName } from "@/features/collection/cardPricing"
import { ensureCatalogSynced } from "@/features/collection/catalogSync"
import { COLLECTION_GAMES } from "@/features/collection/collectionGames"
import { notifyCollection } from "@/features/collection/collectionStore"
import { catalogDb } from "@/storage/catalogDb"

import { SeedError, type SeedParams } from "./seedTypes"

const GAME = "mtg"
const MAX_ENTRIES = 1_000_000

/** why: seeding adds to whatever the device already holds, so run it on a test device; clear the app's data to undo it. */
export async function seedCollection(params: SeedParams): Promise<Href> {
  const count = Number(params.count ?? 500_000)
  if (!Number.isInteger(count) || count < 1 || count > MAX_ENTRIES)
    throw new SeedError(`count must be a whole number from 1 to ${MAX_ENTRIES}.`)
  await ensureCatalogSynced(GAME)
  const names = catalogDb.listPrintingNames(GAME)
  const printings = [
    ...catalogDb.findPrintingsByNamesBatch(GAME, names.map(normalizePrintingName)).values(),
  ].flat()
  if (printings.length === 0) throw new SeedError("The Magic card catalog has not loaded yet.")
  const started = performance.now()
  await seedBenchCollection(printings, count)
  const seedMs = Math.round(performance.now() - started)
  const result = await benchCollection(COLLECTION_GAMES)
  notifyCollection()
  console.info(`scryve-collection-bench ${JSON.stringify({ seedMs, ...result })}`)
  return "/cards"
}
