import { useState } from "react"
import { View } from "react-native"
import type { ViewStyle } from "react-native"

import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { openUrl } from "@/utils/openUrl"

import { ensureCheckoutPricesFresh } from "./catalogSync"
import { tcgplayerCardUrl } from "./storeLinks"

export function NoPriceActions({
  game,
  printing,
  syncing,
}: {
  game: string
  printing: CatalogPrinting
  syncing: boolean
}) {
  const { themed } = useAppTheme()
  const [refreshed, setRefreshed] = useState<"latest" | "failed">()
  return (
    <View testID="no-price-actions" style={themed($actions)}>
      {syncing ? (
        <Text size="sm" tone="dim" tx="decks:checkout.refreshingPrices" />
      ) : refreshed === "latest" ? (
        <Text size="sm" tone="dim" tx="decks:collection.noPriceInLatest" />
      ) : (
        <TextAction
          testID="no-price-refresh"
          tx={
            refreshed === "failed"
              ? "decks:collection.refreshPricesFailed"
              : "decks:collection.refreshPrices"
          }
          onPress={() => {
            ensureCheckoutPricesFresh(game, true).then(
              () => setRefreshed("latest"),
              () => setRefreshed("failed"),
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
  )
}

const $actions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  columnGap: spacing.md,
})
