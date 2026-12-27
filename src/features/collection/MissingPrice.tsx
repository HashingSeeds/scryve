import type { TextStyle } from "react-native"
import { useMMKVBoolean } from "react-native-mmkv"

import { Text, type TextProps } from "@/components/Text"
import { formatCurrency, separator } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { storage } from "@/utils/storage"

import { otherStorePrice } from "./cardPricing"
import { STORES } from "./systemCapabilities"

const HIDE_OTHER_STORES_KEY = "collection.hideOtherStorePrices"

export function useHideOtherStores() {
  const [hidden = false, setHidden] = useMMKVBoolean(HIDE_OTHER_STORES_KEY, storage)
  return [hidden, setHidden] as const
}

interface UnpricedCopy {
  game: string
  printingId: string
  finish: string
  quantity?: number
}

function missingPrice({ game, printingId, finish, quantity = 1 }: UnpricedCopy, hidden = false) {
  const other = hidden ? undefined : otherStorePrice(game, printingId, finish)
  if (!other) return { text: translate("decks:collection.noPrice") }
  const price = formatCurrency(other.cents * quantity, "USD")
  const store = STORES[other.store]
  return {
    text: translate("decks:collection.otherStorePrice", { price, store }),
    stacked: `${price}\n${store}`,
  }
}

export function MissingPrice({
  game,
  printingId,
  finish,
  quantity,
  stacked,
  style,
  ...rest
}: UnpricedCopy & { stacked?: boolean } & Omit<TextProps, "text" | "tx" | "tone">) {
  const { theme } = useAppTheme()
  const [hidden] = useHideOtherStores()
  const shown = missingPrice({ game, printingId, finish, quantity }, hidden)
  return (
    <Text
      {...rest}
      style={[
        { color: shown.stacked ? theme.colors.warning : theme.colors.textDim },
        stacked && $stacked,
        style,
      ]}
      text={(stacked && shown.stacked) || shown.text}
    />
  )
}

// why: the price leads so a one-line row that runs out of room never cuts off the store's name.
export function UnpricedDetail({
  detail,
  ...copy
}: UnpricedCopy & Pick<TextProps, "size"> & { detail: string }) {
  return (
    <>
      <MissingPrice {...copy} />
      {detail ? `${separator("common:separator")}${detail}` : null}
    </>
  )
}

const $stacked: TextStyle = { textAlign: "right" }
