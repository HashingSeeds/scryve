import { storage } from "@/utils/storage"

import { systemCommerceCapabilities } from "./systemCapabilities"

const AFFILIATE_PREF_KEY = "scryve.storeLinks.affiliate.v1"

export interface StoreCardInput {
  name: string
  setCode?: string
  setName?: string
  collectorNumber?: string
  tcgplayerId?: number
  finish?: string
  quantity?: number
}

function tcgplayerAffiliateUrl(): string | undefined {
  const value = process.env.EXPO_PUBLIC_TCGPLAYER_AFFILIATE_URL?.trim()
  return value ? value : undefined
}

function cardKingdomPartner(): string | undefined {
  const value = process.env.EXPO_PUBLIC_CARDKINGDOM_PARTNER?.trim()
  return value ? value : undefined
}

export function affiliateLinksEnabled(): boolean {
  return storage.getBoolean(AFFILIATE_PREF_KEY) ?? true
}

export function setAffiliateLinksEnabled(enabled: boolean): void {
  storage.set(AFFILIATE_PREF_KEY, enabled)
}

function wrapAffiliateUrl(
  baseUrl: string,
  affiliateTemplate: string | undefined,
  enabled: boolean,
) {
  if (!enabled || !affiliateTemplate) return baseUrl
  if (affiliateTemplate.includes("{url}")) {
    return affiliateTemplate.replace("{url}", encodeURIComponent(baseUrl))
  }
  const joiner = affiliateTemplate.includes("?") ? "&" : "?"
  return `${affiliateTemplate}${joiner}u=${encodeURIComponent(baseUrl)}`
}

export function tcgplayerCardUrl(
  card: StoreCardInput,
  options: { affiliate?: boolean; game?: string } = {},
): string {
  const useAffiliate = options.affiliate ?? affiliateLinksEnabled()
  const searchSlug =
    systemCommerceCapabilities(options.game ?? "mtg").tcgplayer?.searchSlug ?? "magic"
  const direct = card.tcgplayerId
    ? `https://www.tcgplayer.com/product/${card.tcgplayerId}`
    : `https://www.tcgplayer.com/search/${searchSlug}/product?productLineName=${encodeURIComponent(searchSlug)}&q=${encodeURIComponent(
        [card.name, card.setName ?? card.setCode].filter(Boolean).join(" "),
      )}`
  return wrapAffiliateUrl(direct, tcgplayerAffiliateUrl(), useAffiliate)
}

// why: Mass Entry reads "2-558384" as two of TCGplayer product 558384, the exact printing; Card Kingdom's builder reads names only.
function listLines(cards: readonly StoreCardInput[], productIds: boolean) {
  return cards
    .filter((card) => (card.quantity ?? 1) > 0)
    .map((card) => {
      const quantity = Math.max(1, Math.floor(card.quantity ?? 1))
      return productIds && card.tcgplayerId
        ? `${quantity}-${card.tcgplayerId}`
        : `${quantity} ${card.name}`
    })
}

export function tcgplayerMassEntryUrl(
  cards: readonly StoreCardInput[],
  options: { affiliate?: boolean; game?: string } = {},
): string {
  const useAffiliate = options.affiliate ?? affiliateLinksEnabled()
  const productLine =
    systemCommerceCapabilities(options.game ?? "mtg").tcgplayer?.productLine ?? "Magic"
  const direct = `https://www.tcgplayer.com/massentry?productline=${encodeURIComponent(productLine)}&c=${encodeURIComponent(listLines(cards, true).join("||"))}`
  return wrapAffiliateUrl(direct, tcgplayerAffiliateUrl(), useAffiliate)
}

// why: Mana Pool reads "4 Lightning Bolt (2X2) 117" as that printing, and samePrintings=1 opens its Exact tab so the cart keeps it. The list rides as base64url UTF-8, as its own page writes it.
export function manaPoolDeckUrl(cards: readonly StoreCardInput[]): string {
  const list = cards
    .filter((card) => (card.quantity ?? 1) > 0)
    .map((card) => {
      const line = `${Math.max(1, Math.floor(card.quantity ?? 1))} ${card.name}`
      return card.setCode && card.collectorNumber
        ? `${line} (${card.setCode.toUpperCase()}) ${card.collectorNumber}`
        : line
    })
    .join("\n")
  const binary = Array.from(new TextEncoder().encode(list), (byte) => String.fromCharCode(byte))
  const deck = btoa(binary.join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
  return `https://manapool.com/add-deck?samePrintings=1&deck=${deck}`
}

export function cardKingdomBuilderUrl(
  cards: readonly StoreCardInput[],
  options: { affiliate?: boolean } = {},
): string {
  const useAffiliate = options.affiliate ?? affiliateLinksEnabled()
  const partner = cardKingdomPartner()
  const params = new URLSearchParams({ c: listLines(cards, false).join("\n") })
  if (useAffiliate && partner) params.set("partner", partner)
  return `https://www.cardkingdom.com/builder?${params.toString()}`
}

export function cardKingdomCardUrl(
  card: StoreCardInput,
  options: { buylist?: boolean; affiliate?: boolean } = {},
): string {
  const useAffiliate = options.affiliate ?? affiliateLinksEnabled()
  const query = encodeURIComponent(card.name)
  const path = options.buylist
    ? `https://www.cardkingdom.com/purchasing/mtg_singles?filter[search]=mtg_advanced&filter[name]=${query}`
    : `https://www.cardkingdom.com/catalog/search?search=header&filter[name]=${query}`
  const partner = cardKingdomPartner()
  if (!useAffiliate || !partner) return path
  return `${path}&partner=${encodeURIComponent(partner)}`
}
