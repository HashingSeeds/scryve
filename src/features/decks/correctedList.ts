import type { GuestDeckPayload } from "./guestDeck"

export type ListEntry = GuestDeckPayload["cards"][number]

export function correctedListEntry(input: {
  previous: ListEntry
  update: {
    printingId: string
    setCode: string
    collectorNumber: string
    imageUrl?: string
    smallImageUrl?: string
  }
  game: string
  cardId?: string
  localCategory?: string
  landingSection: (card: { category?: string }, to: string) => string
}): ListEntry {
  const { previous, update, game } = input
  const category =
    !previous.scryfallId && game === "onepiece" && input.cardId
      ? input.localCategory
      : previous.category
  const updated: ListEntry = {
    ...previous,
    ...(previous.scryfallId
      ? { scryfallId: update.printingId }
      : {
          printingId: update.printingId,
          setCode: update.setCode,
          collectorNumber: update.collectorNumber,
          cardId: input.cardId ?? previous.cardId,
          providerCardId: input.cardId ?? previous.providerCardId,
          category,
        }),
    imageUrl: update.imageUrl ?? previous.imageUrl,
    smallImageUrl: update.smallImageUrl ?? update.imageUrl ?? previous.smallImageUrl,
  }
  if (
    !previous.scryfallId &&
    previous.section !== undefined &&
    previous.section === input.landingSection(previous, "main")
  ) {
    updated.section = input.landingSection(updated, "main")
  }
  return updated
}
