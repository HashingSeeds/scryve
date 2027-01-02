import type { CatalogCard, DatasetCard } from "./games/cards"
import { objectRecord } from "./scryfall"
import type { SystemId } from "./systems"

export type LocalCard = {
  cardId: string
  oracleId?: string
  name: string
  rank?: number
  imageUrl?: string
  smallImageUrl?: string
  manaCost?: string
  typeLine?: string
  oracleText?: string
  faceDetails?: string
  keywords?: string
  colorIdentity?: string
  identityNamespace?: string
  category?: string
  printingId?: string
  providerCardId?: string
  setCode?: string
  collectorNumber?: string
  rarity?: string
  facets?: string
}

export function datasetLocalCard(card: DatasetCard): LocalCard {
  const printing =
    card.printings.find((candidate) => candidate.faces[0]?.imageUrl) ?? card.printings[0]
  const face = printing?.faces[0]
  const keywords = card.facets
    .find((candidate) => candidate.key === "keywords")
    ?.value.split(", ")
    .join("\n")
  return {
    cardId: card.cardId,
    name: card.name,
    identityNamespace: card.identityNamespace,
    ...(card.category ? { category: card.category } : {}),
    ...(printing?.printingId ? { printingId: printing.printingId } : {}),
    ...(printing?.providerCardId ? { providerCardId: printing.providerCardId } : {}),
    ...(printing?.setCode ? { setCode: printing.setCode } : {}),
    ...(printing?.collectorNumber ? { collectorNumber: printing.collectorNumber } : {}),
    ...(printing?.rarity ? { rarity: printing.rarity } : {}),
    ...(face?.imageUrl ? { imageUrl: face.imageUrl } : {}),
    ...(face?.smallImageUrl ? { smallImageUrl: face.smallImageUrl } : {}),
    ...(printing?.costLabel ? { manaCost: printing.costLabel } : {}),
    ...(printing?.typeLabel ? { typeLine: printing.typeLabel } : {}),
    ...(face?.text ? { oracleText: face.text } : {}),
    ...(keywords ? { keywords } : {}),
    ...(card.facets.length > 0 ? { facets: JSON.stringify(card.facets) } : {}),
  }
}

export function catalogLocalCard(card: CatalogCard): LocalCard {
  const { imageUrl, smallImageUrl, rarity, setCode, collectorNumber } = card
  return datasetLocalCard({
    ...card,
    nameNormalized: card.name,
    printings: [
      {
        provider: card.identityNamespace,
        providerCardId: card.providerCardId ?? card.cardId,
        printingId: card.printingId ?? card.cardId,
        setCode,
        collectorNumber,
        rarity,
        typeLabel: card.typeLabel,
        faces: [{ index: 0, text: card.text, imageUrl, smallImageUrl }],
      },
    ],
  })
}

export function parseLocalFacets(
  serialized: string | undefined,
): Array<{ key: string; value: string }> {
  if (!serialized) return []
  try {
    const parsed: unknown = JSON.parse(serialized)
    return Array.isArray(parsed)
      ? parsed.filter(
          (entry): entry is { key: string; value: string } =>
            typeof entry === "object" &&
            entry !== null &&
            typeof (entry as { key?: unknown }).key === "string" &&
            typeof (entry as { value?: unknown }).value === "string",
        )
      : []
  } catch {
    return []
  }
}

const LEGALITY = "legality:"

export type LocalFacetCard = {
  cardId: string
  nameKey: string
  category?: string
  facets: ReadonlyMap<string, string>
  legalFormats: readonly string[]
}

export function localFacetCard({
  cardId,
  nameKey,
  category,
  facets: serialized,
}: Pick<LocalCard, "cardId" | "category" | "facets"> & { nameKey: string }): LocalFacetCard {
  const facets = new Map(
    parseLocalFacets(serialized).map(({ key, value }) => [key, value] as const),
  )
  return {
    cardId,
    nameKey,
    category,
    facets,
    legalFormats: [...facets].flatMap(([key, status]) =>
      key.startsWith(LEGALITY) && (status === "legal" || status === "restricted")
        ? [key.slice(LEGALITY.length)]
        : [],
    ),
  }
}

export function localCardToCatalogCard(game: LocalCardGame, card: LocalCard): CatalogCard {
  return {
    game,
    identityNamespace: card.identityNamespace ?? `${game}-card`,
    cardId: card.cardId,
    name: card.name,
    ...(card.category ? { category: card.category } : {}),
    facets: parseLocalFacets(card.facets),
    providerCardId: card.providerCardId ?? card.cardId,
    printingId: card.printingId ?? card.cardId,
    ...(card.setCode ? { setCode: card.setCode } : {}),
    ...(card.collectorNumber ? { collectorNumber: card.collectorNumber } : {}),
    ...(card.rarity ? { rarity: card.rarity } : {}),
    ...(card.typeLine ? { typeLabel: card.typeLine } : {}),
    ...(card.oracleText ? { text: card.oracleText } : {}),
    ...(card.imageUrl ? { imageUrl: card.imageUrl } : {}),
    ...(card.smallImageUrl ? { smallImageUrl: card.smallImageUrl } : {}),
    faces: [
      {
        index: 0,
        name: card.name,
        ...(card.oracleText ? { text: card.oracleText } : {}),
        ...(card.imageUrl ? { imageUrl: card.imageUrl } : {}),
        ...(card.smallImageUrl ? { smallImageUrl: card.smallImageUrl } : {}),
      },
    ],
  }
}

export const LOCAL_CARD_GAMES = [
  "mtg",
  "ygo",
  "fab",
  "riftbound",
  "lorcana",
  "pokemon",
  "onepiece",
  "gundam",
] as const satisfies readonly SystemId[]
export type LocalCardGame = (typeof LOCAL_CARD_GAMES)[number]
/** why: a system here fails to compile until it has a card source and filters, so this list is the one place to add it. */
export type FacetCardGame = Exclude<LocalCardGame, "mtg">
/** why: Riot limits how its card data is passed on, so Riftbound's cards come from Convex, which syncs them from Riot's API, and never sit in a public file. */
export type MirroredCardGame = Exclude<LocalCardGame, "riftbound">
export type SyncedCardGame = Exclude<MirroredCardGame, "mtg">

export function isLocalCardGame(game: string): game is LocalCardGame {
  return LOCAL_CARD_GAMES.some((candidate) => candidate === game)
}

export function localCardsPath(game: MirroredCardGame) {
  return `/datasets/${game}/local-cards.jsonl`
}

export function localCardsUrl(game: MirroredCardGame) {
  return `https://ygo-images.scryve.sow.care${localCardsPath(game)}`
}

export type KeywordReminder = {
  text: string
  cardName: string
}

export type KeywordReminderMap = Record<string, KeywordReminder>

export function encodeLocalCards(
  version: string,
  cards: readonly LocalCard[],
  keywordReminders?: KeywordReminderMap,
) {
  const header =
    keywordReminders && Object.keys(keywordReminders).length > 0
      ? { version, keywordReminders }
      : { version }
  return [JSON.stringify(header), ...cards.map((card) => JSON.stringify(card))].join("\n")
}

export function localCardsVersion(header: string): string {
  const version = objectRecord(JSON.parse(header))?.version
  if (typeof version !== "string") throw new Error("Local card file is missing its version")
  return version
}

export function localCardsKeywordReminders(header: string): KeywordReminderMap | undefined {
  const raw = objectRecord(objectRecord(JSON.parse(header))?.keywordReminders)
  if (!raw) return undefined
  const entries: KeywordReminderMap = {}
  let count = 0
  for (const [key, value] of Object.entries(raw)) {
    const entry = objectRecord(value)
    if (
      key.trim() &&
      typeof entry?.text === "string" &&
      entry.text.trim() &&
      typeof entry.cardName === "string" &&
      entry.cardName.trim()
    ) {
      entries[key] = { text: entry.text, cardName: entry.cardName }
      count += 1
    }
  }
  return count > 0 ? entries : undefined
}

export function decodeLocalCard(line: string): LocalCard | undefined {
  const card = objectRecord(JSON.parse(line))
  return typeof card?.cardId === "string" && typeof card.name === "string"
    ? (card as LocalCard)
    : undefined
}
