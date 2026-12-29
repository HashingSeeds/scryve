import { useRef, useState } from "react"

import type { CardFocusDialogProps } from "@/components/CardFocusDialog"
import { useSheetPresence } from "@/components/useSheetPresence"
import { PrintingPickerSheet } from "@/features/collection/PrintingPickerSheet"
import { supportsCardPricing } from "@/features/collection/systemCapabilities"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import { readCardDetail, saveCardDetails } from "./cardDetailsCache"
import { systemDefinition } from "../../../convex/lib/systems"

type PrintedCard = {
  name: string
  oracleId?: string
  scryfallId?: string
  printingId?: string
  cardId?: string
  providerCardId?: string
  imageUrl?: string
  smallImageUrl?: string
}

type Replace<Card> = (previous: Card, next: Card) => string | undefined

export function withPrinting<Card extends PrintedCard>(
  card: Card,
  printing: CatalogPrinting,
): Card {
  const { printingId, cardId } = printing
  const usesScryfall =
    systemDefinition(printing.game)?.integration.capabilities.cardCatalog.provider === "scryfall"
  return {
    ...card,
    ...(usesScryfall
      ? {
          scryfallId: printingId,
          ...(card.printingId ? { printingId } : {}),
          ...(card.providerCardId ? { providerCardId: printingId } : {}),
        }
      : { scryfallId: undefined, printingId, cardId, providerCardId: cardId }),
    imageUrl: printing.imageUrl ?? card.imageUrl,
    smallImageUrl: printing.smallImageUrl ?? printing.imageUrl ?? card.smallImageUrl,
  }
}

/** why: the server only answers for printings it has seen, and a card with no type falls to the deck's Other section. */
function carryDetails(card: PrintedCard, next: PrintedCard, printing: CatalogPrinting) {
  const known = card.scryfallId ? readCardDetail(card.scryfallId) : undefined
  if (!known || !next.scryfallId || readCardDetail(next.scryfallId)) return
  saveCardDetails({
    [next.scryfallId]: {
      ...known,
      faceDetails: undefined,
      imageUrl: printing.imageUrl,
      smallImageUrl: printing.smallImageUrl,
      setName: printing.setName,
      collectorNumber: printing.collectorNumber,
      rarity: printing.rarity,
    },
  })
}

/**
 * why: a deck card's sheet leads to its printings. iOS can't present the printing list while the
 * card's sheet is still leaving, so the list opens from that sheet's onDismissed. A printing used
 * from the card's sheet waits for the same moment, because replacing the card unmounts its sheet.
 */
export function useChangePrinting<Card extends PrintedCard>(game: string) {
  const afterFocus = useRef<{ card: Card; printing?: CatalogPrinting }>(undefined)
  const [card, setCard] = useState<Card>()
  const [error, setError] = useState<string>()
  const presence = useSheetPresence(card)
  const shown = presence.shown
  const reprint = (previous: Card, printing: CatalogPrinting, replace: Replace<Card>) => {
    const next = withPrinting(previous, printing)
    carryDetails(previous, next, printing)
    return replace(previous, next)
  }

  return {
    focusProps(
      focused: Card,
      closeFocus: () => void,
    ): Pick<CardFocusDialogProps, "onChangePrinting" | "onUsePrinting"> {
      if (!supportsCardPricing(game)) return {}
      return {
        onChangePrinting: () => {
          afterFocus.current = { card: focused }
          closeFocus()
        },
        onUsePrinting: (printing) => {
          afterFocus.current = { card: focused, printing }
          closeFocus()
        },
      }
    },
    focusDismissed(replace: Replace<Card>) {
      const next = afterFocus.current
      afterFocus.current = undefined
      if (!next) return
      const error = next.printing && reprint(next.card, next.printing, replace)
      setError(error)
      if (!next.printing || error) setCard(next.card)
    },
    sheet: (replace: Replace<Card>) =>
      shown ? (
        <PrintingPickerSheet
          visible={presence.visible}
          game={game}
          cardName={shown.name}
          cardId={shown.oracleId}
          selectedPrintingId={shown.scryfallId ?? shown.printingId}
          choosesCopy={false}
          error={error}
          onPick={({ printing }) => {
            const error = reprint(shown, printing, replace)
            setError(error)
            if (!error) setCard(undefined)
          }}
          onClose={() => setCard(undefined)}
          onDismissed={presence.onDismissed}
        />
      ) : null,
  }
}
