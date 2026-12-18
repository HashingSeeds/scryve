import { useEffect, useState } from "react"
import { useConvex } from "convex/react"
import type { FunctionReturnType } from "convex/server"

import { useCatalogSync } from "@/features/collection/catalogSync"
import { systemCommerceCapabilities } from "@/features/collection/systemCapabilities"
import { useKeywordRemindersVersion } from "@/features/rules/localCards"
import { catalogDb } from "@/storage/catalogDb"
import { registerMemoryPressureCleaner } from "@/utils/memoryPressure"
import { loadString, saveString } from "@/utils/storage"

import { cardNameIndex, catalogNameIndex, type CardNameIndex } from "./cardNameMatch"
import { api } from "../../../convex/_generated/api"
import { systemDefinition } from "../../../convex/lib/systems"

type CardNameCatalog = FunctionReturnType<typeof api.cards.cardNameCatalog>

const CARD_NAMES_KEY = "scryve.cards.names.v2"
const CARD_NAMES_MAX_AGE_MS = 7 * 86_400_000

let lastBuilt: { catalog: CardNameCatalog; index: CardNameIndex } | undefined
const localNameIndexes = new Map<string, { version: number; index: CardNameIndex }>()

export function clearCardNameIndexCache() {
  lastBuilt = undefined
  localNameIndexes.clear()
}

registerMemoryPressureCleaner(clearCardNameIndexCache)

function indexFor(catalog: CardNameCatalog) {
  if (
    lastBuilt?.catalog.names !== catalog.names ||
    lastBuilt.catalog.alternateNames !== catalog.alternateNames
  ) {
    lastBuilt = { catalog, index: catalogNameIndex(catalog) }
  }
  return lastBuilt.index
}

function localIndexFor(
  game: string,
  version: number,
  listNames: (game: string) => string[],
): CardNameIndex | undefined {
  const cached = localNameIndexes.get(game)
  if (cached && cached.version === version) return cached.index
  const names = listNames(game)
  if (names.length === 0) return undefined
  const index = cardNameIndex(names)
  localNameIndexes.set(game, { version, index })
  return index
}

function cachedCatalog() {
  try {
    const value: unknown = JSON.parse(loadString(CARD_NAMES_KEY) ?? "null")
    return value &&
      typeof value === "object" &&
      "fetchedAt" in value &&
      typeof value.fetchedAt === "number" &&
      "names" in value &&
      typeof value.names === "string" &&
      "alternateNames" in value &&
      typeof value.alternateNames === "string"
      ? { fetchedAt: value.fetchedAt, names: value.names, alternateNames: value.alternateNames }
      : undefined
  } catch {
    return undefined
  }
}

export function useCardNameIndex(game: string, deviceId: string, wanted: boolean) {
  const convex = useConvex()
  const scryfallCatalog =
    systemDefinition(game)?.integration.capabilities.cardCatalog.provider === "scryfall"
  const capabilities = systemCommerceCapabilities(game)
  const localCatalog = !scryfallCatalog && capabilities.scanning
  // why: a deck-only scan system has no printings pack, so its names come from the offline card file.
  const localCards = !scryfallCatalog && !localCatalog && Boolean(capabilities.deckNameScanning)
  const catalogSync = useCatalogSync(game, wanted && localCatalog)
  const localCardsVersion = useKeywordRemindersVersion()
  // why: the scanner stays open across a game switch, so an index built for the last game must not match this one's reads.
  const [built, setBuilt] = useState<{ game: string; index: CardNameIndex | undefined }>()

  useEffect(() => {
    if (!wanted) return
    const show = (index: CardNameIndex | undefined) =>
      setBuilt((current) =>
        current?.game === game && current.index === index ? current : { game, index },
      )
    if (localCatalog) {
      show(localIndexFor(game, catalogSync.version, catalogDb.listPrintingNames))
      return
    }
    if (localCards) {
      show(localIndexFor(game, localCardsVersion, catalogDb.listLocalCardNames))
      return
    }
    if (!scryfallCatalog) {
      show(undefined)
      return
    }
    let active = true
    const cached = cachedCatalog()
    if (cached) show(indexFor(cached))
    if (cached && Date.now() - cached.fetchedAt < CARD_NAMES_MAX_AGE_MS) return
    void convex
      ?.action(api.cards.cardNameCatalog, { deviceId })
      .then((catalog) => {
        if (catalog.fetchedAt >= (cachedCatalog()?.fetchedAt ?? 0))
          saveString(CARD_NAMES_KEY, JSON.stringify(catalog))
        if (active) show(indexFor(catalog))
      })
      .catch(() => {
        if (active && !cached) show(cardNameIndex([]))
      })
    return () => {
      active = false
    }
  }, [
    catalogSync.version,
    convex,
    deviceId,
    game,
    localCards,
    localCardsVersion,
    localCatalog,
    scryfallCatalog,
    wanted,
  ])

  return built?.game === game ? built.index : undefined
}
