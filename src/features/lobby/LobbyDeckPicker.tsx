import { Modal } from "react-native"

import type { SeatDeckPick } from "@/features/connected/LobbySeatList"
import { DeckLibrary } from "@/features/decks/DeckLibrary"
import { translate } from "@/i18n/translate"

export function LobbyDeckPicker({
  request,
  backLabel = translate("common:appNavigation.lobby"),
  onClose,
  onAddDeck,
}: {
  request: SeatDeckPick
  backLabel?: string
  onClose: () => void
  onAddDeck?: () => void
}) {
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <DeckLibrary
        back={{ label: backLabel, onPress: onClose }}
        initialSystem={request.system}
        pickableIds={request.deckIds}
        onSelect={(deck) => {
          onClose()
          request.pick(deck.deckId)
        }}
        onAddDeck={() => {
          onClose()
          onAddDeck?.()
        }}
      />
    </Modal>
  )
}
