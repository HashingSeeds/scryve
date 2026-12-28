import { View } from "react-native"
import type { ViewStyle } from "react-native"

import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { formatCurrency } from "@/i18n/format"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { OTHER_STORES_CHOICES, type OtherStoresChoice } from "./otherStores"

export function OtherStoresPrompt({
  cards,
  cents,
  onChoose,
}: {
  cards: number
  cents: number
  onChoose: (choice: OtherStoresChoice) => void
}) {
  const { themed, theme } = useAppTheme()
  return (
    <View testID="other-stores-prompt" style={themed($prompt)}>
      <Text
        size="sm"
        style={{ color: theme.colors.warning }}
        tx="decks:collection.otherStoresPrompt"
        txOptions={{ count: cards, total: formatCurrency(cents, "USD") }}
      />
      <View style={themed($choices)}>
        {OTHER_STORES_CHOICES.map((choice) => (
          <TextAction
            key={choice}
            testID={`other-stores-${choice}`}
            tx={`decks:collection.otherStoresChoice.${choice}`}
            onPress={() => onChoose(choice)}
          />
        ))}
      </View>
    </View>
  )
}

const $prompt: ThemedStyle<ViewStyle> = ({ colors, spacing, radius }) => ({
  paddingHorizontal: spacing.sm,
  paddingTop: spacing.xs,
  marginVertical: spacing.xs,
  borderRadius: radius.md,
  backgroundColor: colors.warningBackground,
})
const $choices: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  columnGap: spacing.lg,
})
