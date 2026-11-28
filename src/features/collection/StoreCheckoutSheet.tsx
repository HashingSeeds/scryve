import { useMemo, useRef, useState } from "react"
import { Linking, ScrollView, TouchableOpacity, View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"

import { Button } from "@/components/Button"
import { ChoiceButton } from "@/components/ChoiceButton"
import { Sheet } from "@/components/Sheet"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import type { DeckCard } from "@/features/decks/deckCards"
import { formatCopies, formatCurrency, formatDate, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { captureAnalytics } from "@/utils/analytics"

import { catalogPricesAsOf } from "./catalogSync"
import type { DeckOwnershipItem } from "./deckOwnership"
import { PrintingList } from "./PrintingList"
import {
  checkoutPrintings,
  planStoreCheckout,
  storePrintingCents,
  STORES,
  type CheckoutLine,
  type PrintingChoice,
  type Store,
  type StoreCheckout,
} from "./storeCheckout"

const STORE_IDS = Object.keys(STORES) as Store[]
const BASES = ["deck", "cheapest"] as const

function totalText(plan: StoreCheckout) {
  const total = formatCurrency(plan.totalCents, "USD")
  return plan.unpricedCount > 0
    ? translate("decks:checkout.totalUnpriced", { total, count: plan.unpricedCount })
    : total
}

function lineDetail(line: CheckoutLine, store: Store) {
  if (line.problem === "unknown_card") return translate("decks:checkout.unknownCard")
  if (line.problem === "not_sold")
    return translate("decks:checkout.notSold", { store: STORES[store] })
  return line.printing
    ? joinParts([line.printing.setCode.toUpperCase(), `#${line.printing.collectorNumber}`])
    : undefined
}

export function StoreCheckoutSheet({
  visible,
  game,
  items,
  choice,
  onChoiceChange,
  onOpenCard,
  onClose,
}: {
  visible: boolean
  game: string
  items: readonly DeckOwnershipItem[]
  choice: PrintingChoice
  onChoiceChange: (choice: PrintingChoice) => void
  onOpenCard: (card: DeckCard) => void
  onClose: () => void
}) {
  const { themed } = useAppTheme()
  const [store, setStore] = useState<Store>("tcgplayer")
  const [picking, setPicking] = useState<CheckoutLine>()
  // why: iOS can't present the card's sheet while this one is still dismissing, so the card opens once this one is gone.
  const cardToOpen = useRef<DeckCard>(undefined)
  const plans = useMemo(
    () => (visible ? STORE_IDS.map((id) => planStoreCheckout(game, items, id, choice)) : []),
    [visible, game, items, choice],
  )
  const plan = plans.find((candidate) => candidate.store === store)
  const asOf = visible ? catalogPricesAsOf(game) : undefined
  // why: cards the store can't fill come first, so they show without scrolling.
  const lines = [...(plan?.lines ?? [])].sort(
    (a, b) => Number(Boolean(b.problem)) - Number(Boolean(a.problem)),
  )
  const problemCount = lines.filter((line) => line.problem).length

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      onDismissed={() => {
        setPicking(undefined)
        const card = cardToOpen.current
        cardToOpen.current = undefined
        if (card) onOpenCard(card)
      }}
      testID="store-checkout-sheet"
    >
      {picking ? (
        <View style={themed($container)}>
          <View style={themed($pickHeader)}>
            <TextAction
              testID="store-checkout-back"
              tx="common:back"
              onPress={() => setPicking(undefined)}
            />
            <Text weight="medium" numberOfLines={1} style={$name} text={picking.item.name} />
          </View>
          <PrintingList
            game={game}
            printings={checkoutPrintings(game, picking.item)}
            selectedPrintingId={picking.printing?.printingId}
            disabled={(printing) => printing.tcgplayerId === undefined}
            priceCents={(printing) => storePrintingCents(game, printing.printingId, "tcgplayer")}
            onPick={(printing) => {
              onChoiceChange({
                ...choice,
                picks: new Map(choice.picks).set(picking.item.cardId, printing.printingId),
              })
              setPicking(undefined)
            }}
          />
        </View>
      ) : (
        <View style={themed($container)}>
          <Text preset="subheading" tx="decks:collection.buyMissing" />
          <View style={themed($stores)}>
            {plans.map((candidate) => (
              <ChoiceButton
                key={candidate.store}
                testID={`store-checkout-${candidate.store}`}
                text={STORES[candidate.store]}
                detail={totalText(candidate)}
                selected={candidate.store === store}
                onPress={() => setStore(candidate.store)}
              />
            ))}
          </View>
          <Text
            size="xs"
            tone="dim"
            text={joinParts([
              translate("decks:checkout.beforeShipping"),
              asOf !== undefined &&
                translate("decks:checkout.pricesFrom", {
                  date: formatDate(asOf, { month: "short", day: "numeric" }),
                }),
              store === "tcgplayer"
                ? translate("decks:checkout.optimize", { store: STORES.tcgplayer })
                : translate("decks:checkout.storePicks", { store: STORES[store] }),
            ])}
          />
          {store === "tcgplayer" ? (
            <View style={themed($bases)}>
              {BASES.map((base) => (
                <ChoiceButton
                  key={base}
                  compact
                  testID={`store-checkout-base-${base}`}
                  tx={base === "deck" ? "decks:checkout.deckPrintings" : "decks:checkout.cheapest"}
                  selected={choice.base === base}
                  onPress={() => onChoiceChange({ base, picks: new Map() })}
                />
              ))}
            </View>
          ) : null}
          {lines.length > 0 ? (
            <ScrollView
              style={themed($sheetScroll)}
              contentContainerStyle={themed($sheetScrollContent)}
            >
              {lines.map((line) => {
                const { item, problem, printing, unitCents } = line
                const detail = lineDetail(line, store)
                const row = (
                  <>
                    <Text
                      size="sm"
                      tone="dim"
                      style={$quantity}
                      text={formatCopies(item.missing)}
                    />
                    <View style={$name}>
                      <Text weight="medium" numberOfLines={1} text={item.name} />
                      {detail ? <Text size="xs" tone="dim" text={detail} /> : null}
                    </View>
                    {unitCents !== undefined ? (
                      <Text
                        size="sm"
                        style={$price}
                        text={formatCurrency(unitCents * item.missing, "USD")}
                      />
                    ) : null}
                  </>
                )
                if (!problem && !printing) {
                  return (
                    <View key={item.cardId} style={themed($line)}>
                      {row}
                    </View>
                  )
                }
                return (
                  <TouchableOpacity
                    key={item.cardId}
                    testID={`store-checkout-line-${item.cardId}`}
                    accessibilityRole="button"
                    accessibilityHint={translate(
                      problem ? "decks:checkout.openCard" : "decks:checkout.choosePrinting",
                    )}
                    style={themed($line)}
                    onPress={() => {
                      if (!problem) {
                        setPicking(line)
                        return
                      }
                      cardToOpen.current = item.card
                      onClose()
                    }}
                  >
                    {row}
                  </TouchableOpacity>
                )
              })}
            </ScrollView>
          ) : null}
          {plan ? (
            <Button
              testID="store-checkout-open"
              preset="primary"
              disabled={!plan.url}
              text={translate("decks:checkout.open", {
                store: STORES[store],
                count: plan.cardCount,
              })}
              onPress={() => {
                if (!plan.url) return
                captureAnalytics("store_checkout_opened", {
                  store,
                  card_count: plan.cardCount,
                  problem_count: problemCount,
                  estimate_cents: plan.totalCents,
                  printings: choice.base,
                  picked_count: store === "tcgplayer" ? choice.picks.size : 0,
                })
                const base = choice.base
                // why: a launch that fails keeps the picks for the next try.
                void Linking.openURL(plan.url).then(
                  () => onChoiceChange({ base, picks: new Map() }),
                  () => undefined,
                )
                onClose()
              }}
            />
          ) : null}
        </View>
      )}
    </Sheet>
  )
}

const $container: ThemedStyle<ViewStyle> = ({ spacing }) => ({ flexShrink: 1, gap: spacing.sm })
const $stores: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $bases: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.xs,
})
const $pickHeader: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
})
const $line: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 44,
  paddingVertical: spacing.xs,
})
const $quantity: TextStyle = { minWidth: 24 }
const $name: ViewStyle & TextStyle = { flexShrink: 1, flexGrow: 1 }
const $price: TextStyle = { flexShrink: 0 }
