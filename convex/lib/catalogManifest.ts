export type CatalogPackKind = "printings" | "prices"

export interface CatalogManifest {
  printings: string
  prices: string
  pricesAsOf: number
}

export const CATALOG_MANIFEST_GAMES: ReadonlySet<string> = new Set(["pokemon", "pokemon-ja"])

export function localizedCatalogGame(game: string, language?: string): string {
  const normalized = language?.trim().toLowerCase()
  if (normalized) {
    const candidate = `${game}-${normalized}`
    if (CATALOG_MANIFEST_GAMES.has(candidate)) return candidate
  }
  return game
}

const PACK_ID = /^[0-9a-f]{32}$/

export function catalogManifestPath(game: string): string {
  return `/datasets/${game}/manifest.json`
}

export function catalogPackPath(game: string, kind: CatalogPackKind, id: string): string {
  return `/datasets/${game}/packs/${kind}-${id}.json`
}

export function decodeCatalogManifest(value: unknown): CatalogManifest {
  if (typeof value === "object" && value !== null) {
    const { printings, prices, pricesAsOf } = value as Record<string, unknown>
    if (
      typeof printings === "string" &&
      PACK_ID.test(printings) &&
      typeof prices === "string" &&
      PACK_ID.test(prices) &&
      typeof pricesAsOf === "number" &&
      Number.isFinite(pricesAsOf)
    ) {
      return { printings, prices, pricesAsOf }
    }
  }
  throw new Error("Invalid catalog manifest")
}
