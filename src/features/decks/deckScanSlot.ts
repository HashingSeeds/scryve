import { normalizePrintingName } from "@/features/collection/cardPricing"

import { cardSection, printingKey, type DeckCard } from "./deckCards"

export function matchesScan(
  card: Pick<DeckCard, "name" | "cardId">,
  name: string,
  cardId?: string,
) {
  return cardId && card.cardId
    ? card.cardId.toLowerCase() === cardId.toLowerCase()
    : normalizePrintingName(card.name) === normalizePrintingName(name)
}

export type DeckScanSlot =
  | { kind: "slot"; section: string; nth: number; of: number }
  | {
      kind: "extra"
      section: string | undefined
      replaced?: { name: string; section: string }
    }

/** why: open slots are derived, not stored, so a copy moved out of the deck reopens its slot with no bookkeeping. */
export function deckScanSlot({
  cards,
  sections,
  name,
  cardId,
  inPlace,
  extra,
}: {
  cards: readonly DeckCard[]
  sections: readonly string[]
  name: string
  cardId?: string
  inPlace: number
  extra: string | undefined
}): DeckScanSlot {
  let before = inPlace
  for (const section of sections) {
    const of = cards
      .filter((card) => cardSection(card) === section && matchesScan(card, name, cardId))
      .reduce((total, card) => total + card.quantity, 0)
    if (before < of) return { kind: "slot", section, nth: before + 1, of }
    before -= of
  }
  return { kind: "extra", section: extra }
}

export type DeckReplaceCandidate<Card extends DeckCard = DeckCard> = {
  id: string
  card: Card
  section: string
  needed: number
  owned: number
  missing: number
}

export function deckReplaceCandidates<Card extends DeckCard>({
  cards,
  sections,
  placeEntries,
  scannedName,
  scannedCardId,
  lockedSection,
  useCardId = false,
  reservedEntries,
}: {
  cards: readonly Card[]
  sections: readonly string[]
  placeEntries: readonly Pick<DeckCard, "name" | "cardId" | "quantity">[]
  scannedName: string
  scannedCardId?: string
  lockedSection?: string
  useCardId?: boolean
  reservedEntries?: Iterable<DeckCard>
}): DeckReplaceCandidate<Card>[] {
  const reservedCounts = new Map<string, number>()
  if (reservedEntries) {
    for (const entry of reservedEntries) {
      const key = printingKey(entry)
      reservedCounts.set(key, (reservedCounts.get(key) ?? 0) + 1)
    }
  }
  const byCardId = new Map<string, number>()
  const byName = new Map<string, number>()
  for (const entry of placeEntries) {
    if (entry.quantity <= 0) continue
    const nameKey = normalizePrintingName(entry.name)
    byName.set(nameKey, (byName.get(nameKey) ?? 0) + entry.quantity)
    if (useCardId && entry.cardId) {
      const idKey = entry.cardId.toLowerCase()
      byCardId.set(idKey, (byCardId.get(idKey) ?? 0) + entry.quantity)
    }
  }

  const sectionOrder = new Map(sections.map((id, index) => [id, index]))
  const ordered = cards
    .filter((card) => card.quantity > 0)
    .map((card, index) => {
      const section = cardSection(card)
      return {
        card,
        section,
        idRank: useCardId ? (card.cardId ? 0 : 1) : 0,
        sectionRank: sectionOrder.get(section) ?? sections.length,
        index,
      }
    })
    .sort((a, b) => a.idRank - b.idRank || a.sectionRank - b.sectionRank || a.index - b.index)

  const candidates: DeckReplaceCandidate<Card>[] = []
  for (const { card, section } of ordered) {
    const nameKey = normalizePrintingName(card.name)
    let covered: number
    if (useCardId && card.cardId) {
      const idKey = card.cardId.toLowerCase()
      const available = byCardId.get(idKey) ?? 0
      covered = Math.min(card.quantity, available)
      byCardId.set(idKey, available - covered)
      const nameAvailable = byName.get(nameKey) ?? 0
      byName.set(nameKey, Math.max(0, nameAvailable - covered))
    } else {
      const available = byName.get(nameKey) ?? 0
      covered = Math.min(card.quantity, available)
      byName.set(nameKey, available - covered)
    }

    const id = printingKey(card)
    if (lockedSection && section === lockedSection) continue
    if (matchesScan(card, scannedName, useCardId ? scannedCardId : undefined)) continue
    if (card.quantity <= (reservedCounts.get(id) ?? 0)) continue

    candidates.push({
      id,
      card,
      section,
      needed: card.quantity,
      owned: covered,
      missing: card.quantity - covered,
    })
  }

  const missingTier = (candidate: DeckReplaceCandidate<Card>) =>
    candidate.owned === 0 ? 0 : candidate.missing > 0 ? 1 : 2

  candidates.sort(
    (a, b) =>
      missingTier(a) - missingTier(b) ||
      (sectionOrder.get(a.section) ?? sections.length) -
        (sectionOrder.get(b.section) ?? sections.length) ||
      a.card.name.localeCompare(b.card.name),
  )

  return candidates
}

export type DeckListMutator<Entry extends DeckCard> = {
  add: (entry: Entry) => string | undefined
  remove?: (entry: Entry) => void
  replace?: (previous: Entry, next: Entry) => string | undefined
}

export type DeckScanEntry<Card, Entry extends DeckCard> = {
  copyId: string
  slot: DeckScanSlot
  card: Card
  entry?: Entry
  replaced?: Entry
}

function swapDeckEntries<Entry extends DeckCard>(
  mutator: DeckListMutator<Entry>,
  previous: Entry,
  next: Entry,
): string | undefined {
  if (mutator.replace) return mutator.replace(previous, next)
  const error = mutator.add(next)
  if (error) return error
  mutator.remove?.(previous)
  return undefined
}

export function replaceExtraDeckScan<Card, Entry extends DeckCard>({
  scan,
  targetCard,
  entryForSection,
  mutator,
}: {
  scan: DeckScanEntry<Card, Entry>
  targetCard: Entry
  entryForSection: (card: Card, section: string) => Entry
  mutator: DeckListMutator<Entry>
}): { scan: DeckScanEntry<Card, Entry>; slot: DeckScanSlot } | { error: string } | undefined {
  if (scan.slot.kind !== "extra" || targetCard.quantity <= 0 || !mutator.remove) return undefined
  const targetSection = cardSection(targetCard)
  const targetSnapshot: Entry = { ...targetCard, quantity: 1 }
  const nextEntry = entryForSection(scan.card, targetSection)
  const { entry: prevEntry, replaced: prevReplaced } = scan
  const sameEntry = Boolean(prevEntry && printingKey(prevEntry) === printingKey(nextEntry))

  if (sameEntry) {
    if (prevReplaced) {
      const error = swapDeckEntries(mutator, targetSnapshot, prevReplaced)
      if (error) return { error }
    } else {
      mutator.remove(targetSnapshot)
    }
  } else {
    const error = swapDeckEntries(mutator, targetSnapshot, nextEntry)
    if (error) return { error }
    if (prevReplaced) {
      const restoreError = prevEntry
        ? swapDeckEntries(mutator, prevEntry, prevReplaced)
        : mutator.add(prevReplaced)
      if (restoreError) {
        swapDeckEntries(mutator, nextEntry, targetSnapshot)
        return { error: restoreError }
      }
    } else if (prevEntry) {
      mutator.remove(prevEntry)
    }
  }

  const finalEntry = sameEntry && prevEntry ? prevEntry : nextEntry
  const slot: DeckScanSlot = {
    kind: "extra",
    section: cardSection(finalEntry),
    replaced: { name: targetCard.name, section: targetSection },
  }
  return { slot, scan: { ...scan, slot, entry: finalEntry, replaced: targetSnapshot } }
}

export function moveExtraDeckScan<Card, Entry extends DeckCard>({
  scan,
  nextSection,
  entryForSection,
  mutator,
}: {
  scan: DeckScanEntry<Card, Entry>
  nextSection: string | undefined
  entryForSection: (card: Card, section: string) => Entry
  mutator: DeckListMutator<Entry>
}): { scan: DeckScanEntry<Card, Entry>; slot: DeckScanSlot } | { error: string } | undefined {
  if (scan.slot.kind !== "extra") return undefined
  if (scan.slot.section === nextSection && !scan.replaced && !scan.slot.replaced) {
    return { scan, slot: scan.slot }
  }

  const { entry: prevEntry, replaced: prevReplaced } = scan
  const nextEntry = nextSection === undefined ? undefined : entryForSection(scan.card, nextSection)
  const sameEntry = Boolean(
    prevEntry && nextEntry && printingKey(prevEntry) === printingKey(nextEntry),
  )

  if (nextEntry === undefined) {
    if (prevReplaced) {
      const error = prevEntry
        ? swapDeckEntries(mutator, prevEntry, prevReplaced)
        : mutator.add(prevReplaced)
      if (error) return { error }
    } else if (prevEntry) {
      mutator.remove?.(prevEntry)
    }
  } else if (sameEntry) {
    if (prevReplaced) {
      const error = mutator.add(prevReplaced)
      if (error) return { error }
    }
  } else if (prevReplaced) {
    const error = mutator.add(nextEntry)
    if (error) return { error }
    const restoreError = prevEntry
      ? swapDeckEntries(mutator, prevEntry, prevReplaced)
      : mutator.add(prevReplaced)
    if (restoreError) {
      mutator.remove?.(nextEntry)
      return { error: restoreError }
    }
  } else {
    const error = prevEntry
      ? swapDeckEntries(mutator, prevEntry, nextEntry)
      : mutator.add(nextEntry)
    if (error) return { error }
  }

  const finalEntry =
    nextEntry === undefined ? undefined : sameEntry && prevEntry ? prevEntry : nextEntry
  const slot: DeckScanSlot = {
    kind: "extra",
    section: finalEntry ? cardSection(finalEntry) : nextSection,
  }
  return { slot, scan: { ...scan, slot, entry: finalEntry, replaced: undefined } }
}

export function revertDeckScanListEffect<Entry extends DeckCard>({
  entry,
  replaced,
  mutator,
}: {
  entry?: Entry
  replaced?: Entry
  mutator: DeckListMutator<Entry>
}): { restoredReplaced: boolean } {
  if (replaced) {
    if (entry) {
      const error = swapDeckEntries(mutator, entry, replaced)
      if (!error) return { restoredReplaced: true }
      mutator.remove?.(entry)
      return { restoredReplaced: false }
    }
    const error = mutator.add(replaced)
    return { restoredReplaced: !error }
  }
  if (entry) mutator.remove?.(entry)
  return { restoredReplaced: false }
}

export function reapplyDeckScanListEffect<Entry extends DeckCard>({
  entry,
  replaced,
  currentCards,
  reservedEntries,
  mutator,
}: {
  entry?: Entry
  replaced?: Entry
  currentCards?: readonly DeckCard[]
  reservedEntries?: Iterable<DeckCard>
  mutator: DeckListMutator<Entry>
}): boolean {
  if (replaced) {
    const replacedKey = printingKey(replaced)
    let reserved = 0
    if (reservedEntries) {
      for (const item of reservedEntries) {
        if (printingKey(item) === replacedKey) reserved += 1
      }
    }
    const stillPresent =
      !currentCards ||
      currentCards.some((card) => printingKey(card) === replacedKey && card.quantity > reserved)
    if (!stillPresent) return false
    if (entry) {
      return !swapDeckEntries(mutator, replaced, entry)
    }
    mutator.remove?.(replaced)
    return true
  }
  if (entry) {
    return !mutator.add(entry)
  }
  return true
}
