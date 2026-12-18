import { View } from "react-native"
import type { StyleProp, ViewStyle } from "react-native"

import type { TxKeyPath } from "@/i18n"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { Text } from "./Text"
import { TextAction } from "./TextAction"

export function SheetHeader({
  titleTx,
  closeTestID,
  onClose,
  style,
}: {
  titleTx: TxKeyPath
  closeTestID?: string
  onClose: () => void
  style?: StyleProp<ViewStyle>
}) {
  const { themed } = useAppTheme()
  return (
    <View style={[themed($header), style]}>
      <Text preset="subheading" tx={titleTx} />
      <TextAction testID={closeTestID} tx="common:close" onPress={onClose} />
    </View>
  )
}

const $header: ThemedStyle<ViewStyle> = ({ colors }) => ({
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
