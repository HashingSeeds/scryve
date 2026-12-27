import type { TextStyle } from "react-native"

import { Text, type TextProps } from "@/components/Text"
import { formatCurrency, separator } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"

import { otherStorePrice, type CardPrice } from "./cardPricing"
import { otherStoresChoice, useOtherStores } from "./otherStores"
import { STORES } from "./systemCapabilities"

interface UnpricedCopy {
  game: string
  printingId: string
  finish: string
  quantity?: number
  /** why: what the total counts for these copies, by condition, so the row and the total agree. */
  countedCents?: number
}

/** why: another store's price always names the store, and shows nothing when the player hides those. */
export function cardPriceText({ cents, store }: CardPrice): string | undefined {
  const price = formatCurrency(cents, "USD")
  if (!store) return price
  if (otherStoresChoice() === "hide") return undefined
  return translate("decks:collection.otherStorePrice", { price, store: STORES[store] })
}

function missingPrice(
  { game, printingId, finish, quantity = 1, countedCents }: UnpricedCopy,
  hidden: boolean,
) {
  const other = hidden ? undefined : otherStorePrice(game, printingId, finish)
  if (!other) return { text: translate("decks:collection.noPrice") }
  const price = formatCurrency(countedCents || other.cents * quantity, "USD")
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
  countedCents,
  stacked,
  style,
  ...rest
}: UnpricedCopy & { stacked?: boolean } & Omit<TextProps, "text" | "tx" | "tone">) {
  const { theme } = useAppTheme()
  const { choice } = useOtherStores()
  const shown = missingPrice(
    { game, printingId, finish, quantity, countedCents },
    choice === "hide",
  )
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
