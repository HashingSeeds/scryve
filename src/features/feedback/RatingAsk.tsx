import { useEffect, useState } from "react"
import type { TextStyle, ViewProps, ViewStyle } from "react-native"
import { Linking, Pressable, ScrollView, View } from "react-native"
import * as StoreReview from "expo-store-review"

import { Button } from "@/components/Button"
import { PressableIcon } from "@/components/Icon"
import { Sheet } from "@/components/Sheet"
import { Text } from "@/components/Text"
import { TESTIMONIALS, type Testimonial } from "@/content/testimonials"
import { openStoreReviewPage } from "@/features/updates/storePage"
import { formatDate, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { captureAnalytics } from "@/utils/analytics"
import { answerRatingAsk, canAskForRating, type RatingAnswer } from "@/utils/storeReview"

const QUOTE_WIDTH = 280
const POSTED_ON: Intl.DateTimeFormatOptions = { dateStyle: "medium" }

function answer(choice: RatingAnswer) {
  answerRatingAsk(choice)
  captureAnalytics("rating_ask", { step: choice })
}

async function rateScryve() {
  try {
    if (await StoreReview.isAvailableAsync()) await StoreReview.requestReview()
    else openStoreReviewPage()
  } catch {
    openStoreReviewPage()
  }
}

export function RatingAskRow({
  onOpen,
  onLayout,
  separated = false,
}: {
  onOpen: () => void
  onLayout?: ViewProps["onLayout"]
  separated?: boolean
}) {
  const { theme, themed } = useAppTheme()
  const [due, setDue] = useState(() => canAskForRating())
  useEffect(() => {
    if (due) captureAnalytics("rating_ask", { step: "shown" })
  }, [due])
  if (!due) return null
  return (
    <View style={[$row, separated && themed($separatedRow)]} onLayout={onLayout}>
      <Pressable
        testID="rating-ask-row"
        accessibilityRole="button"
        style={themed($open)}
        onPress={() => {
          captureAnalytics("rating_ask", { step: "opened" })
          onOpen()
        }}
      >
        <Text size="xs" tone="dim" style={$shrink} tx="feedback:rating.row" />
        <Text size="xs" weight="medium" style={themed($link)} tx="feedback:rating.rowAction" />
      </Pressable>
      <PressableIcon
        testID="rating-ask-dismiss"
        icon="x"
        size={16}
        color={theme.colors.textDim}
        accessibilityRole="button"
        accessibilityLabel={translate("feedback:rating.later")}
        containerStyle={$dismiss}
        onPress={() => {
          answer("later")
          setDue(false)
        }}
      />
    </View>
  )
}

export function RatingAskSheet({
  visible,
  onClose,
  onDismissed,
  onFeedback,
}: {
  visible: boolean
  onClose: () => void
  onDismissed?: () => void
  onFeedback?: () => void
}) {
  const { themed } = useAppTheme()
  return (
    <Sheet visible={visible} onClose={onClose} onDismissed={onDismissed} testID="rating-ask-sheet">
      <View style={themed($intro)}>
        <Text preset="heading" accessibilityRole="header" tx="feedback:rating.title" />
        <Text tone="dim" tx="feedback:rating.body" />
      </View>
      {TESTIMONIALS.length ? (
        <View style={themed($intro)}>
          <Text preset="subheading" accessibilityRole="header" tx="feedback:rating.quotes" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={themed($quotes)}>
              {TESTIMONIALS.map((quote) => (
                <Quote key={quote.url} quote={quote} />
              ))}
            </View>
          </ScrollView>
        </View>
      ) : null}
      <View style={themed($actions)}>
        <Button
          testID="rating-ask-rate"
          preset="primary"
          tx="feedback:rating.rate"
          onPress={() => {
            answer("rate")
            onClose()
            void rateScryve()
          }}
        />
        {onFeedback ? (
          <Button
            testID="rating-ask-feedback"
            tx="feedback:rating.feedback"
            onPress={() => {
              answer("feedback")
              onFeedback()
            }}
          />
        ) : null}
        <Button
          testID="rating-ask-later"
          tx="feedback:rating.later"
          onPress={() => {
            answer("later")
            onClose()
          }}
        />
      </View>
    </Sheet>
  )
}

function Quote({ quote }: { quote: Testimonial }) {
  const { themed } = useAppTheme()
  return (
    <Pressable
      accessibilityRole="link"
      style={themed($quote)}
      onPress={() => Linking.openURL(quote.url).catch(() => undefined)}
    >
      <View>
        <Text size="sm" weight="medium" numberOfLines={1} text={quote.name} />
        {quote.handle ? <Text size="xs" tone="dim" numberOfLines={1} text={quote.handle} /> : null}
      </View>
      <Text size="sm" text={quote.text} />
      <Text
        size="xxs"
        tone="dim"
        text={joinParts([formatDate(new Date(quote.isoDate), POSTED_ON), quote.source])}
      />
    </Pressable>
  )
}

const $shrink: TextStyle = { flexShrink: 1 }
const $dismiss: ViewStyle = {
  minWidth: 44,
  minHeight: 44,
  alignItems: "center",
  justifyContent: "center",
}
const $row: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
}
const $separatedRow: ThemedStyle<ViewStyle> = ({ colors }) => ({
  borderTopWidth: 1,
  borderTopColor: colors.separator,
})
const $open: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  flexDirection: "row",
  flexWrap: "wrap",
  alignItems: "center",
  alignContent: "center",
  columnGap: spacing.xs,
  minHeight: 44,
})
const $link: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.brandText })
const $intro: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $quotes: ThemedStyle<ViewStyle> = ({ spacing }) => ({ flexDirection: "row", gap: spacing.sm })
const $quote: ThemedStyle<ViewStyle> = ({ colors, radius, spacing }) => ({
  width: QUOTE_WIDTH,
  gap: spacing.xs,
  padding: spacing.md,
  borderWidth: 1,
  borderColor: colors.separator,
  borderRadius: radius.xl,
})
const $actions: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
