import {
  listCardPrintings,
  summarizePrintingPrices,
  unitRetailCents,
} from "@/features/collection/cardPricing"
import { resolveCollectionEntryThumbnail } from "@/features/collection/CollectionEntryRow"
import {
  findCollectionEntries,
  listBinders,
  listCollectionEntries,
} from "@/features/collection/collectionStore"
import { collectionTotals } from "@/features/collection/collectionView"
import type { CollectionGame } from "@/features/collection/systemCapabilities"
import { listToBuy } from "@/features/collection/toBuyStore"
import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { catalogDb } from "@/storage/catalogDb"
import { loadString, saveString } from "@/utils/storage"

import type { WantLine } from "./tradeWants"
import {
  CONDITION_MULTIPLIERS,
  type CardCondition,
  type CardFinish,
} from "../../../convex/lib/cardPricing"
import { nameSearchKey } from "../../../convex/lib/games/cards"
import {
  MAX_TRADE_OFFER_CARDS,
  MAX_TRADE_OFFER_QUANTITY,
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
  // why: the same copy kept in two binders is one card to a visitor, whose pick must survive the owner moving copies between them.
  const merged = new Map<string, TradeOfferCard>()
  for (const entry of places.flatMap((binderId) =>
    listCollectionEntries({ game, binderId: binderId || null }),
  )) {
    const key = copyKey(entry).join(":")
    const same = merged.get(key)
    if (same) {
      same.quantity = Math.min(MAX_TRADE_OFFER_QUANTITY, same.quantity + entry.quantity)
      continue
    }
    const priceCents = unitRetailCents(game, entry)
    const imageUrl = resolveCollectionEntryThumbnail(entry)
    merged.set(key, {
      name: entry.name,
      cardId: entry.cardId,
      printingId: entry.printingId,
      setCode: entry.setCode,
      collectorNumber: entry.collectorNumber,
      finish: entry.finish,
      condition: entry.condition,
      language: entry.language,
      quantity: Math.min(MAX_TRADE_OFFER_QUANTITY, entry.quantity),
      ...(priceCents > 0 ? { priceCents } : {}),
      ...(imageUrl ? { imageUrl } : {}),
    })
  }
  return [...merged.values()]
    .sort((a, b) => (b.priceCents ?? 0) - (a.priceCents ?? 0) || a.name.localeCompare(b.name))
    .slice(0, MAX_TRADE_OFFER_CARDS)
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
  collectorNumber?: string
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

/** why: owners can reshare while a visitor is choosing, so a pick is remembered by the exact copy, never by its place in the list. */
function withKeys<T>(rows: readonly T[], keyOf: (row: T) => readonly (string | undefined)[]) {
  const seen = new Map<string, number>()
  return rows.map((row) => {
    const key = keyOf(row).join(":")
    const repeat = seen.get(key) ?? 0
    seen.set(key, repeat + 1)
    return { ...row, key: repeat ? `${key}#${repeat}` : key }
  })
}

const copyKey = (
  copy: Pick<TradePick, "cardId" | "printingId" | "setCode" | "finish" | "condition" | "language">,
) => [copy.printingId ?? copy.cardId, copy.setCode, copy.finish, copy.condition, copy.language]

/** why: a visitor with no collection still trades, so every wanted card counts as one they might have. */
export function yourPicks(
  game: string,
  wants: readonly TradeOfferWant[],
  hasCollection: boolean,
): TradePick[] {
  if (!hasCollection)
    return withKeys(
      wants.map((want) => ({ ...want, owned: true, suggested: 0 })),
      copyKey,
    )
  const builtDecks = new Set(listBinders("deck").map(({ id }) => id))
  const remaining = new Map<string, number>()
  const picks = wants.flatMap((want): Omit<TradePick, "key">[] => {
    // why: Pokémon, One Piece and Gundam give each printing its own card ID, so a want matches by every printing with its name.
    const cardIds = new Set([
      want.cardId,
      ...listCardPrintings(game, { name: want.name }).map(({ cardId }) => cardId),
    ])
    const copies = findCollectionEntries(game, "cardId", [...cardIds])
      .filter(
        (entry) =>
          (!want.setCode || entry.setCode.toLowerCase() === want.setCode) &&
          (!want.finish || entry.finish === want.finish),
      )
      .map((entry) => ({
        entry,
        inDeck: entry.binderId !== undefined && builtDecks.has(entry.binderId),
        priceCents: unitRetailCents(game, entry),
      }))
      .sort((a, b) => Number(a.inDeck) - Number(b.inDeck) || a.priceCents - b.priceCents)
    let needed = want.quantity
    const offered: Omit<TradePick, "key">[] = []
    for (const { entry, inDeck, priceCents } of copies) {
      const left = remaining.get(entry.id) ?? entry.quantity
      const quantity = Math.min(needed, left)
      if (quantity <= 0) continue
      remaining.set(entry.id, left - quantity)
      needed -= quantity
      offered.push({
        name: entry.name,
        cardId: entry.cardId,
        printingId: entry.printingId,
        setCode: entry.setCode,
        collectorNumber: entry.collectorNumber,
        finish: entry.finish,
        condition: entry.condition,
        language: entry.language,
        quantity,
        priceCents: priceCents || want.priceCents,
        imageUrl: resolveCollectionEntryThumbnail(entry) ?? want.imageUrl,
        owned: true,
        suggested: inDeck ? 0 : quantity,
      })
    }
    return offered.length ? offered : [{ ...want, owned: false, suggested: 0 }]
  })
  return withKeys(picks, copyKey)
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
  const picks = cards.map((card) => {
    const key = nameSearchKey(card.name)
    const need = needed.get(key)
    const suggested = Math.min(need ?? 0, card.quantity)
    if (need) needed.set(key, need - suggested)
    return { ...card, owned: true, suggested, toBuy: need !== undefined }
  })
  return withKeys(picks, copyKey).sort((a, b) => Number(b.toBuy) - Number(a.toBuy))
}

/** why: a foil and a nonfoil from one set are different cards to a trader, so a copy is always named in full. */
export const copyDetail = (copy: Omit<TradePick, "key">) =>
  joinParts([
    copy.setCode?.toUpperCase() ?? "",
    // why: every owned copy has a finish, so only a wanted card spells out nonfoil.
    copy.finish === "nonfoil" && copy.printingId ? "" : finishLabel(copy.finish),
    copy.condition && copy.condition !== "NM" && copy.condition in CONDITION_MULTIPLIERS
      ? translate(`decks:cardScan.condition.${copy.condition as CardCondition}`)
      : "",
    copy.language && copy.language !== "en" ? copy.language.toUpperCase() : "",
  ])

export const finishLabel = (finish: string | undefined) =>
  finish === "nonfoil" ||
  finish === "foil" ||
  finish === "etched" ||
  finish === "reverse_holo" ||
  finish === "first_ed"
    ? translate(`decks:cardScan.finish.${finish}`)
    : ""

export type Picked = Readonly<Record<string, number>>

export const pickedCents = (picks: readonly TradePick[], picked: Picked) =>
  picks.reduce((sum, pick) => sum + (pick.priceCents ?? 0) * (picked[pick.key] ?? 0), 0)
