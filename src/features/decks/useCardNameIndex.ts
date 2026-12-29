import { useEffect, useState } from "react"
import { useConvex } from "convex/react"
import type { FunctionReturnType } from "convex/server"

import { useCatalogSync } from "@/features/collection/catalogSync"
import { systemCommerceCapabilities } from "@/features/collection/systemCapabilities"
import { useKeywordRemindersVersion } from "@/features/rules/localCards"
import { catalogDb } from "@/storage/catalogDb"
import { delay } from "@/utils/delay"
import { registerMemoryPressureCleaner } from "@/utils/memoryPressure"
import { loadString, saveString, storage } from "@/utils/storage"

import { cardNameIndex, type CardNameIndex, catalogNames, loadCardNameIndex } from "./cardNameMatch"
import { api } from "../../../convex/_generated/api"
import { systemDefinition } from "../../../convex/lib/systems"

type CardNameCatalog = FunctionReturnType<typeof api.cards.cardNameCatalog>

const CARD_NAMES_KEY = "scryve.cards.names.v2"
const CARD_NAMES_MAX_AGE_MS = 7 * 86_400_000

type NameIndexBuild = {
  version: number
  index?: CardNameIndex
  ready: Promise<CardNameIndex>
}

const builds = new Map<string, NameIndexBuild>()

registerMemoryPressureCleaner(() => builds.clear())

/** why: reading names during render held back the scanner's first frame, so the read waits for it. */
function nameIndexBuild(
  key: string,
  version: number,
  readNames: () => Readonly<Parameters<typeof loadCardNameIndex>>,
) {
  const current = builds.get(key)
  if (current?.version === version) return current
  const build: NameIndexBuild = {
    version,
    ready: delay(0)
      .then(() => loadCardNameIndex(...readNames()))
      .then((index) => (build.index = index)),
  }
  builds.set(key, build)
  return build
}

type CatalogNameList = "listPrintingNames" | "listTokenNames" | "listLocalCardNames"

const catalogNameBuild = (list: CatalogNameList, game: string, version: number) =>
  nameIndexBuild(`${list}:${game}`, version, () => [catalogDb[list](game)])

export function useCatalogNameIndex(
  list: CatalogNameList,
  game: string,
  version: number,
  wanted: boolean,
) {
  const key = `${list}:${game}`
  const [built, setBuilt] = useState(() => {
    const build = builds.get(key)
    return build?.version === version ? { key, index: build.index } : undefined
  })
  useEffect(() => {
    if (!wanted) return
    let active = true
    void catalogNameBuild(list, game, version).ready.then((index) => {
      if (active) setBuilt({ key, index })
    })
    return () => {
      active = false
    }
  }, [game, key, list, version, wanted])
  return wanted && built?.key === key ? built.index : undefined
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

const usesScryfallNames = (game: string) =>
  systemDefinition(game)?.integration.capabilities.cardCatalog.provider === "scryfall"

export const cardNamesDownloaded = (game: string) =>
  usesScryfallNames(game) ? storage.contains(CARD_NAMES_KEY) : catalogDb.hasPrintings(game)

export function useCardNameIndex(game: string, deviceId: string, wanted: boolean) {
  const convex = useConvex()
  const scryfallCatalog = usesScryfallNames(game)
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
    let active = true
    const show = (index: CardNameIndex | undefined) => {
      if (active)
        setBuilt((current) =>
          current?.game === game && current.index === index ? current : { game, index },
        )
    }
    const showNames = (index: CardNameIndex) => show(index.names.length > 0 ? index : undefined)
    const showBuild = (build: NameIndexBuild) => {
      if (build.index) showNames(build.index)
      else void build.ready.then(showNames)
    }
    const stop = () => {
      active = false
    }
    if (localCatalog || localCards) {
      showBuild(
        localCatalog
          ? catalogNameBuild("listPrintingNames", game, catalogSync.version)
          : catalogNameBuild("listLocalCardNames", game, localCardsVersion),
      )
      return stop
    }
    if (!scryfallCatalog) {
      show(undefined)
      return
    }
    const showCatalog = (catalog: CardNameCatalog) =>
      showBuild(nameIndexBuild("scryfall", catalog.fetchedAt, () => catalogNames(catalog)))
    const cached = cachedCatalog()
    if (cached) showCatalog(cached)
    if (cached && Date.now() - cached.fetchedAt < CARD_NAMES_MAX_AGE_MS) return stop
    void convex
      ?.action(api.cards.cardNameCatalog, { deviceId })
      .then((catalog) => {
        if (catalog.fetchedAt >= (cachedCatalog()?.fetchedAt ?? 0))
          saveString(CARD_NAMES_KEY, JSON.stringify(catalog))
        if (active) showCatalog(catalog)
      })
      .catch(() => {
        if (!cached) show(cardNameIndex([]))
      })
    return stop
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
