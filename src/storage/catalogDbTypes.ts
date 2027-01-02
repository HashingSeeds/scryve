import type { CardRuling } from "../../convex/lib/cardRulings"
import type { LocalCard } from "../../convex/lib/localCards"

export interface CatalogSet {
  setCode: string
  setName?: string
  printings: number
}

export interface CatalogPrinting {
  game: string
  printingId: string
  cardId: string
  name: string
  nameNormalized: string
  setCode: string
  setName?: string
  collectorNumber: string
  rarity?: string
  finishes: string[]
  tcgplayerId?: number
  imageUrl?: string
  smallImageUrl?: string
  artist?: string
  variant?: string
  artHash?: string
  faceSignature?: string
}

export interface CatalogPrice {
  game: string
  printingId: string
  finish: string
  source: string
  currency: "USD" | "EUR"
  retailCents?: number
  buylistCents?: number
  stockQty?: number
  updatedAt: string
}

export interface CatalogStoreCondition {
  game: string
  printingId: string
  store: "cardkingdom" | "manapool"
  nmCents?: number
  nmQty?: number
  lpCents?: number
  lpQty?: number
  anyCents?: number
  anyQty?: number
}

/** why: the card stays the file's own JSON line, so a weekly import never re-encodes 30k cards. */
/** why: the parts of an offline card its filters read, without the card text that makes up most of the file. */
export interface LocalCardFacetRow {
  cardId: string
  nameKey: string
  category: string | null
  facets: string | null
}

export interface LocalCardRow {
  cardId: string
  nameKey: string
  rank?: number
  json: string
}

/** why: each card's rulings stay as the file's own JSON line, avoiding re-encoding during import. */
export interface CardRulingsRow {
  cardId: string
  json: string
}

export interface CatalogDb {
  getMeta(key: string): string | undefined
  setMeta(key: string, value: string): void
  replacePrintings(game: string, rows: readonly CatalogPrinting[], version: string): void
  replacePrices(game: string, rows: readonly CatalogPrice[]): void
  replaceStoreConditions(game: string, rows: readonly CatalogStoreCondition[]): void
  replacePrintingsAsync(
    game: string,
    rows: readonly CatalogPrinting[],
    version: string,
  ): Promise<void>
  replacePricesAsync(game: string, rows: readonly CatalogPrice[]): Promise<void>
  replaceStoreConditionsAsync(game: string, rows: readonly CatalogStoreCondition[]): Promise<void>
  getPrinting(game: string, printingId: string): CatalogPrinting | undefined
  getPrintingsBatch(game: string, printingIds: readonly string[]): Map<string, CatalogPrinting>
  findPrintingBySetNumber(
    game: string,
    setCode: string,
    collectorNumber: string,
  ): CatalogPrinting | undefined
  findPrintingsByCollectorRatio(
    game: string,
    numerator: string,
    denominator: string,
  ): CatalogPrinting[]
  findPrintingsByName(game: string, nameNormalized: string): CatalogPrinting[]
  findPrintingsByNamesBatch(
    game: string,
    namesNormalized: readonly string[],
  ): Map<string, CatalogPrinting[]>
  findPrintingsByCardId(game: string, cardId: string): CatalogPrinting[]
  findPrintingsByCollectorNumber(game: string, collectorNumber: string): CatalogPrinting[]
  findPrintingsBySet(game: string, setCode: string): CatalogPrinting[]
  hasPrintingsInSet(game: string, setCode: string): boolean
  findPrintingsByCardIdsBatch(
    game: string,
    cardIds: readonly string[],
  ): Map<string, CatalogPrinting[]>
  listSets(game: string): CatalogSet[]
  listPrintingNames(game: string): string[]
  listTokenNames(game: string): string[]
  getPricesForPrinting(game: string, printingId: string): CatalogPrice[]
  getPricesBatch(game: string, printingIds: readonly string[]): Map<string, CatalogPrice[]>
  getStoreConditionsForPrinting(game: string, printingId: string): CatalogStoreCondition[]
  getStoreConditionsBatch(
    game: string,
    printingIds: readonly string[],
  ): Map<string, CatalogStoreCondition[]>
  hasPrintings(game: string): boolean
  hasPrices(game: string): boolean
  replaceLocalCardsAsync(
    game: string,
    rows: readonly LocalCardRow[],
    version: string,
  ): Promise<void>
  getLocalCard(game: string, cardId: string): LocalCard | undefined
  findLocalCardByName(game: string, nameKey: string): LocalCard | undefined
  listLocalCardNames(game: string): string[]
  listLocalCardFacets(game: string): Promise<LocalCardFacetRow[]>
  findLocalCardsByNames(game: string, nameKeys: readonly string[]): LocalCard[]
  findLocalCardsByNamePrefix(game: string, prefix: string, limit: number): LocalCard[]
  searchLocalCards(game: string, nameKey: string, limit: number): LocalCard[]
  replaceCardRulingsAsync(
    game: string,
    rows: readonly CardRulingsRow[],
    version: string,
  ): Promise<void>
  getCardRulings(game: string, cardId: string): CardRuling[] | undefined
  hasCardRulings(game: string): boolean
  clearAll(): void
}
