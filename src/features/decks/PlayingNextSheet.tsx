import { ScrollView, TouchableOpacity, View } from "react-native"
import type { ViewStyle } from "react-native"

import { SectionHeader, TrailingNumber } from "@/components/NumberLane"
import { Sheet } from "@/components/Sheet"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { recordText, type DeckRecord } from "./deckCopy"

export type PlayVersion<VersionId extends string = string> = {
  id: VersionId
  label: string
  detail?: string
  record?: DeckRecord
}

export function PlayingNextSheet<VersionId extends string>({
  visible,
  versions,
  bringingId,
  bringDisabled,
  onBring,
  onCompare,
  onManage,
  tracked,
  onClose,
  onDismissed,
}: {
  visible: boolean
  versions: readonly PlayVersion<VersionId>[]
  bringingId?: VersionId
  bringDisabled?: boolean
  onBring?: (id: VersionId) => void
  onCompare?: () => void
  onManage?: () => void
  tracked: boolean
  onClose: () => void
  onDismissed: () => void
}) {
  const { themed } = useAppTheme()
  return (
    <Sheet visible={visible} onClose={onClose} onDismissed={onDismissed} testID="deck-playing-next">
      <ScrollView style={themed($sheetScroll)} contentContainerStyle={themed($sheetScrollContent)}>
        <SectionHeader
          label={translate("decks:play.bringing")}
          action={
            onCompare ? (
              <TextAction
                testID="play-compare-versions"
                tx="decks:stats.compare"
                size="xs"
                onPress={onCompare}
              />
            ) : undefined
          }
        />
        <View accessibilityRole="radiogroup">
          {versions.map((version, index) => {
            const selected = version.id === bringingId
            return (
              <TouchableOpacity
                key={version.id}
                testID={`bring-version-${version.id}`}
                accessibilityRole="radio"
                aria-checked={selected}
                aria-disabled={bringDisabled || !onBring}
                disabled={bringDisabled || !onBring}
                style={[themed($option), index > 0 && themed($divided)]}
                onPress={() => onBring?.(version.id)}
              >
                <View style={[themed($radio), selected && themed($radioOn)]}>
                  {selected ? <View style={themed($radioDot)} /> : null}
                </View>
                <View style={$flex}>
                  <Text weight="medium" text={version.label} numberOfLines={1} />
                  {version.detail ? (
                    <Text size="meta" tone="dim" text={version.detail} numberOfLines={1} />
                  ) : null}
                </View>
                {tracked && version.record ? (
                  <TrailingNumber
                    tone={version.record.games ? undefined : "dim"}
                    value={recordText(version.record)}
                  />
                ) : null}
              </TouchableOpacity>
            )
          })}
        </View>
        {onManage ? (
          <TextAction testID="deck-manage-versions" tx="decks:detail.versions" onPress={onManage} />
        ) : null}
      </ScrollView>
    </Sheet>
  )
}

const $flex: ViewStyle = { flex: 1, minWidth: 0 }
const $option: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 52,
})
const $divided: ThemedStyle<ViewStyle> = ({ colors }) => ({
  borderTopWidth: 1,
  borderTopColor: colors.separator,
})
const $radio: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  width: 20,
  height: 20,
  borderRadius: radius.full,
  borderWidth: 1.5,
  borderColor: colors.border,
  alignItems: "center",
  justifyContent: "center",
})
const $radioOn: ThemedStyle<ViewStyle> = ({ colors }) => ({ borderColor: colors.tint })
const $radioDot: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  width: 10,
  height: 10,
  borderRadius: radius.full,
  backgroundColor: colors.tint,
})
