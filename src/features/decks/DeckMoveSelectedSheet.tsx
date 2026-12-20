import { useMemo, useState } from "react"

import { Button } from "@/components/Button"
import { DeckActionsSheet, type DeckAction } from "@/components/DeckActionsSheet"
import { DialogCard } from "@/components/DialogCard"
import { Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import {
  deckPlace,
  listBinders,
  listCollectionEntries,
  useCollectionRevision,
} from "@/features/collection/collectionStore"
import { planDeckPlaceMoves } from "@/features/collection/deckOwnership"
import { formatName } from "@/features/game/playSystems"
import { translate } from "@/i18n/translate"

import type { DeckCard } from "./deckCards"
import { validMoveSections } from "./deckMultiSelect"

export type MoveTargetDeck = {
  id: string
  kind: "local" | "synced"
  deckKey: string
  name: string
  format: string
  blocked?: string
}

export function hasMoveSelectedTargets({
  game,
  format,
  deckKey,
  selectedCards,
  targetDecks,
  canEditCards,
  canOpenCollection,
  hasDeckPlaceCopies,
}: {
  game: string
  format: string
  deckKey?: string
  selectedCards: readonly DeckCard[]
  targetDecks: readonly MoveTargetDeck[]
  canEditCards: boolean
  canOpenCollection: boolean
  hasDeckPlaceCopies?: boolean
}): boolean {
  if (!canEditCards || selectedCards.length === 0) return false
  if (validMoveSections(game, format, selectedCards).length > 0) return true
  if (targetDecks.length > 0) return true
  if (!canOpenCollection) return false
  if (hasDeckPlaceCopies !== undefined) return hasDeckPlaceCopies
  if (deckKey && deckPlace(deckKey)) {
    return planDeckPlaceMoves(game, deckKey, selectedCards).totalCopies > 0
  }
  return false
}

export function DeckMoveSelectedSheet({
  visible,
  game,
  format,
  deckKey,
  selectedCards,
  targetDecks,
  canEditCards,
  canOpenCollection,
  externalMoveBlocked,
  onMoveToSection,
  onMoveToDeck,
  onMoveToPlace,
  onNewPlace,
  onClose,
  onDismissed,
}: {
  visible: boolean
  game: string
  format: string
  deckKey?: string
  selectedCards: readonly DeckCard[]
  targetDecks: readonly MoveTargetDeck[]
  canEditCards: boolean
  canOpenCollection: boolean
  externalMoveBlocked?: string
  onMoveToSection: (section: string, label: string) => void
  onMoveToDeck: (target: MoveTargetDeck) => void
  onMoveToPlace: (binderId: string | undefined, label: string) => void
  onNewPlace: () => void
  onClose: () => void
  onDismissed?: () => void
}) {
  const revision = useCollectionRevision(visible && canOpenCollection)

  const actions = useMemo<DeckAction[]>(() => {
    void revision
    if (!visible || !canEditCards || selectedCards.length === 0) return []
    const list: DeckAction[] = []

    const sectionTitle = translate("decks:multiSelect.moveInDeck")
    for (const section of validMoveSections(game, format, selectedCards)) {
      list.push({
        id: `section-${section.id}`,
        section: sectionTitle,
        label: section.label,
        onPress: () => {
          onClose()
          onMoveToSection(section.id, section.label)
        },
      })
    }

    if (targetDecks.length > 0) {
      const deckTitle = translate("decks:multiSelect.moveAnotherDeck")
      for (const target of targetDecks) {
        list.push({
          id: `deck-${target.kind}-${target.id}`,
          section: deckTitle,
          label: target.name,
          detail: formatName(game, target.format),
          blocked: externalMoveBlocked ?? target.blocked,
          onPress: () => {
            onClose()
            onMoveToDeck(target)
          },
        })
      }
    }

    const built = canOpenCollection && deckKey ? Boolean(deckPlace(deckKey)) : false
    const placePlan =
      built && deckKey ? planDeckPlaceMoves(game, deckKey, selectedCards) : undefined
    if (built && placePlan && placePlan.totalCopies > 0) {
      const placeTitle = translate("decks:multiSelect.moveOtherPlaces")
      const counts = new Map<string | undefined, number>()
      for (const entry of listCollectionEntries({ game })) {
        counts.set(entry.binderId, (counts.get(entry.binderId) ?? 0) + entry.quantity)
      }
      const unsortedLabel = translate("decks:collection.unsorted")
      list.push({
        id: "place-unsorted",
        section: placeTitle,
        label: unsortedLabel,
        detail: translate("decks:cardCount", { count: counts.get(undefined) ?? 0 }),
        blocked: externalMoveBlocked,
        onPress: () => {
          onClose()
          onMoveToPlace(undefined, unsortedLabel)
        },
      })
      const binders = listBinders("binder")
        .filter((binder) => !binder.game || binder.game === game)
        .sort((a, b) => a.createdAt - b.createdAt)
      for (const binder of binders) {
        list.push({
          id: `place-${binder.id}`,
          section: placeTitle,
          label: binder.name,
          detail: translate("decks:cardCount", { count: counts.get(binder.id) ?? 0 }),
          blocked: externalMoveBlocked,
          onPress: () => {
            onClose()
            onMoveToPlace(binder.id, binder.name)
          },
        })
      }
      list.push({
        id: "place-new",
        section: placeTitle,
        label: translate("decks:collection.addPlace"),
        blocked: externalMoveBlocked,
        onPress: onNewPlace,
      })
    }

    return list
  }, [
    revision,
    visible,
    canEditCards,
    selectedCards,
    game,
    format,
    targetDecks,
    canOpenCollection,
    externalMoveBlocked,
    deckKey,
    onClose,
    onMoveToSection,
    onMoveToDeck,
    onMoveToPlace,
    onNewPlace,
  ])

  return (
    <DeckActionsSheet
      testID="deck-move-selected-sheet"
      visible={visible}
      actions={actions}
      onClose={onClose}
      onDismissed={onDismissed}
    />
  )
}

export function NewPlaceDialog({
  visible,
  onSubmitName,
  onClose,
}: {
  visible: boolean
  onSubmitName: (name: string) => void
  onClose: () => void
}) {
  const [name, setName] = useState("")
  if (!visible && name !== "") setName("")

  return (
    <DialogCard
      visible={visible}
      dialogTestID="deck-new-place-dialog"
      onClose={onClose}
      backdropAccessibilityLabel={translate("common:close")}
    >
      <Text preset="subheading" tx="decks:collection.newPlace" />
      <TextField
        testID="place-name-input"
        value={name}
        onChangeText={setName}
        placeholderTx="decks:collection.placeNamePlaceholder"
      />
      <Button
        testID="place-name-submit"
        preset="primary"
        tx="decks:collection.createBinder"
        disabled={!name.trim()}
        onPress={() => {
          const trimmed = name.trim()
          if (!trimmed) return
          setName("")
          onClose()
          onSubmitName(trimmed)
        }}
      />
    </DialogCard>
  )
}
