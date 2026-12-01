import type { ViewStyle } from "react-native"
import { View } from "react-native"

import { Button } from "@/components/Button"
import { DialogCard } from "@/components/DialogCard"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { decideCollectionClaim, useCollectionClaim } from "./collectionClaim"

export function CollectionClaimPrompt() {
  const { themed } = useAppTheme()
  const claim = useCollectionClaim()
  if (!claim) return null
  return (
    <DialogCard
      visible
      onClose={() => decideCollectionClaim(claim, "later")}
      backdropTestID="claim-cards-backdrop"
      backdropAccessibilityLabel={translate("decks:collection.claim.later")}
      dialogTestID="claim-cards-dialog"
      dialogAccessibilityRole="alert"
      accessibilityViewIsModal
    >
      <View style={themed($header)}>
        <Text preset="subheading" tx="decks:collection.claim.title" />
        <Text size="xs" tone="dim" tx="decks:collection.claim.body" />
      </View>
      <View style={themed($actions)}>
        <Button
          testID="claim-cards-add"
          preset="primary"
          text={translate("decks:collection.claim.add", { count: claim.cards })}
          style={$button}
          onPress={() => decideCollectionClaim(claim, "add")}
        />
        <Button
          testID="claim-cards-keep"
          tx="decks:collection.claim.keep"
          style={$button}
          onPress={() => decideCollectionClaim(claim, "keep")}
        />
        <TextAction
          testID="claim-cards-later"
          tx="decks:collection.claim.later"
          style={$later}
          onPress={() => decideCollectionClaim(claim, "later")}
        />
      </View>
    </DialogCard>
  )
}

const $header: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xxs })
const $actions: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $button: ViewStyle = { minHeight: 48 }
const $later: ViewStyle = { alignSelf: "center" }
