import { useState } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { Keyboard, Pressable, View } from "react-native"
import Svg, { Path } from "react-native-svg"

import { Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import { FeedbackLayout } from "@/features/feedback/FeedbackLayout"
import { feedbackStatusLabel, type FeedbackThread } from "@/features/feedback/status"
import { formatDate, formatTime, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { decorativeSvgProps } from "@/utils/decorativeSvgProps"

export interface FeedbackConversationScreenProps {
  thread: FeedbackThread | null | undefined
  draft: string
  outgoing?: string
  online: boolean
  showOffline: boolean
  error?: string
  update?: { label: string; onPress: () => void }
  onDraft: (draft: string) => void
  onSend: () => void
  onLinkAccount: () => void
  onSignIn: () => void
  onBack: () => void
}

export function FeedbackConversationScreen({
  thread,
  draft,
  outgoing,
  online,
  showOffline,
  error,
  update,
  onDraft,
  onSend,
  onLinkAccount,
  onSignIn,
  onBack,
}: FeedbackConversationScreenProps) {
  const { themed } = useAppTheme()
  const request = thread?.request
  const messages = thread?.messages ?? []
  const lastFromPlayer = messages.findLast((message) => message.from === "player")
  const lastFix = messages.findLast((message) => message.auto === "fixed")
  const canSend = Boolean(draft.trim()) && online && outgoing === undefined && Boolean(request)
  // why: iOS keeps a multiline field's height when its text changes from outside, so the field is rebuilt when a send clears it or a failed send restores it, keeping the keyboard only if it was up.
  const [field, setField] = useState({ build: 0, typed: draft, focused: false })
  if (draft !== field.typed)
    setField({ build: field.build + 1, typed: draft, focused: Keyboard.isVisible() })

  return (
    <FeedbackLayout
      title={translate("feedback:support.yourFeedback")}
      heading={false}
      chat
      onBack={onBack}
      footer={
        thread === null ? undefined : (
          <>
            {error ? <Text text={error} accessibilityRole="alert" size="xs" /> : null}
            <View style={themed($composer)}>
              <TextField
                key={field.build}
                autoFocus={field.focused}
                dismissButton={false}
                testID="feedback-reply"
                placeholderTx="feedback:thread.reply"
                multiline
                maxLength={2000}
                value={draft}
                onChangeText={(typed) => {
                  setField((current) => ({ ...current, typed }))
                  onDraft(typed)
                }}
                containerStyle={$grow}
                inputWrapperStyle={$inputWrapper}
                style={$input}
              />
              <SendButton disabled={!canSend} onPress={onSend} />
            </View>
          </>
        )
      }
    >
      {thread === null ? <Text tx="feedback:thread.missing" tone="dim" /> : null}
      {request ? (
        <>
          <Message
            from="player"
            body={request.body}
            at={request.createdAt}
            status={!outgoing && !lastFromPlayer ? "sent" : undefined}
          />
          {messages.map((message) =>
            message.auto ? (
              <AutomatedUpdate
                key={message._id}
                auto={message.auto}
                kind={request.kind}
                at={message.createdAt}
                update={message === lastFix ? update : undefined}
              />
            ) : (
              <Message
                key={message._id}
                from={message.from}
                body={message.body}
                at={message.createdAt}
                status={!outgoing && message === lastFromPlayer ? "sent" : undefined}
              />
            ),
          )}
        </>
      ) : null}
      {outgoing !== undefined ? <Message from="player" body={outgoing} status="sending" /> : null}
      {request && !outgoing ? (
        <AccountStatus request={request} onLinkAccount={onLinkAccount} onSignIn={onSignIn} />
      ) : null}
      {showOffline ? <OfflineNote /> : null}
    </FeedbackLayout>
  )
}

function AutomatedUpdate({
  auto,
  kind,
  at,
  update,
}: {
  auto: "tracked" | "fixed"
  kind: FeedbackThread["request"]["kind"]
  at: number
  update?: FeedbackConversationScreenProps["update"]
}) {
  const { themed } = useAppTheme()
  return (
    <View style={themed($update)}>
      <View style={$grow}>
        <Text
          text={feedbackStatusLabel({ kind, status: auto })}
          weight="medium"
          style={auto === "fixed" ? themed($fixed) : undefined}
        />
        <Text
          text={auto === "tracked" ? translate("feedback:thread.trackedHint") : messageTime(at)}
          size="xs"
          tone="dim"
        />
      </View>
      {update ? (
        <Pressable
          accessibilityRole="button"
          onPress={update.onPress}
          style={({ pressed }) => [$updateButton, pressed && $pressed]}
        >
          <Text text={update.label} size="xs" weight="bold" style={themed($team)} />
        </Pressable>
      ) : null}
    </View>
  )
}

function OfflineNote() {
  return (
    <Text tx="feedback:offline" size="xs" tone="dim" accessibilityRole="alert" style={$centered} />
  )
}

function Message({
  from,
  body,
  at,
  status,
}: {
  from: "player" | "team"
  body: string
  at?: number
  status?: "sending" | "sent"
}) {
  const { themed } = useAppTheme()
  const mine = from === "player"
  const meta = joinParts([
    translate(mine ? "feedback:thread.you" : "feedback:thread.matt"),
    at === undefined ? undefined : messageTime(at),
    status ? translate(`feedback:thread.${status}`) : undefined,
  ])
  return (
    <View style={[themed($message), mine ? themed($mine) : themed($theirs)]}>
      <Text text={body} />
      <Text text={meta} size="xxs" style={themed(mine ? $muted : $team)} />
    </View>
  )
}

function AccountStatus({
  request,
  onLinkAccount,
  onSignIn,
}: {
  request: FeedbackThread["request"]
  onLinkAccount: () => void
  onSignIn: () => void
}) {
  const { themed } = useAppTheme()
  if (request.linkedElsewhere)
    return <Text tx="feedback:thread.linkedElsewhere" size="xs" tone="dim" />
  if (request.linked) return <Text tx="feedback:thread.linked" size="xs" tone="dim" />
  return (
    <Text size="xs" tone="dim">
      {translate("feedback:thread.notLinked")}{" "}
      <Text
        size="xs"
        accessibilityRole="link"
        style={themed($link)}
        tx={request.canLink ? "feedback:thread.includeAccount" : "feedback:thread.signInToSync"}
        onPress={request.canLink ? onLinkAccount : onSignIn}
      />
    </Text>
  )
}

function messageTime(at: number) {
  if (new Date(at).toDateString() === new Date().toDateString()) return formatTime(at)
  return formatDate(at, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
}

function SendButton({ disabled, onPress }: { disabled: boolean; onPress: () => void }) {
  const { theme, themed } = useAppTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={translate("feedback:thread.send")}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [themed($sendButton), disabled && $disabled, pressed && $pressed]}
    >
      <Svg
        width={20}
        height={20}
        viewBox="0 0 24 24"
        {...decorativeSvgProps({ accessible: false })}
      >
        <Path
          d="M12 19V5M5 12l7-7 7 7"
          stroke={theme.colors.background}
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </Svg>
    </Pressable>
  )
}

const COMPOSER_BUTTON_SIZE = 40

const $grow: ViewStyle = { flex: 1 }
const $pressed: ViewStyle = { opacity: 0.7 }
const $disabled: ViewStyle = { opacity: 0.4 }
const $composer: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "flex-end",
  gap: spacing.xs,
})
const $inputWrapper: ViewStyle = { minHeight: COMPOSER_BUTTON_SIZE }
/** why: iOS draws multiline text at the top of its input, so the input hugs its lines (no minimum height) and centers instead. */
const $input: TextStyle = { alignSelf: "center", minHeight: 0, maxHeight: 120 }
const $sendButton: ThemedStyle<ViewStyle> = ({ colors }) => ({
  width: COMPOSER_BUTTON_SIZE,
  height: COMPOSER_BUTTON_SIZE,
  borderRadius: COMPOSER_BUTTON_SIZE / 2,
  alignItems: "center",
  justifyContent: "center",
  backgroundColor: colors.text,
})
const $update: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingVertical: spacing.sm,
  borderTopWidth: 1,
  borderBottomWidth: 1,
  borderColor: colors.separator,
})
const $updateButton: ViewStyle = { minHeight: 44, justifyContent: "center" }
const $fixed: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.success })
const $message: ThemedStyle<ViewStyle> = ({ spacing, radius }) => ({
  maxWidth: "85%",
  gap: spacing.xxs,
  paddingHorizontal: spacing.sm,
  paddingVertical: spacing.xs,
  borderRadius: radius.xl,
})
const $mine: ThemedStyle<ViewStyle> = ({ colors }) => ({
  alignSelf: "flex-end",
  backgroundColor: colors.surfaceRaised,
})
const $theirs: ThemedStyle<ViewStyle> = ({ colors }) => ({
  alignSelf: "flex-start",
  borderWidth: 1,
  borderColor: colors.separator,
})
const $team: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.tint })
const $muted: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.textDim })
const $centered: TextStyle = { textAlign: "center" }
const $link: ThemedStyle<TextStyle> = ({ colors }) => ({
  color: colors.tint,
  textDecorationLine: "underline",
})
