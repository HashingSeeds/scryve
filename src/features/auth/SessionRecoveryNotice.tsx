import type { ViewStyle } from "react-native"
import { View } from "react-native"

import { Button } from "@/components/Button"
import { Text } from "@/components/Text"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { useSafeAreaInsetsStyle } from "@/utils/useSafeAreaInsetsStyle"

import { useAuthAccess } from "./AuthContext"

function recoveryCopy(surface: "play" | "decks" | "history", handle: string | undefined) {
  if (surface === "play") {
    return handle
      ? translate("account:sessionExpired.playToast", { handle })
      : translate("account:sessionExpired.playToastAnonymous")
  }
  if (surface === "decks") {
    return handle
      ? translate("account:sessionExpired.decksBanner", { handle })
      : translate("account:sessionExpired.decksBannerAnonymous")
  }
  return handle
    ? translate("account:sessionExpired.historyBanner", { handle })
    : translate("account:sessionExpired.historyBannerAnonymous")
}

export function SessionRecoveryToast() {
  const auth = useAuthAccess()
  const { themed } = useAppTheme()
  const safeInsets = useSafeAreaInsetsStyle(["bottom", "start", "end"])
  if (!auth.sessionRecovery || !auth.sessionRecoveryToastVisible) return null
  const reauthenticate = auth.reauthenticate ?? auth.openAuth
  const message = recoveryCopy("play", auth.sessionRecovery.handle)

  return (
    <View pointerEvents="box-none" style={[themed($toastOverlay), safeInsets]}>
      <View
        testID="session-recovery-toast"
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={themed($toastCard)}
      >
        <Text size="xs" text={message} />
        <View style={themed($actions)}>
          <Button
            testID="session-recovery-toast-sign-in"
            preset="primary"
            tx="account:sessionExpired.signIn"
            style={themed($compactButton)}
            onPress={() => reauthenticate()}
          />
          <Button
            testID="session-recovery-toast-dismiss"
            tx="account:sessionExpired.dismiss"
            style={themed($compactButton)}
            onPress={() => auth.dismissSessionRecovery?.("play")}
          />
        </View>
      </View>
    </View>
  )
}

export function SessionRecoveryBanner({ surface }: { surface: "decks" | "history" }) {
  const auth = useAuthAccess()
  const { themed } = useAppTheme()
  if (!auth.sessionRecovery || !auth.sessionRecoveryBannerVisible) return null
  const reauthenticate = auth.reauthenticate ?? auth.openAuth
  const message = recoveryCopy(surface, auth.sessionRecovery.handle)

  return (
    <View
      testID={`session-recovery-banner-${surface}`}
      accessibilityRole="alert"
      style={themed($banner)}
    >
      <Text size="xs" tone="dim" text={message} />
      <View style={themed($actions)}>
        <Button
          testID={`session-recovery-banner-${surface}-sign-in`}
          preset="primary"
          tx="account:sessionExpired.signIn"
          style={themed($compactButton)}
          onPress={() => reauthenticate()}
        />
        <Button
          testID={`session-recovery-banner-${surface}-dismiss`}
          tx="account:sessionExpired.dismiss"
          style={themed($compactButton)}
          onPress={() => auth.dismissSessionRecovery?.("banner")}
        />
      </View>
    </View>
  )
}

const $toastOverlay: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  position: "absolute",
  start: spacing.md,
  end: spacing.md,
  bottom: spacing.md,
  zIndex: 20,
})

const $toastCard: ThemedStyle<ViewStyle> = ({ colors, spacing, radius }) => ({
  width: "100%",
  maxWidth: 460,
  alignSelf: "center",
  gap: spacing.xs,
  paddingHorizontal: spacing.sm,
  paddingVertical: spacing.sm,
  borderRadius: radius.lg,
  borderWidth: 1,
  borderColor: colors.border,
  backgroundColor: colors.surface,
  shadowColor: colors.palette.neutral900,
  shadowOpacity: 0.16,
  shadowRadius: 10,
  shadowOffset: { width: 0, height: 4 },
  elevation: 6,
})

const $banner: ThemedStyle<ViewStyle> = ({ colors, spacing, radius }) => ({
  gap: spacing.xs,
  padding: spacing.sm,
  borderRadius: radius.md,
  borderWidth: 1,
  borderColor: colors.separator,
  backgroundColor: colors.surface,
})

const $actions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  gap: spacing.xs,
})

const $compactButton: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 44,
  paddingHorizontal: spacing.sm,
  paddingVertical: spacing.xs,
})
