import { useEffect, useMemo, useState } from "react"
import { ScrollView, TouchableOpacity, View } from "react-native"
import type { ViewStyle } from "react-native"

import { Button } from "@/components/Button"
import { ChoiceButton } from "@/components/ChoiceButton"
import { Icon } from "@/components/Icon"
import { SectionHeader } from "@/components/NumberLane"
import { Sheet } from "@/components/Sheet"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import type { DeckCard } from "@/features/decks/deckCards"
import { prereleaseBuild } from "@/features/updates/appUpdate"
import { formatCopies } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { accessibleForeground } from "@/utils/colorContrast"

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
const NONE: ReadonlySet<string> = new Set()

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
  const { themed, theme } = useAppTheme()
  const revision = useCollectionRevision()
  const catalogSync = useCatalogSync(deck.game, visible)
  const [openedMode, setOpenedMode] = useState<AddDeckMode>()
  const [pickedMode, setPickedMode] = useState<AddDeckMode>()
  const [pickedPlace, setPickedPlace] = useState<PlaceChoice>()
  const [waitExpired, setWaitExpired] = useState(false)
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(NONE)

  if (
    !visible &&
    (openedMode !== undefined ||
      pickedMode !== undefined ||
      pickedPlace !== undefined ||
      waitExpired ||
      unchecked.size > 0)
  ) {
    setOpenedMode(undefined)
    setPickedMode(undefined)
    setPickedPlace(undefined)
    setWaitExpired(false)
    setUnchecked(NONE)
  }

  const state = useMemo(() => {
    void revision
    void catalogSync.version
    if (!visible) return undefined
    const plan = planDeckCollectionAdd(deck.game, cards)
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
    visible && catalogSync.printingsSyncing && state?.plan.hasUnresolvedPrinting && !waitExpired,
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

  const listedInputs = useMemo(
    () => (plan ? (effectiveMode === "all" ? plan.allInputs : plan.missingInputs) : []),
    [plan, effectiveMode],
  )
  const listedKeys = useMemo(() => {
    const seen = new Map<string, number>()
    return listedInputs.map((input) => {
      const base = [
        input.printingId,
        input.cardId,
        input.name,
        input.setCode,
        input.collectorNumber,
      ].join("\0")
      const occurrence = seen.get(base) ?? 0
      seen.set(base, occurrence + 1)
      return `${base}\0${occurrence}`
    })
  }, [listedInputs])
  const selectedInputs = listedInputs.filter((_, index) => !unchecked.has(listedKeys[index]))
  const selectedCount = selectedInputs.reduce((sum, input) => sum + (input.quantity ?? 1), 0)
  const allChecked = listedKeys.every((key) => !unchecked.has(key))
  const showCardChoices = listedInputs.length > 1 || (listedInputs.length > 0 && !allChecked)
  const pickMode = (mode: AddDeckMode) => {
    setPickedMode(mode)
    setUnchecked(NONE)
  }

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
                  onPress={() => pickMode("missing")}
                />
                <ChoiceButton
                  testID="deck-add-collection-mode-all"
                  tx="decks:addToCollection.allCards"
                  detail={translate("decks:cardCount", { count: plan.totalCards })}
                  selected={effectiveMode === "all"}
                  onPress={() => pickMode("all")}
                />
              </View>
            </View>
          ) : null}
          {showCardChoices ? (
            <View style={themed($section)}>
              <SectionHeader
                label={translate("decks:addToCollection.cards")}
                count={selectedCount}
                action={
                  <TextAction
                    testID="deck-add-collection-toggle-all"
                    size="xs"
                    tx={
                      allChecked
                        ? "decks:addToCollection.selectNone"
                        : "decks:addToCollection.selectAll"
                    }
                    onPress={() => setUnchecked(allChecked ? new Set(listedKeys) : NONE)}
                  />
                }
              />
              {listedInputs.map((input, index) => {
                const key = listedKeys[index]
                const checked = !unchecked.has(key)
                return (
                  <TouchableOpacity
                    key={key}
                    testID={`deck-add-collection-card-${index}`}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked }}
                    style={themed($cardRow)}
                    onPress={() => {
                      const next = new Set(unchecked)
                      if (!next.delete(key)) next.add(key)
                      setUnchecked(next)
                    }}
                  >
                    <View style={[themed($check), checked && themed($checkOn)]}>
                      {checked ? (
                        <Icon
                          icon="check"
                          size={16}
                          color={accessibleForeground(theme.colors.tint)}
                        />
                      ) : null}
                    </View>
                    <Text size="sm" numberOfLines={1} style={$flex} text={input.name} />
                    {(input.quantity ?? 1) > 1 ? (
                      <Text size="sm" tone="dim" text={formatCopies(input.quantity ?? 1)} />
                    ) : null}
                  </TouchableOpacity>
                )
              })}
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
const $flex: ViewStyle = { flex: 1, minWidth: 0 }
const $cardRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 44,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $check: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  width: 20,
  height: 20,
  borderRadius: radius.xxs,
  borderWidth: 1.5,
  borderColor: colors.border,
  alignItems: "center",
  justifyContent: "center",
})
const $checkOn: ThemedStyle<ViewStyle> = ({ colors }) => ({
  backgroundColor: colors.tint,
  borderColor: colors.tint,
})

export function useMarkCardOwned(
  deck: { deckKey?: string; name: string; game: string },
  card: DeckCard | undefined,
) {
  const enabled = card !== undefined && prereleaseBuild()
  const revision = useCollectionRevision(enabled)
  const plan = useMemo(() => {
    void revision
    return enabled ? planDeckCollectionAdd(deck.game, [card]) : undefined
  }, [card, deck.game, enabled, revision])
  if (!plan?.missingCards) return undefined
  return () => {
    if (deck.deckKey && deckPlace(deck.deckKey))
      addCardsToDeck(
        { deckKey: deck.deckKey, name: deck.name, game: deck.game },
        plan.missingInputs,
      )
    else addCollectionCards(plan.missingInputs)
    return plan.missingCards
  }
}
