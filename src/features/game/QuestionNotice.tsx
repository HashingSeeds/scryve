import type { ViewStyle } from "react-native"
import { View } from "react-native"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { $dialogActions, $dialogButton } from "@/components/DialogCard"
import { Text } from "@/components/Text"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

/** why: `onRetry` marks a settled game whose next step failed, so the notice offers Try again and no way back to the game. */
export type QuestionNoticeContent = { message: string; onRetry?: () => void }

/** why: what the Finish current game question shows in place of its choices once it can't be answered. */
export function QuestionNotice({
  message,
  onRetry,
  onClose,
}: QuestionNoticeContent & { onClose: () => void }) {
  const { themed } = useAppTheme()
  return (
    <View style={themed($notice)}>
      {onRetry ? <Text tx="board:endGame.nextFailed" preset="subheading" /> : null}
      <AlertNote text={message} />
      <View style={themed($dialogActions)}>
        <Button
          testID="question-notice-close"
          tx="common:close"
          style={themed($dialogButton)}
          onPress={onClose}
        />
        {onRetry ? (
          <Button
            testID="question-notice-retry"
            tx="common:tryAgain"
            preset="primary"
            style={themed($dialogButton)}
            onPress={onRetry}
          />
        ) : null}
      </View>
    </View>
  )
}

const $notice: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.md })
