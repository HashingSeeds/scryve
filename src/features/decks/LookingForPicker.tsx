import { useMemo } from "react"
import { View, type ViewStyle } from "react-native"
import { KeyboardAwareScrollView } from "react-native-keyboard-controller"

import { Button } from "@/components/Button"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { catalogSetYears, useCatalogSync } from "@/features/collection/catalogSync"
import { cardFilterLabel, cardFilterOptionLabel } from "@/features/game/playSystems"
import { catalogDb } from "@/storage/catalogDb"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { CardFilterGroup } from "./CardFilterGroup"
import { pickedCount, type CardFilterState } from "./cardFilters"
import { filterOptions, type MagicCards } from "./localMagicSearch"
import { LOOKING_FOR_FILTERS, PRINTING_LOOKING_FOR_FILTERS, setOption } from "./lookingFor"

export function LookingForPicker({
  game,
  magicCards,
  picked,
  onChange,
  onDone,
}: {
  game: string
  magicCards: MagicCards | undefined
  picked: CardFilterState
  onChange: (picked: CardFilterState) => void
  onDone: () => void
}) {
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
  const filters = magicCards ? LOOKING_FOR_FILTERS : PRINTING_LOOKING_FOR_FILTERS
  return (
    <>
      <Text preset="subheading" tx="decks:cardScan.lookingFor" />
      <KeyboardAwareScrollView
        style={themed($sheetScroll)}
        contentContainerStyle={themed([$sheetScrollContent, $groups])}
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
                      ? []
                      : filter.options
              }
              optionLabel={(option) => cardFilterOptionLabel(game, filter.id, option)}
              picked={picked[filter.id] ?? []}
              onChange={(options) => onChange({ ...picked, [filter.id]: options })}
            />
          )
        })}
      </KeyboardAwareScrollView>
      <Text size="sm" tx="decks:cardScan.lookingForHow" />
      <View style={themed($actions)}>
        {pickedCount(LOOKING_FOR_FILTERS, picked) > 0 ? (
          <Button
            testID="card-scan-looking-for-clear"
            style={$action}
            tx="decks:cardSearch.clearAll"
            onPress={() => onChange({})}
          />
        ) : null}
        <Button
          testID="card-scan-looking-for-done"
          style={$action}
          preset="primary"
          tx="common:done"
          onPress={onDone}
        />
      </View>
    </>
  )
}

const $groups: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.lg })
const $actions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.sm,
})
const $action: ViewStyle = { flex: 1 }
