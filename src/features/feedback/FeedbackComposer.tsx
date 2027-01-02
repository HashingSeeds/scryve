import { useRef, useState, type ReactNode } from "react"
import type { ImageStyle, TextStyle, ViewStyle } from "react-native"
import { Image, Platform, View } from "react-native"
import { router, useNavigation } from "expo-router"
import * as Updates from "expo-updates"
import { useMutation } from "convex/react"
import { Trans } from "react-i18next"

import { Button } from "@/components/Button"
import { PressableIcon } from "@/components/Icon"
import { Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import { Switch } from "@/components/Toggle/Switch"
import { buildRuntimeIdentity } from "@/devtools/runtimeIdentity"
import { useAuthAccess } from "@/features/auth/AuthContext"
import { useConvexOnline } from "@/features/connected/useConvexOnline"
import { useLastingOffline } from "@/features/connected/useLastingOffline"
import {
  appVersion,
  captureBugReport,
  MAX_SCREENSHOTS,
  pickScreenshots,
  type BugScreenshot,
} from "@/features/feedback/bugReport"
import { feedbackErrorMessage } from "@/features/feedback/errors"
import { loadFeedbackKey } from "@/features/feedback/feedbackKey"
import { isAboutAccount } from "@/features/feedback/supportItems"
import { offerFeedbackReplies } from "@/features/notifications/prefs"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { api } from "../../../convex/_generated/api"

export function FeedbackComposer({
  message,
  onMessage,
  children,
}: {
  message: string
  onMessage: (message: string) => void
  children?: ReactNode
}) {
  const { themed } = useAppTheme()
  const navigation = useNavigation()
  const auth = useAuthAccess()
  const online = useConvexOnline()
  const showOffline = useLastingOffline(online)
  const submit = useMutation(api.feedback.submit)
  const [includeAccount, setIncludeAccount] = useState(false)
  const [screenshots, setScreenshots] = useState<BugScreenshot[]>([])
  const [busy, setBusy] = useState<"picking" | "sending">()
  const [error, setError] = useState<string>()
  // why: a retry after a failed send would otherwise upload the same screenshots to Sentry again.
  const uploaded = useRef<{ draft: string; eventId?: string }>(undefined)
  const body = message.trim()

  function uploadScreenshots() {
    if (!screenshots.length) return undefined
    const draft = [body, ...screenshots.map((shot) => shot.uri)].join("\n")
    if (uploaded.current?.draft !== draft)
      uploaded.current = { draft, eventId: captureBugReport({ body, screenshots }) }
    return uploaded.current.eventId
  }

  async function send() {
    if (!body || !online || busy) return
    setError(undefined)
    setBusy("sending")
    try {
      const key = await loadFeedbackKey()
      const sentryEventId = uploadScreenshots()
      const { updateId, gitSha } = buildRuntimeIdentity()
      const requestId = await submit({
        key,
        body,
        includeAccount: auth.isSignedIn && includeAccount,
        appVersion: appVersion(),
        platform: Platform.OS,
        ...(Updates.runtimeVersion ? { runtimeVersion: Updates.runtimeVersion } : {}),
        ...(updateId ? { updateId } : {}),
        ...(gitSha ? { commit: gitSha } : {}),
        ...(sentryEventId ? { sentryEventId } : {}),
      })
      onMessage("")
      setScreenshots([])
      setIncludeAccount(false)
      if (!navigation.isFocused()) return
      router.push(`/feedback/${requestId}`)
      offerFeedbackReplies()
    } catch (cause) {
      setError(feedbackErrorMessage(cause, translate("feedback:thread.sendFailed")))
    } finally {
      setBusy(undefined)
    }
  }

  async function addScreenshots() {
    setError(undefined)
    setBusy("picking")
    try {
      setScreenshots(await pickScreenshots(screenshots))
    } catch {
      setError(translate("feedback:compose.screenshotFailed"))
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <View style={themed($composer)}>
      <TextField
        testID="feedback-composer"
        placeholderTx="feedback:support.placeholder"
        multiline
        maxLength={2000}
        editable={busy !== "sending"}
        value={message}
        onChangeText={onMessage}
        style={$input}
      />
      {body ? (
        <>
          {children}
          {auth.isSignedIn && isAboutAccount(body) ? (
            <Text tx="feedback:compose.accountAsk" size="xs" accessibilityLiveRegion="polite" />
          ) : null}
          {auth.isSignedIn ? (
            <Switch
              testID="feedback-include-account"
              labelTx="feedback:compose.includeAccount"
              value={includeAccount}
              onValueChange={setIncludeAccount}
            />
          ) : null}
          <Button
            testID="feedback-send"
            preset="primary"
            tx={busy === "sending" ? "feedback:thread.sending" : "feedback:thread.send"}
            disabled={!online || busy !== undefined}
            onPress={() => void send()}
          />
          {error ? <Text text={error} size="xs" accessibilityRole="alert" /> : null}
          {showOffline ? (
            <Text tx="feedback:offline" size="xs" tone="dim" accessibilityRole="alert" />
          ) : null}
          {screenshots.length ? (
            <View style={themed($attachments)}>
              {screenshots.map((shot) => (
                <View key={shot.uri}>
                  <Image
                    source={{ uri: shot.uri }}
                    style={themed($thumbnail)}
                    accessibilityLabel={translate("feedback:compose.selectedScreenshot")}
                  />
                  <PressableIcon
                    icon="x"
                    size={12}
                    accessibilityRole="button"
                    accessibilityLabel={translate("feedback:compose.removeScreenshot")}
                    hitSlop={10}
                    disabled={busy !== undefined}
                    containerStyle={themed($remove)}
                    onPress={() => setScreenshots((shots) => shots.filter((each) => each !== shot))}
                  />
                </View>
              ))}
              <Text tx="feedback:compose.screenshotNotice" size="xs" tone="dim" />
            </View>
          ) : null}
          <Button
            testID="feedback-add-screenshot"
            tx="feedback:compose.addScreenshot"
            disabled={busy !== undefined || screenshots.length >= MAX_SCREENSHOTS}
            onPress={() => void addScreenshots()}
          />
          {auth.isSignedIn ? (
            <Text tx="feedback:compose.includeAccountHelper" size="xs" tone="dim" />
          ) : null}
          <Text size="xs" tone="dim">
            <Trans
              i18nKey="feedback:compose.notice"
              components={{
                privacy: (
                  <Text
                    size="xs"
                    accessibilityRole="link"
                    style={themed($link)}
                    onPress={() => router.push("/privacy")}
                  />
                ),
              }}
            />
          </Text>
        </>
      ) : null}
    </View>
  )
}

const $composer: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.sm })
const $input: TextStyle = { minHeight: 96, maxHeight: 240, textAlignVertical: "top" }
const $attachments: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  gap: spacing.xs,
})
const $thumbnail: ThemedStyle<ImageStyle> = ({ colors, radius }) => ({
  width: 56,
  height: 56,
  borderRadius: radius.sm,
  borderWidth: 1,
  borderColor: colors.border,
  backgroundColor: colors.surfaceRaised,
})
const $remove: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  position: "absolute",
  top: -6,
  end: -6,
  width: 20,
  height: 20,
  borderRadius: radius.full,
  alignItems: "center",
  justifyContent: "center",
  backgroundColor: colors.surfaceRaised,
  borderWidth: 1,
  borderColor: colors.background,
})
const $link: ThemedStyle<TextStyle> = ({ colors }) => ({
  color: colors.tint,
  textDecorationLine: "underline",
})
