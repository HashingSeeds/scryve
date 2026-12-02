import { useEffect, useMemo, useSyncExternalStore } from "react"
import { useConvex } from "convex/react"

import type { FocusedCardDetails } from "@/components/CardFocusDialog"
import { LocalGameRepository } from "@/features/game/localPersistence"

import { readCardDetail, saveCardDetails } from "./cardDetailsCache"
import { commanderShortName } from "./commanderName"
import { isBackground } from "./commanderSelection"
import { cardDetailsKey, cardSection, type DeckCard } from "./deckCards"
import { useSeatDeckCards, type SeatDeck } from "./useSeatDeckCards"
import { api } from "../../../convex/_generated/api"

export type SeatCommander = { name?: string; power?: number }

export function printedPower(power: string | undefined): number | undefined {
  const value = Number(power)
  return Number.isInteger(value) && value > 0 ? value : undefined
}

/** why: a Background is a commander that never attacks, so a Choose-a-Background deck has one attacker. */
export function seatCommanders(
  cards: readonly DeckCard[],
  detailsFor: (card: DeckCard) => FocusedCardDetails | undefined,
): (SeatCommander & { card: DeckCard })[] {
  const commanders = cards.filter((card) => cardSection(card) === "commander")
  if (commanders.length > 2) return []
  return commanders
    .filter((card) => !isBackground(detailsFor(card)))
    .map((card) => ({
      card,
      name: commanderShortName(card.name),
      power: printedPower(detailsFor(card)?.power),
    }))
}

const readDetail = (card: DeckCard) => readCardDetail(cardDetailsKey(card, "mtg"))
const refreshedThisSession = new Set<string>()
// why: every seat reading a deck rereads when one of them refreshes a card, so the board, its table and the seat sheet agree, even one that mounts mid-refresh.
let refreshes = 0
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
const refreshCount = () => refreshes

/** why: a game is often played offline, so the commanders read from the device's deck and card caches, and an online read refreshes a card so a printed power stored after the cache was filled still arrives. */
export function useSeatCommanders(deck: SeatDeck | undefined): SeatCommander[] {
  const convex = useConvex()
  const cards = useSeatDeckCards(deck)
  const refreshed = useSyncExternalStore(subscribe, refreshCount)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- why: a refresh changes the cache readDetail reads.
  const cached = useMemo(() => seatCommanders(cards, readDetail), [cards, refreshed])
  const unpowered = cached
    .flatMap(({ card, power }) => (power === undefined && card.scryfallId ? [card.scryfallId] : []))
    .join(" ")

  useEffect(() => {
    if (!convex) return
    for (const scryfallId of unpowered.split(" ")) {
      if (!scryfallId || refreshedThisSession.has(scryfallId)) continue
      refreshedThisSession.add(scryfallId)
      convex
        .action(api.cards.byId, {
          scryfallId,
          deviceId: new LocalGameRepository().getDeviceId(),
        })
        .then((reference) => {
          saveCardDetails({ [scryfallId]: { ...readCardDetail(scryfallId), ...reference } })
          refreshes += 1
          for (const listener of listeners) listener()
        })
        .catch(() => refreshedThisSession.delete(scryfallId))
    }
  }, [convex, unpowered])

  return useMemo(() => cached.map(({ name, power }) => ({ name, power })), [cached])
}
