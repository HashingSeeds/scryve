import {
  compact,
  facet,
  normalizeCardName,
  objectRecord,
  stringValue,
  type CardCatalog,
  type CatalogCard,
  type NormalizedCard,
} from "./cards"
import type { DeckListEntry, DeckListRules } from "./decks"
import { internal } from "../../_generated/api"
import type { ActionCtx } from "../../_generated/server"
import { POKEMON_HP_FACET } from "../table"

const BASE_URL = "https://api.tcgdex.net/v2/en"
const REQUEST_INTERVAL_MS = 100
const REQUEST_TIMEOUT_MS = 10_000
const CATALOG_REFERENCES_PER_REQUEST = 10
const MAX_CATALOG_REFERENCES = 120
const MAX_CATALOG_RESULTS_PER_REQUEST = 500

function textBlock(value: unknown) {
  const item = objectRecord(value)
  if (!item) return undefined
  const name = stringValue(item.name)
  const effect = stringValue(item.effect)
  const damage =
    typeof item.damage === "number" || typeof item.damage === "string"
      ? String(item.damage)
      : undefined
  const heading = [name, damage].filter(Boolean).join(" · ")
  return [heading, effect].filter(Boolean).join("\n") || undefined
}

function pokemonCardText(card: Record<string, unknown>) {
  const abilities = Array.isArray(card.abilities) ? card.abilities.map(textBlock) : []
  const attacks = Array.isArray(card.attacks) ? card.attacks.map(textBlock) : []
  const rules = Array.isArray(card.rules)
    ? card.rules.filter((rule): rule is string => typeof rule === "string")
    : []
  return compact([stringValue(card.effect), ...abilities, ...attacks, ...rules]).join("\n\n")
}

function normalizePokemonCard(value: unknown, includeImages: boolean): NormalizedCard | null {
  const card = objectRecord(value)
  if (!card) return null
  const id = stringValue(card.id)
  const name = stringValue(card.name)
  if (!id || !name) return null
  const set = objectRecord(card.set)
  const types = Array.isArray(card.types)
    ? card.types.filter((item): item is string => typeof item === "string")
    : []
  const legal = objectRecord(card.legal)
  const imageBase = stringValue(card.image)
  const text = pokemonCardText(card)
  const typeLabel = compact([
    stringValue(card.category),
    stringValue(card.stage),
    stringValue(card.trainerType),
    stringValue(card.energyType),
    types.join("/"),
  ]).join(" · ")
  return {
    game: "pokemon",
    identityNamespace: "tcgdex-card",
    cardId: id,
    name,
    nameNormalized: normalizeCardName(name),
    ...(stringValue(card.category) ? { category: stringValue(card.category) } : {}),
    facets: compact([
      facet(POKEMON_HP_FACET, card.hp),
      facet("stage", card.stage),
      facet("trainerType", card.trainerType),
      facet("energyType", card.energyType),
      facet("types", types.join(", ")),
      facet(
        "standardLegal",
        typeof legal?.standard === "boolean" ? String(legal.standard) : undefined,
      ),
      facet(
        "expandedLegal",
        typeof legal?.expanded === "boolean" ? String(legal.expanded) : undefined,
      ),
    ]),
    printings: [
      {
        provider: "tcgdex",
        providerCardId: id,
        printingId: id,
        ...(stringValue(set?.id) ? { setCode: stringValue(set?.id) } : {}),
        ...(stringValue(card.localId) ? { collectorNumber: stringValue(card.localId) } : {}),
        ...(stringValue(card.rarity) ? { rarity: stringValue(card.rarity) } : {}),
        ...(typeLabel ? { typeLabel } : {}),
        faces: [
          {
            index: 0,
            name,
            ...(text ? { text } : {}),
            ...(imageBase && includeImages
              ? {
                  imageUrl: `${imageBase}/high.webp`,
                  smallImageUrl: `${imageBase}/low.webp`,
                }
              : {}),
          },
        ],
      },
    ],
  }
}

export function normalizePokemonCards(value: unknown, includeImages = true): NormalizedCard[] {
  const candidates = Array.isArray(value) ? value : [value]
  return candidates.flatMap((candidate) => {
    const card = normalizePokemonCard(candidate, includeImages)
    return card ? [card] : []
  })
}

async function request(ctx: ActionCtx, path: string) {
  const waitMs = await ctx.runMutation(internal.externalApiRateLimits.reserve, {
    bucket: "tcgdex:cards",
    intervalMs: REQUEST_INTERVAL_MS,
  })
  if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs))
  return await fetch(`${BASE_URL}${path}`, {
    headers: { "Accept": "application/json", "User-Agent": "Scryve/1.0" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
}

export async function searchPokemon(ctx: ActionCtx, query: string, includeImages = true) {
  const response = await request(ctx, `/cards?name=${encodeURIComponent(query)}`)
  if (!response.ok) throw Object.assign(new Error("TCGdex search failed"), { response })
  const summaries = normalizePokemonCards((await response.json()) as unknown, includeImages).slice(
    0,
    20,
  )
  return { cards: summaries, status: response.status }
}

export async function pokemonCardById(ctx: ActionCtx, id: string, includeImages = true) {
  const response = await request(ctx, `/cards/${encodeURIComponent(id)}`)
  if (response.status === 404) return { cards: [], status: response.status }
  if (!response.ok) throw Object.assign(new Error("TCGdex lookup failed"), { response })
  return {
    cards: normalizePokemonCards((await response.json()) as unknown, includeImages),
    status: response.status,
  }
}

function normalizedCollectorNumber(value: string) {
  return value.replace(/^0+/, "").toLocaleLowerCase()
}

function parsedReference(reference: string) {
  const match = reference.trim().match(/^([A-Za-z0-9-]+)\s+([A-Za-z0-9-]+)$/)
  return match ? { setCode: match[1].toUpperCase(), collectorNumber: match[2] } : undefined
}

function providerSetId(card: NormalizedCard, collectorNumber: string) {
  const suffix = `-${collectorNumber}`
  return card.cardId.endsWith(suffix) ? card.cardId.slice(0, -suffix.length) : undefined
}

// eslint-disable-next-line self-explanatory-code/prefer-self-explanatory-code -- PTCG Live exports SV and SWSH promos as PR-SV and PR-SW, Limitless calls SWSH promos SP, TCGdex has no code for swshp, and numbers its cards SWSH001.
const promoSetsByDeckListCode = new Map<string, { setId: string; numberPrefix?: string }>([
  ["PR-SV", { setId: "svp" }],
  ["PR-SW", { setId: "swshp", numberPrefix: "SWSH" }],
  ["SP", { setId: "swshp", numberPrefix: "SWSH" }],
])

function promoCollectorNumber(value: string, numberPrefix = "") {
  return normalizedCollectorNumber(
    value.toUpperCase().startsWith(numberPrefix) ? value.slice(numberPrefix.length) : value,
  )
}

async function matchesSetCode(
  ctx: ActionCtx,
  card: NormalizedCard,
  setCode: string,
  promoSetId: string | undefined,
) {
  const collectorNumber = card.printings[0]?.collectorNumber
  if (!collectorNumber) return false
  const setId = providerSetId(card, collectorNumber)
  if (!setId) return false
  if (promoSetId) return setId === promoSetId
  const response = await request(ctx, `/sets/${encodeURIComponent(setId)}`)
  if (!response.ok) return false
  const set = objectRecord((await response.json()) as unknown)
  // eslint-disable-next-line self-explanatory-code/prefer-self-explanatory-code -- `tcgOnline` is the retired PTCGO code (ends at Crown Zenith, spells promos "PR-SM"); `abbreviation.official` is the current code ("MEG", subsets "LOR:TG").
  return [set?.tcgOnline, objectRecord(set?.abbreviation)?.official].some(
    (code) => stringValue(code)?.split(":")[0]?.toUpperCase() === setCode,
  )
}

const BASIC_ENERGY_NAME =
  /^(?:Grass|Fire|Water|Lightning|Psychic|Fighting|Darkness|Metal|Fairy) Energy$/

// why: PTCG Live numbers MEE basic energies 9-16 like SVE, while TCGdex numbers them 1-8, so basic energies resolve by name within the set and use the number only to pick between that set's printings.
async function basicEnergyInSet(
  ctx: ActionCtx,
  name: string,
  reference: { setCode: string; collectorNumber: string },
) {
  const setsResponse = await request(
    ctx,
    `/sets?abbreviation.official=${encodeURIComponent(`eq:${reference.setCode}`)}`,
  )
  if (setsResponse.status === 404) return undefined
  if (!setsResponse.ok)
    throw Object.assign(new Error("TCGdex set lookup failed"), { response: setsResponse })
  const sets = (await setsResponse.json()) as unknown
  const setId = Array.isArray(sets) ? stringValue(objectRecord(sets[0])?.id) : undefined
  if (!setId) return undefined
  const cardsResponse = await request(
    ctx,
    `/cards?name=${encodeURIComponent(`eq:${name}`)}&set.id=${encodeURIComponent(`eq:${setId}`)}`,
  )
  if (cardsResponse.status === 404) return undefined
  if (!cardsResponse.ok)
    throw Object.assign(new Error("TCGdex energy lookup failed"), { response: cardsResponse })
  const cards = normalizePokemonCards((await cardsResponse.json()) as unknown, false).filter(
    (card) => normalizeCardName(card.name) === normalizeCardName(name),
  )
  const collectorNumber = normalizedCollectorNumber(reference.collectorNumber)
  return (
    cards.find((card) =>
      card.printings.some(
        (printing) =>
          printing.collectorNumber !== undefined &&
          normalizedCollectorNumber(printing.collectorNumber) === collectorNumber,
      ),
    ) ?? cards[0]
  )
}

export async function pokemonCardByReference(
  ctx: ActionCtx,
  name: string,
  originalReference: string,
  includeImages = true,
) {
  const reference = parsedReference(originalReference)
  if (!reference) return { cards: [], status: 404 }
  if (BASIC_ENERGY_NAME.test(name.trim())) {
    const energy = await basicEnergyInSet(ctx, name.trim(), reference)
    if (energy) return await pokemonCardById(ctx, energy.cardId, includeImages)
  }
  const response = await request(
    ctx,
    `/cards?name=${encodeURIComponent(name)}&localId=${encodeURIComponent(reference.collectorNumber)}`,
  )
  if (response.status === 404) return { cards: [], status: response.status }
  if (!response.ok) throw Object.assign(new Error("TCGdex reference lookup failed"), { response })
  const promoSet = promoSetsByDeckListCode.get(reference.setCode)
  const collectorNumber = promoCollectorNumber(reference.collectorNumber, promoSet?.numberPrefix)
  const exact = normalizePokemonCards((await response.json()) as unknown, includeImages).filter(
    (card) =>
      normalizeCardName(card.name) === normalizeCardName(name) &&
      card.printings.some(
        (printing) =>
          printing.collectorNumber !== undefined &&
          promoCollectorNumber(printing.collectorNumber, promoSet?.numberPrefix) ===
            collectorNumber,
      ),
  )
  let selected = exact.length === 1 ? exact[0] : undefined
  if (!selected && exact.length > 1) {
    for (const candidate of exact.slice(0, 10)) {
      if (await matchesSetCode(ctx, candidate, reference.setCode, promoSet?.setId)) {
        selected = candidate
        break
      }
    }
  }
  if (!selected) return { cards: [], status: response.status }
  return await pokemonCardById(ctx, selected.cardId, includeImages)
}

export async function pokemonCardSummaries(
  ctx: ActionCtx,
  references: readonly { name: string; collectorNumber: string }[],
  includeImages = true,
) {
  const uniqueReferences = [
    ...new Map(
      references.flatMap((reference) => {
        const name = reference.name.trim()
        const collectorNumber = reference.collectorNumber.trim()
        const key = `${normalizeCardName(name)}:${normalizedCollectorNumber(collectorNumber)}`
        return name && collectorNumber ? [[key, { name, collectorNumber }] as const] : []
      }),
    ).values(),
  ].slice(0, MAX_CATALOG_REFERENCES)
  const cards: NormalizedCard[] = []
  let status = 200
  for (let offset = 0; offset < uniqueReferences.length; offset += CATALOG_REFERENCES_PER_REQUEST) {
    const batch = uniqueReferences.slice(offset, offset + CATALOG_REFERENCES_PER_REQUEST)
    const query = new URLSearchParams({
      "name": `eq:${[...new Set(batch.map((reference) => reference.name))].join("|")}`,
      "localId": `eq:${[...new Set(batch.map((reference) => reference.collectorNumber))].join(
        "|",
      )}`,
      "pagination:page": "1",
      "pagination:itemsPerPage": String(MAX_CATALOG_RESULTS_PER_REQUEST),
    })
    const response = await request(ctx, `/cards?${query}`)
    if (!response.ok) throw Object.assign(new Error("TCGdex card list failed"), { response })
    cards.push(...normalizePokemonCards((await response.json()) as unknown, includeImages))
    status = response.status
  }
  return { cards, status }
}

export function pokemonGameplayKey(value: unknown) {
  const card = objectRecord(value)
  if (!card || !card.name || !card.category) return undefined
  if (card.category === "Pokemon" && (!card.hp || !Array.isArray(card.attacks))) return undefined
  if (card.category !== "Pokemon" && !card.effect) return undefined
  return JSON.stringify([
    card.name,
    card.category,
    card.hp,
    card.types,
    card.stage,
    card.evolveFrom,
    card.suffix,
    card.trainerType,
    card.energyType,
    card.attacks,
    card.abilities,
    card.effect,
    card.weaknesses,
    card.resistances,
    card.retreat,
    card.rules,
  ])
}

export async function pokemonImageCandidates(ctx: ActionCtx, cardId: string) {
  const originalResponse = await request(ctx, `/cards/${encodeURIComponent(cardId)}`)
  if (!originalResponse.ok) throw new Error("TCGdex card lookup failed")
  const original = objectRecord(await originalResponse.json())
  const key = pokemonGameplayKey(original)
  const name = stringValue(original?.name)
  const originalImage = stringValue(original?.image)
  const images: string[] = originalImage?.startsWith("https://assets.tcgdex.net/en/")
    ? [`${originalImage}/high.webp`, `${originalImage}/low.webp`]
    : []
  if (!key || !name) return images
  const response = await request(
    ctx,
    `/cards?${new URLSearchParams({
      "name": `eq:${name}`,
      "pagination:page": "1",
      "pagination:itemsPerPage": "20",
    })}`,
  )
  if (!response.ok) throw new Error("TCGdex printing lookup failed")
  const rows: unknown = await response.json()
  // eslint-disable-next-line self-explanatory-code/prefer-self-explanatory-code
  // ponytail: eight detail lookups from one name-search page; expand only if matching reprints are missed.
  const setPrefix = `${cardId.slice(0, cardId.lastIndexOf("-"))}-`
  const candidates = (Array.isArray(rows) ? rows : [])
    .slice(0, 20)
    .sort(
      (a: unknown, b: unknown) =>
        Number(stringValue(objectRecord(b)?.id)?.startsWith(setPrefix) ?? false) -
        Number(stringValue(objectRecord(a)?.id)?.startsWith(setPrefix) ?? false),
    )
  let detailLookups = 0
  for (const value of candidates) {
    const summary = objectRecord(value)
    const id = stringValue(summary?.id)
    const image = stringValue(summary?.image)
    if (!id || id === cardId || image?.includes("/tcgp/")) continue
    if (detailLookups === 8) break
    detailLookups += 1
    const detail = await request(ctx, `/cards/${encodeURIComponent(id)}`)
    if (!detail.ok) continue
    const candidate = objectRecord(await detail.json())
    const imageBase = stringValue(candidate?.image)
    if (
      pokemonGameplayKey(candidate) === key &&
      imageBase?.startsWith("https://assets.tcgdex.net/en/") &&
      !imageBase.includes("/tcgp/")
    ) {
      images.push(`${imageBase}/high.webp`)
      if (images.length === 8) break
    }
  }
  return images
}

// why: brief search results lack a type line and older cached Pokémon lack HP, so both refetch once. Every full TCGdex card has a category, so one without was overwritten by a brief result before Oct 10 and refetches too.
function isFullPokemonCard(card: CatalogCard) {
  return (
    card.typeLabel !== undefined &&
    card.category !== undefined &&
    (card.category !== "Pokemon" || card.facets.some(({ key }) => key === POKEMON_HP_FACET))
  )
}

export const TCGDEX_CATALOG = {
  search: searchPokemon,
  byId: pokemonCardById,
  cachedCardComplete: isFullPokemonCard,
  briefSearchResults: true,
} satisfies CardCatalog

function pokemonName(reference: string) {
  const match = reference.match(/^(.+?)\s+[A-Z0-9-]{2,8}\s+[A-Za-z0-9-]+$/)
  return (match?.[1] ?? reference).trim()
}

function pokemonPrintingReference(entry: DeckListEntry) {
  const reference = entry.originalReference.slice(entry.name.length).trim()
  return reference && reference !== entry.originalReference ? reference : undefined
}

export const POKEMON_DECK_LIST = {
  sectionHeadings: { main: ["pokémon", "pokemon", "trainer", "energy", "deck"] },
  skipsLine: (line) => /^(?:(?:pok[eé]mon|trainer|energy):\s*\d+|total cards:\s*\d+)$/i.test(line),
  reference: (reference) => ({
    name: pokemonName(reference),
    key: normalizeCardName(reference),
  }),
  lookupKey: (entry) => `reference:${normalizeCardName(entry.originalReference)}`,
  printingLookup: (entry) => {
    const reference = pokemonPrintingReference(entry)
    return reference
      ? (ctx, includeImages) => pokemonCardByReference(ctx, entry.name, reference, includeImages)
      : undefined
  },
} satisfies DeckListRules
