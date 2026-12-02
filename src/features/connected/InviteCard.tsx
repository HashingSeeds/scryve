import type { TextStyle, ViewStyle } from "react-native"
import { useWindowDimensions, View } from "react-native"
import QRCode from "react-native-qrcode-svg"

import { Button } from "@/components/Button"
import { Text } from "@/components/Text"
import type { TxKeyPath } from "@/i18n"
import { useAppTheme } from "@/theme/context"
import { textStart } from "@/theme/direction"
import type { ThemedStyle } from "@/theme/types"

const QR_MAX_SIZE = 184
const QR_MIN_SIZE = 120
const QR_HEIGHT_SHARE = 0.2
const QR_QUIET_ZONE = 8
const SIDE_BY_SIDE_MAX_HEIGHT = 760

export function inviteQrSize(windowHeight: number) {
  return Math.round(Math.min(QR_MAX_SIZE, Math.max(QR_MIN_SIZE, windowHeight * QR_HEIGHT_SHARE)))
}

export function inviteCardIsSideBySide(windowHeight: number) {
  return windowHeight < SIDE_BY_SIDE_MAX_HEIGHT
}

export function InviteCard({
  qrPayload,
  manualCode,
  onShare,
  copy,
  qrSize,
}: {
  qrPayload?: string | null
  manualCode?: string
  onShare?: () => void
  copy?: { code: TxKeyPath; share: TxKeyPath }
  /** why: a caller that sizes the QR to its own box (the seat panel) gets the code first and the QR under it, so a short box cuts the QR before the code. */
  qrSize?: number
}) {
  const { themed } = useAppTheme()
  const { height } = useWindowDimensions()
  const fitted = qrSize !== undefined
  const sideBySide = !fitted && inviteCardIsSideBySide(height)
  if (!qrPayload && !manualCode) return null
  const qr = qrPayload ? (
    <View style={themed($qrTile)}>
      <QRCode
        testID="invite-qr"
        value={qrPayload}
        size={qrSize ?? inviteQrSize(height)}
        quietZone={QR_QUIET_ZONE}
        color="#000000"
        backgroundColor="#FFFFFF"
        ecl="H"
      />
    </View>
  ) : null
  return (
    <View style={[themed($content), sideBySide && themed($sideBySideContent)]}>
      {fitted ? null : qr}
      <View style={[themed($details), sideBySide && themed($sideBySideDetails)]}>
        {manualCode ? (
          <View style={[themed($codeBlock), sideBySide && themed($sideBySideCodeBlock)]}>
            <Text size="xxs" style={themed($label)} tx={copy?.code ?? "connected:invite.code"} />
            <Text
              testID="manual-code"
              preset={sideBySide ? "subheading" : "heading"}
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[themed($code), sideBySide && themed($compactCode)]}
              selectable
              text={manualCode}
            />
            {sideBySide || copy || fitted ? null : (
              <Text
                size="xs"
                style={themed($hint)}
                tx="connected:invite.scanOrEnter"
                txOptions={{ code: manualCode }}
              />
            )}
          </View>
        ) : null}
        {onShare ? (
          <Button
            testID="share-invite-button"
            tx={copy?.share ?? "connected:invite.share"}
            style={themed($share)}
            onPress={onShare}
          />
        ) : null}
      </View>
      {fitted ? qr : null}
    </View>
  )
}

const $content: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignItems: "center",
  gap: spacing.sm,
})
const $qrTile: ThemedStyle<ViewStyle> = ({ spacing, radius }) => ({
  padding: spacing.xxs,
  borderRadius: radius.xl,
  backgroundColor: "#FFFFFF",
})
const $codeBlock: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignItems: "center",
  gap: spacing.xxs,
})
const $sideBySideContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.md,
})
const $details: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignSelf: "stretch",
  alignItems: "center",
  gap: spacing.sm,
})
const $sideBySideDetails: ThemedStyle<ViewStyle> = () => ({ flex: 1 })
const $sideBySideCodeBlock: ThemedStyle<ViewStyle> = () => ({ alignItems: "flex-start" })
const $label: ThemedStyle<TextStyle> = ({ colors }) => ({
  color: colors.textDim,
  letterSpacing: 2,
})
const $code: ThemedStyle<TextStyle> = () => ({ letterSpacing: 4, textAlign: "center" })
const $compactCode: ThemedStyle<TextStyle> = () => ({ letterSpacing: 2, textAlign: textStart })
const $hint: ThemedStyle<TextStyle> = ({ colors }) => ({
  color: colors.textDim,
  textAlign: "center",
})
const $share: ThemedStyle<ViewStyle> = () => ({ alignSelf: "stretch", minHeight: 48 })
