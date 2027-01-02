import { type RefObject, useMemo, useState } from "react"
import { StyleSheet, type TextStyle, View, type ViewStyle } from "react-native"
import { KeyboardAwareScrollView } from "react-native-keyboard-controller"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { BottomActionBar } from "@/components/BottomActionBar"
import { Button } from "@/components/Button"
import { Text } from "@/components/Text"
import { catalogSetYears, useCatalogSync } from "@/features/collection/catalogSync"
import { cardFilterLabel, cardFilterOptionLabel } from "@/features/game/playSystems"
import { catalogDb } from "@/storage/catalogDb"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { useStableCallbacks } from "@/utils/useStableCallbacks"

import { CardFilterGroup } from "./CardFilterGroup"
import { pickedCount, type CardFilterState } from "./cardFilters"
import { filterOptions } from "./localMagicSearch"
import { LOOKING_FOR_FILTERS, PRINTING_LOOKING_FOR_FILTERS, setOption } from "./lookingFor"
import { useMagicCards, useMagicCardsFailed } from "./useMagicCards"

const NO_OPTIONS: readonly string[] = []

/** why: picks stay here until the page closes, because each change to the scanner's own state re-renders all of it. */
export function LookingForPage({
  game,
  initialPicked,
  closeRef,
  onClose,
}: {
  game: string
  initialPicked: CardFilterState
  /** why: Android's back button reaches only the scanner's Modal, which closes this page through here. */
  closeRef: RefObject<(() => void) | undefined>
  onClose: (picked: CardFilterState) => void
}) {
  const [picked, setPicked] = useState(initialPicked)
  const magicCards = useMagicCards(game)
  const { top } = useSafeAreaInsets()
  const stable = useStableCallbacks()
  const { themed } = useAppTheme()
  const { version } = useCatalogSync(game, false)
  const sets = useMemo(() => {
    void version
    const years = catalogSetYears(game)
    const thisYear = new Date().getFullYear()
    const year = (setCode: string) => {
      const released = years.get(setCode.toLowerCase()) ?? 0
      return released > thisYear ? -1 : released
    }
    return catalogDb
      .listSets(game)
      .sort((a, b) => year(b.setCode) - year(a.setCode) || b.printings - a.printings)
      .map(setOption)
  }, [game, version])
  // why: the card file takes a moment to load, so its filters show at once instead of popping in. Without a file, a pick that needs one would stall the scanner.
  const cardFileFailed = useMagicCardsFailed()
  const filters = (cardFileFailed ? PRINTING_LOOKING_FOR_FILTERS : LOOKING_FOR_FILTERS).filter(
    ({ id }) => id !== "set" || sets.length > 0 || picked.set?.length,
  )
  const close = () => onClose(picked)
  closeRef.current = close
  return (
    <View
      testID="card-scan-looking-for-page"
      accessibilityViewIsModal
      style={[themed($page), { paddingTop: top }]}
    >
      <Text preset="subheading" style={themed($title)} tx="decks:cardScan.lookingFor" />
      <KeyboardAwareScrollView
        style={$scroll}
        contentContainerStyle={themed($groups)}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {filters.map((filter, index) => {
          const group = filter.group ?? filter
          const startsGroup = filters[index - 1]?.group?.id !== group.id
          return (
            <CardFilterGroup
              key={filter.id}
              game={game}
              filter={filter}
              heading={startsGroup ? cardFilterLabel(group) : undefined}
              options={
                filter.id === "set"
                  ? sets
                  : filter.options === "cards"
                    ? filterOptions(magicCards, filters, filter.id)
                    : filter.options === "range"
                      ? NO_OPTIONS
                      : filter.options
              }
              optionLabel={stable(`label:${filter.id}`, (option: string) =>
                cardFilterOptionLabel(game, filter.id, option),
              )}
              picked={picked[filter.id] ?? NO_OPTIONS}
              onChange={stable(`pick:${filter.id}`, (options: readonly string[]) =>
                setPicked((current) => ({ ...current, [filter.id]: options })),
              )}
            />
          )
        })}
      </KeyboardAwareScrollView>
      <BottomActionBar>
        <Text size="sm" tx="decks:cardScan.lookingForHow" />
        <View style={themed($actions)}>
          {pickedCount(LOOKING_FOR_FILTERS, picked) > 0 ? (
            <Button
              testID="card-scan-looking-for-clear"
              style={$action}
              tx="decks:cardSearch.clearAll"
              onPress={() => setPicked({})}
            />
          ) : null}
          <Button
            testID="card-scan-looking-for-done"
            style={$action}
            preset="primary"
            tx="common:done"
            onPress={close}
          />
        </View>
      </BottomActionBar>
    </View>
  )
}

const $page: ThemedStyle<ViewStyle> = ({ colors }) => ({
  ...StyleSheet.absoluteFill,
  zIndex: 20,
  backgroundColor: colors.background,
})
const $title: ThemedStyle<TextStyle> = ({ spacing }) => ({ padding: spacing.md })
const $scroll: ViewStyle = { flex: 1 }
const $groups: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.lg,
  paddingHorizontal: spacing.md,
  paddingBottom: spacing.lg,
})
const $actions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.sm,
})
const $action: ViewStyle = { flex: 1 }
