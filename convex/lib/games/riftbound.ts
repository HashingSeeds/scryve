import {
  compact,
  facet,
  fetchDatasetJson,
  finiteNumber,
  normalizeCardName,
  objectRecord,
  stringList,
  stringValue,
  type BulkDataset,
  type DatasetCard,
} from "./cards"
import type { DeckListRules } from "./decks"
import { env } from "../../_generated/server"

const RIOT_RIFTBOUND_CONTENTS_URL =
  "https://americas.api.riotgames.com/riftbound/content/v1/contents?locale=en"
const RIOT_RIFTBOUND_MEDIA_BASE = "https://map.rgpub.io/public/riftbound"
export const RIFTBOUND_NAMESPACE = "riftbound-card"

const ALT_TEXT_TYPE = /^Riftbound ([A-Za-z]+):/
const DOMAIN_LETTERS: Readonly<Record<string, string>> = {
  R: "fury",
  G: "calm",
  B: "mind",
  O: "body",
  P: "chaos",
  Y: "order",
}

const titleCase = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).toLowerCase()
const tagSlug = (value: string) => value.toLocaleLowerCase("en").replace(/[^a-z0-9]/g, "")

/** why: a review or test deployment can limit its Riftbound catalog to a short card list. Names are `;` separated since card names hold commas. */
function cardAllowlist() {
  const names = env.RIFTBOUND_CARDS?.split(";").map((name) => normalizeCardName(name.trim()))
  return names?.some(Boolean) ? new Set(names.filter(Boolean)) : undefined
}

function cardType(card: Record<string, unknown>) {
  const fromIds = stringList(card.cardTypeIds)[0]
  if (fromIds) return titleCase(fromIds)
  // why: some Riot set entries omit `cardTypeIds`, while `altText` still carries `"Riftbound <Type>:"`.
  const fromAlt = ALT_TEXT_TYPE.exec(stringValue(card.altText) ?? "")?.[1]
  return fromAlt ? titleCase(fromAlt) : undefined
}

function cardSupertype(card: Record<string, unknown>, type: string | undefined) {
  const raw = stringList(card.superTypeIds)[0]
  if (!raw) return undefined
  // why: Riot tags starter legends with `superTypeIds: ["champion"]`, which is not a Champion Unit supertype.
  if (type === "Legend" && raw.toLowerCase() === "champion") return undefined
  return titleCase(raw)
}

function cardDomains(card: Record<string, unknown>) {
  const raw = stringList(card.domainIds)
  // why: some Riot set entries omit `domainIds`, while `colors` still carries the domain name.
  return (raw.length > 0 ? raw : stringList(card.colors)).map(titleCase)
}

function cardPower(card: Record<string, unknown>) {
  const stats = objectRecord(card.stats)
  const raw = stringValue(stats?.power)?.trim()
  return raw ? raw.length : undefined
}

function cardImageUrl(card: Record<string, unknown>, contentVersion: string | undefined) {
  if (!contentVersion || !Array.isArray(card.media)) return undefined
  for (const entry of card.media) {
    const media = objectRecord(entry)
    if (media?.name !== "card_image_mockup") continue
    const relative = stringValue(media.url)?.replace(/^\/+/, "")
    if (relative) return `${RIOT_RIFTBOUND_MEDIA_BASE}/${contentVersion}/${relative}`
  }
  return undefined
}

function formatTextBlock(text: string, ownDomain: string) {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\s*\[>>\]\s*/g, " ")
    .replace(/\s*\[>\]\s*/g, " — ")
    .replace(/\[(\d+)\]/g, "{$1}")
    .replace(/\[[SM]\]/g, "{might}")
    .replace(/\[[TE]\]/g, "{exhaust}")
    .replace(/\[A\]/g, "{rainbow}")
    .replace(/\[C\]/g, `{${ownDomain}}`)
    .replace(/\[([RGBOPY])\]/g, (_match, letter: string) => `{${DOMAIN_LETTERS[letter]}}`)
    .replace(/\n{2,}/g, "\n")
    .trim()
}

export function riftboundText(card: Record<string, unknown>) {
  const domains = cardDomains(card)
    .map((domain) => domain.toLowerCase())
    .filter((domain) => domain !== "colorless")
  const ownDomain = domains.length === 1 ? domains[0] : "rainbow"
  const parts = compact([stringValue(card.description), stringValue(card.effect)])
    .map((part) => formatTextBlock(part, ownDomain))
    .filter(Boolean)
  return parts.length > 0 ? parts.join("\n") : undefined
}

const SPACED_TAGS: Readonly<Record<string, string>> = {
  bandlecity: "Bandle City",
  mounttargon: "Mount Targon",
  shadowisles: "Shadow Isles",
  thevoid: "The Void",
}

/** why: Riot sends a tag as one lowercase word, so a region of two words needs its name back before players can search it. */
export const riftboundTagName = (tag: string) => SPACED_TAGS[tagSlug(tag)] ?? tag

const KEYWORD = /\[([A-Z][A-Za-z -]*[a-z])(?: \d+)?\]/g

/** why: Riot prints keywords in the rules text only, and a new set's keywords become searchable as soon as its cards sync. */
export function riftboundKeywords(text: string | undefined) {
  return [...new Set([...(text ?? "").matchAll(KEYWORD)].map(([, keyword]) => keyword))]
}

function championDisplayNames(cards: readonly Record<string, unknown>[]) {
  const names = new Map<string, string>()
  for (const card of cards) {
    const supertypes = stringList(card.superTypeIds).map((id) => id.toLowerCase())
    const types = stringList(card.cardTypeIds).map((id) => id.toLowerCase())
    const name = stringValue(card.name)?.trim()
    const subtitle = stringValue(card.subtitle)?.trim()
    if (supertypes.includes("champion") && types.includes("unit") && name)
      names.set(tagSlug(name), name)
    if (supertypes.includes("signature") && subtitle && !names.has(tagSlug(subtitle)))
      names.set(tagSlug(subtitle), subtitle)
  }
  return names
}

function displayName(
  card: Record<string, unknown>,
  type: string | undefined,
  supertype: string | undefined,
  champions: ReadonlyMap<string, string>,
) {
  const name = stringValue(card.name)?.trim()
  if (!name) return undefined
  const subtitle = stringValue(card.subtitle)?.trim()
  if (type === "Unit" && supertype === "Champion" && subtitle) return `${name}, ${subtitle}`
  if (type === "Legend") {
    const champion = stringList(card.tagIds)
      .map((tag) => champions.get(tagSlug(tag)))
      .find((found): found is string => found !== undefined)
    if (champion && !name.toLocaleLowerCase("en").startsWith(champion.toLocaleLowerCase("en")))
      return `${champion}, ${name}`
  }
  return name
}

function riotRiftboundPrinting(
  card: Record<string, unknown>,
  id: string,
  name: string,
  type: string | undefined,
  supertype: string | undefined,
  contentVersion: string | undefined,
) {
  const stats = objectRecord(card.stats)
  const image = cardImageUrl(card, contentVersion)
  const rarity = stringValue(card.rarityId)
  return {
    provider: "riot",
    providerCardId: id,
    printingId: id,
    setCode: stringValue(card.setId),
    collectorNumber: finiteNumber(card.collectorNumber)?.toString(),
    rarity: rarity ? titleCase(rarity) : undefined,
    typeLabel: compact([supertype, type]).join(" ") || undefined,
    costLabel: finiteNumber(stats?.energy)?.toString(),
    faces: [
      {
        index: 0,
        name,
        text: riftboundText(card),
        imageUrl: image,
        smallImageUrl: image,
      },
    ],
  }
}

function rawCards(value: unknown) {
  const root = objectRecord(value)
  const metadata = objectRecord(root?.metadata)
  const data = objectRecord(root?.data) ?? root
  const contentVersion = stringValue(metadata?.version) ?? stringValue(data?.version)
  const updatedAt = stringValue(metadata?.updatedAt) ?? stringValue(data?.lastUpdated)
  const sets = Array.isArray(data?.sets) ? data.sets : []
  const cards: Record<string, unknown>[] = []
  for (const rawSet of sets) {
    const set = objectRecord(rawSet)
    const setCards = Array.isArray(set?.cards) ? set.cards : []
    for (const rawCard of setCards) {
      const card = objectRecord(rawCard)
      if (card) cards.push(card)
    }
  }
  return { contentVersion, updatedAt, cards }
}

export function normalizeRiotRiftboundCards(value: unknown, only = cardAllowlist()): DatasetCard[] {
  const { contentVersion, cards } = rawCards(value)
  const nonTokens = cards.filter(
    (card) => !stringList(card.superTypeIds).some((id) => id.toLowerCase() === "token"),
  )
  const champions = championDisplayNames(nonTokens)
  const groups = new Map<
    string,
    Array<{
      id: string
      name: string
      type: string | undefined
      supertype: string | undefined
      card: Record<string, unknown>
    }>
  >()
  for (const card of nonTokens) {
    const id = stringValue(card.id)
    const type = cardType(card)
    const supertype = cardSupertype(card, type)
    const name = displayName(card, type, supertype, champions)
    if (!id || !name) continue
    const key = normalizeCardName(name)
    if (only && !only.has(key)) continue
    groups.set(key, [...(groups.get(key) ?? []), { id, name, type, supertype, card }])
  }
  const order = ({ id, card }: { id: string; card: Record<string, unknown> }) => {
    const isBase = stringList(card.recordType).some((kind) => kind.toLowerCase() === "base")
    return [
      (cardImageUrl(card, contentVersion) ? 0 : 2) + (isBase ? 0 : 1),
      stringValue(card.newUntil) ?? "~",
      stringValue(card.setId) ?? "",
      finiteNumber(card.collectorNumber) ?? 0,
      id,
    ] as const
  }
  return [...groups.values()].map((printings) => {
    printings.sort((a, b) => {
      const [x, y] = [order(a), order(b)]
      return (
        x[0] - y[0] ||
        x[1].localeCompare(y[1]) ||
        x[2].localeCompare(y[2]) ||
        x[3] - y[3] ||
        x[4].localeCompare(y[4])
      )
    })
    const { name, type, supertype, card } = printings[0]
    const stats = objectRecord(card.stats)
    const domains = cardDomains(card)
    const tags = stringList(card.tagIds).map((tag) => champions.get(tagSlug(tag)) ?? titleCase(tag))
    return {
      identityNamespace: RIFTBOUND_NAMESPACE,
      cardId: normalizeCardName(name)
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, ""),
      name,
      nameNormalized: normalizeCardName(name),
      category: type,
      facets: compact([
        facet("energy", stats?.energy),
        facet("power", cardPower(card)),
        facet("might", stats?.might),
        facet("domains", domains.join(", ")),
        facet("supertype", supertype),
        facet("tags", tags.join(", ")),
      ]),
      printings: printings.map((entry) =>
        riotRiftboundPrinting(
          entry.card,
          entry.id,
          entry.name,
          entry.type,
          entry.supertype,
          contentVersion,
        ),
      ),
    }
  })
}

export const RIOT_RIFTBOUND_DATASET = {
  fetch: async () => {
    const apiKey = env.RIOT_API_KEY?.trim()
    if (!apiKey) return null
    const payload = await fetchDatasetJson(RIOT_RIFTBOUND_CONTENTS_URL, {
      "X-Riot-Token": apiKey,
    })
    const { contentVersion, updatedAt } = rawCards(payload)
    if (!contentVersion) throw new Error("Riot Riftbound contents response missing version")
    // why: changing the allowlist must resync, and the sweep then prunes cards left off it.
    const only = cardAllowlist()
    const baseVersion = updatedAt ? `${contentVersion}:${updatedAt}` : contentVersion
    const version = only ? `${baseVersion} cards:${[...only].sort().join(";")}` : baseVersion
    return { version, load: () => normalizeRiotRiftboundCards(payload, only) }
  },
} satisfies BulkDataset

export const RIFTBOUND_DECK_LIST = {
  sectionHeadings: {
    legend: ["legend"],
    champion: ["champion", "chosen champion"],
    main: ["main deck", "maindeck", "main", "deck"],
    battlefields: ["battlefields", "battlefield"],
    runes: ["runes", "rune deck", "rune"],
    sideboard: ["sideboard", "side deck"],
  },
} satisfies DeckListRules
