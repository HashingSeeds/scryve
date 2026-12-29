import { useEffect, useMemo, useRef, useState } from "react"
import { Linking, ScrollView, TouchableOpacity, View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"

import { Button } from "@/components/Button"
import { Sheet } from "@/components/Sheet"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Tabs } from "@/components/Tabs"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { Switch } from "@/components/Toggle/Switch"
import type { DeckCard } from "@/features/decks/deckCards"
import { isPlaySystemId } from "@/features/game/playSystems"
import type { TxKeyPath } from "@/i18n"
import {
  formatCopies,
  formatCurrency,
  formatSignedCurrency,
  joinParts,
  separator,
} from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { catalogDb } from "@/storage/catalogDb"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { captureAnalytics } from "@/utils/analytics"

import { bestCardPrice, pricesAreStale } from "./cardPricing"
import { catalogPricesAsOf, ensureCheckoutPricesFresh, useCatalogSync } from "./catalogSync"
import type { DeckOwnershipItem } from "./deckOwnership"
import { PrintingList } from "./PrintingList"
import {
  CHECKOUT_CONDITIONS,
  checkoutRowKey,
  checkoutStores,
  choosesPrinting,
  compareStoreCheckouts,
  findStoreLine,
  indexStoreOffers,
  loadCheckoutCatalog,
  needsDecision,
  NO_PICKS,
  NO_STORE_PICKS,
  otherStoreOffer,
  planStoreCheckoutFromCatalog,
  setPreferredCheckoutCondition,
  setPreferredCheckoutStore,
  splitStoreCheckout,
  storePrintingCentsFromCatalog,
  STORES,
  storeSells,
  toBuyConditionForCheckout,
  usePreferredCheckoutCondition,
  usePreferredCheckoutStore,
  type CheckoutCondition,
  type CheckoutLine,
  type Store,
  type StoreCheckout,
  type StoreOffer,
  type StorePicks,
} from "./storeCheckout"
import { addMissingToToBuy } from "./toBuyStore"

type CheckoutView = "cart" | "compare"
type Scope = "missing" | "all"
type CompareFilter = "all" | "gaps"
type PrintingMode = "cheapest" | "deck" | "picked"

const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000
const TOAST_MS = 2500
const NO_MOVES: ReadonlyMap<string, Store> = new Map()
const NO_OPENED: ReadonlyMap<Store, string> = new Map()
const NO_LEFT_OUT: ReadonlySet<string> = new Set()
const CARET_DOWN = "▾"
const CARET_UP = "▴"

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

function problemText(line: CheckoutLine, store: Store) {
  if (line.problem === "unknown_card") return translate("decks:checkout.unknownCard")
  if (line.problem === "out_of_stock") {
    return translate("decks:checkout.outOfStock", { store: STORES[store] })
  }
  if (line.problem === "not_sold") {
    return translate("decks:checkout.notSold", { store: STORES[store] })
  }
  return translate("decks:checkout.noPrice")
}

function conditionTx(condition: CheckoutCondition) {
  if (condition === "NM") return "decks:checkout.condition.nm" as const
  if (condition === "LP+") return "decks:checkout.condition.lpPlus" as const
  return "decks:checkout.condition.any" as const
}

const PRINTING_MODE_TX = {
  cheapest: "decks:checkout.printingMode.cheapest",
  deck: "decks:checkout.printingMode.deck",
  picked: "decks:checkout.printingMode.picked",
} as const

function belowConditionLabel(condition: CheckoutCondition) {
  return translate(condition === "NM" ? "decks:checkout.belowNm" : "decks:checkout.belowCondition")
}

function belowConditionCountLabel(condition: CheckoutCondition, count: number) {
  return translate(
    condition === "NM" ? "decks:checkout.belowNmCount" : "decks:checkout.belowConditionCount",
    { count },
  )
}

function offerWarning(offer: StoreOffer, stale: boolean, condition: CheckoutCondition) {
  const { line } = offer
  return (
    joinParts([
      !stale && line.availableQty !== undefined && line.availableQty < line.item.missing
        ? translate(
            offer.store === "manapool" ? "decks:checkout.upToLeft" : "decks:checkout.onlyLeft",
            { count: line.availableQty },
          )
        : undefined,
      line.belowCondition ? belowConditionLabel(condition) : undefined,
    ]) || undefined
  )
}

function storeRowSummary(plan: StoreCheckout, stale: boolean) {
  const base = joinParts([
    plan.cardCount < plan.totalMissingCount
      ? translate("decks:checkout.cardsOfTotal", {
          count: plan.cardCount,
          total: plan.totalMissingCount,
        })
      : translate(
          plan.store === "tcgplayer" || stale || plan.lowStockCount > 0
            ? "decks:checkout.allCardsCount"
            : "decks:checkout.allInStock",
          { count: plan.totalMissingCount },
        ),
    plan.store === "tcgplayer" ? translate("decks:checkout.marketEstimate") : undefined,
  ])
  const unavailable = plan.outOfStockCount + plan.notSoldCount
  const warning = joinParts([
    unavailable > 0 && translate("decks:checkout.unavailableCount", { count: unavailable }),
    plan.unknownCount > 0 && translate("decks:checkout.unknownCount", { count: plan.unknownCount }),
    !stale &&
      plan.lowStockCount > 0 &&
      translate("decks:checkout.lowStockCount", { count: plan.lowStockCount }),
    plan.belowConditionCount > 0 &&
      belowConditionCountLabel(plan.condition, plan.belowConditionCount),
    plan.unpricedCount > 0 &&
      translate("decks:checkout.unpricedCount", { count: plan.unpricedCount }),
  ])
  return { base, warning }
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

function sumBy(items: readonly DeckOwnershipItem[], count: (item: DeckOwnershipItem) => number) {
  return items.reduce((sum, item) => sum + count(item), 0)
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
  changeCardLabel,
  onChangeCard,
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
  changeCardLabel?: (card: DeckCard) => string
  onChangeCard?: (card: DeckCard) => void
  onClose: () => void
}) {
  const { themed, theme } = useAppTheme()
  const preferredStore = usePreferredCheckoutStore(game)
  const condition = usePreferredCheckoutCondition()
  const catalogSync = useCatalogSync(game, false)
  const [view, setView] = useState<CheckoutView>("cart")
  const [scope, setScope] = useState<Scope>("missing")
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [compareFilter, setCompareFilter] = useState<CompareFilter>("all")
  const [picking, setPicking] = useState<{ line: CheckoutLine; store: Store }>()
  const [expanded, setExpanded] = useState<string>()
  const [moves, setMoves] = useState(NO_MOVES)
  const [leftOut, setLeftOut] = useState(NO_LEFT_OUT)
  const [opened, setOpened] = useState(NO_OPENED)
  const [saved, setSaved] = useState<number>()
  // why: iOS can't present another screen while this sheet is still dismissing, so the change waits until it is gone.
  const afterClose = useRef<() => void>(undefined)
  const session = useRef(0)
  const pendingPicksRef = useRef(new Map<Store, StorePicks[Store]>())
  const launchSeqRef = useRef(new Map<Store, number>())
  useEffect(() => {
    session.current += 1
    if (!visible) pendingPicksRef.current = new Map()
  }, [visible])

  // why: a player may want a fresh copy of every card rather than pulling theirs out of binders or other decks.
  const ownsSome = items.some((item) => item.owned > 0)
  const ownsAll = items.every((item) => item.missing === 0)
  const showsScope = ownsSome && !ownsAll
  const buyAll = ownsSome && (ownsAll || scope === "all")
  const orderItems = useMemo(
    () => (buyAll ? items.map((item) => ({ ...item, missing: item.needed })) : items),
    [buyAll, items],
  )

  useEffect(() => {
    if (!visible) return
    ensureCheckoutPricesFresh(game).catch(() => {})
  }, [visible, game])

  useEffect(() => {
    if (saved === undefined) return
    const timer = setTimeout(() => setSaved(undefined), TOAST_MS)
    return () => clearTimeout(timer)
  }, [saved])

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

  const cartCatalog = useMemo(() => {
    if (!checkoutCatalog || leftOut.size === 0) return checkoutCatalog
    const kept = checkoutCatalog.missing.flatMap((item, index) =>
      leftOut.has(checkoutRowKey(item)) ? [] : [index],
    )
    if (kept.length === checkoutCatalog.missing.length) return checkoutCatalog
    return {
      ...checkoutCatalog,
      missing: kept.map((index) => checkoutCatalog.missing[index]),
      candidates: kept.map((index) => checkoutCatalog.candidates[index]),
    }
  }, [checkoutCatalog, leftOut])

  const plans = useMemo(() => {
    if (!checkoutCatalog) return []
    return stores.map((id) =>
      planStoreCheckoutFromCatalog(checkoutCatalog, id, picks[id], condition),
    )
  }, [checkoutCatalog, stores, picks, condition])

  const cartPlans = useMemo(() => {
    if (!cartCatalog) return []
    return stores.map((id) => planStoreCheckoutFromCatalog(cartCatalog, id, picks[id], condition))
  }, [cartCatalog, stores, picks, condition])

  const plan = plans.find((candidate) => candidate.store === preferredStore) ?? plans[0]
  const cartPlan = cartPlans.find((candidate) => candidate.store === preferredStore) ?? cartPlans[0]
  const store = plan?.store ?? preferredStore

  const pickingLine = picking?.store === store ? picking.line : undefined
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
  const freshness = freshnessInfo(asOf, catalogSync.syncing, Date.now())
  const stale = freshness?.stale ?? false

  const comparison = useMemo(
    () =>
      view === "compare" ? compareStoreCheckouts(plans, { includeLowStock: !stale }) : undefined,
    [view, plans, stale],
  )

  const offerLookup = useMemo(() => indexStoreOffers(plans), [plans])
  const baseDecisionLines = plan?.lines.filter(needsDecision) ?? []
  const offers = new Map<string, StoreOffer>(
    baseDecisionLines.flatMap((line) => {
      const rowKey = checkoutRowKey(line.item)
      const offer = otherStoreOffer(offerLookup, store, rowKey, stale)
      return offer ? [[rowKey, offer] as const] : []
    }),
  )
  const activeMoves = useMemo(
    () =>
      new Map(
        [...moves].filter(([rowKey, to]) => {
          const line = findStoreLine(offerLookup, to, rowKey)
          return line !== undefined && !line.problem
        }),
      ),
    [moves, offerLookup],
  )
  const decisionLines =
    plan?.lines.filter((line) => {
      const rowKey = checkoutRowKey(line.item)
      return needsDecision(line) || activeMoves.has(rowKey) || leftOut.has(rowKey)
    }) ?? []
  const carts = useMemo(() => {
    if (!cartCatalog || !plan) return []
    if (activeMoves.size > 0)
      return splitStoreCheckout(cartCatalog, store, activeMoves, picks, condition)
    return cartPlan ? [cartPlan] : []
  }, [cartCatalog, plan, activeMoves, store, picks, condition, cartPlan])
  const soleCart = carts.length === 1 ? carts[0] : cartPlan
  const cartsRef = useRef(carts)
  const openedRef = useRef(opened)
  useEffect(() => {
    cartsRef.current = carts
    openedRef.current = opened
  })

  const cheapestPicksByStore = new Map(
    plans.flatMap((candidate) => {
      if (!choosesPrinting(candidate.store)) return []
      const cheapest = new Map(
        candidate.lines.flatMap(({ item, printing, cheapestPrintingId }) =>
          printing && cheapestPrintingId && printing.printingId !== cheapestPrintingId
            ? [[checkoutRowKey(item), cheapestPrintingId] as const]
            : [],
        ),
      )
      return cheapest.size > 0 ? [[candidate.store, cheapest] as const] : []
    }),
  )
  const hasAnyPicks = plans.some(
    (candidate) => choosesPrinting(candidate.store) && (picks[candidate.store]?.size ?? 0) > 0,
  )
  const printingMode: PrintingMode =
    cheapestPicksByStore.size === 0 ? "cheapest" : hasAnyPicks ? "picked" : "deck"
  const choosesAnyPrinting = plans.some((candidate) => choosesPrinting(candidate.store))

  const compareRows = !comparison
    ? []
    : compareFilter === "gaps" && comparison.gapRowCount > 0
      ? comparison.rows.filter((row) => row.hasGapOrWarning)
      : comparison.rows

  const canSave = showAddToBuy && isPlaySystemId(game) && (plan?.lines.length ?? 0) > 0

  function changeCard(card: DeckCard) {
    if (!onChangeCard) return
    afterClose.current = () => onChangeCard(card)
    onClose()
  }

  function moveCard(rowKey: string, to: Store | undefined) {
    setMoves((current) => {
      const next = new Map(current)
      if (to) next.set(rowKey, to)
      else next.delete(rowKey)
      return next
    })
    if (to) {
      setLeftOut((current) => {
        if (!current.has(rowKey)) return current
        const next = new Set(current)
        next.delete(rowKey)
        return next
      })
    }
    setExpanded(undefined)
  }

  function setCardLeftOut(rowKey: string, out: boolean) {
    setMoves((current) => {
      if (!current.has(rowKey)) return current
      const next = new Map(current)
      next.delete(rowKey)
      return next
    })
    setLeftOut((current) => {
      const next = new Set(current)
      if (out) next.add(rowKey)
      else next.delete(rowKey)
      return next
    })
    setExpanded(undefined)
  }

  function clearLaunchedPicks() {
    const pending = pendingPicksRef.current
    if (pending.size === 0) return
    pendingPicksRef.current = new Map()
    onPicksChange((current) => {
      let changed = false
      const next = { ...current }
      for (const [id, snapshot] of pending) {
        if (current[id] !== snapshot) continue
        next[id] = NO_PICKS
        changed = true
      }
      return changed ? next : current
    })
  }

  function openCart(cart: StoreCheckout) {
    const url = cart.url
    if (!url) return
    captureAnalytics("store_checkout_opened", {
      store: cart.store,
      card_count: cart.cardCount,
      problem_count: cart.lines.filter((line) => line.problem).length,
      estimate_cents: cart.totalCents,
      picked_count: picks[cart.store]?.size ?? 0,
    })
    const launchSession = session.current
    const launchSeq = (launchSeqRef.current.get(cart.store) ?? 0) + 1
    launchSeqRef.current.set(cart.store, launchSeq)
    const launchedPicks = picks[cart.store]
    void Linking.openURL(url).then(
      () => {
        if (
          launchSession !== session.current ||
          launchSeqRef.current.get(cart.store) !== launchSeq
        ) {
          return
        }
        const nextOpened = new Map(openedRef.current).set(cart.store, url)
        openedRef.current = nextOpened
        setOpened(nextOpened)
        pendingPicksRef.current.set(cart.store, launchedPicks)
        const liveCarts = cartsRef.current
        if (
          liveCarts.length > 0 &&
          liveCarts.every(
            (entry) => entry.url !== undefined && nextOpened.get(entry.store) === entry.url,
          )
        ) {
          clearLaunchedPicks()
          onClose()
        }
      },
      () => undefined,
    )
  }

  function saveForLater() {
    if (!plan || !isPlaySystemId(game)) return
    const desiredCondition = toBuyConditionForCheckout(condition)
    setSaved(
      addMissingToToBuy(
        game,
        plan.lines.map((line) => {
          const rowKey = checkoutRowKey(line.item)
          const movedTo = activeMoves.get(rowKey)
          const destination = movedTo ? findStoreLine(offerLookup, movedTo, rowKey) : undefined
          const { item, printing } = destination ?? line
          const printingId = printing?.printingId ?? item.printingId
          const price = printingId
            ? bestCardPrice(catalogDb.getPricesForPrinting(game, printingId), desiredCondition)
            : undefined
          return {
            name: item.name,
            cardId: item.cardId,
            printingId,
            setCode: printing?.setCode,
            collectorNumber: printing?.collectorNumber,
            quantity: item.missing,
            ...(desiredCondition ? { condition: desiredCondition } : {}),
            priceCents: price?.cents,
            priceStore: price?.store,
          }
        }),
      ),
    )
  }

  const optionsTrigger = (
    <TouchableOpacity
      testID="store-checkout-options"
      accessibilityRole="button"
      accessibilityLabel={translate("decks:checkout.optionsLabel")}
      accessibilityState={{ expanded: optionsOpen }}
      style={$optionsTrigger}
      onPress={() => setOptionsOpen((open) => !open)}
    >
      <Text size="sm" tone="dim">
        {joinParts([
          translate(conditionTx(condition)),
          choosesAnyPrinting ? translate(PRINTING_MODE_TX[printingMode]) : undefined,
        ])}{" "}
        {optionsOpen ? CARET_UP : CARET_DOWN}
      </Text>
    </TouchableOpacity>
  )

  const footerStore = carts.length > 1 ? undefined : (soleCart?.store ?? store)
  const footerNote = joinParts([
    freshness?.label,
    footerStore
      ? choosesPrinting(footerStore)
        ? translate("decks:checkout.optimize", { store: STORES[footerStore] })
        : translate("decks:checkout.storePicks", { store: STORES[footerStore] })
      : undefined,
  ])

  const isOpened = (cart: StoreCheckout) =>
    cart.url !== undefined && opened.get(cart.store) === cart.url
  const nextCart = carts.find((cart) => !isOpened(cart))
  const saveButton = canSave ? (
    <Button
      testID="store-checkout-add-to-buy"
      tx="decks:checkout.saveForLater"
      style={$flexButton}
      onPress={saveForLater}
    />
  ) : null

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      onDismissed={() => {
        session.current += 1
        setPicking(undefined)
        setView("cart")
        setScope("missing")
        setOptionsOpen(false)
        setExpanded(undefined)
        setMoves(NO_MOVES)
        setLeftOut(NO_LEFT_OUT)
        setOpened(NO_OPENED)
        setSaved(undefined)
        const next = afterClose.current
        afterClose.current = undefined
        next?.()
      }}
      testID="store-checkout-sheet"
    >
      {pickingLine ? (
        <View style={themed($container)}>
          <View style={themed($row)}>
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
            price={(printing) => {
              const cents = pickerCents.get(printing.printingId)
              return cents === undefined ? undefined : { cents }
            }}
            onPick={(printing) => {
              onPicksChange((current) => ({
                ...current,
                [store]: new Map(current[store] ?? NO_PICKS).set(
                  checkoutRowKey(pickingLine.item),
                  printing.printingId,
                ),
              }))
              setPicking(undefined)
            }}
          />
        </View>
      ) : (
        <View style={$flexShrink}>
          <ScrollView
            style={themed($sheetScroll)}
            contentContainerStyle={[themed($sheetScrollContent), themed($content)]}
          >
            <View style={themed($row)}>
              <Text
                preset="subheading"
                tx={showsScope ? "decks:checkout.buy" : titleTx}
                style={$name}
              />
              {plans.length > 1 ? (
                <TextAction
                  testID="store-checkout-view"
                  tx={view === "cart" ? "decks:checkout.compareCards" : "decks:checkout.cartTab"}
                  onPress={() => setView(view === "cart" ? "compare" : "cart")}
                />
              ) : null}
            </View>

            {onIncludeSideboardChange ? (
              <View style={themed($row)}>
                <Text size="sm" style={$name} tx="decks:checkout.includeSideboard" />
                <Switch
                  testID="store-checkout-include-sideboard"
                  accessibilityLabel={translate("decks:checkout.includeSideboard")}
                  value={Boolean(includeSideboard)}
                  onValueChange={onIncludeSideboardChange}
                />
              </View>
            ) : null}

            {showsScope ? (
              <Tabs
                testID="store-checkout-scope"
                tabs={[
                  {
                    id: "missing",
                    label: translate("decks:checkout.scopeMissing"),
                    count: sumBy(items, (item) => item.missing),
                  },
                  {
                    id: "all",
                    label: translate("decks:checkout.scopeAll"),
                    count: sumBy(items, (item) => item.needed),
                  },
                ]}
                selectedId={scope}
                onSelect={setScope}
                trailing={optionsTrigger}
              />
            ) : (
              <View style={$optionsBar}>{optionsTrigger}</View>
            )}

            {optionsOpen ? (
              <View testID="store-checkout-options-menu">
                <View style={themed($choices)}>
                  {CHECKOUT_CONDITIONS.map((option) => (
                    <Choice
                      key={option}
                      testID={`store-checkout-condition-${option}`}
                      label={translate(conditionTx(option))}
                      selected={option === condition}
                      onPress={() => {
                        setPreferredCheckoutCondition(option)
                        setOptionsOpen(false)
                      }}
                    />
                  ))}
                </View>
                {choosesAnyPrinting ? (
                  <View style={themed($choices)}>
                    <Choice
                      testID="store-checkout-all-cheapest"
                      label={translate("decks:checkout.cheapestPrintings")}
                      selected={printingMode === "cheapest"}
                      onPress={() => {
                        onPicksChange((current) => {
                          const next = { ...current }
                          for (const [id, cheapest] of cheapestPicksByStore) {
                            next[id] = new Map([...(current[id] ?? NO_PICKS), ...cheapest])
                          }
                          return next
                        })
                        setOptionsOpen(false)
                      }}
                    />
                    <Choice
                      testID="store-checkout-reset"
                      label={translate("decks:checkout.deckPrintings")}
                      selected={printingMode === "deck"}
                      onPress={() => {
                        onPicksChange(() => NO_STORE_PICKS)
                        setOptionsOpen(false)
                      }}
                    />
                  </View>
                ) : null}
              </View>
            ) : null}

            {view === "cart" ? (
              <>
                <View>
                  {plans.map((candidate) => {
                    const selected = candidate.store === store
                    const rowPlan =
                      (activeMoves.size > 0
                        ? carts.find((cart) => cart.store === candidate.store)
                        : undefined) ??
                      cartPlans.find((cart) => cart.store === candidate.store) ??
                      candidate
                    const { base, warning } = storeRowSummary(rowPlan, stale)
                    const hasPricedLine = rowPlan.lines.some(
                      (line) => !line.problem && line.unitCents !== undefined,
                    )
                    return (
                      <TouchableOpacity
                        key={candidate.store}
                        testID={`store-checkout-${candidate.store}`}
                        accessibilityRole={plans.length > 1 ? "radio" : undefined}
                        accessibilityState={plans.length > 1 ? { checked: selected } : undefined}
                        disabled={plans.length < 2}
                        style={themed($storeRow)}
                        onPress={() => setPreferredCheckoutStore(candidate.store)}
                      >
                        {plans.length > 1 ? (
                          <View style={[themed($radio), selected && themed($radioSelected)]}>
                            {selected ? <View style={themed($radioDot)} /> : null}
                          </View>
                        ) : null}
                        <View style={$name}>
                          <Text weight="medium" text={STORES[candidate.store]} />
                          <Text size="xs" tone="dim">
                            {base}
                            {warning ? separator("common:separator") : null}
                            {warning ? (
                              <Text
                                size="xs"
                                style={{ color: theme.colors.warning }}
                                text={warning}
                              />
                            ) : null}
                          </Text>
                        </View>
                        {hasPricedLine ? (
                          <Text
                            weight="semiBold"
                            style={$price}
                            text={formatCurrency(rowPlan.totalCents, "USD")}
                          />
                        ) : null}
                      </TouchableOpacity>
                    )
                  })}
                </View>

                {decisionLines.length > 0 ? (
                  <View testID="store-checkout-decisions">
                    <Text
                      size="sm"
                      weight="semiBold"
                      style={$sectionTitle}
                      tx="decks:checkout.needsDecision"
                    />
                    {decisionLines.map((line) => {
                      const { item } = line
                      const rowKey = checkoutRowKey(item)
                      const open = expanded === rowKey
                      const offer = offers.get(rowKey)
                      const movedTo = activeMoves.get(rowKey)
                      const kept = !line.problem
                      const leftOutCard = leftOut.has(rowKey)
                      const warning = offer ? offerWarning(offer, stale, condition) : undefined
                      const keptOut = !movedTo && leftOutCard
                      const keepAction = kept && (movedTo || leftOutCard)
                      const leaveOrKeep = () => {
                        if (kept) {
                          if (!movedTo && !leftOutCard) setCardLeftOut(rowKey, true)
                          else if (!movedTo && leftOutCard) setCardLeftOut(rowKey, false)
                          else moveCard(rowKey, undefined)
                        } else {
                          moveCard(rowKey, undefined)
                        }
                      }
                      return (
                        <View key={rowKey}>
                          <TouchableOpacity
                            testID={`store-checkout-decision-${item.cardId}`}
                            accessibilityRole="button"
                            accessibilityState={{ expanded: open }}
                            style={themed($line)}
                            onPress={() => setExpanded(open ? undefined : rowKey)}
                          >
                            <Text
                              size="sm"
                              tone="dim"
                              style={$quantity}
                              text={formatCopies(item.missing)}
                            />
                            <Text size="sm" numberOfLines={1} style={$name} text={item.name} />
                            <Text
                              size="xs"
                              tone={movedTo ? undefined : "dim"}
                              style={movedTo ? { color: theme.colors.success } : undefined}
                              text={
                                movedTo
                                  ? translate("decks:checkout.movedTo", { store: STORES[movedTo] })
                                  : translate(
                                      kept && !keptOut
                                        ? "decks:checkout.keptInCart"
                                        : "decks:checkout.leftOut",
                                    )
                              }
                            />
                          </TouchableOpacity>
                          {open ? (
                            <View style={themed($decision)}>
                              {line.problem || line.unitCents === undefined ? (
                                <Text size="xs" tone="dim" text={problemText(line, store)} />
                              ) : null}
                              <View style={themed($decisionActions)}>
                                {onChangeCard ? (
                                  <Button
                                    testID="store-checkout-change-card"
                                    preset="primary"
                                    tx={changeCardLabel ? undefined : "decks:checkout.changeCard"}
                                    text={changeCardLabel?.(item.card)}
                                    style={themed($smallButton)}
                                    onPress={() => changeCard(item.card)}
                                  />
                                ) : null}
                                {offer ? (
                                  <Button
                                    testID="store-checkout-buy-elsewhere"
                                    text={joinParts([
                                      offer.line.unitCents === undefined
                                        ? translate("decks:checkout.buyAtUnpriced", {
                                            store: STORES[offer.store],
                                          })
                                        : translate("decks:checkout.buyAt", {
                                            store: STORES[offer.store],
                                            price: formatCurrency(
                                              offer.line.unitCents * item.missing,
                                              "USD",
                                            ),
                                          }),
                                      warning,
                                    ])}
                                    style={themed($smallButton)}
                                    onPress={() => moveCard(rowKey, offer.store)}
                                  />
                                ) : null}
                                <Button
                                  testID="store-checkout-leave"
                                  tx={
                                    keepAction ? "decks:checkout.keep" : "decks:checkout.leaveOut"
                                  }
                                  style={themed($smallButton)}
                                  onPress={leaveOrKeep}
                                />
                              </View>
                            </View>
                          ) : null}
                        </View>
                      )
                    })}
                  </View>
                ) : null}
              </>
            ) : comparison ? (
              <>
                <View style={themed($sharedBox)}>
                  <Text
                    size="xs"
                    weight="semiBold"
                    text={
                      comparison.sharedLineCount > 0
                        ? translate("decks:checkout.sameCardsHeader", {
                            count: comparison.sharedCardCount,
                          })
                        : translate("decks:checkout.noSharedCards")
                    }
                  />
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
                          style={[themed($sharedCell), selected && themed($cellSelected)]}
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
                  <View style={themed($choices)}>
                    <Choice
                      testID="store-checkout-filter-all"
                      label={translate("decks:checkout.filterAll", {
                        count: comparison.rows.length,
                      })}
                      selected={compareFilter === "all"}
                      onPress={() => setCompareFilter("all")}
                    />
                    <Choice
                      testID="store-checkout-filter-gaps"
                      label={translate("decks:checkout.filterGaps", {
                        count: comparison.gapRowCount,
                      })}
                      selected={compareFilter === "gaps"}
                      onPress={() => setCompareFilter("gaps")}
                    />
                  </View>
                ) : null}

                <View>
                  {compareRows.map((row) => (
                    <View
                      key={checkoutRowKey(row.item)}
                      testID={`store-checkout-compare-row-${row.item.cardId}`}
                      style={themed($matrixRow)}
                    >
                      <View style={themed($row)}>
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
                          const selectedStore = storeId === store
                          const pick = () => {
                            setPreferredCheckoutStore(storeId)
                            if (cellLine?.printing && choosesPrinting(storeId)) {
                              setPicking({ line: cellLine, store: storeId })
                            }
                          }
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
                                  selectedStore && themed($cellSelected),
                                ]}
                                onPress={pick}
                              >
                                <Text
                                  size="xxs"
                                  weight="semiBold"
                                  style={{ color: theme.colors.error }}
                                  numberOfLines={1}
                                  text={label}
                                />
                              </TouchableOpacity>
                            )
                          }
                          if (cellLine.unitCents === undefined) {
                            return (
                              <TouchableOpacity
                                key={storeId}
                                testID={`store-checkout-cell-${storeId}-${row.item.cardId}`}
                                accessibilityHint={translate("decks:checkout.choosePrinting")}
                                style={[
                                  themed($matrixCell),
                                  themed($matrixCellWarning),
                                  selectedStore && themed($cellSelected),
                                ]}
                                onPress={pick}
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
                          const printing = cellLine.printing
                            ? joinParts([
                                cellLine.printing.setCode.toUpperCase(),
                                cellLine.printing.collectorNumber
                                  ? `#${cellLine.printing.collectorNumber}`
                                  : undefined,
                              ])
                            : undefined
                          return (
                            <TouchableOpacity
                              key={storeId}
                              testID={`store-checkout-cell-${storeId}-${row.item.cardId}`}
                              accessibilityHint={
                                cellLine.printing && choosesPrinting(storeId)
                                  ? translate("decks:checkout.choosePrinting")
                                  : undefined
                              }
                              style={[
                                themed($matrixCell),
                                isWarn
                                  ? themed($matrixCellWarning)
                                  : isBest
                                    ? themed($matrixCellBest)
                                    : undefined,
                                selectedStore && themed($cellSelected),
                              ]}
                              onPress={pick}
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
                              {printing ? (
                                <Text size="xxs" tone="dim" numberOfLines={1} text={printing} />
                              ) : null}
                            </TouchableOpacity>
                          )
                        })}
                      </View>
                    </View>
                  ))}
                </View>
              </>
            ) : null}

            <TouchableOpacity
              testID="store-checkout-freshness"
              accessibilityRole="button"
              accessibilityHint={translate("decks:checkout.refreshPricesHint")}
              disabled={catalogSync.syncing}
              onPress={() => {
                ensureCheckoutPricesFresh(game, true).catch(() => {})
              }}
            >
              <Text
                size="xs"
                tone={stale ? undefined : "dim"}
                style={stale ? { color: theme.colors.warning } : undefined}
                text={footerNote}
              />
            </TouchableOpacity>

            {carts.length > 1 ? (
              <View style={themed($actions)}>
                {carts.map((cart, index) => {
                  const done = isOpened(cart)
                  return (
                    <Button
                      key={cart.store}
                      testID={`store-checkout-open-${cart.store}`}
                      preset={cart === nextCart ? "primary" : undefined}
                      disabled={!cart.url}
                      text={
                        done
                          ? translate("decks:checkout.openedStore", { store: STORES[cart.store] })
                          : translate("decks:checkout.openStep", {
                              step: index + 1,
                              store: STORES[cart.store],
                              count: cart.cardCount,
                            })
                      }
                      onPress={() => openCart(cart)}
                    />
                  )
                })}
                {saveButton}
              </View>
            ) : soleCart ? (
              <View style={themed($actionRow)}>
                {saveButton}
                <Button
                  testID="store-checkout-open"
                  preset="primary"
                  disabled={!soleCart.url}
                  text={translate("decks:checkout.openStore", {
                    store: STORES[soleCart.store],
                    count: soleCart.cardCount,
                  })}
                  style={$flexButton}
                  onPress={() => openCart(soleCart)}
                />
              </View>
            ) : null}
          </ScrollView>
          {saved !== undefined ? (
            <View pointerEvents="none" style={themed($toast)}>
              <Text
                testID="store-checkout-saved"
                size="sm"
                weight="medium"
                style={{ color: theme.colors.surface }}
                text={
                  saved > 0
                    ? translate("decks:checkout.savedToBuy", { count: saved })
                    : translate("decks:checkout.alreadyOnToBuy")
                }
              />
            </View>
          ) : null}
        </View>
      )}
    </Sheet>
  )
}

function Choice({
  testID,
  label,
  selected,
  onPress,
}: {
  testID: string
  label: string
  selected: boolean
  onPress: () => void
}) {
  const { theme } = useAppTheme()
  return (
    <TouchableOpacity
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={$choice}
      onPress={onPress}
    >
      <Text
        size="sm"
        weight={selected ? "semiBold" : undefined}
        style={{ color: selected ? theme.colors.brandText : theme.colors.textDim }}
        text={label}
      />
    </TouchableOpacity>
  )
}

const $flexShrink: ViewStyle = { flexShrink: 1 }
const $container: ThemedStyle<ViewStyle> = ({ spacing }) => ({ flexShrink: 1, gap: spacing.sm })
const $content: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.sm })
const $row: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
})
const $optionsBar: ViewStyle = { flexDirection: "row", justifyContent: "flex-end" }
const $optionsTrigger: ViewStyle = { minHeight: 44, justifyContent: "center" }
const $choices: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  columnGap: spacing.lg,
})
const $choice: ViewStyle = { minHeight: 44, justifyContent: "center" }
const $storeRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 52,
  paddingVertical: spacing.xxs,
})
const $radio: ThemedStyle<ViewStyle> = ({ colors }) => ({
  width: 18,
  height: 18,
  borderRadius: 9,
  borderWidth: 2,
  borderColor: colors.border,
  alignItems: "center",
  justifyContent: "center",
})
const $radioSelected: ThemedStyle<ViewStyle> = ({ colors }) => ({ borderColor: colors.tint })
const $radioDot: ThemedStyle<ViewStyle> = ({ colors }) => ({
  width: 8,
  height: 8,
  borderRadius: 4,
  backgroundColor: colors.tint,
})
const $sectionTitle: TextStyle = { paddingTop: 4 }
const $line: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 44,
})
const $decision: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
  paddingBottom: spacing.xs,
})
const $decisionActions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  gap: spacing.xs,
})
const $smallButton: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexGrow: 1,
  minHeight: 40,
  paddingVertical: spacing.xxs,
  paddingHorizontal: spacing.sm,
})
const $actions: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $actionRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.xs,
})
const $flexButton: ViewStyle = { flexGrow: 1, flexShrink: 1 }
const $quantity: TextStyle = { minWidth: 24 }
const $name: ViewStyle & TextStyle = { flexShrink: 1, flexGrow: 1 }
const $price: TextStyle = { flexShrink: 0 }
const $toast: ThemedStyle<ViewStyle> = ({ colors, radius, spacing }) => ({
  position: "absolute",
  top: 0,
  alignSelf: "center",
  backgroundColor: colors.text,
  borderRadius: radius.md,
  paddingHorizontal: spacing.sm,
  paddingVertical: spacing.xs,
})
const $sharedBox: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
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
  backgroundColor: colors.background,
  gap: 2,
})
const $matrixRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  paddingVertical: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
  gap: spacing.xxs,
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
  minHeight: 44,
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
const $cellSelected: ThemedStyle<ViewStyle> = ({ colors }) => ({
  borderWidth: 1.5,
  borderColor: colors.tint,
})
