import { Fragment, type ReactNode } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { ScrollView, TouchableOpacity, View } from "react-native"

import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { Icon } from "./Icon"
import { SectionHeader } from "./NumberLane"
import { Sheet } from "./Sheet"
import { $sheetScroll, $sheetScrollContent } from "./sheetStyles"
import { Text } from "./Text"

export type DeckAction = {
  id: string
  label: string
  onPress: () => void
  destructive?: boolean
  detail?: string
  // why: an action that can't run right now stays listed, with this reason under it.
  blocked?: string
  selected?: boolean
  section?: string
}

export function DeckActionsSheet({
  visible,
  actions,
  onClose,
  onDismissed,
  header,
  testID = "deck-actions-sheet",
}: {
  visible: boolean
  actions: readonly DeckAction[]
  onClose: () => void
  onDismissed?: () => void
  header?: ReactNode
  testID?: string
}) {
  const { themed, theme } = useAppTheme()
  return (
    <Sheet visible={visible} onClose={onClose} onDismissed={onDismissed} testID={testID}>
      {header}
      <ScrollView style={themed($sheetScroll)} contentContainerStyle={themed($sheetScrollContent)}>
        {actions.map(
          ({ id, label, onPress, destructive, detail, blocked, selected, section }, index) => {
            const note = blocked ?? detail
            return (
              <Fragment key={id}>
                {section && section !== actions[index - 1]?.section ? (
                  <SectionHeader label={section} style={themed($section)} />
                ) : null}
                <TouchableOpacity
                  testID={`deck-action-${id}`}
                  accessibilityRole="button"
                  accessibilityHint={note}
                  accessibilityState={{ disabled: Boolean(blocked), selected }}
                  disabled={Boolean(blocked)}
                  style={themed($row)}
                  onPress={onPress}
                >
                  <View style={themed($labelRow)}>
                    <Text
                      weight="medium"
                      tone={blocked ? "dim" : undefined}
                      style={[
                        $label,
                        destructive && !blocked
                          ? themed($destructive)
                          : selected
                            ? { color: theme.colors.tint }
                            : undefined,
                      ]}
                      text={label}
                    />
                    {selected ? <Icon icon="check" size={18} color={theme.colors.tint} /> : null}
                  </View>
                  {note ? <Text size="meta" tone="dim" text={note} /> : null}
                </TouchableOpacity>
              </Fragment>
            )
          },
        )}
      </ScrollView>
    </Sheet>
  )
}

const $row: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 48,
  justifyContent: "center",
  gap: spacing.xxxs,
  paddingVertical: spacing.sm,
})
const $section: ThemedStyle<ViewStyle> = ({ spacing }) => ({ marginTop: spacing.sm })
const $labelRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.sm,
})
// why: Android measured some labels a hair narrow, so "Trade binder" wrapped and showed only "Trade".
const $label: TextStyle = { flex: 1 }
const $destructive: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.error })
