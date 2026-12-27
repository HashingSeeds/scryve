import { useState } from "react"
import { View } from "react-native"
import type { ViewStyle } from "react-native"

import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { formatCurrency } from "@/i18n/format"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { openUrl } from "@/utils/openUrl"

import { otherStorePrice } from "./cardPricing"
import { ensureCheckoutPricesFresh } from "./catalogSync"
import { useOtherStores } from "./otherStores"
import { tcgplayerCardUrl } from "./storeLinks"
import { STORES } from "./systemCapabilities"

export function NoPriceActions({
  game,
  printing,
  finish,
  syncing,
}: {
  game: string
  printing: CatalogPrinting
  finish: string
  syncing: boolean
}) {
  const { themed, theme } = useAppTheme()
  const [refresh, setRefresh] = useState<"pending" | "latest" | "failed">()
  const { choice, choose } = useOtherStores()
  const hidden = choice === "hide"
  const other = otherStorePrice(game, printing.printingId, finish)
  return (
    <View testID="no-price-actions">
      {other ? (
        <View style={!hidden && themed($notice)}>
          {hidden ? null : (
            <Text
              testID="other-store-notice"
              size="sm"
              style={{ color: theme.colors.warning }}
              tx={
                choice === "count"
                  ? "decks:collection.otherStoreCounted"
                  : "decks:collection.otherStoreNotice"
              }
              txOptions={{ store: STORES[other.store], price: formatCurrency(other.cents, "USD") }}
            />
          )}
          <TextAction
            testID="other-store-toggle"
            tx={hidden ? "decks:collection.showOtherStores" : "decks:collection.hideOtherStores"}
            onPress={() => choose(hidden ? "show" : "hide")}
          />
        </View>
      ) : null}
      <View style={themed($actions)}>
        {syncing || refresh === "pending" ? (
          <Text size="sm" tone="dim" tx="decks:checkout.refreshingPrices" />
        ) : refresh === "latest" ? (
          <Text size="sm" tone="dim" tx="decks:collection.noPriceInLatest" />
        ) : (
          <TextAction
            testID="no-price-refresh"
            tx={
              refresh === "failed"
                ? "decks:collection.refreshPricesFailed"
                : "decks:collection.refreshPrices"
            }
            onPress={() => {
              setRefresh("pending")
              ensureCheckoutPricesFresh(game, true).then(
                () => setRefresh("latest"),
                () => setRefresh("failed"),
              )
            }}
          />
        )}
        <TextAction
          testID="no-price-tcgplayer"
          tx="decks:collection.findPriceOnTcgplayer"
          onPress={() => void openUrl(tcgplayerCardUrl(printing, { game }))}
        />
      </View>
    </View>
  )
}

const $notice: ThemedStyle<ViewStyle> = ({ colors, spacing, radius }) => ({
  paddingHorizontal: spacing.sm,
  paddingTop: spacing.xs,
  borderRadius: radius.md,
  backgroundColor: colors.warningBackground,
})
const $actions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  columnGap: spacing.md,
})
