import { useMemo, useState } from "react"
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
import {
  addCardsToDeck,
  addCollectionCards,
  deckPlace,
  listBinders,
  listCollectionEntries,
  useCollectionRevision,
} from "@/features/collection/collectionStore"
import { markMatchingToBuyDone, resolvePullListCollectionInputs } from "@/features/decks/pullList"
import { formatCopies } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { accessibleForeground } from "@/utils/colorContrast"

import type { PullListItem } from "../../../convex/lib/pullLists"

type PlaceChoice = "deck" | "unsorted" | (string & {})

const NONE: ReadonlySet<string> = new Set()

export function PullListConfirmSheet({
  visible,
  title,
  game,
  sourceDeckKey,
  items,
  onClose,
  onDismissed,
  onAdded,
}: {
  visible: boolean
  title: string
  game: string
  sourceDeckKey?: string
  items: readonly PullListItem[]
  onClose: () => void
  onDismissed?: () => void
  onAdded?: (count: number) => void
}) {
  const { themed, theme } = useAppTheme()
  const revision = useCollectionRevision(visible)
  const [pickedPlace, setPickedPlace] = useState<PlaceChoice>()
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(NONE)

  if (!visible && (pickedPlace !== undefined || unchecked.size > 0)) {
    setPickedPlace(undefined)
    setUnchecked(NONE)
  }

  const pulledItems = useMemo(() => items.filter((item) => item.pulled > 0), [items])

  const places = useMemo(() => {
    void revision
    if (!visible) return undefined
    const counts = new Map<string | undefined, number>()
    for (const entry of listCollectionEntries({ game })) {
      counts.set(entry.binderId, (counts.get(entry.binderId) ?? 0) + entry.quantity)
    }
    const binders = listBinders("binder")
      .filter((binder) => !binder.game || binder.game === game)
      .sort((a, b) => a.createdAt - b.createdAt)
    const built = sourceDeckKey ? Boolean(deckPlace(sourceDeckKey)) : false
    return {
      built,
      unsortedCount: counts.get(undefined) ?? 0,
      binders: binders.map((binder) => ({
        id: binder.id,
        name: binder.name,
        cards: counts.get(binder.id) ?? 0,
      })),
    }
  }, [game, revision, sourceDeckKey, visible])

  const defaultPlace: PlaceChoice = sourceDeckKey ? "deck" : "unsorted"
  const placeOptions = places
    ? [
        ...(sourceDeckKey
          ? [
              {
                id: "deck" as PlaceChoice,
                label: title,
                detail: translate(
                  places.built
                    ? "decks:addToCollection.builtDeck"
                    : "decks:addToCollection.marksBuilt",
                ),
              },
            ]
          : []),
        {
          id: "unsorted" as PlaceChoice,
          label: translate("decks:collection.unsorted"),
          detail: translate("decks:cardCount", { count: places.unsortedCount }),
        },
        ...places.binders.map((binder) => ({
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

  const selectedItems = pulledItems.filter((item) => !unchecked.has(item.id))
  const selectedCount = selectedItems.reduce((sum, item) => sum + item.pulled, 0)
  const allChecked = pulledItems.every((item) => !unchecked.has(item.id))

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      onDismissed={onDismissed}
      testID="pull-list-confirm-sheet"
    >
      <View style={themed($container)}>
        <View style={themed($header)}>
          <Text preset="subheading" tx="decks:pullList.confirmTitle" />
          <Text size="sm" tone="dim" tx="decks:pullList.confirmSubtitle" />
        </View>
        <ScrollView
          style={themed($sheetScroll)}
          contentContainerStyle={themed($sheetScrollContent)}
        >
          <View style={themed($section)}>
            <SectionHeader
              label={translate("decks:addToCollection.cards")}
              count={selectedCount}
              action={
                pulledItems.length > 1 ? (
                  <TextAction
                    testID="pull-list-confirm-toggle-all"
                    size="xs"
                    tx={
                      allChecked
                        ? "decks:addToCollection.selectNone"
                        : "decks:addToCollection.selectAll"
                    }
                    onPress={() =>
                      setUnchecked(allChecked ? new Set(pulledItems.map((item) => item.id)) : NONE)
                    }
                  />
                ) : undefined
              }
            />
            {pulledItems.map((item) => {
              const checked = !unchecked.has(item.id)
              return (
                <TouchableOpacity
                  key={item.id}
                  testID={`pull-list-confirm-card-${item.id}`}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked }}
                  style={themed($cardRow)}
                  onPress={() => {
                    const next = new Set(unchecked)
                    if (!next.delete(item.id)) next.add(item.id)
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
                  <Text size="sm" numberOfLines={1} style={$flex} text={item.name} />
                  {item.pulled > 1 ? (
                    <Text size="sm" tone="dim" text={formatCopies(item.pulled)} />
                  ) : null}
                </TouchableOpacity>
              )
            })}
          </View>
          <View style={themed($section)}>
            <SectionHeader label={translate("decks:collection.where")} />
            <View style={themed($choices)}>
              {placeOptions.map((option) => (
                <ChoiceButton
                  key={option.id}
                  testID={`pull-list-confirm-place-${option.id}`}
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
          testID="pull-list-confirm-submit"
          preset="primary"
          disabled={selectedCount === 0}
          text={translate("decks:addToCollection.confirm", { count: selectedCount })}
          onPress={() => {
            if (selectedItems.length === 0 || selectedCount === 0) return
            const inputs = resolvePullListCollectionInputs(game, selectedItems)
            if (inputs.length === 0) return
            if (selectedPlace === "deck" && sourceDeckKey) {
              addCardsToDeck({ deckKey: sourceDeckKey, name: title, game }, inputs)
            } else {
              const binderId = selectedPlace === "unsorted" ? undefined : selectedPlace
              addCollectionCards(
                inputs.map((input) => ({
                  ...input,
                  ...(binderId ? { binderId } : {}),
                })),
              )
            }
            markMatchingToBuyDone(game, selectedItems)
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
