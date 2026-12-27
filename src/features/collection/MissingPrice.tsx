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

function missingPrice({ game, printingId, finish, quantity = 1, countedCents }: UnpricedCopy) {
  const other = otherStorePrice(game, printingId, finish)
  return other && { ...other, cents: countedCents || other.cents * quantity }
}

type PriceTextProps = Omit<TextProps, "text" | "tx"> & { price?: CardPrice; stacked?: boolean }

export function PriceText({ price, stacked, style, ...rest }: PriceTextProps) {
  const { theme } = useAppTheme()
  useOtherStores()
  const text = price && cardPriceText(price)
  const store = text ? price?.store : undefined
  return (
    <Text
      {...rest}
      style={[
        !text && { color: theme.colors.textDim },
        store && { color: theme.colors.warning },
        store && stacked && $stacked,
        style,
      ]}
      text={
        price && store && stacked
          ? [formatCurrency(price.cents, "USD"), STORES[store]].join("\n")
          : (text ?? translate("decks:collection.noPrice"))
      }
    />
  )
}

export function MissingPrice({
  game,
  printingId,
  finish,
  quantity,
  countedCents,
  ...rest
}: UnpricedCopy & Omit<PriceTextProps, "price">) {
  return (
    <PriceText
      {...rest}
      price={missingPrice({ game, printingId, finish, quantity, countedCents })}
    />
  )
}

// why: the price leads so a one-line row that runs out of room never cuts off the store's name.
export function PricedDetail({
  price,
  detail,
  size,
}: Pick<PriceTextProps, "price" | "size"> & { detail: string }) {
  return (
    <>
      <PriceText size={size} price={price} />
      {detail ? `${separator("common:separator")}${detail}` : null}
    </>
  )
}

export function UnpricedDetail({
  detail,
  size,
  ...copy
}: UnpricedCopy & Pick<TextProps, "size"> & { detail: string }) {
  return <PricedDetail price={missingPrice(copy)} size={size} detail={detail} />
}

const $stacked: TextStyle = { textAlign: "right" }
