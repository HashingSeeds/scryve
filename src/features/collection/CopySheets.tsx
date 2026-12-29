import type { ReactNode } from "react"

import { CardFocusDialog } from "@/components/CardFocusDialog"
import { useSheetPresence } from "@/components/useSheetPresence"
import { cardDetailsKey } from "@/features/decks/deckCards"
import { useCardDetails } from "@/features/decks/useCardDetails"
import { playSystemFormat } from "@/features/game/playSystems"

import { isScryfallSystem, normalizeCardFinish } from "./cardPricing"
import { PrintingPickerSheet, type PrintingPickResult } from "./PrintingPickerSheet"
import type { CardCondition } from "../../../convex/lib/cardPricing"

type Copy = {
  game: string
  name: string
  cardId: string
  printingId: string
  setCode: string
  collectorNumber: string
  finish: string
  condition: string
  language?: string
  printingUnconfirmed?: boolean
  quantity: number
  imageUrl?: string
  smallImageUrl?: string
}

export type OpenCopy<T> = { copy: T; sheet: "card" | "printings" }

export function CopySheets<T extends Copy>({
  open,
  onOpen,
  onSave,
  onDismissed,
  children,
}: {
  open: OpenCopy<T> | undefined
  onOpen: (next: OpenCopy<T> | undefined) => void
  onSave: (copy: T, next: Pick<PrintingPickResult, "printing" | "finish" | "condition">) => void
  onDismissed?: () => void
  children?: (copy: T) => ReactNode
}) {
  const presence = useSheetPresence(open)
  const shown = presence.shown
  const copy = shown?.copy
  const game = copy?.game ?? ""
  const { details, detailsError, detailsRetryAfterMs, retryDetails } = useCardDetails(
    copy && {
      // why: Magic printings share a cardId but not their back art, so a cardId key would show the old printing's back.
      detailKey: cardDetailsKey(
        isScryfallSystem(game) ? { ...copy, scryfallId: copy.printingId } : copy,
        game,
      ),
      name: copy.name,
      game,
      printingId: copy.printingId,
      catalogCardId: copy.cardId,
    },
  )
  if (!shown || !copy) return null
  const finish = normalizeCardFinish(copy.finish)
  const condition = copy.condition as CardCondition
  const close = () => onOpen(undefined)
  const save: typeof onSave = (saved, next) => {
    onSave(saved, next)
    close()
  }
  const dismissed = () => {
    presence.onDismissed()
    onDismissed?.()
  }
  return shown.sheet === "card" ? (
    <CardFocusDialog
      card={{
        game,
        cardId: copy.printingId,
        oracleId: copy.cardId,
        printingId: copy.printingId,
        setCode: copy.setCode,
        collectorNumber: copy.collectorNumber,
        name: copy.name,
        imageUrl: copy.imageUrl,
        smallImageUrl: copy.smallImageUrl,
        quantity: copy.quantity,
        boardLabel: "",
      }}
      copy={{
        finish,
        condition,
        language: copy.language,
        printingUnconfirmed: copy.printingUnconfirmed,
      }}
      details={details}
      detailsError={detailsError}
      detailsRetryAfterMs={detailsRetryAfterMs}
      onRetryDetails={retryDetails}
      visible={presence.visible}
      onClose={close}
      onDismissed={dismissed}
      showQuantity={false}
      format={playSystemFormat(game)}
      pricing="prominent"
      onChangePrinting={() => onOpen({ copy, sheet: "printings" })}
      onUsePrinting={(printing, shownFinish) =>
        save(copy, { printing, finish: shownFinish ?? finish, condition })
      }
    >
      {children?.(copy)}
    </CardFocusDialog>
  ) : (
    <PrintingPickerSheet
      visible={presence.visible}
      game={game}
      cardName={copy.name}
      cardId={copy.cardId}
      selectedPrintingId={copy.printingId}
      initialFinish={finish}
      initialCondition={condition}
      onPick={(next) => save(copy, next)}
      onClose={close}
      onDismissed={dismissed}
    />
  )
}
