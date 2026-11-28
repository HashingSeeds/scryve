import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"

import {
  catalogCardKingdomNames,
  catalogCardKingdomOutOfStock,
  catalogSplitCardIds,
  normalizePrintingName,
} from "./catalogSync"
import type { DeckOwnershipItem } from "./deckOwnership"
import { cardKingdomBuilderUrl, tcgplayerMassEntryUrl, type StoreCardInput } from "./storeLinks"

export const STORES = { tcgplayer: "TCGplayer", cardkingdom: "Card Kingdom" } as const
export type Store = keyof typeof STORES

export type CheckoutProblem = "unknown_card" | "not_sold"

export type CheckoutLine = {
  item: DeckOwnershipItem
  problem?: CheckoutProblem
  // why: only TCGplayer takes a printing; Card Kingdom's builder takes names and fills each with its cheapest copy in stock.
  printing?: CatalogPrinting
  unitCents?: number
}

// why: the cart starts from the deck's printings or the cheapest ones, and the player can swap single cards for this order without touching the deck.
export type PrintingChoice = {
  base: "deck" | "cheapest"
  picks: ReadonlyMap<string, string>
}

export const DECK_PRINTINGS: PrintingChoice = { base: "deck", picks: new Map() }

export type StoreCheckout = {
  store: Store
  lines: CheckoutLine[]
  cardCount: number
  totalCents: number
  unpricedCount: number
  url?: string
}

// why: a cart line lets the store fill a card with any finish, foil included. TCGplayer sells etched as a separate product the pack has no id for, so its etched price can't be bought here.
function storePrice(
  rows: readonly CatalogPrice[] | undefined,
  store: Store,
  outOfStock: ReadonlySet<string>,
) {
  const cents = (rows ?? []).flatMap((row) =>
    row.source === store &&
    !(store === "tcgplayer" && row.finish === "etched") &&
    row.retailCents !== undefined &&
    !outOfStock.has(row.finish === "foil" ? `${row.printingId}:foil` : row.printingId)
      ? [row.retailCents]
      : [],
  )
  return cents.length > 0 ? Math.min(...cents) : undefined
}

// why: both stores list split and aftermath cards (Fire // Ice) by full name and other multi-face cards by front face, and reject the rest.
function storeCardName(name: string, split: boolean) {
  return split ? name : name.split(" // ")[0]
}

function tcgplayerPrinting(
  item: DeckOwnershipItem,
  listed: readonly CatalogPrinting[],
  choice: PrintingChoice,
  price: (printing: CatalogPrinting) => number | undefined,
) {
  const wanted =
    choice.picks.get(item.cardId) ?? (choice.base === "deck" ? item.printingId : undefined)
  const chosen = listed.find((printing) => printing.printingId === wanted)
  if (chosen) return chosen
  const priced = listed.filter((printing) => price(printing) !== undefined)
  if (priced.length === 0) return listed[0]
  return priced.reduce((cheapest, printing) =>
    (price(printing) ?? 0) < (price(cheapest) ?? 0) ? printing : cheapest,
  )
}

export function checkoutPrintings(game: string, item: DeckOwnershipItem) {
  const byCard = catalogDb.findPrintingsByCardId(game, item.cardId)
  if (byCard.length > 0) return byCard
  const byName = catalogDb.findPrintingsByName(game, normalizePrintingName(item.name))
  if (byName.length > 0) return byName
  const chosen = item.printingId ? catalogDb.getPrinting(game, item.printingId) : undefined
  return chosen ? [chosen] : []
}

export function storePrintingCents(game: string, printingId: string, store: Store) {
  return storePrice(catalogDb.getPricesForPrinting(game, printingId), store, new Set())
}

// why: Mass Entry rejects the whole list over one name it doesn't know (new precon cards), but takes TCGplayer product ids, so TCGplayer gets the chosen printing's id. Card Kingdom's builder takes names only.
export function planStoreCheckout(
  game: string,
  items: readonly DeckOwnershipItem[],
  store: Store,
  choice: PrintingChoice = DECK_PRINTINGS,
): StoreCheckout {
  const missing = items.filter((item) => item.missing > 0)
  const candidates = missing.map((item) => checkoutPrintings(game, item))
  const prices = catalogDb.getPricesBatch(
    game,
    candidates.flatMap((printings) => printings.map((printing) => printing.printingId)),
  )
  const outOfStock: ReadonlySet<string> =
    store === "cardkingdom" ? catalogCardKingdomOutOfStock(game) : new Set()
  const splitCards: ReadonlySet<string> =
    store === "cardkingdom" ? catalogSplitCardIds(game) : new Set()
  const ckNames: ReadonlyMap<string, string> =
    store === "cardkingdom" ? catalogCardKingdomNames(game) : new Map()
  const price = (printing: CatalogPrinting) =>
    storePrice(prices.get(printing.printingId), store, outOfStock)
  const sold = (printing: CatalogPrinting) =>
    store === "tcgplayer" ? printing.tcgplayerId !== undefined : price(printing) !== undefined

  const cart: StoreCardInput[] = []
  let totalCents = 0
  let unpricedCount = 0
  const lines = missing.map((item, index): CheckoutLine => {
    const printings = candidates[index]
    if (printings.length === 0) return { item, problem: "unknown_card" }
    const listed = printings.filter(sold)
    if (listed.length === 0) return { item, problem: "not_sold" }
    const cardId = listed[0].cardId
    const printing =
      store === "tcgplayer" ? tcgplayerPrinting(item, listed, choice, price) : undefined
    const priced = (printing ? [printing] : listed).flatMap((entry) => price(entry) ?? [])
    const unitCents = priced.length > 0 ? Math.min(...priced) : undefined
    cart.push(
      printing
        ? { name: item.name, quantity: item.missing, tcgplayerId: printing.tcgplayerId }
        : {
            name: ckNames.get(cardId) ?? storeCardName(item.name, splitCards.has(cardId)),
            quantity: item.missing,
          },
    )
    if (unitCents === undefined) unpricedCount += 1
    else totalCents += unitCents * item.missing
    return { item, printing, unitCents }
  })

  const cardCount = cart.reduce((sum, card) => sum + (card.quantity ?? 0), 0)
  const url =
    cart.length === 0
      ? undefined
      : store === "tcgplayer"
        ? tcgplayerMassEntryUrl(cart)
        : cardKingdomBuilderUrl(cart)
  return { store, lines, cardCount, totalCents, unpricedCount, url }
}
