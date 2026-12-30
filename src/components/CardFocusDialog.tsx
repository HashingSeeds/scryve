import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react"
import type { GestureResponderEvent, TextStyle, ViewStyle } from "react-native"
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native"
import { type ImageStyle } from "expo-image"

import { AlertNote } from "@/components/AlertNote"
import { Button, type ButtonAccessoryProps } from "@/components/Button"
import { CardImage, type CardImageIdentity } from "@/components/CardImage"
import { CardRulings } from "@/components/CardRulings"
import { CardSymbolText, spokenCardText } from "@/components/CardSymbolText"
import { Icon, PressableIcon } from "@/components/Icon"
import {
  KEYWORD_GAP,
  KeywordPopover,
  popoverScroll,
  type KeywordAnchor,
} from "@/components/KeywordPopover"
import { PrintingSlide, usePrintingSlide } from "@/components/PrintingSlide"
import { RetryableError } from "@/components/RetryableError"
import { SegmentedControl } from "@/components/SegmentedControl"
import { SelectField } from "@/components/SelectField"
import { Sheet } from "@/components/Sheet"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import {
  bestPriceByPrinting,
  listCardPrintings,
  listSwitchablePrintings,
  summaryPrice,
  unitPrice,
  type CardPrice,
  type OtherStore,
} from "@/features/collection/cardPricing"
import { useCatalogSync } from "@/features/collection/catalogSync"
import { cardPriceText } from "@/features/collection/MissingPrice"
import { useOtherStores } from "@/features/collection/otherStores"
import { copyVariant, resolvePrintingFinish } from "@/features/collection/printingFinishes"
import { PrintingList } from "@/features/collection/PrintingList"
import {
  supportsCardPricing,
  systemCommerceCapabilities,
} from "@/features/collection/systemCapabilities"
import { readCardFaces } from "@/features/decks/cardFaces"
import { COMMANDER_COLORS } from "@/features/decks/colorMatch"
import { commanderRuleProblem } from "@/features/decks/commanderSelection"
import type { CommanderColor } from "@/features/decks/deckCards"
import { commanderNameWarning } from "@/features/decks/deckCopy"
import { cardHasUncommonPrinting } from "@/features/decks/uncommonPrinting"
import { useMagicCards } from "@/features/decks/useMagicCards"
import { cardRarityLabel, formatName } from "@/features/game/playSystems"
import { lookupOfflineCardRulings } from "@/features/rules/cardRulings"
import { gameRules } from "@/features/rules/gameRules"
import type { KeywordRule } from "@/features/rules/keywords"
import { lookupKeywordReminder, useKeywordRemindersVersion } from "@/features/rules/localCards"
import { loadStoredRules } from "@/features/rules/rulesSource"
import { formatCopies, formatList, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { captureAnalytics } from "@/utils/analytics"
import { accessibleForeground } from "@/utils/colorContrast"
import { useReducedMotion } from "@/utils/useReducedMotion"

import type { CardCondition, CardFinish } from "../../convex/lib/cardPricing"
import { isCardRulingsGame } from "../../convex/lib/cardRulings"
import { extractKeywordReminder } from "../../convex/lib/magicDataset"
import { systemDefinition } from "../../convex/lib/systems"

export type FocusedCard = CardImageIdentity & {
  oracleId?: string
  name: string
  imageUrl?: string
  smallImageUrl?: string
  quantity: number
  boardLabel: string
  printingId?: string
  setCode?: string
  collectorNumber?: string
  commanderColor?: CommanderColor
}

export type BuyPrinting = {
  printingId?: string
  cardId?: string
  setCode?: string
  collectorNumber?: string
  priceCents?: number
  priceStore?: OtherStore
}

export type FocusedCardDetails = {
  imageUrl?: string
  smallImageUrl?: string
  manaCost?: string
  typeLine?: string
  oracleText?: string
  setName?: string
  collectorNumber?: string
  rarity?: string
  commanderEligibility?: string
  commanderLegality?: string
  pauperCommanderLegality?: string
  colorIdentity?: string
  faceDetails?: string
  facets?: string
  facetsUpdatedAt?: string
  keywords?: string
  commanderRulesUpdatedAt?: string
  power?: string
  hasUncommonPrinting?: "true"
}

export type FocusedCopy = {
  finish: CardFinish
  condition: CardCondition
  language?: string
  printingUnconfirmed?: boolean
}

export interface CardFocusDialogProps {
  card: FocusedCard
  details?: FocusedCardDetails
  detailsError?: string
  detailsRetryAfterMs?: number
  onRetryDetails?: () => void
  showQuantity?: boolean
  onIncrement?: () => void
  onDecrement?: () => void
  move?: { label: string; onPress: () => void }
  onMarkOwned?: () => void
  onSetCommander?: (color?: CommanderColor) => void
  format?: string
  allowBackground?: boolean
  hasUncommonPrinting?: boolean
  onAdd?: () => string | undefined
  copy?: FocusedCopy
  onChangePrinting?: () => void
  onUsePrinting?: (printing: CatalogPrinting, finish: CardFinish | undefined) => void
  children?: ReactNode
  /** why: price follows intent — hidden while organizing a deck, dim while browsing the catalog. */
  pricing?: "hidden" | "dim" | "prominent"
  /** why: the collection's To buy tab adds the printing the player is looking at, with its price. */
  onBuy?: (printing: BuyPrinting) => void
  /** why: the To buy button shows the copies already on the list for the printing on screen. */
  toBuyCount?: (printing: BuyPrinting) => number
  onOpenRule?: (id: string) => void
  initialRulingsOpen?: boolean
  focusRulingKey?: string
  visible: boolean
  onClose: () => void
  onDismissed: () => void
}

const CARD_ASPECT_RATIO = 488 / 680
const PRINTING_ROWS_HEIGHT = 112

const COLOR_LABEL_KEYS = {
  W: "decks:colors.white",
  U: "decks:colors.blue",
  B: "decks:colors.black",
  R: "decks:colors.red",
  G: "decks:colors.green",
  C: "decks:colors.colorless",
} as const

export function colorLabel(id: keyof typeof COLOR_LABEL_KEYS) {
  return translate(COLOR_LABEL_KEYS[id])
}

/** why: color pips sit inside a row's button, so VoiceOver only hears them through its label. */
export function identityLabel(identity: readonly string[]) {
  const names = identity.length
    ? COMMANDER_COLORS.filter((color) => identity.includes(color)).map(colorLabel)
    : [colorLabel("C")]
  return translate("decks:colors.identity", { identity: formatList(names) })
}

export function cardColorIdentityLabel(details: FocusedCardDetails | undefined, name: string) {
  if (details?.colorIdentity === undefined) return undefined
  const colors = formatList(
    COMMANDER_COLORS.filter((color) => details.colorIdentity?.includes(color)).map(colorLabel),
  )
  const identity =
    details.commanderEligibility === "color-choice"
      ? colors
        ? translate("decks:colors.withChosen", { colors })
        : translate("decks:colors.chooseColor")
      : colors || colorLabel("C")
  return name.includes(" // ")
    ? translate("decks:colors.identityBothFaces", { identity })
    : translate("decks:colors.identity", { identity })
}

function BoughtCheck({ style }: ButtonAccessoryProps) {
  const { theme } = useAppTheme()
  return (
    <Icon
      icon="check"
      size={18}
      color={accessibleForeground(theme.colors.tint)}
      containerStyle={style}
    />
  )
}

function printingLine(details: FocusedCardDetails) {
  return joinParts([
    details.setName,
    details.collectorNumber ? `#${details.collectorNumber}` : undefined,
    details.rarity ? cardRarityLabel(details.rarity) : undefined,
  ])
}

type PrintingArtProps = ComponentProps<typeof CardImage> & { printingId: string; focused: boolean }

/** why: a neighbor loads only its thumbnail until the player slides to it, then keeps the art and face it was showing while it slides away. */
function PrintingArt({ printingId, focused, ...image }: PrintingArtProps) {
  const { cardId, source, placeholder, crossfadeKey } = image
  const [slidIn] = useState(!focused)
  const [opened, setOpened] =
    useState<
      Pick<PrintingArtProps, "printingId" | "cardId" | "source" | "placeholder" | "crossfadeKey">
    >()
  if (focused && (opened?.crossfadeKey !== crossfadeKey || opened?.source !== source))
    setOpened({ printingId, cardId, source, placeholder, crossfadeKey })
  const kept = !focused && opened?.printingId === printingId ? opened : undefined
  return (
    <CardImage
      {...image}
      cardId={kept ? kept.cardId : cardId}
      source={kept ? kept.source : focused ? source : (placeholder ?? source)}
      placeholder={kept ? kept.placeholder : placeholder}
      crossfadeKey={kept ? kept.crossfadeKey : crossfadeKey}
      // why: Android fades the thumbnail out before the full art fades in, so a card that just landed would blink.
      transition={slidIn ? 0 : undefined}
    />
  )
}

export function CardFocusDialog({
  card,
  details,
  detailsError,
  detailsRetryAfterMs,
  onRetryDetails,
  showQuantity = true,
  onIncrement,
  onDecrement,
  move,
  onMarkOwned,
  onSetCommander,
  format = "commander",
  allowBackground = false,
  hasUncommonPrinting: knownUncommonPrinting = false,
  onAdd,
  copy,
  onChangePrinting,
  onUsePrinting,
  children,
  pricing = "hidden",
  onBuy,
  toBuyCount,
  onOpenRule,
  initialRulingsOpen = false,
  focusRulingKey,
  visible,
  onClose,
  onDismissed,
}: CardFocusDialogProps) {
  const { themed, theme } = useAppTheme()
  const { width: windowWidth } = useWindowDimensions()
  const focusedImageWidth = Math.max(120, Math.min(420, windowWidth - theme.spacing.lg * 2))
  const reducedMotion = useReducedMotion()
  const [commanderColor, setCommanderColor] = useState(card.commanderColor)
  const [faceIndex, setFaceIndex] = useState(0)
  const [addError, setAddError] = useState<string>()
  const [glossary, setGlossary] = useState<{ define: (name: string) => KeywordRule | undefined }>()
  const [keyword, setKeyword] = useState<{ name: string; anchor?: KeywordAnchor }>()
  const scroll = useRef<ScrollView>(null)
  const content = useRef<View>(null)
  const viewport = useRef({ scrolled: 0, visible: 0 })
  const [detailsY, setDetailsY] = useState<number>()
  const [rulingsY, setRulingsY] = useState<number>()
  const [targetRulingY, setTargetRulingY] = useState<number>()
  const [contentHeight, setContentHeight] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(0)
  const userScrolled = useRef(false)
  const [popoverHeight, setPopoverHeight] = useState(0)
  const [printingsOpen, setPrintingsOpen] = useState(false)
  const detailsPending = Boolean(onRetryDetails && !details && !detailsError)
  const [detailsHoldExpired, setDetailsHoldExpired] = useState(false)
  useEffect(() => {
    setDetailsHoldExpired(false)
    if (!visible || !detailsPending) return
    const timer = setTimeout(() => setDetailsHoldExpired(true), 2500)
    return () => clearTimeout(timer)
  }, [visible, card.cardId, card.name, detailsPending])
  const hasPricingCatalog = supportsCardPricing(card.game)
  const showsPrices = pricing !== "hidden"
  const switchesPrinting = onChangePrinting !== undefined
  const showCycler =
    (showsPrices || switchesPrinting) && hasPricingCatalog && visible && card.game !== undefined
  const syncPrintings =
    ((showsPrices && visible) || (format === "paupercommander" && visible)) &&
    hasPricingCatalog &&
    card.game !== undefined
  const { version } = useCatalogSync(card.game ?? "", syncPrintings)
  const printings = useMemo(() => {
    if (!showCycler || !card.game) return []
    void version
    const ref = { name: card.name, cardId: card.cardId }
    return switchesPrinting
      ? listSwitchablePrintings(card.game, ref)
      : listCardPrintings(card.game, ref, { cardIdMayBePrinting: true })
  }, [showCycler, switchesPrinting, card.game, card.cardId, card.name, version])
  const printingPrices = useMemo(() => {
    if (!showCycler || !showsPrices || !card.game || printings.length === 0)
      return new Map<string, CardPrice>()
    void version
    return bestPriceByPrinting(
      card.game,
      printings.map((item) => item.printingId),
    )
  }, [showCycler, showsPrices, card.game, printings, version])
  // why: printing tracked by id, not index, so catalog refreshes keep the one on screen; a dropped id falls back to the first.
  const initialPrintingId = card.printingId ?? card.cardId
  const [{ page, printingId: selectedPrintingId }, setSelected] = useState({
    page: 0,
    printingId: initialPrintingId,
  })
  const selectPrinting = (printingId?: string) =>
    setSelected((current) => ({ ...current, printingId }))
  useEffect(() => {
    selectPrinting(initialPrintingId)
    setPrintingsOpen(false)
  }, [initialPrintingId, card.name])
  const printingIndex = selectedPrintingId
    ? printings.findIndex((candidate) => candidate.printingId === selectedPrintingId)
    : -1
  // why: a new printing may not be in the local pack yet. Never substitute another set's price or id.
  const focusedPrinting =
    printingIndex >= 0 ? printings[printingIndex] : card.printingId ? undefined : printings[0]
  const printingAt = (step: number) =>
    printings[(Math.max(0, printingIndex) + step + printings.length) % printings.length]
  const cycle = useCallback(
    (step: number, slides: boolean) => {
      setFaceIndex(0)
      // why: a second swipe can land before the first one redraws, so each step starts from the latest printing.
      setSelected((current) => {
        const at = printings.findIndex((item) => item.printingId === current.printingId)
        const next = (Math.max(0, at) + step + printings.length) % printings.length
        return {
          page: slides ? current.page + step : current.page,
          printingId: printings[next].printingId,
        }
      })
    },
    [printings],
  )
  const slide = usePrintingSlide(reducedMotion === false, cycle)
  useOtherStores()
  const ownPrinting = printings.find((candidate) => candidate.printingId === initialPrintingId)
  const copyFinish =
    copy && focusedPrinting && card.game
      ? resolvePrintingFinish(
          focusedPrinting,
          copy.finish,
          ownPrinting && copyVariant(ownPrinting, copy.finish, card.game),
          systemCommerceCapabilities(card.game).finishes,
          card.game,
        )
      : undefined
  const printingPrice =
    focusedPrinting && copy && copyFinish && card.game
      ? summaryPrice(
          unitPrice(card.game, {
            ...copy,
            printingId: focusedPrinting.printingId,
            finish: copyFinish,
          }),
        )
      : focusedPrinting && printingPrices.get(focusedPrinting.printingId)
  const printingBarText = focusedPrinting
    ? joinParts([
        focusedPrinting.setCode.toUpperCase(),
        focusedPrinting.collectorNumber ? `#${focusedPrinting.collectorNumber}` : undefined,
        copyFinish &&
          ((card.game && copyVariant(focusedPrinting, copyFinish, card.game)) ??
            translate(`decks:cardScan.finish.${copyFinish}`)),
        showsPrices && translate(`decks:cardScan.condition.${copy?.condition ?? "NM"}`),
        printingPrice && cardPriceText(printingPrice),
      ])
    : ""
  const buyPrinting: BuyPrinting = {
    printingId:
      focusedPrinting?.printingId ??
      card.printingId ??
      (hasPricingCatalog ? card.cardId : undefined),
    cardId: focusedPrinting?.cardId ?? card.cardId,
    setCode: focusedPrinting ? focusedPrinting.setCode : card.setCode,
    collectorNumber: focusedPrinting ? focusedPrinting.collectorNumber : card.collectorNumber,
    priceCents: printingPrice?.cents,
    priceStore: printingPrice?.store,
  }
  const bought = onBuy && toBuyCount ? toBuyCount(buyPrinting) : 0
  useEffect(() => {
    setTargetRulingY(undefined)
    userScrolled.current = false
  }, [card.cardId, focusRulingKey, visible])
  useEffect(() => {
    if (
      !visible ||
      !focusRulingKey ||
      userScrolled.current ||
      detailsY === undefined ||
      rulingsY === undefined ||
      targetRulingY === undefined
    )
      return
    scroll.current?.scrollTo({
      y: Math.max(0, detailsY + rulingsY + targetRulingY - theme.spacing.sm),
      animated: !reducedMotion,
    })
  }, [
    visible,
    focusRulingKey,
    detailsY,
    rulingsY,
    targetRulingY,
    contentHeight,
    viewportHeight,
    card.cardId,
    theme.spacing.sm,
    reducedMotion,
  ])
  useEffect(() => {
    const top = keyword?.anchor?.top
    if (top === undefined || popoverHeight === 0) return
    const y = popoverScroll({ top, height: popoverHeight, ...viewport.current })
    if (y !== undefined) scroll.current?.scrollTo({ y, animated: true })
  }, [keyword, popoverHeight])
  const remindersVersion = useKeywordRemindersVersion()
  const faces = readCardFaces(details?.faceDetails)
  const face = faces[faceIndex]
  // why: Pokémon printings that share a name are different cards, so this card's text and rulings are wrong for them.
  const previewsOtherCard = Boolean(
    ownPrinting && focusedPrinting && focusedPrinting.cardId !== ownPrinting.cardId,
  )
  const visibleDetails = previewsOtherCard ? undefined : (face ?? details)
  const visibleName =
    previewsOtherCard && focusedPrinting ? focusedPrinting.name : (face?.name ?? card.name)
  useEffect(() => {
    const source = gameRules(card.game)
    if (source?.kind !== "text" || !source.keyword) return
    const rules = loadStoredRules(source)?.rules
    const define = source.keyword
    setGlossary(rules && { define: (name) => define(rules, name) })
  }, [card.game])
  const usesScryfall =
    systemDefinition(card.game)?.integration.capabilities.cardCatalog.provider === "scryfall"
  const keywordRules = useMemo(() => {
    void remindersVersion
    return new Map(
      (details?.keywords?.split("\n") ?? []).flatMap((name): [string, KeywordRule][] => {
        const rule = glossary?.define(name)
        if (rule) return [[name, rule]]
        if (usesScryfall && visibleDetails?.oracleText) {
          const inline = extractKeywordReminder(visibleDetails.oracleText, name)
          if (inline) return [[name, { source: "reminder", definition: inline, rules: [] }]]
        }
        const fallback = lookupKeywordReminder(card.game, name)
        return fallback
          ? [
              [
                name,
                {
                  source: "reminder",
                  definition: fallback.text,
                  sourceCard: fallback.cardName,
                  rules: [],
                },
              ],
            ]
          : []
      }),
    )
  }, [
    card.game,
    details?.keywords,
    glossary,
    remindersVersion,
    usesScryfall,
    visibleDetails?.oracleText,
  ])
  const keywordRule = keyword ? keywordRules.get(keyword.name) : undefined
  const openKeyword = (name: string, event?: GestureResponderEvent) => {
    if (keyword?.name === name) return setKeyword(undefined)
    const rule = keywordRules.get(name)?.id
    if (rule && card.game) captureAnalytics("keyword_viewed", { system: card.game, rule })
    setPopoverHeight(0)
    const tap = event?.nativeEvent
    if (!tap || !content.current) return setKeyword({ name })
    content.current.measureInWindow((x, y) =>
      setKeyword({
        name,
        anchor: { top: tap.pageY - y + KEYWORD_GAP, left: tap.pageX - x },
      }),
    )
  }
  const magicCards = useMagicCards(format === "paupercommander" ? (card.game ?? "") : "")
  const needsColor = details?.commanderEligibility === "color-choice"
  const hasUncommon =
    format === "paupercommander" &&
    (knownUncommonPrinting ||
      (card.game !== undefined
        ? cardHasUncommonPrinting(
            card.game,
            { name: card.name, cardId: card.cardId },
            details,
            magicCards,
          )
        : details?.rarity === "uncommon" ||
          details?.pauperCommanderLegality === "restricted" ||
          details?.hasUncommonPrinting === "true"))
  const ruleProblem = commanderRuleProblem(details, format, {
    allowBackground,
    hasUncommonPrinting: hasUncommon,
  })
  const commanderProblem =
    ruleProblem === "unverified"
      ? translate("decks:cardFocus.eligibilityUnverified")
      : ruleProblem === "ineligible"
        ? translate("decks:cardFocus.ineligible")
        : ruleProblem === "banned" || ruleProblem === "not_legal"
          ? translate("decks:cardFocus.notLegal", {
              format: formatName(card.game ?? "mtg", format),
            })
          : undefined
  const nameWarning =
    onSetCommander && !commanderProblem ? commanderNameWarning(card.name) : undefined
  const printing = details ? printingLine(details) : ""
  const onlineScryfallId =
    systemDefinition(card.game)?.integration.capabilities.cardCatalog.provider === "scryfall" &&
    card.cardId &&
    /^[0-9a-f-]{36}$/i.test(card.cardId)
      ? card.cardId
      : undefined
  const rulingsGame = card.game
  const hasRulings =
    Boolean(onlineScryfallId) ||
    Boolean(
      rulingsGame &&
      card.cardId &&
      ((lookupOfflineCardRulings({
        game: rulingsGame,
        cardId: card.cardId,
        oracleId: card.oracleId,
        name: card.name,
      })?.length ?? 0) > 0 ||
        (isCardRulingsGame(rulingsGame) && catalogDb.hasCardRulings(rulingsGame))),
    )
  const awaitingDetails = detailsPending && !detailsHoldExpired
  const showRulings =
    hasRulings &&
    !previewsOtherCard &&
    Boolean(rulingsGame) &&
    (!awaitingDetails || initialRulingsOpen || Boolean(focusRulingKey))
  const imageCredit = systemDefinition(card.game)?.integration.rights.imageCredit
  const colorIdentity = cardColorIdentityLabel(details, card.name)
  const smallImageUrl = face ? face.smallImageUrl : (details?.smallImageUrl ?? card.smallImageUrl)
  const displayImageUrl = face
    ? (face.imageUrl ?? smallImageUrl)
    : (details?.imageUrl ?? card.imageUrl ?? smallImageUrl)
  const otherPrinting =
    faceIndex === 0 && focusedPrinting && focusedPrinting.printingId !== initialPrintingId
      ? focusedPrinting
      : undefined
  const printingImageUrl = otherPrinting
    ? (otherPrinting.imageUrl ?? otherPrinting.smallImageUrl)
    : ((faceIndex === 0 ? focusedPrinting?.imageUrl : undefined) ?? displayImageUrl)
  const printingCardId =
    faceIndex === 0 && !otherPrinting && !focusedPrinting?.imageUrl ? card.cardId : undefined
  const printingThumbnailUrl = otherPrinting ? otherPrinting.smallImageUrl : smallImageUrl
  const imageAccessibilityLabel = [
    visibleName,
    visibleDetails?.typeLine,
    visibleDetails?.oracleText && spokenCardText(card.game, visibleDetails.oracleText),
  ]
    .filter(Boolean)
    .join(". ")
  const closeLabel = translate("decks:cardFocus.close")
  // why: a deck's pinned actions leave little height, and full-width art would push the printing and its offer out of sight.
  const $art = switchesPrinting
    ? [
        $cardImage,
        {
          width: Math.min(
            focusedImageWidth,
            Math.max(160, (viewportHeight - PRINTING_ROWS_HEIGHT) * CARD_ASPECT_RATIO),
          ),
          opacity: viewportHeight ? 1 : 0,
        },
      ]
    : $cardImage

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      onDismissed={onDismissed}
      size="full"
      expanded
      testID="card-focus-dialog"
    >
      <View style={themed($header)}>
        {/* why: Android focuses the sheet's first selectable text as it opens, and the scroll view jumps to it when that is the rules text. */}
        <Text
          preset="subheading"
          selectable={Platform.OS === "android"}
          style={themed($name)}
          text={visibleName}
        />
        <PressableIcon
          testID="card-focus-close"
          icon="x"
          size={24}
          accessibilityRole="button"
          accessibilityLabel={closeLabel}
          containerStyle={themed($closeButton)}
          onPress={onClose}
        />
      </View>
      {faces.length === 2 ? (
        <View style={themed($faceControls)}>
          <SegmentedControl
            testID="card-face"
            segments={[
              { id: "0", label: translate("decks:cardFocus.front") },
              { id: "1", label: translate("decks:cardFocus.back") },
            ]}
            selectedId={String(faceIndex)}
            onSelect={(id) => setFaceIndex(Number(id))}
          />
        </View>
      ) : null}
      <ScrollView
        ref={scroll}
        style={$scrollBody}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={64}
        onScrollBeginDrag={() => (userScrolled.current = true)}
        onScroll={(event) => (viewport.current.scrolled = event.nativeEvent.contentOffset.y)}
        onContentSizeChange={(_, height) => setContentHeight(height)}
        onLayout={(event) => {
          const height = event.nativeEvent.layout.height
          viewport.current.visible = height
          setViewportHeight(height)
        }}
        contentContainerStyle={$grow}
      >
        <View ref={content} style={[themed($scrollContent), $grow]}>
          {showCycler && focusedPrinting && printings.length > 0 ? (
            printings.length > 1 ? (
              <PrintingSlide
                slide={slide}
                page={page}
                artStyle={$art}
                renderCardAtStep={(step) =>
                  step === 0 ? (
                    <PrintingArt
                      focused
                      printingId={focusedPrinting.printingId}
                      game={card.game}
                      cardId={printingCardId}
                      testID="card-focus-image"
                      accessibilityLabel={imageAccessibilityLabel}
                      crossfadeKey={`${focusedPrinting.printingId}:${faceIndex}`}
                      // why: the catalog stores front art only, so the back face keeps the face image.
                      source={printingImageUrl}
                      placeholder={printingThumbnailUrl}
                      estimatedWidth={focusedImageWidth}
                      style={$art}
                    />
                  ) : (
                    <PrintingArt
                      focused={false}
                      printingId={printingAt(step).printingId}
                      game={card.game}
                      accessibilityLabel={printingAt(step).name}
                      crossfadeKey={`${printingAt(step).printingId}:0`}
                      source={printingAt(step).imageUrl}
                      placeholder={printingAt(step).smallImageUrl}
                      estimatedWidth={focusedImageWidth}
                      style={$art}
                    />
                  )
                }
              />
            ) : (
              <CardImage
                game={card.game}
                cardId={printingCardId}
                testID="card-focus-image"
                accessibilityLabel={imageAccessibilityLabel}
                source={printingImageUrl}
                placeholder={printingThumbnailUrl}
                estimatedWidth={focusedImageWidth}
                style={$art}
              />
            )
          ) : (
            <CardImage
              game={card.game}
              cardId={faceIndex === 0 ? card.cardId : undefined}
              testID="card-focus-image"
              accessibilityLabel={imageAccessibilityLabel}
              source={displayImageUrl}
              placeholder={smallImageUrl}
              estimatedWidth={focusedImageWidth}
              style={$art}
            />
          )}
          {showCycler && focusedPrinting ? (
            <View style={themed($printingBar)}>
              <PressableIcon
                testID="card-focus-printing-prev"
                icon="back"
                size={18}
                color={theme.colors.tint}
                containerStyle={printings.length < 2 ? $dimmed : undefined}
                accessibilityRole="button"
                accessibilityLabel={translate("decks:cardFocus.previousPrinting")}
                disabled={printings.length < 2}
                onPress={() => slide.slideBy(-1)}
              />
              <Pressable
                testID="card-focus-printing-bar"
                accessibilityRole="button"
                accessibilityLabel={printingBarText}
                accessibilityHint={translate("decks:cardFocus.changePrinting")}
                style={themed($printingInfo)}
                onPress={onChangePrinting ?? (() => setPrintingsOpen(true))}
              >
                <Text
                  size="sm"
                  text={printingBarText}
                  style={[$printingText, pricing === "dim" && themed($dimText)]}
                />
                <Icon icon="chevronDown" size={16} color={theme.colors.textDim} />
              </Pressable>
              <PressableIcon
                testID="card-focus-printing-next"
                icon="forward"
                size={18}
                color={theme.colors.tint}
                containerStyle={printings.length < 2 ? $dimmed : undefined}
                accessibilityRole="button"
                accessibilityLabel={translate("decks:cardFocus.nextPrinting")}
                disabled={printings.length < 2}
                onPress={() => slide.slideBy(1)}
              />
            </View>
          ) : null}
          {onUsePrinting &&
          focusedPrinting &&
          (copy?.printingUnconfirmed || focusedPrinting.printingId !== initialPrintingId) ? (
            <TextAction
              testID="card-focus-use-printing"
              tx="decks:cardFocus.usePrinting"
              style={$usePrinting}
              onPress={() => onUsePrinting(focusedPrinting, copyFinish)}
            />
          ) : null}
          {children}
          {onBuy ? (
            <View style={themed($buyAction)}>
              <Button
                testID="card-focus-buy"
                preset={bought ? "primary" : "secondary"}
                tx={bought ? undefined : "decks:cardFocus.toBuy"}
                text={bought ? formatCopies(bought) : undefined}
                LeftAccessory={bought ? BoughtCheck : undefined}
                accessibilityLabel={
                  bought && Platform.OS === "web"
                    ? translate("decks:cardFocus.inToBuy", { count: bought })
                    : translate("decks:cardFocus.toBuy")
                }
                accessibilityValue={
                  bought
                    ? { text: translate("decks:cardFocus.inToBuy", { count: bought }) }
                    : undefined
                }
                onPress={() => {
                  if (Platform.OS !== "web")
                    AccessibilityInfo.announceForAccessibility(
                      translate("decks:cardFocus.inToBuy", { count: bought + 1 }),
                    )
                  onBuy(buyPrinting)
                }}
              />
            </View>
          ) : null}
          <View
            testID="card-focus-details"
            style={themed($details)}
            onLayout={(event) => setDetailsY(event.nativeEvent.layout.y)}
          >
            {visibleDetails?.manaCost ? (
              <CardSymbolText
                game={card.game}
                size="sm"
                style={themed($dimText)}
                text={visibleDetails.manaCost}
              />
            ) : null}
            {visibleDetails?.typeLine ? (
              <Text size="sm" tone="dim" text={visibleDetails.typeLine} />
            ) : null}
            {colorIdentity ? <Text size="sm" text={colorIdentity} /> : null}
            {visibleDetails?.oracleText ? (
              <CardSymbolText
                game={card.game}
                selectable
                text={visibleDetails.oracleText}
                keywords={[...keywordRules.keys()]}
                activeKeyword={keyword?.name}
                onPressKeyword={openKeyword}
              />
            ) : null}
            {keyword && keywordRule && !keyword.anchor ? (
              <KeywordPopover
                key={keyword.name}
                name={keyword.name}
                rule={keywordRule}
                onClose={() => setKeyword(undefined)}
                onOpenRule={onOpenRule}
              />
            ) : null}
            {detailsPending ? (
              <Text size="sm" tone="dim" tx="decks:cardFocus.loadingDetails" />
            ) : null}
            {showRulings && rulingsGame ? (
              <CardRulings
                key={`${rulingsGame}:${card.cardId ?? card.name}:${focusRulingKey ?? ""}`}
                game={rulingsGame}
                cardId={card.cardId}
                oracleId={card.oracleId}
                name={card.name}
                onlineScryfallId={onlineScryfallId}
                defaultOpen={initialRulingsOpen}
                focusRulingKey={focusRulingKey}
                onLayout={setRulingsY}
                onFocusRulingLayout={setTargetRulingY}
              />
            ) : null}
            {printing && !focusedPrinting ? <Text size="xs" tone="dim" text={printing} /> : null}
            {onChangePrinting && !focusedPrinting ? (
              <TextAction
                testID="card-focus-change-printing"
                tx="decks:cardFocus.changePrinting"
                size="xs"
                style={$changePrinting}
                onPress={onChangePrinting}
              />
            ) : null}
            {imageCredit && !awaitingDetails ? (
              <Text size="xxs" tone="dim" text={imageCredit} />
            ) : null}
            {detailsError ? (
              onRetryDetails ? (
                <RetryableError
                  message={detailsError}
                  retryAfterMs={detailsRetryAfterMs}
                  onRetry={onRetryDetails}
                  testID="retry-card-details"
                />
              ) : (
                <AlertNote text={detailsError} />
              )
            ) : null}
          </View>
          {keyword?.anchor && keywordRule ? (
            <>
              <Pressable
                testID="card-focus-keyword-dismiss"
                accessible={false}
                importantForAccessibility="no-hide-descendants"
                style={StyleSheet.absoluteFill}
                onPress={() => setKeyword(undefined)}
              />
              <KeywordPopover
                key={keyword.name}
                name={keyword.name}
                rule={keywordRule}
                anchor={keyword.anchor}
                onClose={() => setKeyword(undefined)}
                onOpenRule={onOpenRule}
                onHeight={setPopoverHeight}
              />
            </>
          ) : null}
          {keyword?.anchor ? <View style={{ height: popoverHeight }} /> : null}
        </View>
      </ScrollView>
      {printingsOpen ? (
        <View accessibilityViewIsModal style={themed($printingsOverlay)}>
          <View style={themed($printingsHead)}>
            <Text preset="subheading" tx="decks:cardFocus.printings" />
            <PressableIcon
              testID="card-focus-printings-close"
              icon="x"
              size={24}
              accessibilityRole="button"
              accessibilityLabel={closeLabel}
              onPress={() => setPrintingsOpen(false)}
            />
          </View>
          <PrintingList
            game={card.game ?? ""}
            fill
            printings={printings}
            selectedPrintingId={focusedPrinting?.printingId}
            price={(item) => printingPrices.get(item.printingId)}
            onPick={(item) => {
              selectPrinting(item.printingId)
              setPrintingsOpen(false)
            }}
          />
        </View>
      ) : null}
      {onSetCommander ? (
        <View style={themed($details)}>
          {needsColor ? (
            <SelectField
              testID="commander-color"
              label={translate("decks:cardFocus.commanderColor")}
              field="commanderColor"
              options={COMMANDER_COLORS.map((id) => ({ id, label: colorLabel(id) }))}
              value={commanderColor}
              onSelect={(color) => setCommanderColor(COMMANDER_COLORS.find((id) => id === color))}
            />
          ) : null}
          {commanderProblem ? <Text size="xs" text={commanderProblem} /> : null}
          {nameWarning ? (
            <Text size="xs" tone="dim" testID="commander-name-warning" text={nameWarning} />
          ) : null}
          <Button
            testID="set-commander"
            tx="decks:cardFocus.setCommander"
            disabled={Boolean(commanderProblem) || (needsColor && !commanderColor)}
            onPress={() => onSetCommander(needsColor ? commanderColor : undefined)}
          />
        </View>
      ) : null}
      {onAdd ? (
        <View style={themed($details)}>
          {addError ? <AlertNote text={addError} /> : null}
          <Button
            testID="card-focus-add"
            tx="decks:cardFocus.addToDeck"
            onPress={() => setAddError(onAdd())}
          />
        </View>
      ) : null}
      {move || onMarkOwned ? (
        <View style={themed($cardActions)}>
          {onMarkOwned ? (
            <TextAction
              testID="card-focus-mark-owned"
              tx="decks:collection.markOwned"
              onPress={onMarkOwned}
            />
          ) : null}
          {move ? (
            <TextAction testID="card-focus-move" text={move.label} onPress={move.onPress} />
          ) : null}
        </View>
      ) : null}
      {showQuantity ? (
        <View testID="card-focus-quantity" style={themed($quantityRow)}>
          <Text
            size="sm"
            style={themed($quantityLabel)}
            text={translate("decks:cardFocus.quantityIn", {
              quantity: card.quantity,
              section: card.boardLabel,
            })}
          />
          {onDecrement ? (
            <Button
              text="−"
              testID="card-focus-decrement"
              style={themed($quantityButton)}
              onPress={onDecrement}
            />
          ) : null}
          {onIncrement ? (
            <Button
              text="+"
              testID="card-focus-increment"
              style={themed($quantityButton)}
              onPress={onIncrement}
            />
          ) : null}
        </View>
      ) : null}
    </Sheet>
  )
}

const $scrollBody: ViewStyle = { flex: 1 }
const $dimmed: ViewStyle = { opacity: 0.4 }
const $changePrinting: ViewStyle = { alignSelf: "flex-start" }
const $usePrinting: ViewStyle = { alignSelf: "center", alignItems: "center" }
const $printingText: TextStyle = { flexShrink: 1 }
// why: blank space under short card text still counts as outside the keyword popover.
const $grow: ViewStyle = { flexGrow: 1 }
const $scrollContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.sm })
const $header: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  minHeight: 44,
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.sm,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $cardImage: ImageStyle = {
  width: "100%",
  maxWidth: 420,
  alignSelf: "center",
  aspectRatio: CARD_ASPECT_RATIO,
}
const $faceControls: ThemedStyle<ViewStyle> = ({ spacing }) => ({ paddingVertical: spacing.xs })
const $details: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $name: ThemedStyle<TextStyle> = () => ({ flexShrink: 1 })
const $closeButton: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 44,
  minWidth: 44,
  flexShrink: 0,
  alignItems: "flex-end",
  justifyContent: "center",
  paddingStart: spacing.sm,
})
const $dimText: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.textDim })
const $quantityRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  paddingTop: spacing.sm,
  borderTopWidth: 1,
  borderTopColor: colors.separator,
})
const $cardActions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  columnGap: spacing.lg,
})
const $quantityLabel: ThemedStyle<TextStyle> = ({ colors }) => ({
  flexGrow: 1,
  flexShrink: 1,
  color: colors.textDim,
})
const $quantityButton: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 44,
  minWidth: 44,
  paddingVertical: spacing.xxs,
  paddingHorizontal: spacing.sm,
})
const $printingBar: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
})
const $printingInfo: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  flexDirection: "row",
  gap: spacing.xxs,
  minHeight: 44,
  alignItems: "center",
  justifyContent: "center",
})
const $buyAction: ThemedStyle<ViewStyle> = ({ spacing }) => ({ paddingHorizontal: spacing.sm })
const $printingsOverlay: ThemedStyle<ViewStyle> = ({ colors }) => ({
  position: "absolute",
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  backgroundColor: colors.background,
  zIndex: 3,
})
const $printingsHead: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.sm,
  paddingHorizontal: spacing.sm,
  paddingVertical: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
