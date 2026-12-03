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
  checkoutStores,
  choosesPrinting,
  planStoreCheckout,
  storePrintingCents,
  storeSells,
  STORES,
  type CheckoutLine,
  NO_PICKS,
  NO_STORE_PICKS,
  type PrintingPicks,
  type Store,
  type StorePicks,
  type StoreCheckout,
} from "./storeCheckout"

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
  picks,
  onPicksChange,
  onOpenCard,
  onClose,
}: {
  visible: boolean
  game: string
  items: readonly DeckOwnershipItem[]
  picks: StorePicks
  // why: takes an update, so a cart launch that resolves late clears its own store's picks without undoing picks made since.
  onPicksChange: (update: (picks: StorePicks) => StorePicks) => void
  onOpenCard: (card: DeckCard) => void
  onClose: () => void
}) {
  const { themed } = useAppTheme()
  const [chosenStore, setStore] = useState<Store>("tcgplayer")
  const [picking, setPicking] = useState<{ line: CheckoutLine; store: Store }>()
  // why: iOS can't present the card's sheet while this one is still dismissing, so the card opens once this one is gone.
  const cardToOpen = useRef<DeckCard>(undefined)
  const plans = useMemo(
    () =>
      visible
        ? checkoutStores(game).map((id) => planStoreCheckout(game, items, id, picks[id]))
        : [],
    [visible, game, items, picks],
  )
  // why: a prices sync can drop Mana Pool while it's chosen, so the sheet falls back to the first store shown.
  const plan = plans.find((candidate) => candidate.store === chosenStore) ?? plans[0]
  const store = plan?.store ?? chosenStore
  const pickingLine = picking?.store === store ? picking.line : undefined
  const storePicks = picks[store] ?? NO_PICKS
  const setStorePicks = (next: PrintingPicks) =>
    onPicksChange((current) => ({ ...current, [store]: next }))
  const pickerPrintings = pickingLine ? checkoutPrintings(game, pickingLine.item) : []
  const pickerCents = new Map(
    pickerPrintings.map((printing) => [
      printing.printingId,
      storePrintingCents(game, printing.printingId, store),
    ]),
  )
  const asOf = visible ? catalogPricesAsOf(game) : undefined
  // why: cards the store can't fill come first, so they show without scrolling.
  const lines = [...(plan?.lines ?? [])].sort(
    (a, b) => Number(Boolean(b.problem)) - Number(Boolean(a.problem)),
  )
  const problemCount = lines.filter((line) => line.problem).length
  // why: only cards not already at their cheapest printing at each store, so the action optimizes every store for an apples-to-apples comparison and hides once all are cheapest.
  const cheapestPicksByStore = new Map(
    plans.flatMap((candidate) => {
      if (!choosesPrinting(candidate.store)) return []
      const cheapest = new Map(
        candidate.lines.flatMap(({ item, printing, cheapestPrintingId }) =>
          printing && cheapestPrintingId && printing.printingId !== cheapestPrintingId
            ? [[item.cardId, cheapestPrintingId] as const]
            : [],
        ),
      )
      return cheapest.size > 0 ? [[candidate.store, cheapest] as const] : []
    }),
  )
  const hasAnyPicks = plans.some(
    (candidate) => choosesPrinting(candidate.store) && (picks[candidate.store]?.size ?? 0) > 0,
  )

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
      {pickingLine ? (
        <View style={themed($container)}>
          <View style={themed($pickHeader)}>
            <TextAction
              testID="store-checkout-back"
              tx="common:back"
              onPress={() => setPicking(undefined)}
            />
            <Text weight="medium" numberOfLines={1} style={$name} text={pickingLine.item.name} />
          </View>
          <PrintingList
            game={game}
            printings={pickerPrintings}
            selectedPrintingId={pickingLine.printing?.printingId}
            disabled={(printing) =>
              !storeSells(store, printing, pickerCents.get(printing.printingId))
            }
            priceCents={(printing) => pickerCents.get(printing.printingId)}
            onPick={(printing) => {
              setStorePicks(new Map(storePicks).set(pickingLine.item.cardId, printing.printingId))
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
              choosesPrinting(store)
                ? translate("decks:checkout.optimize", { store: STORES[store] })
                : translate("decks:checkout.storePicks", { store: STORES[store] }),
            ])}
          />
          {cheapestPicksByStore.size > 0 || hasAnyPicks ? (
            <View style={themed($printingActions)}>
              {cheapestPicksByStore.size > 0 ? (
                <TextAction
                  testID="store-checkout-all-cheapest"
                  tx="decks:checkout.allCheapest"
                  onPress={() =>
                    onPicksChange((current) => {
                      const next = { ...current }
                      for (const [id, cheapest] of cheapestPicksByStore) {
                        next[id] = new Map([...(current[id] ?? NO_PICKS), ...cheapest])
                      }
                      return next
                    })
                  }
                />
              ) : null}
              {hasAnyPicks ? (
                <TextAction
                  testID="store-checkout-reset"
                  tx="decks:checkout.resetPrintings"
                  accessibilityHint={translate("decks:checkout.resetPrintingsHint")}
                  onPress={() => onPicksChange(() => NO_STORE_PICKS)}
                />
              ) : null}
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
                        setPicking({ line, store })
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
                  picked_count: storePicks.size,
                })
                // why: a launch that fails keeps the picks for the next try.
                void Linking.openURL(plan.url).then(
                  () => setStorePicks(NO_PICKS),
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
const $printingActions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.md,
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
