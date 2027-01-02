import { createHash } from "node:crypto"

import { printingName } from "./gundamPrintingsAndPrices"
import {
  extendedDataValue,
  fetchTcgcsvGroupProducts,
  fetchTcgcsvGroups,
  mapConcurrent,
  type TcgcsvProduct,
} from "./tcgcsv"
import {
  compact,
  facet,
  normalizeCardName,
  type DatasetCard,
} from "../../../convex/lib/games/cards"

const GUNDAM_CATEGORY = 86
const CONCURRENCY = 8
const CARD_CODE = /^([A-Z]{1,4}\d{0,2})-\d{3}$/
// why: TCGplayer writes keywords in square or angle brackets and misspells High-Maneuver.
const KEYWORD = /[[<](Blocker|Breach|First Strike|High[- ]Man\w+|Repair|Support|Suppression)\b/g

const plainText = (html: string) =>
  html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(?:b|em|i|p|strong)>/gi, "")
    .replace(/\s*\n\s*/g, "\n")
    .trim()

function keywords(text: string) {
  const found = [...text.matchAll(KEYWORD)].map(([, keyword]) =>
    keyword.startsWith("High") ? "High-Maneuver" : keyword,
  )
  return [...new Set(found)].join(", ")
}

type Listing = { setName: string; code: string; product: TcgcsvProduct }

function gundamCard(listings: readonly Listing[]): DatasetCard {
  const code = listings[0].code
  const named = listings.map((listing) => ({
    ...listing,
    ...printingName(listing.product.name, code, listing.setName),
  }))
  const printing = named.find(({ variant }) => !variant) ?? named[0]
  // why: some of a card's listings leave out a stat that another one has.
  const value = (key: string) =>
    compact([printing, ...named].map(({ product }) => extendedDataValue(product, key)))[0]
  const text = plainText(value("Description") ?? "")
  const traits = [...(value("Trait") ?? "").matchAll(/\(([^()]+)\)/g)].map(([, trait]) => trait)
  const cardType = value("CardType")
  const printingId = `tcg:${printing.product.productId}`
  const imageUrl = printing.product.imageUrl
  return {
    identityNamespace: "gundam-card",
    cardId: code,
    name: printing.name,
    nameNormalized: normalizeCardName(printing.name),
    category: cardType,
    facets: compact([
      facet("color", value("Color")?.replaceAll(";", ", ")),
      facet("level", value("Level")),
      facet("cost", value("Cost")),
      facet("ap", value("Attack Points")),
      facet("hp", value("Hit Points")),
      facet("zone", value("Zone")?.replaceAll(";", ", ")),
      facet("traits", traits.join(", ")),
      facet("keywords", keywords(text)),
    ]),
    printings: [
      {
        provider: "tcgplayer",
        providerCardId: code,
        printingId,
        setCode: CARD_CODE.exec(code)?.[1].toLowerCase(),
        collectorNumber: code,
        typeLabel: cardType,
        faces: [
          {
            index: 0,
            name: printing.name,
            ...(text ? { text } : {}),
            ...(imageUrl ? { imageUrl, smallImageUrl: imageUrl } : {}),
          },
        ],
      },
    ],
  }
}

/** why: Bandai publishes no card data, so the stats come from the TCGplayer listings that already supply Gundam's printings. */
export const GUNDAM_CARD_DATASET = {
  fetch: async () => {
    const groups = await fetchTcgcsvGroups(GUNDAM_CATEGORY)
    const products = await mapConcurrent(groups, CONCURRENCY, async (group) =>
      (await fetchTcgcsvGroupProducts(GUNDAM_CATEGORY, group.groupId)).map((product) => ({
        setName: group.name,
        product,
      })),
    )
    const byCode = new Map<string, Listing[]>()
    for (const { setName, product } of products.flat()) {
      const code = extendedDataValue(product, "Number")?.toUpperCase()
      if (!code || !CARD_CODE.test(code)) continue
      byCode.set(code, [...(byCode.get(code) ?? []), { setName, code, product }])
    }
    const cards = [...byCode]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, listings]) => gundamCard(listings))
    const version = createHash("sha256").update(JSON.stringify(cards)).digest("hex").slice(0, 16)
    return { version, load: () => cards }
  },
}
