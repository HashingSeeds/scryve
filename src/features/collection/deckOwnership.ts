import type { DeckCard } from "@/features/decks/deckCards"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import { normalizePrintingName } from "./catalogSync"
import {
  listBinders,
  listCollectionEntries,
  ownedQuantitiesByCardId,
  type AddCollectionCardInput,
  type CopyMove,
  type StoredBinder,
  type StoredCollectionEntry,
} from "./collectionStore"

export interface DeckOwnershipItem {
  name: string
  cardId: string
  printingId?: string
  card: DeckCard
  needed: number
  owned: number
  missing: number
}

export interface DeckOwnershipSummary {
  totalCards: number
  ownedCards: number
  missingCards: number
  items: DeckOwnershipItem[]
  byCard: ReadonlyMap<DeckCard, DeckOwnershipItem>
}

interface DeckNeed {
  name: string
  nameKey: string
  needed: number
  printingId?: string
  card: DeckCard
  cards: DeckCard[]
}

interface ResolvedDeckCard {
  cardId: string
  nameKey: string
  printingId?: string
}

function resolveDeckCardIdentities(
  game: string,
  cards: readonly DeckCard[],
): Map<DeckCard, ResolvedDeckCard> {
  const result = new Map<DeckCard, ResolvedDeckCard>()
  const active = cards.filter((card) => card.quantity > 0)
  if (active.length === 0) return result

  const normalizedNames = active.map((card) => normalizePrintingName(card.name))
  const needsPrintingIds: string[] = []
  for (const card of active) {
    const printingId = card.scryfallId ?? card.printingId
    if (!card.oracleId && !card.cardId && printingId) needsPrintingIds.push(printingId)
  }

  const hasPrintings =
    (needsPrintingIds.length > 0 || active.some((card) => !card.oracleId && !card.cardId)) &&
    catalogDb.hasPrintings(game)

  const printingsById =
    hasPrintings && needsPrintingIds.length > 0
      ? catalogDb.getPrintingsBatch(game, needsPrintingIds)
      : new Map<string, CatalogPrinting>()

  const needsNames: string[] = []
  for (let i = 0; i < active.length; i += 1) {
    const card = active[i]
    const printingId = card.scryfallId ?? card.printingId
    const cardId =
      card.oracleId ??
      card.cardId ??
      (printingId ? printingsById.get(printingId)?.cardId : undefined)
    if (!cardId && hasPrintings) needsNames.push(normalizedNames[i])
  }

  const printingsByName =
    hasPrintings && needsNames.length > 0
      ? catalogDb.findPrintingsByNamesBatch(game, needsNames)
      : new Map<string, CatalogPrinting[]>()

  for (let i = 0; i < active.length; i += 1) {
    const card = active[i]
    const printingId = card.scryfallId ?? card.printingId
    const normalized = normalizedNames[i]
    const nameKey = `name:${normalized}`
    // why: collection entries take the catalog's card ID, falling back to the name key, so a deck card without one resolves the same way.
    const cardId =
      card.oracleId ??
      card.cardId ??
      (printingId ? printingsById.get(printingId)?.cardId : undefined) ??
      printingsByName.get(normalized)?.[0]?.cardId ??
      nameKey
    result.set(card, { cardId, nameKey, printingId })
  }
  return result
}

function groupDeckNeeds(
  cards: readonly DeckCard[],
  identities: ReadonlyMap<DeckCard, ResolvedDeckCard>,
) {
  const byCardId = new Map<string, DeckNeed>()
  for (const card of cards) {
    if (card.quantity <= 0) continue
    const resolved = identities.get(card)
    if (!resolved) continue
    const existing = byCardId.get(resolved.cardId)
    if (existing) {
      existing.needed += card.quantity
      existing.cards.push(card)
    } else {
      byCardId.set(resolved.cardId, {
        name: card.name,
        nameKey: resolved.nameKey,
        needed: card.quantity,
        printingId: resolved.printingId,
        card,
        cards: [card],
      })
    }
  }
  return byCardId
}

function deckNeeds(game: string, cards: readonly DeckCard[]) {
  return groupDeckNeeds(cards, resolveDeckCardIdentities(game, cards))
}

function summarizeOwnership(
  byCardId: ReadonlyMap<string, DeckNeed>,
  ownedMap: ReadonlyMap<string, number>,
): DeckOwnershipSummary {
  let totalCards = 0
  let ownedCards = 0
  let missingCards = 0
  const items: DeckOwnershipItem[] = []
  const byCard = new Map<DeckCard, DeckOwnershipItem>()

  for (const [cardId, info] of byCardId) {
    const owned =
      (ownedMap.get(cardId) ?? 0) +
      (byCardId.has(info.nameKey) ? 0 : (ownedMap.get(info.nameKey) ?? 0))
    const covered = Math.min(info.needed, owned)
    const missing = Math.max(0, info.needed - owned)

    totalCards += info.needed
    ownedCards += covered
    missingCards += missing
    const item: DeckOwnershipItem = {
      name: info.name,
      cardId,
      printingId: info.printingId,
      card: info.card,
      needed: info.needed,
      owned,
      missing,
    }
    items.push(item)
    for (const deckCard of info.cards) byCard.set(deckCard, item)
  }

  return { totalCards, ownedCards, missingCards, items, byCard }
}

export function computeDeckOwnershipViews(
  game: string,
  allCards: readonly DeckCard[],
  selectedCards?: readonly DeckCard[],
): { full: DeckOwnershipSummary; selected: DeckOwnershipSummary } {
  const identities = resolveDeckCardIdentities(game, allCards)
  const fullNeeds = groupDeckNeeds(allCards, identities)
  const hasDistinctSelection =
    selectedCards !== undefined &&
    selectedCards !== allCards &&
    selectedCards.length > 0 &&
    selectedCards.length < allCards.length
  const selectedNeeds = hasDistinctSelection ? groupDeckNeeds(selectedCards, identities) : undefined

  // why: a copy scanned before the catalog knew the card is stored under its name key; a group keyed by that name already counts it.
  const ownedMap = ownedQuantitiesByCardId(game, [
    ...fullNeeds.keys(),
    ...[...fullNeeds.values()].map((info) => info.nameKey),
    ...(selectedNeeds
      ? [...selectedNeeds.keys(), ...[...selectedNeeds.values()].map((info) => info.nameKey)]
      : []),
  ])

  const full = summarizeOwnership(fullNeeds, ownedMap)
  if (!selectedNeeds) return { full, selected: full }
  const selected = summarizeOwnership(selectedNeeds, ownedMap)
  return { full, selected }
}

export function computeDeckOwnership(
  game: string,
  cards: readonly DeckCard[],
): DeckOwnershipSummary {
  return computeDeckOwnershipViews(game, cards).full
}

export interface DeckPullGroup {
  place: StoredBinder | undefined
  cards: number
  copies: DeckPullCopies[]
  moves: CopyMove[]
}

export interface DeckPullCopies {
  name: string
  quantity: number
}

export interface DeckPullList {
  total: number
  groups: DeckPullGroup[]
  missing: DeckPullCopies[]
}

export function planDeckPull(game: string, cards: readonly DeckCard[]): DeckPullList {
  const needs = deckNeeds(game, cards)
  const places = new Map(listBinders().map((binder) => [binder.id, binder]))
  const inUse = (binderId: string | undefined) =>
    binderId !== undefined && places.get(binderId)?.kind === "deck"
  const entriesByCardId = new Map<string, StoredCollectionEntry[]>()
  for (const entry of listCollectionEntries({ game })) {
    const list = entriesByCardId.get(entry.cardId) ?? []
    list.push(entry)
    entriesByCardId.set(entry.cardId, list)
  }

  const groups = new Map<string | undefined, DeckPullGroup>()
  const missing: DeckPullList["missing"] = []
  let total = 0
  for (const [cardId, need] of needs) {
    total += need.needed
    const copies = [
      ...(entriesByCardId.get(cardId) ?? []),
      ...(needs.has(need.nameKey) ? [] : (entriesByCardId.get(need.nameKey) ?? [])),
    ].sort((a, b) => Number(inUse(a.binderId)) - Number(inUse(b.binderId)))
    let left = need.needed
    for (const copy of copies) {
      if (left <= 0) break
      const quantity = Math.min(left, copy.quantity)
      left -= quantity
      const group = groups.get(copy.binderId) ?? {
        place: copy.binderId === undefined ? undefined : places.get(copy.binderId),
        cards: 0,
        copies: [],
        moves: [],
      }
      group.cards += quantity
      const copies = group.copies.find((card) => card.name === need.name)
      if (copies) copies.quantity += quantity
      else group.copies.push({ name: need.name, quantity })
      group.moves.push({ id: copy.id, quantity })
      groups.set(copy.binderId, group)
    }
    if (left > 0) missing.push({ name: need.name, quantity: left })
  }

  return {
    total,
    groups: [...groups.values()].sort(
      (a, b) =>
        Number(a.place?.kind === "deck") - Number(b.place?.kind === "deck") || b.cards - a.cards,
    ),
    missing,
  }
}

export type AddDeckMode = "missing" | "all"

export interface DeckCollectionAddPlan {
  totalCards: number
  ownedCards: number
  missingCards: number
  hasUnresolvedPrinting: boolean
  allInputs: AddCollectionCardInput[]
  missingInputs: AddCollectionCardInput[]
}

function defaultFinish(printing: CatalogPrinting | undefined): string {
  if (!printing || printing.finishes.length === 0) return "nonfoil"
  return printing.finishes.includes("nonfoil") ? "nonfoil" : printing.finishes[0]
}

function resolveDeckCollectionRow(game: string, card: DeckCard) {
  const rawPrintingId = card.scryfallId ?? card.printingId
  const normalized = normalizePrintingName(card.name)
  const nameKey = `name:${normalized}`
  const exactPrinting = rawPrintingId ? catalogDb.getPrinting(game, rawPrintingId) : undefined
  const byName = exactPrinting ? [] : catalogDb.findPrintingsByName(game, normalized)
  const cardId =
    card.oracleId ?? card.cardId ?? exactPrinting?.cardId ?? byName[0]?.cardId ?? nameKey
  const fallbackPrinting =
    exactPrinting ??
    (rawPrintingId
      ? undefined
      : (((card.oracleId ?? card.cardId)
          ? catalogDb.findPrintingsByCardId(game, cardId)[0]
          : undefined) ?? byName[0]))

  const input: AddCollectionCardInput = {
    game,
    cardId,
    printingId: fallbackPrinting?.printingId ?? rawPrintingId ?? `deck:${normalized}`,
    name: fallbackPrinting?.name ?? card.name,
    setCode: fallbackPrinting?.setCode ?? "",
    collectorNumber: fallbackPrinting?.collectorNumber ?? "",
    finish: defaultFinish(fallbackPrinting),
    quantity: card.quantity,
    imageUrl: fallbackPrinting?.imageUrl ?? card.imageUrl,
    smallImageUrl: fallbackPrinting?.smallImageUrl ?? card.smallImageUrl,
  }
  return { cardId, nameKey, input, hasPrinting: Boolean(fallbackPrinting) }
}

export function planDeckCollectionAdd(
  game: string,
  cards: readonly DeckCard[],
): DeckCollectionAddPlan {
  const rows: { cardId: string; nameKey: string; input: AddCollectionCardInput; left: number }[] =
    []
  const groups = new Map<string, { rows: typeof rows; nameKeys: Set<string> }>()
  let hasUnresolvedPrinting = false

  for (const card of cards) {
    if (card.quantity <= 0) continue
    const resolved = resolveDeckCollectionRow(game, card)
    if (!resolved.hasPrinting) hasUnresolvedPrinting = true
    const row = { ...resolved, left: card.quantity }
    rows.push(row)
    const group = groups.get(resolved.cardId)
    if (group) {
      group.rows.push(row)
      group.nameKeys.add(resolved.nameKey)
    } else {
      groups.set(resolved.cardId, { rows: [row], nameKeys: new Set([resolved.nameKey]) })
    }
  }

  const entriesByCardId = new Map<string, StoredCollectionEntry[]>()
  if (groups.size > 0) {
    for (const entry of listCollectionEntries({ game })) {
      const list = entriesByCardId.get(entry.cardId) ?? []
      list.push(entry)
      entriesByCardId.set(entry.cardId, list)
    }
  }

  let totalCards = 0
  let ownedCards = 0
  let missingCards = 0

  for (const [cardId, group] of groups) {
    const matchingEntries: StoredCollectionEntry[] = [...(entriesByCardId.get(cardId) ?? [])]
    for (const nameKey of group.nameKeys) {
      if (!groups.has(nameKey)) matchingEntries.push(...(entriesByCardId.get(nameKey) ?? []))
    }

    let owned = 0
    const byPrinting = new Map<string, number>()
    for (const entry of matchingEntries) {
      owned += entry.quantity
      byPrinting.set(entry.printingId, (byPrinting.get(entry.printingId) ?? 0) + entry.quantity)
    }

    let needed = 0
    let exactUsedTotal = 0
    for (const row of group.rows) {
      needed += row.left
      const available = byPrinting.get(row.input.printingId) ?? 0
      const used = Math.min(row.left, available)
      if (used > 0) {
        byPrinting.set(row.input.printingId, available - used)
        row.left -= used
        exactUsedTotal += used
      }
    }

    let remainingPool = owned - exactUsedTotal
    for (const row of group.rows) {
      if (row.left <= 0 || remainingPool <= 0) continue
      const used = Math.min(row.left, remainingPool)
      row.left -= used
      remainingPool -= used
    }

    totalCards += needed
    ownedCards += Math.min(needed, owned)
    missingCards += Math.max(0, needed - owned)
  }

  return {
    totalCards,
    ownedCards,
    missingCards,
    hasUnresolvedPrinting,
    allInputs: rows.map((row) => row.input),
    missingInputs: rows
      .filter((row) => row.left > 0)
      .map((row) => ({ ...row.input, quantity: row.left })),
  }
}
