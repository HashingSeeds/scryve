import { summarizePrintingPrices, unitRetailCents } from "@/features/collection/cardPricing"
import { resolveCollectionEntryThumbnail } from "@/features/collection/CollectionEntryRow"
import {
  findCollectionEntries,
  listBinders,
  listCollectionEntries,
} from "@/features/collection/collectionStore"
import { collectionTotals } from "@/features/collection/collectionView"
import type { CollectionGame } from "@/features/collection/systemCapabilities"
import { listToBuy } from "@/features/collection/toBuyStore"
import { translate } from "@/i18n/translate"
import { catalogDb } from "@/storage/catalogDb"
import { loadString, saveString } from "@/utils/storage"

import type { WantLine } from "./tradeWants"
import type { CardFinish } from "../../../convex/lib/cardPricing"
import { nameSearchKey } from "../../../convex/lib/games/cards"
import {
  MAX_TRADE_OFFER_CARDS,
  type TradeOfferCard,
  type TradeOfferWant,
} from "../../../convex/lib/tradeOffers"

/** why: the place for cards outside any binder, which the collection stores as no binder at all. */
export const UNSORTED = ""

export interface TradeDraft {
  text: string
  /** why: unset until the player picks, because their binders can load after this screen does. */
  places?: readonly string[]
}

// why: one draft per device, not per account, so text typed before signing in to share is still there afterward.
const draftKey = (game: string) => `scryve.trade.draft.v1.${game}`

export function loadTradeDraft(game: string): TradeDraft {
  const saved = loadString(draftKey(game))
  return saved ? (JSON.parse(saved) as TradeDraft) : { text: "" }
}

export const saveTradeDraft = (game: string, draft: TradeDraft) =>
  saveString(draftKey(game), JSON.stringify(draft))

export interface TradePlace {
  id: string
  name: string
  cards: number
  entries: number
  cents: number
}

export function tradePlaces(game: string): TradePlace[] {
  const totals = new Map(
    collectionTotals([game]).map((total) => [total.binderId ?? UNSORTED, total]),
  )
  return [
    ...listBinders("binder"),
    { id: UNSORTED, name: translate("decks:collection.unsorted") },
  ].flatMap(({ id, name }) => {
    const total = totals.get(id)
    return total
      ? [{ id, name, cards: total.cards, entries: total.entries, cents: total.retailCents }]
      : []
  })
}

/** why: a player who already keeps a "Trade binder" shouldn't have to pick it. */
export const chosenPlaces = (places: readonly TradePlace[], draft: TradeDraft) =>
  places.filter(({ id, name }) => (draft.places ? draft.places.includes(id) : /trade/i.test(name)))

/** why: a link holds a bounded number of cards. Past that, the most valuable ones make the cut. */
export function offeredCards(game: string, places: readonly string[]) {
  return places
    .flatMap((binderId) => listCollectionEntries({ game, binderId: binderId || null }))
    .map((entry) => ({ entry, priceCents: unitRetailCents(game, entry) }))
    .sort((a, b) => b.priceCents - a.priceCents || a.entry.name.localeCompare(b.entry.name))
    .slice(0, MAX_TRADE_OFFER_CARDS)
    .map(({ entry, priceCents }): TradeOfferCard => {
      const imageUrl = resolveCollectionEntryThumbnail(entry)
      return {
        name: entry.name,
        cardId: entry.cardId,
        printingId: entry.printingId,
        setCode: entry.setCode,
        collectorNumber: entry.collectorNumber,
        finish: entry.finish,
        condition: entry.condition,
        language: entry.language,
        quantity: entry.quantity,
        ...(priceCents > 0 ? { priceCents } : {}),
        ...(imageUrl ? { imageUrl } : {}),
      }
    })
}

/** why: any printing will do, so a want is worth its cheapest one. */
export function offeredWants(game: string, lines: readonly WantLine[]): TradeOfferWant[] {
  return lines.flatMap((line) => {
    if (line.kind !== "card") return []
    const { want } = line
    const wanted = want.setCode
      ? line.printings.filter(({ setCode }) => setCode.toLowerCase() === want.setCode)
      : line.printings
    const prices = catalogDb.getPricesBatch(
      game,
      wanted.map(({ printingId }) => printingId),
    )
    const finishes = (printing: (typeof wanted)[number]): readonly string[] =>
      want.finish ? [want.finish] : printing.finishes
    const cheapest = wanted
      .flatMap((printing) =>
        finishes(printing).flatMap((finish) => {
          const cents = summarizePrintingPrices(
            prices.get(printing.printingId) ?? [],
            finish as CardFinish,
          ).retailCents
          return cents === undefined ? [] : [{ printing, cents }]
        }),
      )
      .sort((a, b) => a.cents - b.cents)[0]
    const shown = cheapest?.printing ?? wanted[0]
    const imageUrl = shown.smallImageUrl ?? shown.imageUrl
    return [
      {
        name: want.name,
        cardId: shown.cardId,
        quantity: want.quantity,
        ...(want.setCode ? { setCode: want.setCode } : {}),
        ...(want.finish ? { finish: want.finish } : {}),
        ...(cheapest ? { priceCents: cheapest.cents } : {}),
        ...(imageUrl ? { imageUrl } : {}),
      },
    ]
  })
}

export interface TradePick {
  key: string
  name: string
  cardId: string
  printingId?: string
  setCode?: string
  finish?: string
  condition?: string
  language?: string
  quantity: number
  priceCents?: number
  imageUrl?: string
  owned: boolean
  /** why: what the card starts at, so a visitor sees the trade Scryve found instead of an empty one. */
  suggested: number
}

/** why: a visitor with no collection still trades, so every wanted card counts as one they might have. */
export function yourPicks(
  game: string,
  wants: readonly TradeOfferWant[],
  hasCollection: boolean,
): TradePick[] {
  if (!hasCollection)
    return wants.map((want, index) => ({
      ...want,
      key: `want-${index}`,
      owned: true,
      suggested: 0,
    }))
  const builtDecks = new Set(listBinders("deck").map(({ id }) => id))
  const owned = findCollectionEntries(
    game,
    "cardId",
    wants.map(({ cardId }) => cardId),
  )
  return wants.map((want, index): TradePick => {
    const copies = owned
      .filter(
        (entry) =>
          entry.cardId === want.cardId &&
          (!want.setCode || entry.setCode.toLowerCase() === want.setCode) &&
          (!want.finish || entry.finish === want.finish),
      )
      .map((entry) => ({
        entry,
        inDeck: entry.binderId !== undefined && builtDecks.has(entry.binderId),
        priceCents: unitRetailCents(game, entry),
      }))
      .sort((a, b) => Number(a.inDeck) - Number(b.inDeck) || a.priceCents - b.priceCents)
    if (!copies.length) return { ...want, key: `want-${index}`, owned: false, suggested: 0 }
    const { entry, inDeck, priceCents } = copies[0]
    const quantity = Math.min(want.quantity, entry.quantity)
    return {
      key: `want-${index}`,
      name: entry.name,
      cardId: entry.cardId,
      printingId: entry.printingId,
      setCode: entry.setCode,
      finish: entry.finish,
      condition: entry.condition,
      language: entry.language,
      quantity,
      priceCents: priceCents || want.priceCents,
      imageUrl: resolveCollectionEntryThumbnail(entry) ?? want.imageUrl,
      owned: true,
      suggested: inDeck ? 0 : quantity,
    }
  })
}

export function theirPicks(
  game: string,
  cards: readonly TradeOfferCard[],
): (TradePick & { toBuy: boolean })[] {
  const needed = new Map<string, number>()
  for (const entry of listToBuy(game as CollectionGame))
    if (!entry.done) {
      const key = nameSearchKey(entry.name)
      needed.set(key, (needed.get(key) ?? 0) + entry.quantity)
    }
  return cards
    .map((card, index) => {
      const key = nameSearchKey(card.name)
      const need = needed.get(key)
      const suggested = Math.min(need ?? 0, card.quantity)
      if (need) needed.set(key, need - suggested)
      return { ...card, key: `card-${index}`, owned: true, suggested, toBuy: need !== undefined }
    })
    .sort((a, b) => Number(b.toBuy) - Number(a.toBuy))
}

export type Picked = Readonly<Record<string, number>>

export const pickedCents = (picks: readonly TradePick[], picked: Picked) =>
  picks.reduce((sum, pick) => sum + (pick.priceCents ?? 0) * (picked[pick.key] ?? 0), 0)
