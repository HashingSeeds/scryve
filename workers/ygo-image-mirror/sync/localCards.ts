import { pathToFileURL } from "node:url"
import { gzipSync } from "node:zlib"

import { checkCardFilters } from "./cardFilterCheck"
import { GUNDAM_CARD_DATASET } from "./gundamCards"
import { upload } from "./mtgDataset"
import { POKEMON_CARD_DATASET } from "./pokemonCards"
import type { BulkDataset } from "../../../convex/lib/games/cards"
import { FAB_CUBE_DATASET } from "../../../convex/lib/games/fleshAndBlood"
import { LORCANA_JSON_DATASET } from "../../../convex/lib/games/lorcana"
import { PUNK_RECORDS_DATASET } from "../../../convex/lib/games/onePiece"
import { YGOPRODECK_DATASET } from "../../../convex/lib/games/yugioh"
import {
  datasetLocalCard,
  encodeLocalCards,
  type SyncedCardGame,
  type LocalCard,
  localCardsPath,
} from "../../../convex/lib/localCards"

import { mirrorOrigin } from "./index"

type Source = {
  minCards: number
  build: () => Promise<{ version: string; cards: LocalCard[] }>
}

function bulkSource(dataset: BulkDataset, minCards: number): Source {
  return {
    minCards,
    build: async () => {
      if ("fetch" in dataset) {
        const fetched = await dataset.fetch()
        if (!fetched) throw new Error("Dataset fetch returned no data")
        return { version: fetched.version, cards: fetched.load().map(datasetLocalCard) }
      }
      const version = await dataset.version()
      if (!version) throw new Error("Dataset version is empty")
      return { version, cards: (await dataset.load(version)).map(datasetLocalCard) }
    },
  }
}

/** why: Magic's file comes out of the Scryfall pass in mtgDataset.ts; other games build here from the loader Convex already uses. */
const SOURCES = {
  ygo: bulkSource(YGOPRODECK_DATASET, 13_000),
  fab: bulkSource(FAB_CUBE_DATASET, 4_000),
  lorcana: bulkSource(LORCANA_JSON_DATASET, 1_500),
  pokemon: bulkSource(POKEMON_CARD_DATASET, 20_000),
  onepiece: bulkSource(PUNK_RECORDS_DATASET, 1_500),
  gundam: bulkSource(GUNDAM_CARD_DATASET, 1_100),
} satisfies Record<SyncedCardGame, Source>

type SyncOptions = {
  game: SyncedCardGame
  mirrorBaseUrl: string
  mirrorToken: string
  dryRun?: boolean
  /** why: the scheduled run only refreshes files, so a new system's first upload is a decision someone makes by naming it. */
  onlyPublished?: boolean
  minCards?: number
  fetch?: typeof fetch
  report?: (entry: Record<string, unknown>) => void
}

async function isPublished({ game, mirrorBaseUrl, fetch: fetcher = fetch }: SyncOptions) {
  const response = await fetcher(mirrorOrigin(mirrorBaseUrl) + localCardsPath(game), {
    method: "HEAD",
  })
  if (!response.ok && response.status !== 404)
    throw new Error(`Card server answered ${response.status}`)
  return response.ok
}

export async function syncLocalCards(options: SyncOptions) {
  const report = options.report ?? ((entry) => console.log(JSON.stringify(entry)))
  if (options.onlyPublished && !options.dryRun && !(await isPublished(options))) {
    report({ event: "local_cards_unpublished", game: options.game })
    return undefined
  }
  const source = SOURCES[options.game]
  const minCards = options.minCards ?? source.minCards
  const { version, cards } = await source.build()
  const gzip = gzipSync(encodeLocalCards(version, cards), { level: 9 })
  const result = { game: options.game, version, cards: cards.length, gzipBytes: gzip.byteLength }
  report({ event: "local_cards_built", ...result })

  if (cards.length < minCards) {
    throw new Error(`Refusing to upload ${cards.length} cards; expected at least ${minCards}`)
  }
  const filters = checkCardFilters(options.game, cards)
  report({ event: "card_filters_checked", game: options.game, uncovered: filters.uncovered })
  if (filters.unmatched.length > 0) {
    throw new Error(`Filter options that match no card: ${filters.unmatched.join(", ")}`)
  }
  if (options.dryRun) return result
  if (!options.mirrorToken) throw new Error("YGO_MIRROR_TOKEN is required")
  await upload(options.fetch ?? fetch, {
    origin: mirrorOrigin(options.mirrorBaseUrl),
    token: options.mirrorToken,
    path: localCardsPath(options.game),
    gzip,
  })
  report({ event: "local_cards_uploaded", ...result })
  return result
}

const isSyncedCardGame = (game: string): game is SyncedCardGame => Object.hasOwn(SOURCES, game)

async function main() {
  const named = process.argv.slice(2).find((arg) => arg && !arg.startsWith("--"))
  const games = Object.keys(SOURCES)
    .filter(isSyncedCardGame)
    .filter((game) => !named || game === named)
  if (games.length === 0) {
    throw new Error(`Pick a game to sync: ${Object.keys(SOURCES).join(", ")}`)
  }
  const failures: string[] = []
  for (const game of games) {
    await syncLocalCards({
      game,
      mirrorBaseUrl: process.env.YGO_MIRROR_BASE_URL ?? "",
      mirrorToken: process.env.YGO_MIRROR_TOKEN ?? "",
      dryRun: process.argv.includes("--dry-run"),
      onlyPublished: !named,
    }).catch((error: unknown) => {
      failures.push(`${game}: ${error instanceof Error ? error.message : "Unknown error"}`)
    })
  }
  if (failures.length > 0) throw new Error(failures.join("; "))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "sync_failed",
        error: error instanceof Error ? error.message : "Unknown error",
      }),
    )
    process.exitCode = 1
  })
}
