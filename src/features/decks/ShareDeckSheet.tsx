import { useState } from "react"
import { Pressable, View } from "react-native"
import type { ViewStyle } from "react-native"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { Sheet } from "@/components/Sheet"
import { Text } from "@/components/Text"
import { type TxKeyPath } from "@/i18n"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

export type ShareMode = "view" | "suggest" | "pull"

export function ShareDeckSheet({
  visible,
  initialMode,
  busy,
  error,
  onShare,
  onClose,
  onDismissed,
}: {
  visible: boolean
  initialMode: ShareMode
  busy?: boolean
  error?: string
  onShare: (mode: ShareMode) => void
  onClose: () => void
  onDismissed: () => void
}) {
  const [mode, setMode] = useState(initialMode)
  return (
    <Sheet visible={visible} onClose={onClose} onDismissed={onDismissed} testID="share-deck-sheet">
      <Text preset="subheading" tx="decks:shared.shareTitle" />
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={translate("decks:shared.shareTitle")}
      >
        <ModeRow
          testID="share-mode-suggest"
          labelTx="decks:shared.modeSuggest"
          detailTx="decks:shared.linkSuggest"
          selected={mode === "suggest"}
          onPress={() => setMode("suggest")}
        />
        <ModeRow
          testID="share-mode-view"
          labelTx="decks:shared.modeView"
          detailTx="decks:shared.linkView"
          selected={mode === "view"}
          onPress={() => setMode("view")}
        />
        <ModeRow
          testID="share-mode-pull"
          labelTx="decks:shared.modePullList"
          detailTx="decks:shared.linkPullList"
          selected={mode === "pull"}
          onPress={() => setMode("pull")}
        />
      </View>
      {error ? <AlertNote text={error} /> : null}
      <Button
        testID="share-deck-confirm"
        preset="primary"
        tx="decks:actions.share"
        disabled={busy}
        onPress={() => onShare(mode)}
      />
    </Sheet>
  )
}

function ModeRow({
  testID,
  labelTx,
  detailTx,
  selected,
  onPress,
}: {
  testID: string
  labelTx: TxKeyPath
  detailTx: TxKeyPath
  selected: boolean
  onPress: () => void
}) {
  const { themed } = useAppTheme()
  return (
    <Pressable
      testID={testID}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      style={themed($mode)}
      onPress={onPress}
    >
      <View style={[themed($radio), selected && themed($radioOn)]}>
        {selected ? <View style={themed($radioDot)} /> : null}
      </View>
      <View style={$copy}>
        <Text size="sm" weight="medium" tx={labelTx} />
        <Text size="xs" tone="dim" tx={detailTx} />
      </View>
    </Pressable>
  )
}

const $mode: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 52,
})
const $radio: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  width: 20,
  height: 20,
  borderRadius: radius.full,
  borderWidth: 1.6,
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
const $copy: ViewStyle = { flex: 1 }
