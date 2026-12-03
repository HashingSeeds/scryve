import { useEffect, useMemo, useState } from "react"
import { ScrollView, View } from "react-native"
import type { ViewStyle } from "react-native"

import { Button } from "@/components/Button"
import { ChoiceButton } from "@/components/ChoiceButton"
import { SectionHeader } from "@/components/NumberLane"
import { Sheet } from "@/components/Sheet"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import type { DeckCard } from "@/features/decks/deckCards"
import { translate } from "@/i18n/translate"
import { catalogDb } from "@/storage/catalogDb"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { useCatalogSync } from "./catalogSync"
import {
  addCardsToDeck,
  addCollectionCards,
  deckPlace,
  listBinders,
  listCollectionEntries,
  useCollectionRevision,
} from "./collectionStore"
import { planDeckCollectionAdd, type AddDeckMode } from "./deckOwnership"

type PlaceChoice = "deck" | "unsorted" | (string & {})

// why: a stalled printings download must never leave Confirm permanently disabled; after this, Confirm falls back to the card's own metadata.
const PRINTINGS_WAIT_MS = 3_000

export function AddDeckToCollectionSheet({
  visible,
  deck,
  cards,
  onClose,
  onDismissed,
  onAdded,
}: {
  visible: boolean
  deck: { deckKey?: string; name: string; game: string }
  cards: readonly DeckCard[]
  onClose: () => void
  onDismissed?: () => void
  onAdded?: (count: number) => void
}) {
  const { themed } = useAppTheme()
  const revision = useCollectionRevision()
  const catalogSync = useCatalogSync(deck.game, visible)
  const [openedMode, setOpenedMode] = useState<AddDeckMode>()
  const [pickedMode, setPickedMode] = useState<AddDeckMode>()
  const [pickedPlace, setPickedPlace] = useState<PlaceChoice>()
  const [waitExpired, setWaitExpired] = useState(false)

  if (
    !visible &&
    (openedMode !== undefined ||
      pickedMode !== undefined ||
      pickedPlace !== undefined ||
      waitExpired)
  ) {
    setOpenedMode(undefined)
    setPickedMode(undefined)
    setPickedPlace(undefined)
    setWaitExpired(false)
  }

  const state = useMemo(() => {
    void revision
    void catalogSync.version
    if (!visible) return undefined
    const plan = planDeckCollectionAdd(deck.game, cards)
    const hasUnresolvedPrinting = cards.some((card) => {
      if (card.quantity <= 0) return false
      const id = card.scryfallId ?? card.printingId
      return Boolean(id && !catalogDb.getPrinting(deck.game, id))
    })
    const counts = new Map<string | undefined, number>()
    for (const entry of listCollectionEntries({ game: deck.game })) {
      counts.set(entry.binderId, (counts.get(entry.binderId) ?? 0) + entry.quantity)
    }
    const binders = listBinders("binder")
      .filter((binder) => !binder.game || binder.game === deck.game)
      .sort((a, b) => a.createdAt - b.createdAt)
    const built = deck.deckKey ? Boolean(deckPlace(deck.deckKey)) : false
    return {
      plan,
      hasUnresolvedPrinting,
      built,
      unsortedCount: counts.get(undefined) ?? 0,
      binders: binders.map((binder) => ({
        id: binder.id,
        name: binder.name,
        cards: counts.get(binder.id) ?? 0,
      })),
    }
  }, [revision, catalogSync.version, visible, deck.game, deck.deckKey, cards])

  const waitingForPrintings = Boolean(
    visible && catalogSync.printingsSyncing && state?.hasUnresolvedPrinting && !waitExpired,
  )
  useEffect(() => {
    if (!waitingForPrintings) return
    const timer = setTimeout(() => setWaitExpired(true), PRINTINGS_WAIT_MS)
    return () => clearTimeout(timer)
  }, [waitingForPrintings])

  const plan = state?.plan
  // why: latching the initial mode on open keeps a live collection sync from silently flipping Missing only to All cards right before confirm.
  if (visible && plan && openedMode === undefined) {
    setOpenedMode(plan.missingCards === 0 ? "all" : "missing")
  }
  const initialMode: AddDeckMode = openedMode ?? (plan?.missingCards === 0 ? "all" : "missing")
  const effectiveMode: AddDeckMode = pickedMode ?? initialMode
  const showModeChoice = Boolean(
    plan &&
    ((plan.ownedCards > 0 && plan.missingCards > 0) ||
      (effectiveMode === "missing" && plan.ownedCards > 0)),
  )

  const defaultPlace: PlaceChoice =
    deck.deckKey &&
    (state?.built || effectiveMode === "all" || (plan?.ownedCards === 0 && plan.missingCards > 0))
      ? "deck"
      : "unsorted"
  const placeOptions = state
    ? [
        ...(deck.deckKey
          ? [
              {
                id: "deck" as PlaceChoice,
                label: deck.name,
                detail: translate(
                  state.built
                    ? "decks:addToCollection.builtDeck"
                    : "decks:addToCollection.marksBuilt",
                ),
              },
            ]
          : []),
        {
          id: "unsorted" as PlaceChoice,
          label: translate("decks:collection.unsorted"),
          detail: translate("decks:cardCount", { count: state.unsortedCount }),
        },
        ...state.binders.map((binder) => ({
          id: binder.id as PlaceChoice,
          label: binder.name,
          detail: translate("decks:cardCount", { count: binder.cards }),
        })),
      ]
    : []
  const selectedPlace =
    pickedPlace && placeOptions.some((option) => option.id === pickedPlace)
      ? pickedPlace
      : defaultPlace

  const selectedInputs = plan ? (effectiveMode === "all" ? plan.allInputs : plan.missingInputs) : []
  const selectedCount = plan ? (effectiveMode === "all" ? plan.totalCards : plan.missingCards) : 0

  const subtitle = !plan
    ? undefined
    : showModeChoice
      ? translate("decks:collection.ownershipSummary", {
          owned: plan.ownedCards,
          total: plan.totalCards,
        })
      : initialMode === "all"
        ? translate("decks:addToCollection.summaryOwnedAll", { count: plan.totalCards })
        : translate("decks:addToCollection.summaryAll", { count: plan.totalCards })

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      onDismissed={onDismissed}
      testID="deck-add-collection-sheet"
    >
      <View style={themed($container)}>
        <View style={themed($header)}>
          <Text
            preset="subheading"
            text={translate("decks:addToCollection.title", { deck: deck.name })}
          />
          {subtitle ? <Text size="sm" tone="dim" text={subtitle} /> : null}
        </View>
        <ScrollView
          style={themed($sheetScroll)}
          contentContainerStyle={themed($sheetScrollContent)}
        >
          {showModeChoice && plan ? (
            <View style={themed($section)}>
              <SectionHeader label={translate("decks:addToCollection.whichCards")} />
              <View style={themed($choices)}>
                <ChoiceButton
                  testID="deck-add-collection-mode-missing"
                  tx="decks:addToCollection.missingOnly"
                  detail={translate("decks:cardCount", { count: plan.missingCards })}
                  selected={effectiveMode === "missing"}
                  onPress={() => setPickedMode("missing")}
                />
                <ChoiceButton
                  testID="deck-add-collection-mode-all"
                  tx="decks:addToCollection.allCards"
                  detail={translate("decks:cardCount", { count: plan.totalCards })}
                  selected={effectiveMode === "all"}
                  onPress={() => setPickedMode("all")}
                />
              </View>
            </View>
          ) : null}
          <View style={themed($section)}>
            <SectionHeader label={translate("decks:collection.where")} />
            <View style={themed($choices)}>
              {placeOptions.map((option) => (
                <ChoiceButton
                  key={option.id}
                  testID={`deck-add-collection-place-${option.id}`}
                  text={option.label}
                  detail={option.detail}
                  detailShrinks
                  selected={selectedPlace === option.id}
                  onPress={() => setPickedPlace(option.id)}
                />
              ))}
            </View>
          </View>
        </ScrollView>
        <Button
          testID="deck-add-collection-confirm"
          preset="primary"
          disabled={selectedCount === 0 || waitingForPrintings}
          text={translate("decks:addToCollection.confirm", { count: selectedCount })}
          onPress={() => {
            if (selectedInputs.length === 0 || selectedCount === 0) return
            if (selectedPlace === "deck" && deck.deckKey) {
              addCardsToDeck(
                { deckKey: deck.deckKey, name: deck.name, game: deck.game },
                selectedInputs,
              )
            } else {
              const binderId = selectedPlace === "unsorted" ? undefined : selectedPlace
              addCollectionCards(
                selectedInputs.map((input) => ({
                  ...input,
                  ...(binderId ? { binderId } : {}),
                })),
              )
            }
            onAdded?.(selectedCount)
            onClose()
          }}
        />
      </View>
    </Sheet>
  )
}

const $container: ThemedStyle<ViewStyle> = ({ spacing }) => ({ flexShrink: 1, gap: spacing.sm })
const $header: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xxs })
const $section: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
  paddingBottom: spacing.sm,
})
const $choices: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
