import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"

import {
  catalogCardKingdomNames,
  catalogCardKingdomOutOfStock,
  catalogHasManaPoolPrices,
  catalogSplitCardIds,
  normalizePrintingName,
} from "./catalogSync"
import type { DeckOwnershipItem } from "./deckOwnership"
import {
  cardKingdomBuilderUrl,
  manaPoolDeckUrl,
  tcgplayerMassEntryUrl,
  type StoreCardInput,
} from "./storeLinks"

export const STORES = {
  tcgplayer: "TCGplayer",
  manapool: "Mana Pool",
  cardkingdom: "Card Kingdom",
} as const
export type Store = keyof typeof STORES

// why: a catalog synced before Mana Pool joined the prices pack, or while its feed was down, has no Mana Pool prices and would list every card as not available there.
export function checkoutStores(game: string) {
  return (Object.keys(STORES) as Store[]).filter(
    (store) => store !== "manapool" || catalogHasManaPoolPrices(game),
  )
}

// why: Card Kingdom's builder takes names only and fills each with its cheapest copy in stock; the other stores' carts take the printing.
export function choosesPrinting(store: Store) {
  return store !== "cardkingdom"
}

export type CheckoutProblem = "unknown_card" | "not_sold"

export type CheckoutLine = {
  item: DeckOwnershipItem
  problem?: CheckoutProblem
  printing?: CatalogPrinting
  cheapestPrintingId?: string
  unitCents?: number
}

// why: the cart starts from the deck's printings, and the player swaps cards (one, or all to the cheapest) for this order without touching the deck. Oracle id to printing id.
export type PrintingPicks = ReadonlyMap<string, string>

export const NO_PICKS: PrintingPicks = new Map()

// why: each store prices printings differently, so Switch all to cheapest at one store leaves the other's cart, and the deck's TCGplayer estimate, as they were.
export type StorePicks = Readonly<Partial<Record<Store, PrintingPicks>>>

export const NO_STORE_PICKS: StorePicks = {}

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

function cheapestPrinting(
  listed: readonly CatalogPrinting[],
  price: (printing: CatalogPrinting) => number | undefined,
) {
  const priced = listed.filter((printing) => price(printing) !== undefined)
  if (priced.length === 0) return undefined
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

// why: TCGplayer lists a printing it has a product id for, priced or not; the others list what they have in stock, which is what they price.
export function storeSells(store: Store, printing: CatalogPrinting, cents: number | undefined) {
  return store === "tcgplayer" ? printing.tcgplayerId !== undefined : cents !== undefined
}

export function storePrintingCents(game: string, printingId: string, store: Store) {
  return storePrice(catalogDb.getPricesForPrinting(game, printingId), store, new Set())
}

// why: Mass Entry rejects the whole list over one name it doesn't know (new precon cards), but takes TCGplayer product ids, so TCGplayer gets the chosen printing's id. Mana Pool gets its set and number.
export function planStoreCheckout(
  game: string,
  items: readonly DeckOwnershipItem[],
  store: Store,
  picks: PrintingPicks = NO_PICKS,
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
  const sold = (printing: CatalogPrinting) => storeSells(store, printing, price(printing))
  const picksPrinting = choosesPrinting(store)

  const cart: StoreCardInput[] = []
  let totalCents = 0
  let unpricedCount = 0
  const lines = missing.map((item, index): CheckoutLine => {
    const printings = candidates[index]
    if (printings.length === 0) return { item, problem: "unknown_card" }
    const listed = printings.filter(sold)
    if (listed.length === 0) return { item, problem: "not_sold" }
    const cardId = listed[0].cardId
    const cheapest = picksPrinting ? cheapestPrinting(listed, price) : undefined
    const wanted = picks.get(item.cardId) ?? item.printingId
    const printing = picksPrinting
      ? (listed.find((entry) => entry.printingId === wanted) ?? cheapest ?? listed[0])
      : undefined
    const priced = (printing ? [printing] : listed).flatMap((entry) => price(entry) ?? [])
    const unitCents = priced.length > 0 ? Math.min(...priced) : undefined
    cart.push(
      printing
        ? {
            // why: Mana Pool finds every layout by front face plus set and number, and rejects Scryfall's full name for reversible cards (Blood Crypt // Blood Crypt).
            name: printing.name.split(" // ")[0],
            quantity: item.missing,
            tcgplayerId: printing.tcgplayerId,
            setCode: printing.setCode,
            collectorNumber: printing.collectorNumber,
          }
        : {
            name: ckNames.get(cardId) ?? storeCardName(item.name, splitCards.has(cardId)),
            quantity: item.missing,
          },
    )
    if (unitCents === undefined) unpricedCount += 1
    else totalCents += unitCents * item.missing
    return { item, printing, cheapestPrintingId: cheapest?.printingId, unitCents }
  })

  const cardCount = cart.reduce((sum, card) => sum + (card.quantity ?? 0), 0)
  const url =
    cart.length === 0
      ? undefined
      : store === "tcgplayer"
        ? tcgplayerMassEntryUrl(cart)
        : store === "manapool"
          ? manaPoolDeckUrl(cart)
          : cardKingdomBuilderUrl(cart)
  return { store, lines, cardCount, totalCents, unpricedCount, url }
}
