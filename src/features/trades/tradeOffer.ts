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
import type { CatalogPrinting } from "@/storage/catalogDbTypes"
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

export const UNSORTED = ""

export interface TradeDraft {
  text: string
  places?: readonly string[]
}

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

const binderIds = () => new Set(listBinders().map(({ id }) => id))

const placeIn = (known: ReadonlySet<string>, binderId: string | undefined) =>
  binderId !== undefined && known.has(binderId) ? binderId : UNSORTED

export function tradePlaces(game: string): TradePlace[] {
  const known = binderIds()
  const totals = collectionTotals([game])
  return [
    ...listBinders("binder"),
    { id: UNSORTED, name: translate("decks:collection.unsorted") },
  ].flatMap(({ id, name }) => {
    const here = totals.filter(({ binderId }) => placeIn(known, binderId) === id)
    return here.length
      ? [
          {
            id,
            name,
            cards: here.reduce((sum, { cards }) => sum + cards, 0),
            entries: here.reduce((sum, { entries }) => sum + entries, 0),
            cents: here.reduce((sum, { retailCents }) => sum + retailCents, 0),
          },
        ]
      : []
  })
}

export const chosenPlaces = (places: readonly TradePlace[], draft: TradeDraft) =>
  places.filter(({ id, name }) => (draft.places ? draft.places.includes(id) : /trade/i.test(name)))

export function offeredCards(game: string, places: readonly string[]) {
  const known = binderIds()
  const merged = new Map<string, TradeOfferCard>()
  const stored = collectionTotals([game]).filter(({ binderId }) =>
    places.includes(placeIn(known, binderId)),
  )
  for (const entry of stored.flatMap(({ binderId }) =>
    listCollectionEntries({ game, binderId: binderId ?? null }),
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

export function pricesInFinish(
  game: string,
  printings: readonly CatalogPrinting[],
  finish: CardFinish | undefined,
) {
  const rows = catalogDb.getPricesBatch(
    game,
    printings.map(({ printingId }) => printingId),
  )
  return printings.flatMap((printing) => {
    const cents = (finish ? [finish] : printing.finishes).flatMap(
      (option) =>
        summarizePrintingPrices(rows.get(printing.printingId) ?? [], option).retailCents ?? [],
    )
    return cents.length ? [{ printing, cents: Math.min(...cents) }] : []
  })
}

export function offeredWants(game: string, lines: readonly WantLine[]): TradeOfferWant[] {
  return lines.flatMap((line) => {
    if (line.kind !== "card") return []
    const { want } = line
    const wanted = want.setCode
      ? line.printings.filter(({ setCode }) => setCode.toLowerCase() === want.setCode)
      : line.printings
    const cheapest = pricesInFinish(game, wanted, want.finish).sort((a, b) => a.cents - b.cents)[0]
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
  suggested: number
}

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
  const allocate = (want: TradeOfferWant): Omit<TradePick, "key">[] => {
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
  }
  const strictness = (want: TradeOfferWant) => Number(!!want.setCode) + Number(!!want.finish)
  const strictestFirst = [...wants].sort((a, b) => strictness(b) - strictness(a))
  const allocated = new Map(strictestFirst.map((want) => [want, allocate(want)]))
  return withKeys(
    wants.flatMap((want) => allocated.get(want) ?? []),
    copyKey,
  )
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

export const copyDetail = (copy: Omit<TradePick, "key">) =>
  joinParts([
    copy.setCode?.toUpperCase() ?? "",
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
