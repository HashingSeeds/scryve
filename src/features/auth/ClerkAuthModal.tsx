import type { ViewStyle } from "react-native"
import { Modal, Platform, View } from "react-native"

import { Text } from "@/components/Text"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { $styles } from "@/theme/styles"
import type { ThemedStyle } from "@/theme/types"
import { useSafeAreaInsetsStyle } from "@/utils/useSafeAreaInsetsStyle"

import { ClerkAuthView } from "./ClerkAuthView"

// why: Clerk's native view draws its own close button and asks for legal consent at sign-up.
export function ClerkAuthModal({
  visible,
  reason,
  onDismiss,
  onDismissed,
}: {
  visible: boolean
  reason?: string
  onDismiss: () => void
  onDismissed?: () => void
}) {
  const { themed } = useAppTheme()
  // why: Android shows this modal full screen and edge-to-edge, under the status bar; iOS presents a page sheet below it.
  const androidTopInset = useSafeAreaInsetsStyle(["top"])

  return (
    <Modal
      testID="auth-modal"
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onDismiss}
      onDismiss={onDismissed}
    >
      <View style={[themed($modal), Platform.OS === "android" && androidTopInset]}>
        <View testID="auth-modal-header" style={themed($header)}>
          <Text tx="account:authModal.title" preset="subheading" />
          <Text
            testID="auth-modal-reason"
            size="xs"
            tone="dim"
            text={reason ?? translate("account:authModal.subtitle")}
          />
        </View>
        <View style={$styles.flex1}>
          <ClerkAuthView onDismiss={onDismiss} />
        </View>
      </View>
    </Modal>
  )
}

const $modal: ThemedStyle<ViewStyle> = ({ colors }) => ({
  flex: 1,
  backgroundColor: colors.background,
})

const $header: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  gap: spacing.xxs,
  paddingHorizontal: spacing.md,
  paddingTop: spacing.md,
  paddingBottom: spacing.sm,
  borderBottomWidth: 1,
  borderBottomColor: colors.border,
  backgroundColor: colors.surface,
})
