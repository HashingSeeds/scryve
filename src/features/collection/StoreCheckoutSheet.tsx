import { useEffect, useMemo, useRef, useState } from "react"
import { Linking, ScrollView, TouchableOpacity, View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"

import { Button } from "@/components/Button"
import { SegmentedControl } from "@/components/SegmentedControl"
import { Sheet } from "@/components/Sheet"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { Switch } from "@/components/Toggle/Switch"
import type { DeckCard } from "@/features/decks/deckCards"
import { isPlaySystemId } from "@/features/game/playSystems"
import type { TxKeyPath } from "@/i18n"
import {
  formatCopies,
  formatCurrency,
  formatDate,
  formatList,
  formatSignedCurrency,
  joinParts,
} from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { captureAnalytics } from "@/utils/analytics"

import { pricesAreStale } from "./cardPricing"
import { catalogPricesAsOf, ensureCheckoutPricesFresh, useCatalogSync } from "./catalogSync"
import type { DeckOwnershipItem } from "./deckOwnership"
import { PrintingList } from "./PrintingList"
import {
  CHECKOUT_CONDITIONS,
  cheapestPicksForPlan,
  checkoutStores,
  choosesPrinting,
  compareStoreCheckouts,
  loadCheckoutCatalog,
  NO_PICKS,
  NO_STORE_PICKS,
  planStoreCheckoutFromCatalog,
  setPreferredCheckoutCondition,
  setPreferredCheckoutStore,
  storePrintingCentsFromCatalog,
  STORES,
  storeSells,
  toBuyConditionForCheckout,
  usePreferredCheckoutCondition,
  usePreferredCheckoutStore,
  type CheckoutCondition,
  type CheckoutLine,
  type PrintingPicks,
  type Store,
  type StoreCheckout,
  type StorePicks,
} from "./storeCheckout"
import { addMissingToToBuy } from "./toBuyStore"

type CheckoutTab = "cart" | "compare"
type CompareFilter = "all" | "gaps"

const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

function freshnessInfo(asOf: number | undefined, syncing: boolean, now: number) {
  const ageMs = asOf !== undefined ? Math.max(0, now - asOf) : undefined
  const stale = pricesAreStale(asOf, now)
  if (syncing) {
    return { label: translate("decks:checkout.refreshingPrices"), stale }
  }
  if (ageMs === undefined) return undefined
  if (stale) {
    return {
      label: translate("decks:checkout.pricesDaysAgoStale", {
        count: Math.max(1, Math.floor(ageMs / DAY_MS)),
      }),
      stale: true,
    }
  }
  const hours = Math.floor(ageMs / HOUR_MS)
  return {
    label:
      hours < 1
        ? translate("decks:checkout.pricesJustNow")
        : translate("decks:checkout.pricesHoursAgo", { count: hours }),
    stale: false,
  }
}

function problemText(problem: NonNullable<CheckoutLine["problem"]>, store: Store) {
  if (problem === "unknown_card") {
    return joinParts([
      translate("decks:checkout.unknownCard"),
      translate("decks:checkout.tapToFix"),
    ])
  }
  if (problem === "out_of_stock") {
    return joinParts([
      translate("decks:checkout.outOfStock", { store: STORES[store] }),
      translate("decks:checkout.notIncluded"),
    ])
  }
  const base =
    store === "manapool"
      ? translate("decks:checkout.notSold", { store: STORES[store] })
      : translate("decks:checkout.notSoldAt", { store: STORES[store] })
  return joinParts([base, translate("decks:checkout.notIncluded")])
}

function conditionTx(condition: CheckoutCondition) {
  if (condition === "NM") return "decks:checkout.condition.nm" as const
  if (condition === "LP+") return "decks:checkout.condition.lpPlus" as const
  return "decks:checkout.condition.any" as const
}

function belowConditionLabel(condition: CheckoutCondition) {
  return translate(condition === "NM" ? "decks:checkout.belowNm" : "decks:checkout.belowCondition")
}

function belowConditionCountLabel(condition: CheckoutCondition, count: number) {
  return translate(
    condition === "NM" ? "decks:checkout.belowNmCount" : "decks:checkout.belowConditionCount",
    { count },
  )
}

function lineDetail(
  line: CheckoutLine,
  store: Store,
  condition: CheckoutCondition,
  stale: boolean,
): { text: string; tone: "dim" | "error" | "warning" } | undefined {
  if (line.problem) return { text: problemText(line.problem, store), tone: "error" }
  const printing = line.printing
    ? joinParts([
        line.printing.setCode.toUpperCase(),
        line.printing.collectorNumber ? `#${line.printing.collectorNumber}` : undefined,
      ])
    : undefined
  const lowStock =
    !stale && line.availableQty !== undefined
      ? translate(
          store === "manapool" ? "decks:checkout.atMostInStock" : "decks:checkout.onlyInStock",
          { count: line.availableQty },
        )
      : undefined
  const belowCondition = line.belowCondition ? belowConditionLabel(condition) : undefined
  const text = joinParts([printing, belowCondition, lowStock])
  if (!text) return undefined
  return { text, tone: lowStock || belowCondition ? "warning" : "dim" }
}

function storeSummaryLines(plan: StoreCheckout, stale: boolean) {
  const errors: string[] = []
  const warnings: string[] = []
  let neutral: string | undefined

  if (plan.outOfStockCount > 0) {
    errors.push(translate("decks:checkout.outOfStockExcluded", { count: plan.outOfStockCount }))
  }
  if (plan.notSoldCount > 0) {
    errors.push(
      translate(
        plan.store === "manapool"
          ? "decks:checkout.unavailableExcluded"
          : "decks:checkout.notSoldExcluded",
        { count: plan.notSoldCount },
      ),
    )
  }
  if (plan.unknownCount > 0) {
    errors.push(translate("decks:checkout.unknownExcluded", { count: plan.unknownCount }))
  }
  if (!stale && plan.lowStockCount > 0) {
    warnings.push(translate("decks:checkout.lowStockCount", { count: plan.lowStockCount }))
  }
  if (plan.belowConditionCount > 0) {
    warnings.push(belowConditionCountLabel(plan.condition, plan.belowConditionCount))
  }
  if (plan.unpricedCount > 0) {
    warnings.push(translate("decks:checkout.unpricedCount", { count: plan.unpricedCount }))
  }

  if (plan.store === "tcgplayer") {
    neutral = joinParts([
      plan.cardCount === plan.totalMissingCount && plan.totalMissingCount > 0
        ? translate("decks:checkout.allCardsCount", { count: plan.totalMissingCount })
        : undefined,
      translate("decks:checkout.marketEstimate"),
    ])
  } else if (errors.length === 0 && warnings.length === 0 && plan.totalMissingCount > 0) {
    neutral = translate(stale ? "decks:checkout.allCardsCount" : "decks:checkout.allInStock", {
      count: plan.totalMissingCount,
    })
  }

  return {
    errorLine: errors.length > 0 ? joinParts(errors) : undefined,
    warningLine: warnings.length > 0 ? joinParts(warnings) : undefined,
    neutralLine: neutral,
  }
}

function compareStoreGapStatus(
  plan: StoreCheckout,
  stale: boolean,
): { text: string; tone: "ok" | "warning" | "error" } | undefined {
  if (plan.store === "tcgplayer") {
    return { text: translate("decks:checkout.stockUncheckedShort"), tone: "warning" }
  }
  const errorParts: string[] = []
  if (plan.outOfStockCount > 0) {
    errorParts.push(translate("decks:checkout.gapsOutOfStock", { count: plan.outOfStockCount }))
  }
  if (plan.notSoldCount > 0) {
    errorParts.push(
      translate(
        plan.store === "manapool" ? "decks:checkout.gapsUnavailable" : "decks:checkout.gapsNotSold",
        { count: plan.notSoldCount },
      ),
    )
  }
  if (errorParts.length > 0) return { text: joinParts(errorParts), tone: "error" }
  if (stale) return { text: translate("decks:checkout.staleShort"), tone: "warning" }
  const warnParts: string[] = []
  if (plan.lowStockCount > 0) {
    warnParts.push(translate("decks:checkout.lowStockCount", { count: plan.lowStockCount }))
  }
  if (plan.belowConditionCount > 0) {
    warnParts.push(belowConditionCountLabel(plan.condition, plan.belowConditionCount))
  }
  if (warnParts.length > 0) return { text: joinParts(warnParts), tone: "warning" }
  if (plan.totalMissingCount > 0 && plan.unknownCount === 0) {
    return { text: translate("decks:checkout.allInStockShort"), tone: "ok" }
  }
  return undefined
}

function lineRank(line: CheckoutLine, stale: boolean) {
  if (line.problem) return 0
  if (line.belowCondition || (!stale && line.availableQty !== undefined)) return 1
  return 2
}

export function StoreCheckoutSheet({
  visible,
  game,
  items,
  picks,
  onPicksChange,
  includeSideboard,
  onIncludeSideboardChange,
  titleTx = "decks:collection.buyMissing",
  showAddToBuy = true,
  onOpenCard,
  onClose,
}: {
  visible: boolean
  game: string
  items: readonly DeckOwnershipItem[]
  picks: StorePicks
  // why: takes an update, so a cart launch that resolves late clears its own store's picks without undoing picks made since.
  onPicksChange: (update: (picks: StorePicks) => StorePicks) => void
  includeSideboard?: boolean
  onIncludeSideboardChange?: (include: boolean) => void
  titleTx?: TxKeyPath
  showAddToBuy?: boolean
  onOpenCard: (card: DeckCard) => void
  onClose: () => void
}) {
  const { themed, theme } = useAppTheme()
  const preferredStore = usePreferredCheckoutStore(game)
  const condition = usePreferredCheckoutCondition()
  const catalogSync = useCatalogSync(game, false)
  const [tab, setTab] = useState<CheckoutTab>("cart")
  const [compareCheapest, setCompareCheapest] = useState(true)
  const [compareFilter, setCompareFilter] = useState<CompareFilter>("all")
  const [picking, setPicking] = useState<{ line: CheckoutLine; store: Store }>()
  const [toBuyAdded, setToBuyAdded] = useState<number>()
  const [ignoreOwned, setIgnoreOwned] = useState(false)
  // why: each opening starts from what its action promised; Buy missing must not reopen still buying owned copies.
  if (!visible && ignoreOwned) setIgnoreOwned(false)
  // why: a player may want a fresh copy of every card rather than pulling theirs out of binders or other decks.
  const ownsSome = items.some((item) => item.owned > 0)
  // why: with nothing missing, the only order left is fresh copies of cards the player owns.
  const ownsAll = items.every((item) => item.missing === 0)
  const buyOwned = ownsSome && (ignoreOwned || ownsAll)
  const orderItems = useMemo(
    () => (buyOwned ? items.map((item) => ({ ...item, missing: item.needed })) : items),
    [buyOwned, items],
  )
  // why: iOS can't present the card's sheet while this one is still dismissing, so the card opens once this one is gone.
  const cardToOpen = useRef<DeckCard>(undefined)

  useEffect(() => {
    if (!visible) return
    ensureCheckoutPricesFresh(game).catch(() => {})
  }, [visible, game])

  const stores = useMemo(() => {
    void catalogSync.version
    return visible ? checkoutStores(game) : []
  }, [visible, game, catalogSync.version])

  const checkoutCatalog = useMemo(() => {
    void catalogSync.version
    if (!visible) return undefined
    return loadCheckoutCatalog(game, orderItems, {
      includeCardKingdomMeta: stores.includes("cardkingdom"),
    })
  }, [visible, game, orderItems, stores, catalogSync.version])

  const plans = useMemo(() => {
    if (!checkoutCatalog) return []
    return stores.map((id) =>
      planStoreCheckoutFromCatalog(checkoutCatalog, id, picks[id], condition),
    )
  }, [checkoutCatalog, stores, picks, condition])

  // why: a prices sync can drop Mana Pool while it's chosen, so the sheet falls back to the first store shown.
  const plan = plans.find((candidate) => candidate.store === preferredStore) ?? plans[0]
  const store = plan?.store ?? preferredStore

  useEffect(() => {
    setToBuyAdded(undefined)
  }, [visible, store, plan])
  const pickingLine = picking?.store === store ? picking.line : undefined
  const storePicks = picks[store] ?? NO_PICKS
  const setStorePicks = (next: PrintingPicks) =>
    onPicksChange((current) => ({ ...current, [store]: next }))
  const pickerPrintings = useMemo(
    () =>
      pickingLine && checkoutCatalog
        ? (checkoutCatalog.candidatesByCardId.get(pickingLine.item.cardId) ?? [])
        : [],
    [checkoutCatalog, pickingLine],
  )
  const pickerCents = useMemo(
    () =>
      checkoutCatalog && pickerPrintings.length > 0
        ? storePrintingCentsFromCatalog(checkoutCatalog, pickerPrintings, store, condition)
        : new Map<string, number | undefined>(),
    [checkoutCatalog, pickerPrintings, store, condition],
  )

  const asOf = useMemo(() => {
    void catalogSync.version
    return visible ? catalogPricesAsOf(game) : undefined
  }, [visible, game, catalogSync.version])
  const now = Date.now()
  const freshness = freshnessInfo(asOf, catalogSync.syncing, now)
  const stale = freshness?.stale ?? false

  const comparePlans = useMemo(() => {
    if (!checkoutCatalog || tab !== "compare") return []
    return stores.map((id) =>
      planStoreCheckoutFromCatalog(
        checkoutCatalog,
        id,
        compareCheapest && choosesPrinting(id) ? "cheapest" : NO_PICKS,
        condition,
      ),
    )
  }, [checkoutCatalog, tab, stores, compareCheapest, condition])

  const comparison = useMemo(
    () =>
      tab === "compare"
        ? compareStoreCheckouts(comparePlans, { includeLowStock: !stale })
        : undefined,
    [tab, comparePlans, stale],
  )

  // why: cards the store can't fill come first, then warnings, so issues show without scrolling.
  const lines = [...(plan?.lines ?? [])].sort((a, b) => lineRank(a, stale) - lineRank(b, stale))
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

  const excludedLines = lines.filter((line) => line.problem !== undefined)
  const lowStockLines = stale
    ? []
    : lines.filter((line) => !line.problem && line.availableQty !== undefined)
  const belowConditionLines = lines.filter((line) => !line.problem && line.belowCondition)

  const compareRows = !comparison
    ? []
    : compareFilter === "gaps" && comparison.gapRowCount > 0
      ? comparison.rows.filter((row) => row.hasGapOrWarning)
      : comparison.rows

  const ctaText = plan
    ? plan.cardCount > 0 && plan.cardCount < plan.totalMissingCount
      ? translate("decks:checkout.openPartial", {
          store: STORES[store],
          count: plan.cardCount,
          total: plan.totalMissingCount,
        })
      : translate("decks:checkout.open", {
          store: STORES[store],
          count: plan.cardCount,
        })
    : undefined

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
          <View style={themed($headerRow)}>
            <Text preset="subheading" tx={titleTx} style={$headerTitle} />
            {freshness ? (
              <TouchableOpacity
                testID="store-checkout-freshness"
                accessibilityRole="button"
                accessibilityHint={translate("decks:checkout.refreshPricesHint")}
                disabled={catalogSync.syncing}
                style={[themed($pillBadge), stale ? themed($warnBadge) : themed($neutralBadge)]}
                onPress={() => {
                  ensureCheckoutPricesFresh(game, true).catch(() => {})
                }}
              >
                <Text
                  size="xxs"
                  weight="semiBold"
                  style={{ color: stale ? theme.colors.warning : theme.colors.textDim }}
                  text={freshness.label}
                />
              </TouchableOpacity>
            ) : null}
          </View>
          {onIncludeSideboardChange ? (
            <View style={themed($toggleRow)}>
              <Text size="sm" style={$name} tx="decks:checkout.includeSideboard" />
              <Switch
                testID="store-checkout-include-sideboard"
                accessibilityLabel={translate("decks:checkout.includeSideboard")}
                value={Boolean(includeSideboard)}
                onValueChange={onIncludeSideboardChange}
              />
            </View>
          ) : null}
          {ownsSome ? (
            <View style={themed($toggleRow)}>
              <Text size="sm" style={$name} tx="decks:checkout.ignoreOwned" />
              <Switch
                testID="store-checkout-ignore-owned"
                accessibilityLabel={translate("decks:checkout.ignoreOwned")}
                value={buyOwned}
                disabled={ownsAll}
                onValueChange={setIgnoreOwned}
              />
            </View>
          ) : null}

          {plans.length > 1 ? (
            <SegmentedControl
              testID="store-checkout-tabs"
              selectedId={tab}
              segments={[
                { id: "cart", label: translate("decks:checkout.cartTab") },
                {
                  id: "compare",
                  label:
                    comparison && comparison.gapRowCount > 0
                      ? translate("decks:checkout.compareTabGaps", {
                          count: comparison.gapRowCount,
                        })
                      : translate("decks:checkout.compareTab"),
                },
              ]}
              onSelect={(next) => setTab(next as CheckoutTab)}
            />
          ) : null}

          <View style={themed($conditionRow)}>
            <Text size="xs" tone="dim" tx="decks:checkout.minCondition" />
            <View style={themed($conditionChoices)}>
              {CHECKOUT_CONDITIONS.map((option) => {
                const selected = option === condition
                return (
                  <TouchableOpacity
                    key={option}
                    testID={`store-checkout-condition-${option}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    hitSlop={6}
                    style={[themed($filterChip), selected && themed($filterChipSelected)]}
                    onPress={() => setPreferredCheckoutCondition(option)}
                  >
                    <Text
                      size="xs"
                      weight="semiBold"
                      style={{
                        color: selected ? theme.colors.surface : theme.colors.textDim,
                      }}
                      tx={conditionTx(option)}
                    />
                  </TouchableOpacity>
                )
              })}
            </View>
          </View>

          {stale && asOf !== undefined ? (
            <View testID="store-checkout-stale-banner" style={themed($warningCallout)}>
              <Text
                size="xs"
                style={{ color: theme.colors.warning }}
                text={translate("decks:checkout.staleBanner", {
                  date: formatDate(asOf, { month: "short", day: "numeric" }),
                })}
              />
            </View>
          ) : null}

          {tab === "cart" ? (
            <>
              <View style={themed($stores)}>
                {plans.map((candidate) => {
                  const selected = candidate.store === store
                  const { errorLine, warningLine, neutralLine } = storeSummaryLines(
                    candidate,
                    stale,
                  )
                  const hasPricedLine = candidate.lines.some(
                    (line) => !line.problem && line.unitCents !== undefined,
                  )
                  const partialCount =
                    candidate.cardCount < candidate.totalMissingCount
                      ? translate("decks:checkout.cardsOfTotal", {
                          count: candidate.cardCount,
                          total: candidate.totalMissingCount,
                        })
                      : undefined
                  return (
                    <TouchableOpacity
                      key={candidate.store}
                      testID={`store-checkout-${candidate.store}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      style={[themed($storeCard), selected && themed($storeCardSelected)]}
                      onPress={() => setPreferredCheckoutStore(candidate.store)}
                    >
                      <View style={$storeCardLeft}>
                        <View style={themed($storeNameRow)}>
                          <Text weight="semiBold" size="sm" text={STORES[candidate.store]} />
                          {candidate.store === "tcgplayer" ? (
                            <View style={[themed($pillBadge), themed($warnBadge)]}>
                              <Text
                                size="xxs"
                                weight="semiBold"
                                style={{ color: theme.colors.warning }}
                                tx="decks:checkout.stockNotChecked"
                              />
                            </View>
                          ) : null}
                        </View>
                        {errorLine ? (
                          <Text
                            size="xs"
                            weight="medium"
                            style={{ color: theme.colors.error }}
                            text={errorLine}
                          />
                        ) : null}
                        {warningLine ? (
                          <Text
                            size="xs"
                            weight="medium"
                            style={{ color: theme.colors.warning }}
                            text={warningLine}
                          />
                        ) : null}
                        {neutralLine ? <Text size="xs" tone="dim" text={neutralLine} /> : null}
                      </View>
                      {hasPricedLine || partialCount ? (
                        <View style={$storeCardRight}>
                          {hasPricedLine ? (
                            <Text
                              weight="semiBold"
                              size="sm"
                              text={formatCurrency(candidate.totalCents, "USD")}
                            />
                          ) : null}
                          {partialCount ? <Text size="xxs" tone="dim" text={partialCount} /> : null}
                        </View>
                      ) : null}
                    </TouchableOpacity>
                  )
                })}
              </View>

              <View style={themed($notesStack)}>
                <Text
                  size="xs"
                  tone="dim"
                  text={joinParts([
                    translate("decks:checkout.beforeShipping"),
                    choosesPrinting(store)
                      ? translate("decks:checkout.optimize", { store: STORES[store] })
                      : translate("decks:checkout.storePicks", { store: STORES[store] }),
                  ])}
                />
                <Text
                  testID="store-checkout-condition-note"
                  size="xs"
                  tone="dim"
                  text={
                    store === "tcgplayer"
                      ? translate("decks:checkout.conditionTcgNote")
                      : translate("decks:checkout.conditionCartNote", { store: STORES[store] })
                  }
                />
              </View>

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
                  {showAddToBuy && isPlaySystemId(game) ? (
                    <View style={themed($toBuyRow)}>
                      <TextAction
                        testID="store-checkout-add-to-buy"
                        tx="decks:checkout.addToBuy"
                        onPress={() => {
                          const desiredCondition = toBuyConditionForCheckout(condition)
                          const added = addMissingToToBuy(
                            game,
                            lines.map(({ item, printing, unitCents }) => ({
                              name: item.name,
                              cardId: item.cardId,
                              printingId: printing?.printingId ?? item.printingId,
                              setCode: printing?.setCode,
                              collectorNumber: printing?.collectorNumber,
                              quantity: item.missing,
                              ...(desiredCondition ? { condition: desiredCondition } : {}),
                              priceCents: unitCents && unitCents > 0 ? unitCents : undefined,
                            })),
                          )
                          setToBuyAdded(added)
                        }}
                      />
                      {toBuyAdded === undefined ? null : (
                        <Text
                          size="xs"
                          tone="dim"
                          tx={
                            toBuyAdded > 0
                              ? "decks:checkout.addedToBuy"
                              : "decks:checkout.alreadyOnToBuy"
                          }
                          txOptions={toBuyAdded > 0 ? { count: toBuyAdded } : undefined}
                        />
                      )}
                    </View>
                  ) : null}
                  {excludedLines.length > 0 ? (
                    <View testID="store-checkout-excluded-callout" style={themed($errorCallout)}>
                      <Text
                        size="xs"
                        style={{ color: theme.colors.error }}
                        text={translate("decks:checkout.notInCart", {
                          cards: formatList(excludedLines.map((line) => line.item.name)),
                        })}
                      />
                    </View>
                  ) : null}

                  {store === "tcgplayer" ||
                  lowStockLines.length > 0 ||
                  belowConditionLines.length > 0 ? (
                    <View testID="store-checkout-warning-callout" style={themed($warningCallout)}>
                      {store === "tcgplayer" ? (
                        <Text
                          size="xs"
                          style={{ color: theme.colors.warning }}
                          tx="decks:checkout.stockNotCheckedWarning"
                        />
                      ) : null}
                      {lowStockLines.length > 0 ? (
                        <Text
                          size="xs"
                          style={{ color: theme.colors.warning }}
                          text={translate("decks:checkout.lowStockWarning", {
                            cards: formatList(
                              lowStockLines.map((line) =>
                                translate(
                                  store === "manapool"
                                    ? "decks:checkout.lowStockCardAtMost"
                                    : "decks:checkout.lowStockCard",
                                  {
                                    card: line.item.name,
                                    have: line.availableQty!,
                                    need: line.item.missing,
                                  },
                                ),
                              ),
                            ),
                          })}
                        />
                      ) : null}
                      {belowConditionLines.length > 0 ? (
                        <Text
                          size="xs"
                          style={{ color: theme.colors.warning }}
                          text={translate(
                            condition === "NM"
                              ? "decks:checkout.belowNmWarning"
                              : "decks:checkout.belowConditionWarning",
                            {
                              cards: formatList(belowConditionLines.map((line) => line.item.name)),
                              store: STORES[store],
                            },
                          )}
                        />
                      ) : null}
                    </View>
                  ) : null}

                  {lines.map((line) => {
                    const { item, problem, printing, unitCents } = line
                    const detail = lineDetail(line, store, condition, stale)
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
                          {detail ? (
                            <Text
                              size="xs"
                              tone={detail.tone === "dim" ? "dim" : undefined}
                              weight={detail.tone === "dim" ? undefined : "medium"}
                              style={
                                detail.tone === "error"
                                  ? { color: theme.colors.error }
                                  : detail.tone === "warning"
                                    ? { color: theme.colors.warning }
                                    : undefined
                              }
                              text={detail.text}
                            />
                          ) : null}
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
            </>
          ) : comparison ? (
            <>
              <View style={themed($sharedBox)}>
                <View style={themed($sharedHeader)}>
                  <Text
                    size="xs"
                    weight="semiBold"
                    style={$flex}
                    text={
                      comparison.sharedLineCount > 0
                        ? translate("decks:checkout.sameCardsHeader", {
                            count: comparison.sharedCardCount,
                          })
                        : translate("decks:checkout.noSharedCards")
                    }
                  />
                  <TextAction
                    testID="store-checkout-compare-mode"
                    text={translate(
                      compareCheapest
                        ? "decks:checkout.cheapestPrintings"
                        : "decks:checkout.deckPrintings",
                    )}
                    onPress={() => setCompareCheapest((value) => !value)}
                  />
                </View>
                <View style={themed($sharedCols)}>
                  {comparison.plans.map((candidate) => {
                    const selected = candidate.store === store
                    const sharedTotal = comparison.sharedTotals[candidate.store]
                    const diff =
                      comparison.lowestSharedCents !== undefined && sharedTotal !== undefined
                        ? sharedTotal - comparison.lowestSharedCents
                        : undefined
                    const isLowest = comparison.lowestSharedStore === candidate.store
                    const gapStatus = compareStoreGapStatus(candidate, stale)
                    return (
                      <TouchableOpacity
                        key={candidate.store}
                        testID={`store-checkout-compare-store-${candidate.store}`}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        style={[themed($sharedCell), selected && themed($storeCardSelected)]}
                        onPress={() => setPreferredCheckoutStore(candidate.store)}
                      >
                        <Text
                          size="xxs"
                          weight="semiBold"
                          tone="dim"
                          numberOfLines={1}
                          text={STORES[candidate.store]}
                        />
                        {comparison.sharedLineCount > 0 && sharedTotal !== undefined ? (
                          <>
                            <Text
                              size="sm"
                              weight="semiBold"
                              text={formatCurrency(sharedTotal, "USD")}
                            />
                            <Text
                              size="xxs"
                              weight={isLowest ? "semiBold" : undefined}
                              tone={isLowest ? undefined : "dim"}
                              style={isLowest ? { color: theme.colors.success } : undefined}
                              text={
                                isLowest
                                  ? translate("decks:checkout.lowest")
                                  : diff !== undefined && diff > 0
                                    ? formatSignedCurrency(diff, "USD")
                                    : ""
                              }
                            />
                          </>
                        ) : null}
                        {gapStatus ? (
                          <Text
                            size="xxs"
                            weight="semiBold"
                            numberOfLines={1}
                            style={{
                              color:
                                gapStatus.tone === "error"
                                  ? theme.colors.error
                                  : gapStatus.tone === "warning"
                                    ? theme.colors.warning
                                    : theme.colors.success,
                            }}
                            text={gapStatus.text}
                          />
                        ) : null}
                      </TouchableOpacity>
                    )
                  })}
                </View>
              </View>

              {comparison.gapRowCount > 0 ? (
                <View style={themed($filterRow)}>
                  <TouchableOpacity
                    testID="store-checkout-filter-all"
                    accessibilityRole="button"
                    accessibilityState={{ selected: compareFilter === "all" }}
                    style={[
                      themed($filterChip),
                      compareFilter === "all" && themed($filterChipSelected),
                    ]}
                    onPress={() => setCompareFilter("all")}
                  >
                    <Text
                      size="xs"
                      weight="semiBold"
                      style={{
                        color:
                          compareFilter === "all" ? theme.colors.surface : theme.colors.textDim,
                      }}
                      text={translate("decks:checkout.filterAll", {
                        count: comparison.rows.length,
                      })}
                    />
                  </TouchableOpacity>
                  <TouchableOpacity
                    testID="store-checkout-filter-gaps"
                    accessibilityRole="button"
                    accessibilityState={{ selected: compareFilter === "gaps" }}
                    style={[
                      themed($filterChip),
                      compareFilter === "gaps" && themed($filterChipSelected),
                    ]}
                    onPress={() => setCompareFilter("gaps")}
                  >
                    <Text
                      size="xs"
                      weight="semiBold"
                      style={{
                        color:
                          compareFilter === "gaps" ? theme.colors.surface : theme.colors.textDim,
                      }}
                      text={translate("decks:checkout.filterGaps", {
                        count: comparison.gapRowCount,
                      })}
                    />
                  </TouchableOpacity>
                </View>
              ) : null}

              <ScrollView
                style={themed($sheetScroll)}
                contentContainerStyle={themed($sheetScrollContent)}
              >
                {compareRows.map((row) => (
                  <View
                    key={row.item.cardId}
                    testID={`store-checkout-compare-row-${row.item.cardId}`}
                    style={themed($matrixRow)}
                  >
                    <View style={themed($matrixTop)}>
                      <Text
                        size="sm"
                        tone="dim"
                        style={$quantity}
                        text={formatCopies(row.item.missing)}
                      />
                      <Text
                        size="sm"
                        weight="medium"
                        numberOfLines={1}
                        style={$name}
                        text={row.item.name}
                      />
                    </View>
                    <View style={themed($matrixCols)}>
                      {comparison.stores.map((storeId) => {
                        const cellLine = row.byStore[storeId]
                        const isSelectedStore = storeId === store
                        if (!cellLine || cellLine.problem) {
                          const label =
                            cellLine?.problem === "unknown_card"
                              ? translate("decks:checkout.unknownShort")
                              : cellLine?.problem === "out_of_stock"
                                ? translate("decks:checkout.outOfStockShort")
                                : storeId === "manapool"
                                  ? translate("decks:checkout.unavailableShort")
                                  : translate("decks:checkout.notSoldShort")
                          return (
                            <TouchableOpacity
                              key={storeId}
                              style={[
                                themed($matrixCell),
                                themed($matrixCellError),
                                isSelectedStore && themed($matrixCellSelected),
                              ]}
                              onPress={() => {
                                if (cellLine?.problem === "unknown_card") {
                                  cardToOpen.current = row.item.card
                                  onClose()
                                } else {
                                  setPreferredCheckoutStore(storeId)
                                }
                              }}
                            >
                              <Text
                                size="xxs"
                                weight="semiBold"
                                style={{ color: theme.colors.error }}
                                numberOfLines={1}
                                text={label}
                              />
                              {cellLine?.problem !== "unknown_card" ? (
                                <Text
                                  size="xxs"
                                  style={{ color: theme.colors.error }}
                                  numberOfLines={1}
                                  tx="decks:checkout.notIncluded"
                                />
                              ) : null}
                            </TouchableOpacity>
                          )
                        }
                        if (cellLine.unitCents === undefined) {
                          return (
                            <TouchableOpacity
                              key={storeId}
                              style={[
                                themed($matrixCell),
                                themed($matrixCellWarning),
                                isSelectedStore && themed($matrixCellSelected),
                              ]}
                              onPress={() => setPreferredCheckoutStore(storeId)}
                            >
                              <Text
                                size="xxs"
                                weight="semiBold"
                                style={{ color: theme.colors.warning }}
                                tx="decks:checkout.unpriced"
                              />
                            </TouchableOpacity>
                          )
                        }
                        const lineCents = cellLine.unitCents * row.item.missing
                        const isLowStock = !stale && cellLine.availableQty !== undefined
                        const isBelowCond = cellLine.belowCondition === true
                        const isWarn = isLowStock || isBelowCond
                        const isBest = !isWarn && row.lowestStore === storeId
                        const diff =
                          row.lowestLineCents !== undefined
                            ? lineCents - row.lowestLineCents
                            : undefined
                        const subText = isLowStock
                          ? translate(
                              storeId === "manapool"
                                ? "decks:checkout.upToLeft"
                                : "decks:checkout.onlyLeft",
                              { count: cellLine.availableQty! },
                            )
                          : isBelowCond
                            ? belowConditionLabel(condition)
                            : storeId === "tcgplayer"
                              ? isBest
                                ? translate("decks:checkout.lowestEst")
                                : diff !== undefined && diff > 0
                                  ? translate("decks:checkout.deltaEst", {
                                      delta: formatSignedCurrency(diff, "USD"),
                                    })
                                  : translate("decks:checkout.marketEstimate")
                              : isBest
                                ? translate("decks:checkout.lowest")
                                : diff !== undefined && diff > 0
                                  ? formatSignedCurrency(diff, "USD")
                                  : undefined
                        return (
                          <TouchableOpacity
                            key={storeId}
                            style={[
                              themed($matrixCell),
                              isWarn
                                ? themed($matrixCellWarning)
                                : isBest
                                  ? themed($matrixCellBest)
                                  : undefined,
                              isSelectedStore && themed($matrixCellSelected),
                            ]}
                            onPress={() => setPreferredCheckoutStore(storeId)}
                          >
                            <Text
                              size="xs"
                              weight="semiBold"
                              style={
                                isWarn
                                  ? { color: theme.colors.warning }
                                  : isBest
                                    ? { color: theme.colors.success }
                                    : undefined
                              }
                              text={formatCurrency(lineCents, "USD")}
                            />
                            {subText ? (
                              <Text
                                size="xxs"
                                tone={isWarn || isBest ? undefined : "dim"}
                                style={
                                  isWarn
                                    ? { color: theme.colors.warning }
                                    : isBest
                                      ? { color: theme.colors.success }
                                      : undefined
                                }
                                numberOfLines={1}
                                text={subText}
                              />
                            ) : null}
                          </TouchableOpacity>
                        )
                      })}
                    </View>
                  </View>
                ))}
              </ScrollView>
            </>
          ) : null}

          {tab === "compare" ? (
            <Button
              testID="store-checkout-review-cart"
              preset="primary"
              text={translate("decks:checkout.reviewCart", { store: STORES[store] })}
              onPress={() => {
                if (choosesPrinting(store)) {
                  const compared = comparePlans.find((candidate) => candidate.store === store)
                  if (compared) {
                    setStorePicks(compareCheapest ? cheapestPicksForPlan(compared) : NO_PICKS)
                  }
                }
                setTab("cart")
              }}
            />
          ) : plan && ctaText ? (
            <Button
              testID="store-checkout-open"
              preset="primary"
              disabled={!plan.url}
              text={ctaText}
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

const $flex: ViewStyle = { flex: 1 }
const $container: ThemedStyle<ViewStyle> = ({ spacing }) => ({ flexShrink: 1, gap: spacing.sm })
const $headerRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.xs,
})
const $headerTitle: ViewStyle = { flexShrink: 1 }
const $toggleRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
})
const $pillBadge: ThemedStyle<ViewStyle> = ({ radius, spacing }) => ({
  paddingHorizontal: spacing.xs,
  paddingVertical: spacing.xxxs,
  borderRadius: radius.full,
})
const $neutralBadge: ThemedStyle<ViewStyle> = ({ colors }) => ({
  backgroundColor: colors.background,
})
const $warnBadge: ThemedStyle<ViewStyle> = ({ colors }) => ({
  backgroundColor: colors.warningBackground,
})
const $stores: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $storeCard: ThemedStyle<ViewStyle> = ({ colors, radius, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.sm,
  paddingHorizontal: spacing.sm,
  paddingVertical: spacing.xs,
  borderRadius: radius.xl,
  borderWidth: 2,
  borderColor: colors.border,
  backgroundColor: colors.surface,
})
const $storeCardSelected: ThemedStyle<ViewStyle> = ({ colors, isDark }) => ({
  borderColor: colors.tint,
  backgroundColor: isDark ? colors.field : colors.palette.primary100,
})
const $storeCardLeft: ViewStyle = { flex: 1, minWidth: 0, gap: 2 }
const $storeNameRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  flexWrap: "wrap",
  gap: spacing.xs,
})
const $storeCardRight: ViewStyle = { alignItems: "flex-end", flexShrink: 0 }
const $printingActions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.md,
})
const $toBuyRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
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
const $errorCallout: ThemedStyle<ViewStyle> = ({ colors, radius, spacing }) => ({
  backgroundColor: colors.errorBackground,
  borderRadius: radius.md,
  paddingHorizontal: spacing.sm,
  paddingVertical: spacing.xs,
  gap: spacing.xxs,
})
const $warningCallout: ThemedStyle<ViewStyle> = ({ colors, radius, spacing }) => ({
  backgroundColor: colors.warningBackground,
  borderRadius: radius.md,
  paddingHorizontal: spacing.sm,
  paddingVertical: spacing.xs,
  gap: spacing.xxs,
})
const $sharedBox: ThemedStyle<ViewStyle> = ({ colors, radius, spacing }) => ({
  backgroundColor: colors.background,
  borderRadius: radius.lg,
  padding: spacing.xs,
  gap: spacing.xs,
})
const $sharedHeader: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.xs,
})
const $sharedCols: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.xs,
})
const $sharedCell: ThemedStyle<ViewStyle> = ({ colors, radius, spacing }) => ({
  flex: 1,
  minWidth: 0,
  alignItems: "center",
  paddingVertical: spacing.xs,
  paddingHorizontal: spacing.xxs,
  borderRadius: radius.md,
  borderWidth: 1.5,
  borderColor: colors.border,
  backgroundColor: colors.surface,
  gap: 2,
})
const $filterRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  gap: spacing.xs,
})
const $conditionRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.sm,
})
const $conditionChoices: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
})
const $notesStack: ThemedStyle<ViewStyle> = () => ({ gap: 2 })
const $filterChip: ThemedStyle<ViewStyle> = ({ colors, radius, spacing }) => ({
  paddingHorizontal: spacing.sm,
  paddingVertical: spacing.xxs,
  borderRadius: radius.full,
  borderWidth: 1,
  borderColor: colors.border,
  backgroundColor: colors.background,
})
const $filterChipSelected: ThemedStyle<ViewStyle> = ({ colors }) => ({
  backgroundColor: colors.text,
  borderColor: colors.text,
})
const $matrixRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  paddingVertical: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
  gap: spacing.xxs,
})
const $matrixTop: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
})
const $matrixCols: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.xs,
})
const $matrixCell: ThemedStyle<ViewStyle> = ({ colors, radius, spacing }) => ({
  flex: 1,
  minWidth: 0,
  alignItems: "center",
  justifyContent: "center",
  paddingVertical: spacing.xxs,
  paddingHorizontal: spacing.xxs,
  borderRadius: radius.md,
  backgroundColor: colors.background,
  minHeight: 40,
})
const $matrixCellBest: ThemedStyle<ViewStyle> = ({ colors }) => ({
  backgroundColor: colors.successBackground,
})
const $matrixCellWarning: ThemedStyle<ViewStyle> = ({ colors }) => ({
  backgroundColor: colors.warningBackground,
})
const $matrixCellError: ThemedStyle<ViewStyle> = ({ colors }) => ({
  backgroundColor: colors.errorBackground,
})
const $matrixCellSelected: ThemedStyle<ViewStyle> = ({ colors }) => ({
  borderWidth: 1.5,
  borderColor: colors.tint,
})
