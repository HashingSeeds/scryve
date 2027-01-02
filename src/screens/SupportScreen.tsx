import { type ReactNode, useState } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { Platform, Pressable, View } from "react-native"

import { Button } from "@/components/Button"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { Text } from "@/components/Text"
import { FeedbackLayout } from "@/features/feedback/FeedbackLayout"
import { type FeedbackOwnItem, feedbackStatusLabel } from "@/features/feedback/status"
import { matchingFixes, SUPPORT_FIXES, type SupportFix } from "@/features/feedback/supportItems"
import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

const CHEVRON = "›"
const SHOWN_MESSAGES = 5
// why: a web purchase has no store receipt, so there is nothing to restore there.
const AVAILABLE_FIXES = SUPPORT_FIXES.filter((fix) => fix !== "restore" || Platform.OS !== "web")

export interface SupportScreenProps {
  message: string
  composer?: (fixes: ReactNode) => ReactNode
  feedback: readonly FeedbackOwnItem[]
  fixResult?: { fix: SupportFix; text: string }
  fixesFirst: boolean
  deleteFailed: boolean
  onBack: () => void
  onFix: (fix: SupportFix) => void
  onOpen: (item: FeedbackOwnItem) => void
  onDeleteAll: () => void
}

export function SupportScreen({
  message,
  composer,
  feedback,
  fixResult,
  fixesFirst,
  deleteFailed,
  onBack,
  onFix,
  onOpen,
  onDeleteAll,
}: SupportScreenProps) {
  const { themed } = useAppTheme()
  const [showAll, setShowAll] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const typed = Boolean(message.trim())
  const matches = matchingFixes(message)
  const rows = (fixes: readonly SupportFix[]) => (
    <View>
      {fixes.map((fix) => (
        <SupportRow
          key={fix}
          title={translate(`feedback:fixes.${fix}.title`)}
          detail={fixResult?.fix === fix ? fixResult.text : undefined}
          onPress={() => onFix(fix)}
        />
      ))}
    </View>
  )
  const quickFixes = (
    <View>
      <Text tx="feedback:support.fixes" preset="subheading" accessibilityRole="header" />
      {rows(AVAILABLE_FIXES)}
    </View>
  )
  return (
    <FeedbackLayout title={translate("account:support.title")} onBack={onBack}>
      {composer?.(
        matches.length ? rows(AVAILABLE_FIXES.filter((fix) => matches.includes(fix))) : null,
      )}
      {typed ? null : (
        <View style={themed($sections)}>
          {fixesFirst ? quickFixes : null}
          {feedback.length ? (
            <View>
              <Text
                tx="feedback:support.yourFeedback"
                preset="subheading"
                accessibilityRole="header"
              />
              {(showAll ? feedback : feedback.slice(0, SHOWN_MESSAGES)).map((item) => (
                <SupportRow
                  key={item._id}
                  title={item.body}
                  status={feedbackStatusLabel(item)}
                  unread={item.unread}
                  onPress={() => onOpen(item)}
                />
              ))}
              {feedback.length > SHOWN_MESSAGES && !showAll ? (
                <SupportRow
                  title={translate("feedback:support.showAll", { count: feedback.length })}
                  onPress={() => setShowAll(true)}
                />
              ) : null}
            </View>
          ) : null}
          {fixesFirst ? null : quickFixes}
          {feedback.length ? (
            <View style={themed($delete)}>
              <Button tx="feedback:mine.deleteAll" onPress={() => setConfirming(true)} />
              <Text tx="feedback:mine.deleteHint" size="xs" tone="dim" />
              {deleteFailed ? (
                <Text tx="feedback:mine.deleteFailed" size="xs" accessibilityRole="alert" />
              ) : null}
            </View>
          ) : null}
        </View>
      )}
      <ConfirmDialog
        visible={confirming}
        title={translate("feedback:mine.deleteConfirmTitle")}
        message={translate("feedback:mine.deleteConfirmBody")}
        confirmText={translate("feedback:mine.delete")}
        cancelText={translate("common:cancel")}
        destructive
        backdropAccessibilityLabel={translate("common:cancel")}
        onConfirm={() => {
          setConfirming(false)
          onDeleteAll()
        }}
        onClose={() => setConfirming(false)}
      />
    </FeedbackLayout>
  )
}

function SupportRow({
  title,
  detail,
  status,
  unread = false,
  onPress,
}: {
  title: string
  detail?: string
  status?: string
  unread?: boolean
  onPress: () => void
}) {
  const { themed } = useAppTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={joinParts([
        title,
        detail,
        unread ? translate("feedback:mine.unread") : undefined,
        status,
      ])}
      onPress={onPress}
      style={({ pressed }) => [themed($row), pressed && $pressed]}
    >
      <View style={$rowText}>
        <Text text={title} weight="medium" numberOfLines={status ? 1 : undefined} />
        {detail ? (
          <Text text={detail} size="xs" tone="dim" accessibilityLiveRegion="polite" />
        ) : null}
      </View>
      {status ? (
        <Text
          text={status}
          size="xs"
          weight={unread ? "bold" : "normal"}
          style={themed(unread ? $unread : $read)}
        />
      ) : null}
      <Text text={CHEVRON} tone="dim" />
    </Pressable>
  )
}

const $sections: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xl,
  marginTop: spacing.sm,
})
const $row: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 52,
  paddingVertical: spacing.sm,
  borderBottomWidth: 1,
  borderColor: colors.separator,
})
const $rowText: ViewStyle = { flex: 1 }
const $pressed: ViewStyle = { opacity: 0.6 }
const $unread: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.tint })
const $read: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.textDim })
const $delete: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
