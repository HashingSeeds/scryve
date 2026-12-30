import { useState } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { ScrollView, View } from "react-native"

import { Button } from "@/components/Button"
import { DialogCard } from "@/components/DialogCard"
import { List } from "@/components/List"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { useAuthAccess } from "@/features/auth/AuthContext"
import { formatCopies, formatList } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { decideCollectionClaim, useCollectionClaim } from "./collectionClaim"
import { decideToBuyClaim, type ToBuyClaim, useToBuyClaim } from "./toBuyStore"

const PREVIEW_CARDS = 3
const ROW_HEIGHT = 24
const LIST_MAX_HEIGHT = 220

export function CollectionClaimPrompt() {
  const cards = useCollectionClaim()
  const toBuyClaim = useToBuyClaim()
  const toBuy = cards ? undefined : toBuyClaim
  const { themed } = useAppTheme()
  const { authVisible, authDismissing } = useAuthAccess()
  // why: iOS drops a Modal that opens while the sign-in sheet is still closing.
  if ((!cards && !toBuy) || authVisible || authDismissing) return null
  const later = () => {
    if (cards) decideCollectionClaim(cards, "later")
    else if (toBuy) decideToBuyClaim(toBuy, "later")
  }
  // why: one dialog asks both in turn, since iOS drops a Modal that opens while another closes.
  return (
    <DialogCard
      visible
      onClose={later}
      backdropTestID="claim-cards-backdrop"
      backdropAccessibilityLabel={translate("decks:collection.claim.later")}
      dialogTestID={cards ? "claim-cards-dialog" : "claim-to-buy-dialog"}
      dialogAccessibilityRole="alert"
      accessibilityViewIsModal
    >
      {toBuy ? (
        <ToBuyQuestion key={toBuy.scope} claim={toBuy} />
      ) : cards ? (
        <>
          <View style={themed($header)}>
            <Text preset="subheading" tx="decks:collection.claim.title" />
            <Text size="xs" tone="dim" tx="decks:collection.claim.body" />
          </View>
          <View style={themed($actions)}>
            <Button
              testID="claim-cards-add"
              preset="primary"
              text={translate("decks:collection.claim.add", { count: cards.cards })}
              style={$button}
              onPress={() => decideCollectionClaim(cards, "add")}
            />
            <Button
              testID="claim-cards-keep"
              tx="decks:collection.claim.keep"
              style={$button}
              onPress={() => decideCollectionClaim(cards, "keep")}
            />
          </View>
        </>
      ) : null}
      <TextAction
        testID="claim-cards-later"
        tx="decks:collection.claim.later"
        style={$later}
        onPress={later}
      />
    </DialogCard>
  )
}

function ToBuyQuestion({ claim }: { claim: ToBuyClaim }) {
  const { themed } = useAppTheme()
  const [open, setOpen] = useState(false)
  const count = claim.entries.reduce((sum, { entry }) => sum + entry.quantity, 0)
  return (
    <>
      <ScrollView style={$shrink} contentContainerStyle={themed($header)}>
        <Text preset="subheading" tx="decks:collection.toBuyClaim.title" />
        <Text
          size="xs"
          tone="dim"
          text={translate("decks:collection.toBuyClaim.body", { count })}
        />
        {open ? null : (
          <Text
            size="sm"
            style={themed($preview)}
            text={formatList(claim.entries.slice(0, PREVIEW_CARDS).map(({ entry }) => entry.name))}
          />
        )}
        {!open && claim.entries.length > PREVIEW_CARDS ? (
          <TextAction
            testID="claim-to-buy-see-all"
            tx="decks:collection.toBuyClaim.seeAll"
            onPress={() => setOpen(true)}
          />
        ) : null}
      </ScrollView>
      {open ? (
        <View
          style={[
            $shrink,
            { height: Math.min(LIST_MAX_HEIGHT, claim.entries.length * ROW_HEIGHT) },
          ]}
        >
          <List
            testID="claim-to-buy-list"
            data={claim.entries}
            keyExtractor={({ game, entry }) => `${game}:${entry.id}`}
            estimatedItemSize={ROW_HEIGHT}
            renderItem={({ item: { entry } }) => (
              <View style={themed($row)}>
                <Text size="sm" numberOfLines={1} style={$name} text={entry.name} />
                <Text size="sm" tone="dim" text={formatCopies(entry.quantity)} />
              </View>
            )}
          />
        </View>
      ) : null}
      <View style={themed($actions)}>
        <Button
          testID="claim-to-buy-add"
          preset="primary"
          text={translate("decks:collection.claim.add", { count })}
          style={$button}
          onPress={() => decideToBuyClaim(claim, "add")}
        />
        <Button
          testID="claim-to-buy-new"
          tx="decks:collection.toBuyClaim.startNew"
          style={$button}
          onPress={() => decideToBuyClaim(claim, "keep")}
        />
      </View>
    </>
  )
}

const $header: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xxs })
const $preview: ThemedStyle<TextStyle> = ({ spacing }) => ({ marginTop: spacing.sm })
const $shrink: ViewStyle = { flexShrink: 1, flexGrow: 0 }
const $actions: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $row: ThemedStyle<ViewStyle> = ({ spacing }) => ({ flexDirection: "row", gap: spacing.sm })
const $name: TextStyle = { flex: 1 }
const $button: ViewStyle = { minHeight: 48 }
const $later: ViewStyle = { alignSelf: "center" }
