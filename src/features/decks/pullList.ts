import { Platform, Share } from "react-native"
import * as Clipboard from "expo-clipboard"

import { readPublicCloudConfig } from "@/features/auth/config"
import { resolveCardPrintings } from "@/features/collection/cardPricing"
import { COLLECTION_GAMES } from "@/features/collection/collectionGames"
import type { AddCollectionCardInput } from "@/features/collection/collectionStore"
import { computeDeckOwnership } from "@/features/collection/deckOwnership"
import {
  type CollectionGame,
  type SystemCommerceCapabilities,
  systemCommerceCapabilities,
} from "@/features/collection/systemCapabilities"
import { listToBuy, setToBuyDone, type ToBuyEntry } from "@/features/collection/toBuyStore"
import { matchKey } from "@/features/decks/cardNameMatch"
import type { DeckCard } from "@/features/decks/deckCards"
import { shareUrl } from "@/features/decks/shareLinks"
import { translate } from "@/i18n/translate"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import { CONDITION_MULTIPLIERS, type CardCondition } from "../../../convex/lib/cardPricing"
import {
  MAX_PULL_LIST_ITEMS,
  MAX_PULL_LIST_QUANTITY,
  type PullListItem,
  type PullListItemInput,
} from "../../../convex/lib/pullLists"

export type PullListScanMatch =
  | { kind: "match"; item: PullListItem }
  | { kind: "already"; item: PullListItem }
  | { kind: "notFound" }

function isCollectionGame(game: string): game is CollectionGame {
  return COLLECTION_GAMES.some((candidate) => candidate === game)
}

function preferredFinish(
  printing: CatalogPrinting | undefined,
  capabilities: SystemCommerceCapabilities,
): string {
  if (!printing || printing.finishes.length === 0) return capabilities.finishes[0] ?? "nonfoil"
  return printing.finishes.includes("nonfoil") ? "nonfoil" : printing.finishes[0]
}

function validCondition(condition: string | undefined): CardCondition | undefined {
  if (!condition) return undefined
  return condition in CONDITION_MULTIPLIERS ? (condition as CardCondition) : undefined
}

export function buildDeckPullListItems(
  game: string,
  cards: readonly DeckCard[],
): PullListItemInput[] {
  const ownership = computeDeckOwnership(game, cards)
  const missingOnly = ownership.missingCards > 0
  const source = missingOnly ? ownership.items.filter((item) => item.missing > 0) : ownership.items
  const usedIds = new Set<string>()
  const items: PullListItemInput[] = []

  for (let index = 0; index < source.length && items.length < MAX_PULL_LIST_ITEMS; index += 1) {
    const entry = source[index]
    const rawQty = missingOnly ? entry.missing : entry.needed
    const quantity = Math.min(Math.max(1, Math.round(rawQty)), MAX_PULL_LIST_QUANTITY)
    const rawPrintingId = entry.printingId ?? entry.card.scryfallId ?? entry.card.printingId
    const catalogPrinting = rawPrintingId ? catalogDb.getPrinting(game, rawPrintingId) : undefined
    const baseId = rawPrintingId ?? entry.cardId ?? `deck-${index}`
    let id = baseId
    let suffix = 1
    while (usedIds.has(id)) {
      id = `${baseId}-${suffix}`
      suffix += 1
    }
    usedIds.add(id)

    const setCode = catalogPrinting?.setCode
    const collectorNumber = catalogPrinting?.collectorNumber
    const imageUrl = catalogPrinting?.imageUrl ?? entry.card.imageUrl
    const smallImageUrl = catalogPrinting?.smallImageUrl ?? entry.card.smallImageUrl

    items.push({
      id,
      name: entry.name,
      quantity,
      ...(entry.cardId ? { cardId: entry.cardId } : {}),
      ...(rawPrintingId ? { printingId: rawPrintingId } : {}),
      ...(setCode ? { setCode } : {}),
      ...(collectorNumber ? { collectorNumber } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      ...(smallImageUrl ? { smallImageUrl } : {}),
    })
  }
  return items
}

export function buildToBuyPullListItems(
  game: CollectionGame,
  entries: readonly ToBuyEntry[],
): PullListItemInput[] {
  const usedIds = new Set<string>()
  const items: PullListItemInput[] = []

  for (let index = 0; index < entries.length && items.length < MAX_PULL_LIST_ITEMS; index += 1) {
    const entry = entries[index]
    if (entry.done || entry.quantity <= 0) continue
    const quantity = Math.min(Math.max(1, Math.round(entry.quantity)), MAX_PULL_LIST_QUANTITY)
    let id = entry.id || `to-buy-${index}`
    let suffix = 1
    while (usedIds.has(id)) {
      id = `${entry.id}-${suffix}`
      suffix += 1
    }
    usedIds.add(id)

    const catalogPrinting = entry.printingId
      ? catalogDb.getPrinting(game, entry.printingId)
      : undefined
    const setCode = entry.setCode ?? catalogPrinting?.setCode
    const collectorNumber = entry.collectorNumber ?? catalogPrinting?.collectorNumber
    const imageUrl = catalogPrinting?.imageUrl
    const smallImageUrl = catalogPrinting?.smallImageUrl

    items.push({
      id,
      name: entry.name,
      quantity,
      ...(entry.cardId ? { cardId: entry.cardId } : {}),
      ...(entry.printingId ? { printingId: entry.printingId } : {}),
      ...(setCode ? { setCode } : {}),
      ...(collectorNumber ? { collectorNumber } : {}),
      ...(entry.condition ? { condition: entry.condition } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      ...(smallImageUrl ? { smallImageUrl } : {}),
    })
  }
  return items
}

export function matchPullListScan(
  items: readonly PullListItem[],
  scan: { name: string; cardId?: string; printingId?: string },
): PullListScanMatch {
  const pick = (predicate: (item: PullListItem) => boolean): PullListScanMatch | undefined => {
    const matching = items.filter(predicate)
    if (matching.length === 0) return undefined
    const unpulled = matching.find((item) => item.pulled < item.quantity)
    return unpulled ? { kind: "match", item: unpulled } : { kind: "already", item: matching[0] }
  }

  if (scan.printingId) {
    const byPrinting = pick((item) => item.printingId === scan.printingId)
    if (byPrinting) return byPrinting
  }
  if (scan.cardId) {
    const byCardId = pick((item) => item.cardId === scan.cardId)
    if (byCardId) return byCardId
  }
  const key = matchKey(scan.name)
  if (key) {
    const byName = pick((item) => matchKey(item.name) === key)
    if (byName) return byName
  }
  return { kind: "notFound" }
}

export function resolvePullListCollectionInputs(
  game: string,
  items: readonly PullListItem[],
): AddCollectionCardInput[] {
  const active = items.filter((item) => item.pulled > 0)
  if (active.length === 0) return []
  const capabilities = systemCommerceCapabilities(game)
  const resolved = resolveCardPrintings(
    game,
    active.map((item) => ({
      name: item.name,
      cardId: item.cardId,
      printingId: item.printingId,
    })),
    { match: "keepStated" },
  )

  return active.map((item, index) => {
    const match = resolved[index]
    const printing = match.printing
    const condition = validCondition(item.condition)
    return {
      game,
      cardId: printing?.cardId ?? item.cardId ?? `name:${match.nameKey}`,
      printingId: printing?.printingId ?? match.statedId ?? `name:${match.nameKey}`,
      name: printing?.name ?? item.name,
      setCode: printing?.setCode ?? item.setCode ?? "",
      collectorNumber: printing?.collectorNumber ?? item.collectorNumber ?? "",
      finish: preferredFinish(printing, capabilities),
      ...(condition ? { condition } : {}),
      quantity: item.pulled,
      imageUrl: printing?.imageUrl ?? item.imageUrl,
      smallImageUrl: printing?.smallImageUrl ?? item.smallImageUrl,
    }
  })
}

export function markMatchingToBuyDone(game: string, items: readonly PullListItem[]): void {
  if (!isCollectionGame(game) || items.length === 0) return
  const openEntries = listToBuy(game).filter((entry) => !entry.done)
  if (openEntries.length === 0) return

  const matchedEntryIds = new Set<string>()
  for (const item of items) {
    if (item.pulled <= 0) continue
    const itemNameKey = matchKey(item.name)
    for (const entry of openEntries) {
      if (matchedEntryIds.has(entry.id)) continue
      const matches =
        entry.id === item.id ||
        (Boolean(item.printingId) && entry.printingId === item.printingId) ||
        (Boolean(item.cardId) && entry.cardId === item.cardId) ||
        (Boolean(itemNameKey) && matchKey(entry.name) === itemNameKey)
      if (matches) matchedEntryIds.add(entry.id)
    }
  }
  for (const entryId of matchedEntryIds) setToBuyDone(game, entryId, true)
}

export async function sharePullListLink(
  title: string,
  token: string,
): Promise<"shared" | "copied"> {
  const config = readPublicCloudConfig()
  const url = config.configured ? shareUrl(config.value.inviteOrigin, token) : undefined
  if (!url) throw new Error(translate("decks:pullList.shareFailed"))
  // why: browsers without a share sheet (desktop Firefox) reject Share.share, so the link is copied instead.
  if (Platform.OS === "web" && typeof navigator.share !== "function") {
    await Clipboard.setStringAsync(url)
    return "copied"
  }
  await Share.share({
    message: translate("decks:pullList.shareMessage", { title, url }),
  }).catch((cause: unknown) => {
    // why: closing the browser's share sheet rejects with AbortError, which is not a failure.
    if (!(cause instanceof Error && cause.name === "AbortError")) throw cause
  })
  return "shared"
}
