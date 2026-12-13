import {
  compact,
  facet,
  facetKeywords,
  fetchDatasetJson,
  finiteNumber,
  httpsUrl,
  normalizeCardName,
  objectRecord,
  stringList,
  stringValue,
  type BulkDataset,
  type DatasetCard,
} from "./cards"
import type { DeckListRules } from "./decks"
import type { LocalCard } from "../localCards"

const PUNK_RECORDS_BASE = "https://raw.githubusercontent.com/buhbbl/punk-records/main/english"
export const ONEPIECE_NAMESPACE = "onepiece-card"

const IMAGE_HOSTS = new Set(["en.onepiece-cardgame.com"])
const ALT_ART_SUFFIX = /_[a-z0-9]+$/i
const CARD_CODE = /\b([A-Z]{1,4}\d{0,2}-\d{3})(_[a-z0-9]+)?\b/i
const PACK_CONCURRENCY = 8

const KNOWN_KEYWORDS = new Set([
  "rush",
  "rush: character",
  "double attack",
  "banish",
  "blocker",
  "trigger",
  "unblockable",
  "activate: main",
  "main",
  "counter",
  "when attacking",
  "on play",
  "on k.o.",
  "on your opponent's attack",
  "end of your turn",
  "your turn",
  "opponent's turn",
  "once per turn",
  "on block",
])

function imageUrl(value: unknown) {
  const url = httpsUrl(value)
  return url && IMAGE_HOSTS.has(new URL(url).hostname) ? url : undefined
}

export function extractOnePieceKeywords(effect?: string, trigger?: string): string[] {
  const combined = [effect, trigger].filter(Boolean).join("\n")
  if (!combined) return []
  const found: string[] = []
  const seen = new Set<string>()
  for (const match of combined.matchAll(/\[([^\]]+)\]/g)) {
    const raw = match[1].trim()
    const key = raw.replace(/\u2019/g, "'").toLowerCase()
    if (!KNOWN_KEYWORDS.has(key) || seen.has(key)) continue
    seen.add(key)
    found.push(raw)
  }
  return found
}

function cardText(card: Record<string, unknown>) {
  const effect = stringValue(card.effect)?.trim()
  const trigger = stringValue(card.trigger)?.trim()
  const parts = [
    effect && effect !== "-" ? effect : undefined,
    trigger && trigger !== "-" ? trigger : undefined,
  ].filter((part): part is string => Boolean(part))
  return parts.length > 0 ? parts.join("\n") : undefined
}

function cardTypeLabel(card: Record<string, unknown>) {
  const category = stringValue(card.category)
  const types = stringList(card.types)
  if (category && types.length > 0) return `${category} - ${types.join(" / ")}`
  return category
}

function baseCardId(id: string) {
  return id.replace(ALT_ART_SUFFIX, "").toUpperCase()
}

function setCodeFromId(cardId: string) {
  const dash = cardId.indexOf("-")
  return dash > 0 ? cardId.slice(0, dash) : undefined
}

function onePiecePrinting(card: Record<string, unknown>, id: string, baseId: string) {
  const name = stringValue(card.name)?.trim() ?? ""
  const image = imageUrl(card.img_full_url)
  const cost = finiteNumber(card.cost)
  return {
    provider: "punk-records",
    providerCardId: baseId,
    printingId: id,
    setCode: setCodeFromId(baseId),
    collectorNumber: baseId,
    rarity: stringValue(card.rarity),
    typeLabel: cardTypeLabel(card),
    costLabel: cost?.toString(),
    faces: [
      {
        index: 0,
        name,
        text: cardText(card),
        imageUrl: image,
        smallImageUrl: image,
      },
    ],
  }
}

export function normalizePunkRecordsCards(value: unknown): DatasetCard[] {
  if (!Array.isArray(value)) return []
  const groups = new Map<
    string,
    Array<{ id: string; baseId: string; name: string; card: Record<string, unknown> }>
  >()

  for (const candidate of value) {
    const card = objectRecord(candidate)
    const id = stringValue(card?.id)?.trim()
    const name = stringValue(card?.name)?.trim()
    if (!card || !id || !name) continue
    const baseId = baseCardId(id)
    const group = groups.get(baseId) ?? []
    if (!group.some((existing) => existing.id === id)) {
      group.push({ id, baseId, name, card })
      groups.set(baseId, group)
    }
  }

  return [...groups.values()].map((printings) => {
    printings.sort((a, b) => {
      const aBase = a.id.toUpperCase() === a.baseId ? 0 : 1
      const bBase = b.id.toUpperCase() === b.baseId ? 0 : 1
      return aBase - bBase || a.id.localeCompare(b.id)
    })
    const { baseId, name, card } = printings[0]
    const category = stringValue(card.category)
    const isLeader = category === "Leader"
    const keywords = extractOnePieceKeywords(stringValue(card.effect), stringValue(card.trigger))

    return {
      identityNamespace: ONEPIECE_NAMESPACE,
      cardId: baseId,
      name,
      nameNormalized: normalizeCardName(name),
      ...(category ? { category } : {}),
      facets: compact([
        isLeader ? facet("life", card.cost) : facet("cost", card.cost),
        facet("power", card.power),
        facet("counter", card.counter),
        facet("color", stringList(card.colors).join(", ")),
        facet("attributes", stringList(card.attributes).join(", ")),
        facet("types", stringList(card.types).join(", ")),
        facet("block", card.block_number),
        facet("keywords", keywords.join(", ")),
      ]),
      printings: printings.map((printing) =>
        onePiecePrinting(printing.card, printing.id, printing.baseId),
      ),
    }
  })
}

export function onePieceLocalCard(card: DatasetCard): LocalCard {
  const printing =
    card.printings.find((candidate) => candidate.faces[0]?.imageUrl) ?? card.printings[0]
  const face = printing?.faces[0]
  return {
    cardId: card.cardId,
    name: card.name,
    imageUrl: face?.imageUrl,
    smallImageUrl: face?.smallImageUrl,
    manaCost: printing?.costLabel,
    typeLine: printing?.typeLabel,
    oracleText: face?.text,
    keywords: facetKeywords(card.facets),
  }
}

const NORMALIZED = "v1"

async function loadAllPacks(): Promise<unknown[]> {
  const packs = objectRecord(await fetchDatasetJson(`${PUNK_RECORDS_BASE}/packs.json`))
  if (!packs) throw new Error("punk-records packs.json is not an object")
  const packIds = Object.keys(packs).sort()
  if (packIds.length === 0) throw new Error("punk-records packs.json has no packs")
  const all: unknown[] = []
  for (let offset = 0; offset < packIds.length; offset += PACK_CONCURRENCY) {
    const slice = packIds.slice(offset, offset + PACK_CONCURRENCY)
    const batches = await Promise.all(
      slice.map(async (packId) => {
        const batch = await fetchDatasetJson(
          `${PUNK_RECORDS_BASE}/data/${encodeURIComponent(packId)}.json`,
        )
        if (!Array.isArray(batch)) {
          throw new Error(`punk-records pack ${packId} is not an array`)
        }
        return batch
      }),
    )
    for (const batch of batches) all.push(...batch)
  }
  return all
}

export const PUNK_RECORDS_DATASET = {
  version: async () => {
    const manifest = objectRecord(await fetchDatasetJson(`${PUNK_RECORDS_BASE}/manifest.json`))
    const generatedAt = finiteNumber(manifest?.generated_at)
    if (generatedAt === undefined) throw new Error("punk-records manifest has no generated_at")
    return `${generatedAt} ${NORMALIZED}`
  },
  load: async () => normalizePunkRecordsCards(await loadAllPacks()),
} satisfies BulkDataset

export const ONEPIECE_DECK_LIST = {
  sectionHeadings: {
    leader: ["leader"],
    main: ["deck", "main", "main deck", "character", "event", "stage"],
  },
  skipsLine: (line) => /^(?:don!!|total\b)/i.test(line),
  rejectAmbiguousName: true,
  reference: (reference) => {
    const match = CARD_CODE.exec(reference)
    if (match) {
      const code = `${match[1].toUpperCase()}${match[2]?.toLowerCase() ?? ""}`
      return { name: reference.trim(), providerCardId: code, key: code.toLowerCase() }
    }
    return { name: reference.trim(), key: reference.trim().toLowerCase() }
  },
} satisfies DeckListRules
