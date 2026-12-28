import {
  type ComponentProps,
  Fragment,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import {
  AppState,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native"
import type { ImageStyle, LayoutRectangle, StyleProp, TextStyle, ViewStyle } from "react-native"
import { useCameraPermissions } from "expo-camera"
import * as ScreenOrientation from "expo-screen-orientation"
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler"
import { useMMKVString } from "react-native-mmkv"
import Animated, {
  FadeIn,
  FadeOut,
  interpolateColor,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { BottomActionBar } from "@/components/BottomActionBar"
import { Button } from "@/components/Button"
import { CardImage } from "@/components/CardImage"
import { DeckActionsSheet, type DeckAction } from "@/components/DeckActionsSheet"
import { Header, HEADER_HEIGHT } from "@/components/Header"
import { Icon, type IconTypes } from "@/components/Icon"
import { List } from "@/components/List"
import { SectionHeader } from "@/components/NumberLane"
import { Screen } from "@/components/Screen"
import { Sheet } from "@/components/Sheet"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { SwipeActionRow } from "@/components/SwipeActionRow"
import { Text, type TextProps } from "@/components/Text"
import { TextField } from "@/components/TextField"
import {
  CardFinishIcon,
  CardFinishOverlay,
  finishMarkKind,
} from "@/features/collection/CardFinishOverlay"
import { listCardPrintings, lookupPrintingPrice } from "@/features/collection/cardPricing"
import {
  createScanCatalogLookup,
  isBasicLandName,
  resolveScannedPrinting,
  syncCatalogPrintingsAndPrices,
  useCatalogAvailable,
  useCatalogSync,
} from "@/features/collection/catalogSync"
import { COLLECTION_GAMES, collectionGameLabel } from "@/features/collection/collectionGames"
import { MissingPrice, UnpricedDetail } from "@/features/collection/MissingPrice"
import { copyVariant, finishChoicesForPrinting } from "@/features/collection/printingFinishes"
import {
  PrintingPickerSheet,
  type PrintingPickResult,
} from "@/features/collection/PrintingPickerSheet"
import type { CollectionGame } from "@/features/collection/systemCapabilities"
import {
  supportsCardPricing,
  supportsCardScanning,
  systemCommerceCapabilities,
} from "@/features/collection/systemCapabilities"
import { LOCAL_KEYS, localGameRepository, syncStatsEnabled } from "@/features/game/localPersistence"
import {
  formatConjunction,
  formatCurrency,
  formatList,
  formatNumber,
  joinParts,
  separator,
} from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"
import { useAppTheme } from "@/theme/context"
import { startFromLeft } from "@/theme/direction"
import { radius } from "@/theme/radius"
import { spacing } from "@/theme/spacing"
import type { ThemedStyle } from "@/theme/types"
import { captureAnalytics } from "@/utils/analytics"
import { storage } from "@/utils/storage"
import { useReducedMotion } from "@/utils/useReducedMotion"

import { pickedCount, type CardFilterState } from "./cardFilters"
import {
  cardNameIndex,
  closestNamesFromCardTop,
  type CardNameIndex,
  type CardNameMatch,
} from "./cardNameMatch"
import {
  COLLECTOR_LANGUAGES,
  cardScanSpec,
  flippedScanBands,
  scanFrameName,
  scanOcrBands,
  type CollectorHint,
} from "./cardScan"
import { CardScanStats } from "./CardScanStats"
import { outlinedCardInView, type ScanFraming } from "./cardTextLayout"
import type { DeckScanSlot } from "./deckScanSlot"
import {
  newFoilFeatureAccumulator,
  observeFoilFrame,
  resolveAutoFinishLabel,
  summarizeFoilFeatures,
  type AutoFinishLabel,
  type FoilFeatureAccumulator,
} from "./foilFeatures"
import {
  applyPokemonScanBandLanguages,
  dismissLanguageMismatchHint,
  newCjkOcrProbeState,
  newLanguageMismatchHintState,
  resetCjkOcrProbe,
  stepChineseComingSoonHint,
  stepCjkOcrProbe,
  stepLanguageMismatchHint,
} from "./languageMismatchHint"
import { isLookedFor, LOOKING_FOR_FILTERS, needsCardFile } from "./lookingFor"
import { LookingForPicker } from "./LookingForPicker"
import { createScanAnalyticsController, type ScanAnalyticsSnapshot } from "./scanAnalytics"
import {
  assessScanConfidence,
  cardAndPrintingConfidence,
  CONFIDENT_SCAN,
  overallConfidence,
  refineScanConfidence,
  resolveConfidenceAfterEdit,
  uncertainDimensions,
  type ConfidenceDimension,
  type ConfidenceLevel,
  type ScanConfidence,
} from "./scanConfidence"
import {
  CAMERA_BACKING,
  CAMERA_HAIRLINE,
  CAMERA_WARN,
  ON_CAMERA,
  ON_CAMERA_DIM,
  $scanSheet,
  clampZoom,
  LastCardBar,
  nextTorchLevel,
  type ScanBarItem,
  NewScanDefaults,
  ScanRail,
  type ScanDeck,
} from "./ScanControls"
import { createScanDiagnostics, type ScanDiagnostics } from "./scanDiagnostics"
import { SCAN_FLIGHT_MS, ScanFlight } from "./ScanFlight"
import { readScanFrame, type CardCertainty, type PrintingCertainty } from "./scanFrame"
import {
  frameCueEqual,
  newFrameCueState,
  observeFrameCue,
  resetFrameCueTiming,
  resolveFrameCue,
  heldStatus,
  type FrameCue,
  type RawFrameStatus,
} from "./scanFrameCue"
import type { PrintingEvidence } from "./scanReconcile"
import {
  holdCameraAdd,
  holdCorrection,
  holdRescan,
  IN_FRAME_UPGRADE_WINDOW_MS,
  isSymbolOnlyPrinting,
  newScanSession,
  nextUpsideDown,
  noteAccepted,
  releaseHeld,
  rememberPickedSet,
  sameCardName,
  stepScanSession,
  visualPickOf,
  type ScanUpgrade,
  type VisualPick,
} from "./scanSession"
import { useMagicCards } from "./useMagicCards"
import type { CardCondition, CardFinish } from "../../../convex/lib/cardPricing"
import { localizedCatalogGame } from "../../../convex/lib/catalogManifest"
import { systemDefinition } from "../../../convex/lib/systems"
import {
  CardTextCamera,
  downloadJapaneseOcr,
  getJapaneseOcrStatus,
  prepareScanHaptics,
  scanHaptic,
  type ScanHaptic,
  supportsJapaneseCardText,
  type CardCameraCapabilities,
  type CardPhotoText,
  type JapaneseOcrStatus,
} from "../../../modules/card-text-reader"

let pokemonLanguageIntent = 0
function nextPokemonLanguageIntent() {
  pokemonLanguageIntent += 1
  return pokemonLanguageIntent
}
function isLatestPokemonLanguageIntent(intent: number) {
  return pokemonLanguageIntent === intent
}

export type CardScan = { rowsFromCardTop: string[][]; photo: CardPhotoText; framing: ScanFraming }
export type ScannedCardAdd =
  | { imageUrl?: string; slot?: DeckScanSlot }
  | { error: string; retryable?: boolean; retryAfterMs?: number }

export type ScannedPrintingOverride = {
  scanId?: number
  cardId?: string
  printingId?: string
  setCode?: string
  collectorNumber?: string
  finish: CardFinish
  condition: CardCondition
  language: string
  imageUrl?: string
  smallImageUrl?: string
}

export type ScannedPrintingUpdate = {
  name: string
  printingId: string
  setCode: string
  collectorNumber: string
  finish: CardFinish
  condition: CardCondition
  language?: string
  imageUrl?: string
  smallImageUrl?: string
  retailCents?: number
  buylistCents?: number
}

export type ScannedPrintingPayload = {
  id: number
  replacesId?: number
  name: string
  cardId?: string
  printingId?: string
  setCode?: string
  collectorNumber?: string
  finish: CardFinish
  condition: CardCondition
  language: string
  imageUrl?: string
  retailCents?: number
  buylistCents?: number
}

export type ScanMatchFeedback = {
  kind: "matched" | "already" | "notFound"
  message: string
  detail?: string
  sameCardTarget?: ScanReplaceTarget
}

export type ScanReplaceTarget = {
  id: string
  name: string
  detail?: string
  imageUrl?: string
}

type ScannedCard = CardNameMatch & {
  id: number
  alternates: string[]
  imageUrl?: string
  cardId?: string
  printingId?: string
  setCode?: string
  collectorNumber?: string
  finish: CardFinish
  condition: CardCondition
  language: string
  retailCents?: number
  buylistCents?: number
  slot?: DeckScanSlot
  matchDetail?: string
  symbolOnly?: boolean
  /** why: set only by the scanner's own check, so a card the player added or kept is never dropped again. */
  looked?: "matched" | "skipped"
  confidence?: ScanConfidence
  state: "adding" | "retrying" | "added" | "failed"
}
type CameraAddTally = {
  cardName: string
  card: CardCertainty
  printing: PrintingCertainty
  viablePrintings: readonly string[]
  ambiguousAtAdd: boolean
  printingEdited: boolean
  confidence: ScanConfidence
  prompted?: ConfidenceDimension
  predictedFinish: CardFinish
  foilFeatures: FoilFeatureAccumulator
  autoFinishLabel?: AutoFinishLabel
}
type ScanStatus = RawFrameStatus

type AcceptOptions = {
  replacesId?: number
  evidence?: PrintingEvidence
  bottomLines?: readonly string[]
  visualPick?: VisualPick
  explicitRepeat?: boolean
  symbolOnly?: boolean
  /** why: every printing the card could be, to check against what the player is looking for. A card added by hand leaves it out. */
  candidates?: readonly CatalogPrinting[]
}

const ALTERNATE_COUNT = 5
const UNLOGGED_DRAFT_ID = -1
const ADD_BATCH_SIZE = 10
const ADD_BATCH_WAIT_MS = 1500
// why: a tap meant for the readout or a button just after a card is added should not add it again.
const ADD_ANOTHER_DEBOUNCE_MS = 350
// why: a card going unread this long and coming back is often the next copy under it. In recorded stacks jostling looks the same up to 8% of the time, so it only buzzes again and never adds.
const REPEAT_GAP_MS = 600

// why: Scryfall pauses lookups for 30 seconds after a 429, so the last waits outlast a pause.
const RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000]
const BASIC_LANDS = new Set([
  "Plains",
  "Island",
  "Swamp",
  "Mountain",
  "Forest",
  "Wastes",
  "Snow-Covered Plains",
  "Snow-Covered Island",
  "Snow-Covered Swamp",
  "Snow-Covered Mountain",
  "Snow-Covered Forest",
  "Snow-Covered Wastes",
])

// why: the brand tint is close to red, so scan results use their own green and red.
const SCAN_GREEN = "#34C759"
const SCAN_RED = "#FF5C5C"

function repriced(game: string, card: ScannedCard): ScannedCard {
  if (!card.printingId) return card
  const { retailCents, buylistCents } = lookupPrintingPrice(
    localizedCatalogGame(game, card.language),
    card.printingId,
    card.finish,
    card.condition,
  )
  return { ...card, retailCents, buylistCents }
}

function cardConfidenceLabel(card: ScannedCard) {
  const base = cardLabel(card)
  if (!card.confidence) return base
  const level = overallConfidence(card.confidence)
  if (level === "green") return base
  const fields = formatConjunction(
    uncertainDimensions(card.confidence, level).map((dimension) =>
      translate(`decks:cardScan.confidence.${dimension}`),
    ),
  )
  const suffix = translate(
    level === "red"
      ? "decks:cardScan.confidence.needsReview"
      : "decks:cardScan.confidence.uncertain",
    { fields },
  )
  return formatList([base, suffix])
}

function confidenceBorderStyle(level: ConfidenceLevel, darkSurface: boolean): ViewStyle {
  if (level === "red") {
    return {
      borderWidth: 3,
      padding: 0,
      borderStyle: "solid",
      borderColor: darkSurface ? SCAN_RED : "#D12C2C",
    }
  }
  if (level === "amber") {
    return {
      borderWidth: 2,
      padding: 1,
      borderStyle: "dashed",
      borderColor: darkSurface ? CAMERA_WARN : "#C97A00",
    }
  }
  return {
    borderWidth: 1.5,
    padding: 1.5,
    borderStyle: "solid",
    borderColor: darkSurface ? SCAN_GREEN : "#1F9D45",
  }
}

const FRAME_WIDTH = 0.88
const FRAME_FLASH_MS = 400
const LANDED_COVER_MS = 250
const SESSION_PULSE_DELAY_MS = Math.round(SCAN_FLIGHT_MS * 0.65)
const READOUT_PADDING = 10
const PILL_HIT_SLOP = { top: spacing.xs, bottom: spacing.xs }
const READOUT_IMAGE = { width: 50, height: 70 }
const PREVIEW_INSET = 3
const PREVIEW_IMAGE = { width: 120, height: 168 }
const REVIEW_ROW_HEIGHT = 86
const REPLACE_ROW_HEIGHT = 64
const REPLACE_IMAGE = { width: 38, height: 53 } as const

// why: the slot is a direct child of the full-size overlay, so the frame's rect is already in camera-view coordinates.
function frameIn(slot: LayoutRectangle): LayoutRectangle {
  const width = Math.min(slot.width * FRAME_WIDTH, (slot.height * 63) / 88)
  const height = (width * 88) / 63
  return {
    x: slot.x + (slot.width - width) / 2,
    y: slot.y + (slot.height - height) / 2,
    width,
    height,
  }
}

function FramePill({
  testID,
  icon,
  color = ON_CAMERA,
  onPress,
  ...content
}: Pick<TextProps, "tx" | "text"> & {
  testID: string
  icon?: IconTypes
  color?: string
  onPress?: () => void
}) {
  const style = [$framePill, color !== ON_CAMERA && { borderColor: color }]
  const label = (
    <>
      {icon ? <Icon icon={icon} size={14} color={color} /> : null}
      <Text
        size="xs"
        weight="medium"
        numberOfLines={2}
        style={[$framePillText, { color }]}
        {...content}
      />
    </>
  )
  if (!onPress) {
    return (
      <View testID={testID} style={style} pointerEvents="none">
        {label}
      </View>
    )
  }
  return (
    <TouchableOpacity
      testID={testID}
      accessibilityRole="button"
      style={style}
      hitSlop={PILL_HIT_SLOP}
      onPress={onPress}
    >
      {label}
    </TouchableOpacity>
  )
}

function cardLabel(card: CardNameMatch) {
  return card.printedName ? `${card.printedName} (${card.name})` : card.name
}

type CardScannerProps = {
  game: string
  onGameChange?: (game: CollectionGame) => void
  nameIndex: CardNameIndex | undefined
  singleton: boolean
  copiesInDeck: (name: string) => number
  addCards: (
    names: string[],
    overrides?: readonly (ScannedPrintingOverride | undefined)[],
  ) => Promise<ScannedCardAdd[]>
  removeCard?: (name: string, scanId?: number) => void
  restoreCard?: (scanId: number) => boolean | void
  onRead?: (scan: CardScan, match: string | undefined) => void
  onScanPrinting?: (scan: ScannedPrintingPayload) => void
  onMatchScan?: (scan: ScannedPrintingPayload) => ScanMatchFeedback
  onAddOffList?: (scan: ScannedPrintingPayload) => ScanMatchFeedback | undefined
  onReplaceMatch?: (scan: ScannedPrintingPayload, targetId: string) => ScanMatchFeedback | undefined
  onUpdatePrinting?: (id: number, update: ScannedPrintingUpdate) => boolean | void
  namesOnly?: boolean
  scanTokens?: boolean
  /** why: only the collection scanner sorts through cards; needs onScanPrinting. */
  canLookFor?: boolean
  editsLanguage?: boolean
  instantLocalLookup?: boolean
  defaultShowPrices?: boolean
  sessionTotalCents?: number
  initialSetLock?: string
  openGamePicker?: boolean
  priceCheck?: boolean
  into?: {
    title: string
    label?: string
    options: readonly DeckAction[]
    save?: { label: string; onPress: () => void }
    note?: string
  }
  deck?: ScanDeck
  replaceTargets?: (scan: {
    id: number
    name: string
    cardId?: string
    printingId?: string
  }) => readonly ScanReplaceTarget[]
  onReplaceExtra?: (
    scanId: number,
    targetId: string,
  ) => DeckScanSlot | { error: string } | undefined
  onClose: () => void
}

export function ScanReplacePickerSheet({
  visible,
  game,
  scannedName,
  targets,
  onPick,
  onClose,
  onDismissed,
}: {
  visible: boolean
  game: string
  scannedName: string
  targets: readonly ScanReplaceTarget[]
  onPick: (target: ScanReplaceTarget) => void
  onClose: () => void
  onDismissed?: () => void
}) {
  const { themed } = useAppTheme()
  const [filter, setFilter] = useState("")
  const lastShown = useRef({ scannedName, targets })
  if (visible) lastShown.current = { scannedName, targets }
  const activeScannedName = visible ? scannedName : lastShown.current.scannedName
  const activeTargets = visible ? targets : lastShown.current.targets
  useEffect(() => {
    if (visible) setFilter("")
  }, [visible, scannedName])
  const shownTargets = useMemo(() => {
    const query = filter.trim().toLocaleLowerCase()
    if (!query) return activeTargets
    return activeTargets.filter(
      (target) =>
        target.name.toLocaleLowerCase().includes(query) ||
        (target.detail?.toLocaleLowerCase().includes(query) ?? false),
    )
  }, [filter, activeTargets])
  const showFilter = activeTargets.length > 5
  const isFullSheet = activeTargets.length > 5
  const showThumbnails = useMemo(
    () => activeTargets.some((target) => Boolean(target.imageUrl)),
    [activeTargets],
  )
  return (
    <Sheet
      visible={visible}
      size={isFullSheet ? "full" : "fit"}
      onClose={onClose}
      onDismissed={onDismissed}
      testID="card-scan-replace-sheet"
    >
      <View style={themed(isFullSheet ? $replaceSheetFull : $replaceSheet)}>
        <Text
          preset="subheading"
          numberOfLines={2}
          text={translate("decks:cardScan.replaceTitle", { card: activeScannedName })}
        />
        {showFilter ? (
          <TextField
            testID="card-scan-replace-filter"
            placeholderTx="decks:cardScan.replaceFilter"
            accessibilityLabel={translate("decks:cardScan.replaceFilter")}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            clearable
            value={filter}
            onChangeText={setFilter}
          />
        ) : null}
        <List
          testID="card-scan-replace-list"
          style={isFullSheet ? $screen : themed($sheetScroll)}
          contentContainerStyle={themed($sheetScrollContent)}
          data={shownTargets}
          keyExtractor={(item) => item.id}
          estimatedItemSize={REPLACE_ROW_HEIGHT}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListEmptyComponent={
            <Text
              size="sm"
              tone="dim"
              tx={filter.trim() ? "decks:cardScan.replaceNoMatches" : "decks:cardScan.replaceEmpty"}
            />
          }
          renderItem={({ item }) => (
            <TouchableOpacity
              testID={`card-scan-replace-option-${item.id}`}
              accessibilityRole="button"
              accessibilityLabel={joinParts([item.name, item.detail ?? ""])}
              style={themed($replaceRow)}
              onPress={() => onPick(item)}
            >
              {showThumbnails ? (
                <CardImage
                  game={game}
                  source={item.imageUrl}
                  compact
                  style={$replaceImage}
                  accessibilityLabel={item.name}
                />
              ) : null}
              <View style={$addedName}>
                <Text size="sm" weight="medium" numberOfLines={1} text={item.name} />
                {item.detail ? (
                  <Text size="meta" tone="dim" numberOfLines={1} text={item.detail} />
                ) : null}
              </View>
            </TouchableOpacity>
          )}
        />
      </View>
    </Sheet>
  )
}

// why: a game switch remounts only the session inside, so the Modal stays presented instead of sliding away and back.
export function CardScanner(props: CardScannerProps) {
  const requestCloseRef = useRef<() => void>(undefined)
  // why: clearing the picks or switching games must not turn the log into a price list of someone else's cards, so prices stay hidden until the scanner closes.
  const [hidesPrices, setHidesPrices] = useState(false)
  useEffect(() => {
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(
      () => undefined,
    )
    return () => void ScreenOrientation.unlockAsync().catch(() => undefined)
  }, [])
  return (
    <Modal visible animationType="slide" onRequestClose={() => requestCloseRef.current?.()}>
      <ScanSession
        key={props.game}
        {...props}
        requestCloseRef={requestCloseRef}
        hidesPrices={hidesPrices}
        onHidePrices={() => setHidesPrices(true)}
      />
    </Modal>
  )
}

function ScanSession({
  game,
  onGameChange,
  nameIndex,
  singleton,
  copiesInDeck,
  addCards,
  removeCard,
  restoreCard,
  onRead,
  onScanPrinting,
  onMatchScan,
  onAddOffList,
  onReplaceMatch,
  onUpdatePrinting,
  namesOnly = false,
  scanTokens = false,
  canLookFor = false,
  editsLanguage = false,
  instantLocalLookup = false,
  defaultShowPrices = true,
  sessionTotalCents,
  initialSetLock,
  openGamePicker = false,
  priceCheck = false,
  into,
  deck,
  replaceTargets,
  onReplaceExtra,
  onClose,
  requestCloseRef,
  hidesPrices,
  onHidePrices,
}: CardScannerProps & {
  hidesPrices: boolean
  onHidePrices: () => void
  requestCloseRef: RefObject<(() => void) | undefined>
}) {
  const insets = useSafeAreaInsets()
  const [permission, requestPermission] = useCameraPermissions()
  const [settings] = useMMKVString(LOCAL_KEYS.settings, storage)
  const showStats = syncStatsEnabled(settings)
  const systemCaps = systemCommerceCapabilities(game)
  const gameFinishes = systemCaps.finishes
  const scanProfile = systemCaps.scanProfile ?? "magic"
  const scanSpec = cardScanSpec(scanProfile)
  // why: Android before Q has no thermal status, and older native builds send "nominal" as its placeholder.
  const heatAvailable = Platform.OS !== "android" || Number(Platform.Version) >= 29
  const usesMtgFoilStar = Boolean(systemCaps.foilStarDetection)
  const printingLevelIdentity = Boolean(systemCaps.printingLevelIdentity)
  const [savedShowPrices, setSavedShowPrices] = useMMKVString(
    defaultShowPrices ? "decks.scannerShowPrices.collection.v1" : "decks.scannerShowPrices.deck.v1",
    storage,
  )
  const [picks, setPicks] = useState<CardFilterState>({})
  const picked = pickedCount(LOOKING_FOR_FILTERS, picks)
  const looking = picked > 0
  const showPrices =
    !hidesPrices &&
    (priceCheck || (savedShowPrices === undefined ? defaultShowPrices : savedShowPrices === "1"))
  const [savedPokemonLanguage, setSavedPokemonLanguage] = useMMKVString(
    "decks.pokemonScannerLanguage.v1",
    storage,
  )
  const jaCatalogGame = localizedCatalogGame(game, "ja")
  const hasPokemonLanguagePicker = jaCatalogGame !== game
  const supportsJaCatalog = hasPokemonLanguagePicker && supportsJapaneseCardText()
  const pokemonJaAvailable = useCatalogAvailable(jaCatalogGame, supportsJaCatalog)
  const baseCatalogSync = useCatalogSync(game, false)
  const jaCatalogSync = useCatalogSync(jaCatalogGame, false)
  const jaCatalogReady =
    supportsJaCatalog && jaCatalogSync.version >= 0 && catalogDb.hasPrintings(jaCatalogGame)
  const [jaOcrStatus, setJaOcrStatus] = useState<JapaneseOcrStatus>(() =>
    !supportsJaCatalog ? "unavailable" : Platform.OS === "ios" ? "ready" : "notDownloaded",
  )
  const [jaDownloading, setJaDownloading] = useState(false)
  const [jaDownloadFailed, setJaDownloadFailed] = useState(false)
  const [choosingCatalogLanguage, setChoosingCatalogLanguage] = useState(false)
  useEffect(() => {
    if (!supportsJaCatalog) {
      setJaOcrStatus("unavailable")
      return
    }
    let cancelled = false
    getJapaneseOcrStatus()
      .then((next) => {
        if (!cancelled) setJaOcrStatus(next)
      })
      .catch(() => {
        if (!cancelled) setJaOcrStatus("unavailable")
      })
    return () => {
      cancelled = true
    }
  }, [supportsJaCatalog, choosingCatalogLanguage])
  useEffect(() => {
    if (!supportsJaCatalog || jaDownloading || jaOcrStatus !== "downloading") return
    let cancelled = false
    const timer = setInterval(() => {
      getJapaneseOcrStatus()
        .then((next) => {
          if (!cancelled && next !== "downloading") setJaOcrStatus(next)
        })
        .catch(() => {
          if (!cancelled) setJaOcrStatus("failed")
        })
    }, 1000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [supportsJaCatalog, jaDownloading, jaOcrStatus])
  const jaBothReady = supportsJaCatalog && jaOcrStatus === "ready" && jaCatalogReady
  const showJaOption = supportsJaCatalog && pokemonJaAvailable && jaOcrStatus !== "unavailable"
  const jaIsDownloading = jaDownloading || jaOcrStatus === "downloading"
  const jaIsFailed = !jaIsDownloading && (jaDownloadFailed || jaOcrStatus === "failed")
  const pokemonScanLanguage: "en" | "ja" =
    jaBothReady && savedPokemonLanguage === "ja" ? "ja" : "en"
  const catalogGame = supportsJaCatalog && pokemonScanLanguage === "ja" ? jaCatalogGame : game
  const defaultCatalogLanguage = catalogGame === "pokemon-ja" ? "ja" : "en"
  const catalogSync = useCatalogSync(catalogGame, true)
  const effectiveNameIndex = useMemo(() => {
    if (catalogGame === game) return nameIndex
    const names = catalogSync.version >= 0 ? catalogDb.listPrintingNames(catalogGame) : []
    return names.length > 0 ? cardNameIndex(names) : undefined
  }, [catalogGame, catalogSync.version, game, nameIndex])
  const tokenIndex = useMemo(() => {
    if (scanProfile !== "magic" || catalogSync.version < 0) return undefined
    const names = catalogDb.listTokenNames(game)
    return names.length > 0 ? cardNameIndex(names) : undefined
  }, [catalogSync.version, game, scanProfile])
  const catalogUnavailable =
    !effectiveNameIndex &&
    catalogSync.supported &&
    (catalogSync.offline || (!catalogSync.syncing && catalogSync.failed))
  const catalogLoading =
    !effectiveNameIndex && catalogSync.supported && !catalogSync.offline && catalogSync.syncing
  const cjkProbeState = useRef(newCjkOcrProbeState())
  const [probeCjkOcr, setProbeCjkOcr] = useState(false)
  const languageHintState = useRef(newLanguageMismatchHintState())
  const [showLanguageHint, setShowLanguageHint] = useState(false)
  const chineseHintState = useRef(newLanguageMismatchHintState())
  const [showChineseHint, setShowChineseHint] = useState(false)
  function applyPokemonScanLanguage(next: "en" | "ja") {
    nextPokemonLanguageIntent()
    setSavedPokemonLanguage(next)
    scanState.current = newScanSession()
    resetFrameCueTiming(frameCueState.current)
    setUpgradeWindowEndsAt(undefined)
    resetCjkOcrProbe(cjkProbeState.current)
    setProbeCjkOcr(false)
    foilAccumulatorRef.current = { acc: newFoilFeatureAccumulator() }
    dismissLanguageMismatchHint(languageHintState.current)
    setShowLanguageHint(false)
    dismissLanguageMismatchHint(chineseHintState.current)
    setShowChineseHint(false)
    setStatus("looking")
    setCueNow(Date.now())
  }
  async function startJapaneseDownload() {
    if (jaIsDownloading) return
    const intent = nextPokemonLanguageIntent()
    setJaDownloading(true)
    setJaDownloadFailed(false)
    try {
      const currentOcr = await getJapaneseOcrStatus()
      if (currentOcr === "unavailable") {
        setJaOcrStatus("unavailable")
        setJaDownloadFailed(true)
        return
      }
      if (currentOcr !== "ready") {
        setJaOcrStatus("downloading")
        await downloadJapaneseOcr()
      }
      if (!catalogDb.hasPrintings(jaCatalogGame)) {
        await syncCatalogPrintingsAndPrices(jaCatalogGame)
      }
      const verifiedOcr = await getJapaneseOcrStatus()
      setJaOcrStatus(verifiedOcr)
      if (verifiedOcr === "ready" && catalogDb.hasPrintings(jaCatalogGame)) {
        if (isLatestPokemonLanguageIntent(intent)) {
          applyPokemonScanLanguage("ja")
          setChoosingCatalogLanguage(false)
        }
      } else {
        setJaDownloadFailed(true)
      }
    } catch {
      setJaDownloadFailed(true)
      setJaOcrStatus("failed")
      getJapaneseOcrStatus()
        .then((next) => {
          if (next !== "downloading") setJaOcrStatus(next)
        })
        .catch(() => {})
    } finally {
      setJaDownloading(false)
    }
  }
  const [lastPhoto, setLastPhoto] = useState<CardPhotoText>()
  const view = useRef<LayoutRectangle>(undefined)
  const [frame, setFrame] = useState<LayoutRectangle>()
  const [added, setAdded] = useState<ScannedCard[]>([])
  const addedRef = useRef(added)
  const [status, setStatusState] = useState<ScanStatus>("looking")
  const statusRef = useRef<ScanStatus>(status)
  function setStatus(next: ScanStatus | ((current: ScanStatus) => ScanStatus)) {
    const resolved = typeof next === "function" ? next(statusRef.current) : next
    statusRef.current = resolved
    setStatusState(resolved)
  }
  useEffect(() => {
    if (effectiveNameIndex && status === "loading") setStatus("looking")
  }, [effectiveNameIndex, status])
  const [searching, setSearching] = useState<{ replacing?: ScannedCard }>()
  const pickingFor = useRef<typeof searching>(undefined)
  const [previewing, setPreviewing] = useState<ScannedCard>()
  const [pickingPrinting, setPickingPrinting] = useState<{
    card: ScannedCard
    likely?: string[]
    draft?: boolean
    finish?: CardFinish
  }>()
  const [pickingFinish, setPickingFinish] = useState<ScannedCard>()
  const [reviewing, setReviewing] = useState(false)
  const [openSwipeId, setOpenSwipeId] = useState<number>()
  const [reviewMenu, setReviewMenu] = useState<{ card: ScannedCard; x: number; y: number }>()
  const [reviewSheetBounds, setReviewSheetBounds] = useState({ width: 0, height: 0 })
  const [reviewPopoverHeight, setReviewPopoverHeight] = useState(168)
  const reviewSheetRef = useRef<View>(null)
  type PendingUndo = {
    card: ScannedCard
    index: number
    cameraTally?: CameraAddTally
    destinationState: "removed" | "cancelled" | "inFlight" | "failed"
  }
  const [pendingUndo, setPendingUndo] = useState<PendingUndo>()
  const pendingUndoRef = useRef<PendingUndo>(undefined)
  const removedIds = useRef(new Set<number>())
  function updatePendingUndo(next: PendingUndo | undefined) {
    pendingUndoRef.current = next
    setPendingUndo(next)
  }
  type PendingOffListOffer = {
    card: ScannedCard
    feedback: ScanMatchFeedback
  }
  const [pendingOffer, setPendingOffer] = useState<PendingOffListOffer>()
  const pendingOfferRef = useRef<PendingOffListOffer>(undefined)
  function updatePendingOffer(next: PendingOffListOffer | undefined) {
    pendingOfferRef.current = next
    setPendingOffer(next)
  }
  const supportsOffListOffer = Boolean(onMatchScan && (onAddOffList || onReplaceMatch))
  const reportedErrors = useRef(new Set<string>())
  const reportedFinishSamples = useRef(new Set<string>())
  const reportedFinishCardIds = useRef(new Set<number>())
  const pendingAutoFinishUpgrades = useRef(new Map<number, number>())
  const foilAccumulatorRef = useRef<{ key?: string; acc: FoilFeatureAccumulator }>({
    acc: newFoilFeatureAccumulator(),
  })
  const [torchLevel, setTorchLevel] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [cardUpsideDown, setCardUpsideDown] = useState(false)
  const frameCueState = useRef(newFrameCueState())
  const lastFrameCueRef = useRef<FrameCue>({ kind: "none" })
  const [cueNow, setCueNow] = useState(() => Date.now())
  const [upgradeWindowEndsAt, setUpgradeWindowEndsAt] = useState<number>()
  const rescanTargetIdRef = useRef<number>(undefined)
  const [readsLandText, setReadsLandText] = useState(false)
  const scanBands = useMemo(() => {
    const base = scanOcrBands(scanSpec, Platform.OS, readsLandText)
    const bands = applyPokemonScanBandLanguages(base, {
      platform: Platform.OS,
      pokemonLanguageMode: hasPokemonLanguagePicker,
      supportsJaCatalog,
      pokemonJaAvailable,
      pokemonScanLanguage,
      probeCjk: probeCjkOcr,
    })
    return cardUpsideDown ? flippedScanBands(bands) : bands
  }, [
    scanSpec,
    readsLandText,
    cardUpsideDown,
    hasPokemonLanguagePicker,
    supportsJaCatalog,
    pokemonJaAvailable,
    pokemonScanLanguage,
    probeCjkOcr,
  ])
  const [capabilities, setCapabilities] = useState<CardCameraCapabilities>()
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  const pinchStartZoom = useRef(1)
  const [finish, setFinish] = useState<CardFinish>("nonfoil")
  const [finishLocked, setFinishLocked] = useState(false)
  const [condition, setCondition] = useState<CardCondition>("NM")
  const [setLock, setSetLock] = useState(initialSetLock?.toUpperCase() ?? "")
  // why: a lock rejects with the same long buzz a match gets, so the picked sets replace it.
  const lockedSet = looking ? "" : setLock.trim().toUpperCase()
  const [settingsSheet, setSettingsSheet] = useState<"defaults" | "setLock" | "lookingFor">()
  // why: the sheet slides away with what it was showing instead of flashing the settings behind it.
  const lastSheet = useRef(settingsSheet)
  if (settingsSheet) lastSheet.current = settingsSheet
  const magicCards = useMagicCards(
    settingsSheet === "lookingFor" || needsCardFile(picks) ? game : "",
  )
  const [pickingLanguage, setPickingLanguage] = useState<ScannedCard>()
  const [choosingExtra, setChoosingExtra] = useState<ScannedCard>()
  const pendingReplace = useRef<ScannedCard>(undefined)
  const [replacingCard, setReplacingCard] = useState<ScannedCard>()
  const [choosingInto, setChoosingInto] = useState(false)
  const intoTriggers = useRef<{ empty?: LayoutRectangle; review?: LayoutRectangle }>({})
  const scannableSystems = useMemo(
    () => COLLECTION_GAMES.filter((id) => supportsCardScanning(id)),
    [],
  )
  const [choosingGame, setChoosingGame] = useState(
    Boolean(openGamePicker && onGameChange && scannableSystems.length > 1),
  )
  const systemLabel = collectionGameLabel(game)
  const [setLockDraft, setSetLockDraft] = useState(initialSetLock?.toUpperCase() ?? "")
  const scanState = useRef(newScanSession())
  const frameSignature = useRef<string>(undefined)
  // why: dev-only scan timing, so a card that reads slowly is told apart from one that votes slowly.
  const cardRead = useRef<{ name: string; firstAt: number; reads: number }>(undefined)
  const diagnosticsRef = useRef<ScanDiagnostics>(undefined)
  if (!diagnosticsRef.current) diagnosticsRef.current = createScanDiagnostics()
  const diagnostics = diagnosticsRef.current
  const rejectedBySetLock = useRef(new Set<string>())
  const unreadSince = useRef<number>(undefined)
  const waiting = useRef<ScannedCard[]>([])
  const batchTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const lookups = useRef(new Map<number, Promise<ScannedCardAdd>>())
  const matchedScanIds = useRef(new Set<number>())
  const unmatchedSymbolScans = useRef(new Map<number, Omit<ScannedCard, "id" | "state">>())
  const settleLookup = useRef(new Map<number, (result: ScannedCardAdd) => void>())
  const retries = useRef(new Map<number, number>())
  const retryTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>())
  // why: one entry per camera add, so the held card's repeat frames update it instead of counting again.
  const cameraAdds = useRef(new Map<number, CameraAddTally>())
  const activePromptRef = useRef<{
    scanId: number
    dimension: ConfidenceDimension
    candidateCount?: number
  }>(undefined)
  const scanningRef = useRef(false)
  const printingEditRevision = useRef(new Map<number, number>())
  const pendingEdits = useRef(new Map<number, Partial<ScannedCard>>())
  const corrections = useRef(new Set<Promise<unknown>>())
  const [closing, setClosing] = useState(false)
  const closingRef = useRef(false)
  // why: native emits frames on its own clock; when JS falls behind, only the newest frame is worth reading.
  const pendingPhoto = useRef<CardPhotoText>(undefined)
  const nextId = useRef(0)
  const lastAcceptedAt = useRef(Date.now())
  // why: retry timers outlive renders, so a retry after reconnecting must use the latest addCards.
  const addCardsRef = useRef(addCards)
  addCardsRef.current = addCards
  const session = useRef<{
    startedAt: number
    reads: number
    outlinedReads: number
    skipped: number
    fixed: number
    printingEdited: number
    finishEdited: number
    collectorFallbacks: number
    energySymbolAdds: number
    tokenSkipped: number
    sizeRejected: number
    usedZoom: boolean
    usedTorch: boolean
  }>({
    startedAt: Date.now(),
    reads: 0,
    outlinedReads: 0,
    skipped: 0,
    fixed: 0,
    printingEdited: 0,
    finishEdited: 0,
    collectorFallbacks: 0,
    energySymbolAdds: 0,
    tokenSkipped: 0,
    sizeRejected: 0,
    usedZoom: false,
    usedTorch: false,
  })
  const { themed, theme } = useAppTheme()
  const { width: screenWidth, height: screenHeight } = useWindowDimensions()
  const reducedMotion = useReducedMotion()
  const [readoutRect, setReadoutRect] = useState<LayoutRectangle>()
  const [flight, setFlight] = useState<{
    id: number
    name: string
    initialImageUrl?: string
    previousCard?: ScannedCard
    landed?: boolean
    from?: ReturnType<typeof outlinedCardInView>
  }>()
  const flightTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const outlinedCard = useRef<ReturnType<typeof outlinedCardInView>>(undefined)
  const pausedOnSame = status === "same"
  const flash = useSharedValue(0)
  const flashColor = useSharedValue<string>(ON_CAMERA)
  const sessionPulse = useSharedValue(0)
  const sessionPulseTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const baseFrameBorder = pausedOnSame ? "rgba(255,255,255,0.42)" : ON_CAMERA
  const flashingFrame = useAnimatedStyle(() => ({
    borderColor: interpolateColor(flash.value, [0, 1], [baseFrameBorder, flashColor.value]),
  }))
  const pulsingSession = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + sessionPulse.value * 0.06 }],
  }))

  useEffect(() => {
    addedRef.current = added
  }, [added])

  function buildScanSnapshot(counts?: {
    added_count: number
    failed_count: number
  }): ScanAnalyticsSnapshot {
    const failed =
      counts?.failed_count ?? addedRef.current.filter((card) => card.state === "failed").length
    const addedCount =
      counts?.added_count ??
      addedRef.current.filter((card) => card.state === "added" && card.looked !== "skipped").length
    const cameraTallies = [...cameraAdds.current.values()]
    const confirmedCards = cameraTallies.filter((tally) => tally.card === "confirmed")
    const prompts = confirmedCards.filter((tally) => tally.printing === "ambiguous")
    return {
      system: game,
      duration_ms: Date.now() - session.current.startedAt,
      added_count: addedCount,
      failed_count: failed,
      skipped_count: session.current.skipped,
      fixed_count: session.current.fixed,
      read_count: session.current.reads,
      outlined_read_count: session.current.outlinedReads,
      printing_edited_count: session.current.printingEdited,
      finish_edited_count: session.current.finishEdited,
      collector_fallback_count: session.current.collectorFallbacks,
      energy_symbol_add_count: session.current.energySymbolAdds,
      token_skipped_count: session.current.tokenSkipped,
      size_rejected_count: session.current.sizeRejected,
      camera_add_count: cameraTallies.length,
      card_confirmed_count: confirmedCards.length,
      printing_prompt_count: prompts.length,
      printing_auto_refined_count: confirmedCards.filter(
        (tally) => tally.ambiguousAtAdd && tally.printing === "confirmed",
      ).length,
      printing_prompt_edited_count: prompts.filter((tally) => tally.printingEdited).length,
      printing_unprompted_edited_count: cameraTallies.filter(
        (tally) => tally.printingEdited && !prompts.includes(tally),
      ).length,
      card_amber_count: cameraTallies.filter((tally) => tally.confidence.card === "amber").length,
      card_red_count: cameraTallies.filter((tally) => tally.confidence.card === "red").length,
      card_prompted_count: cameraTallies.filter((tally) => tally.prompted === "card").length,
      printing_amber_count: cameraTallies.filter((tally) => tally.confidence.printing === "amber")
        .length,
      printing_red_count: cameraTallies.filter((tally) => tally.confidence.printing === "red")
        .length,
      printing_prompted_count: cameraTallies.filter((tally) => tally.prompted === "printing")
        .length,
      finish_amber_count: cameraTallies.filter((tally) => tally.confidence.finish === "amber")
        .length,
      finish_red_count: cameraTallies.filter((tally) => tally.confidence.finish === "red").length,
      finish_prompted_count: cameraTallies.filter((tally) => tally.prompted === "finish").length,
      used_zoom: session.current.usedZoom,
      used_torch: session.current.usedTorch,
      ...diagnostics.summary(),
    }
  }

  const scanAnalyticsRef = useRef<ReturnType<typeof createScanAnalyticsController> | undefined>(
    undefined,
  )
  if (!scanAnalyticsRef.current) {
    scanAnalyticsRef.current = createScanAnalyticsController({
      system: game,
      getSnapshot: () => buildScanSnapshot(),
    })
  }

  useEffect(() => {
    const controller = scanAnalyticsRef.current!
    controller.start()
    const subscription = AppState.addEventListener("change", (nextState) => {
      controller.handleAppStateChange(nextState)
    })
    return () => {
      subscription.remove()
      controller.dispose()
    }
  }, [])

  useEffect(() => {
    const timers = retryTimers.current
    return () => {
      clearTimeout(batchTimer.current)
      clearTimeout(sessionPulseTimer.current)
      clearTimeout(flightTimer.current)
      for (const timer of timers.values()) clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    setAdded((current) => current.map((card) => repriced(game, card)))
  }, [game, baseCatalogSync.version, jaCatalogSync.version])

  function updateCard(id: number, change: Partial<ScannedCard>) {
    setAdded((current) => current.map((card) => (card.id === id ? { ...card, ...change } : card)))
  }

  function queue(card: ScannedCard) {
    waiting.current.push(card)
    clearTimeout(batchTimer.current)
    if (instantLocalLookup || waiting.current.length >= ADD_BATCH_SIZE) void addWaitingCards()
    else batchTimer.current = setTimeout(() => void addWaitingCards(), ADD_BATCH_WAIT_MS)
  }

  function settle(card: ScannedCard, result: ScannedCardAdd) {
    settleLookup.current.get(card.id)?.(result)
    settleLookup.current.delete(card.id)
    if (removedIds.current.has(card.id)) {
      if (!("error" in result)) {
        removeCard?.(card.name, card.id)
        if (pendingUndoRef.current?.card.id === card.id) {
          updatePendingUndo({
            ...pendingUndoRef.current,
            card: { ...pendingUndoRef.current.card, ...result, state: "added" },
            destinationState: "removed",
          })
        }
      } else if (pendingUndoRef.current?.card.id === card.id) {
        updatePendingUndo({
          ...pendingUndoRef.current,
          card: { ...pendingUndoRef.current.card, state: "failed" },
          destinationState: "failed",
        })
      }
      return
    }
    if (!("error" in result)) return updateCard(card.id, { ...result, state: "added" })
    const scan = scanState.current
    for (const [key, scanId] of scan.scanIdByKey) {
      if (scanId === card.id) {
        scan.seenAt.delete(key)
        scan.scanIdByKey.delete(key)
      }
    }
    updateCard(card.id, { state: "failed" })
    if (scanFrameName(scanState.current.held) === card.name) keepErrorOr("same")
  }

  async function addWaitingCards() {
    clearTimeout(batchTimer.current)
    const batch = waiting.current.splice(0)
    if (!batch.length) return
    const sendOverrides =
      namesOnly || Boolean(onUpdatePrinting) || batch.some((card) => Boolean(card.printingId))
    const results = sendOverrides
      ? await addCardsRef.current(
          batch.map((card) => card.name),
          batch.map((card) => ({
            scanId: card.id,
            cardId: card.cardId,
            finish: card.finish,
            condition: card.condition,
            language: card.language,
            ...(card.printingId
              ? {
                  printingId: card.printingId,
                  setCode: card.setCode,
                  collectorNumber: card.collectorNumber,
                  imageUrl: card.imageUrl,
                }
              : {}),
          })),
        )
      : await addCardsRef.current(batch.map((card) => card.name))
    batch.forEach((card, index) => {
      const result = results[index] ?? { error: translate("decks:cardScan.failed") }
      const retry = retries.current.get(card.id) ?? 0
      const delay = RETRY_DELAYS_MS[retry]
      if (
        removedIds.current.has(card.id) ||
        !("error" in result) ||
        !result.retryable ||
        delay === undefined
      )
        return settle(card, result)
      retries.current.set(card.id, retry + 1)
      updateCard(card.id, { state: "retrying" })
      const timer = setTimeout(
        () => {
          retryTimers.current.delete(card.id)
          queue(card)
        },
        Math.max(delay, result.retryAfterMs ?? 0),
      )
      retryTimers.current.set(card.id, timer)
    })
  }

  function payloadFromCard(card: ScannedCard, omitPrinting = false): ScannedPrintingPayload {
    return {
      id: card.id,
      name: card.name,
      cardId: card.cardId,
      ...(omitPrinting
        ? {}
        : {
            printingId: card.printingId,
            setCode: card.setCode,
            collectorNumber: card.collectorNumber,
          }),
      finish: card.finish,
      condition: card.condition,
      language: card.language,
      imageUrl: card.imageUrl,
      retailCents: card.retailCents,
      buylistCents: card.buylistCents,
    }
  }

  function commitMatchedScan(card: ScannedCard, outcome: ScanMatchFeedback) {
    updatePendingOffer(undefined)
    unmatchedSymbolScans.current.delete(card.id)
    matchedScanIds.current.add(card.id)
    updatePendingUndo(undefined)
    const committed: ScannedCard = {
      ...card,
      ...(outcome.detail ? { matchDetail: outcome.detail } : {}),
      state: "added",
    }
    setAdded((current) => [committed, ...current])
    confirm(committed)
    lookups.current.set(card.id, Promise.resolve({ imageUrl: card.imageUrl }))
  }

  function add(
    card: Omit<ScannedCard, "id" | "state">,
    {
      evidence = "setAndNumber",
      bottomLines,
      visualPick,
      explicitRepeat,
      symbolOnly,
      replacesId,
      candidates,
    }: AcceptOptions = {},
  ) {
    const id = nextId.current++
    if (onMatchScan) {
      const candidate: ScannedCard = {
        ...card,
        ...(symbolOnly ? { symbolOnly: true } : {}),
        id,
        state: "added",
      }
      const outcome = onMatchScan(payloadFromCard(candidate, Boolean(symbolOnly)))
      const acceptedAt = Date.now()
      const namedForAccept = cardRead.current
      const acceptLatencyMs =
        namedForAccept?.name === card.name
          ? Math.max(0, acceptedAt - namedForAccept.firstAt)
          : undefined
      cardRead.current = undefined
      lastAcceptedAt.current = acceptedAt
      diagnostics.recordAccept({ name: card.name, at: acceptedAt, explicitRepeat, acceptLatencyMs })
      noteAccepted(
        scanState.current,
        {
          id,
          name: card.name,
          printingId: card.printingId,
          setCode: card.setCode,
          collectorNumber: card.collectorNumber,
          finish: card.finish,
          condition: card.condition,
          evidence,
          visualPick,
          ...(symbolOnly ? { symbolOnly: true as const } : {}),
          language: card.language,
        },
        acceptedAt,
      )
      setStatus({ feedback: outcome.message, tone: outcome.kind })
      if (outcome.kind === "matched") {
        commitMatchedScan(candidate, outcome)
        return candidate
      }
      if (symbolOnly) unmatchedSymbolScans.current.set(id, card)
      if (supportsOffListOffer) updatePendingOffer({ card: candidate, feedback: outcome })
      reject()
      return undefined
    }
    const scanned: ScannedCard = {
      ...card,
      id,
      ...(looking && candidates ? { looked: lookedAt(candidates) } : {}),
      state: onScanPrinting ? "added" : "adding",
    }
    const acceptedAt = Date.now()
    const namedForAccept = cardRead.current
    const acceptLatencyMs =
      namedForAccept?.name === card.name
        ? Math.max(0, acceptedAt - namedForAccept.firstAt)
        : undefined
    if (__DEV__) {
      const at = acceptedAt
      const named = namedForAccept
      cardRead.current = undefined
      const bottom = bottomLines?.length ? [...new Set(bottomLines)].slice(-6) : undefined
      console.log(
        `SCANACCEPT ${JSON.stringify({
          game,
          name: card.name,
          ms: at - lastAcceptedAt.current,
          ...(named ? { holdMs: at - named.firstAt, namedReads: named.reads } : {}),
          printing: card.printingId,
          set: card.setCode,
          num: card.collectorNumber,
          finish: card.finish,
          lang: card.language,
          retailCents: card.retailCents,
          ...(frameSignature.current ? { signature: frameSignature.current } : {}),
          ...(bottom ? { bottom } : {}),
        })}`,
      )
    } else {
      cardRead.current = undefined
    }
    lastAcceptedAt.current = acceptedAt
    diagnostics.recordAccept({ name: card.name, at: acceptedAt, explicitRepeat, acceptLatencyMs })
    noteAccepted(
      scanState.current,
      {
        id,
        name: card.name,
        printingId: card.printingId,
        setCode: card.setCode,
        collectorNumber: card.collectorNumber,
        finish: card.finish,
        condition: card.condition,
        evidence,
        visualPick,
        ...(symbolOnly ? { symbolOnly: true as const } : {}),
        language: card.language,
      },
      acceptedAt,
    )
    updatePendingUndo(undefined)
    setAdded((current) => [scanned, ...current])
    confirm(scanned)
    if (onScanPrinting) {
      if (scanned.looked !== "skipped") sendPrinting(scanned, replacesId)
      return scanned
    }
    lookups.current.set(
      scanned.id,
      new Promise((resolve) => settleLookup.current.set(scanned.id, resolve)),
    )
    queue(scanned)
    return scanned
  }

  function sendPrinting(card: ScannedCard, replacesId?: number) {
    onScanPrinting?.({ ...payloadFromCard(card), replacesId })
    lookups.current.set(card.id, Promise.resolve({ imageUrl: card.imageUrl }))
  }

  function lookedAt(candidates: readonly CatalogPrinting[]) {
    return isLookedFor(candidates, picks, magicCards) ? "matched" : "skipped"
  }

  function keepSkipped(card: ScannedCard, looked?: "matched") {
    updateCard(card.id, { ...card, looked })
    sendPrinting({ ...card, looked })
  }

  function relook(
    card: ScannedCard,
    change: Partial<ScannedCard>,
    looked: NonNullable<ScannedCard["looked"]>,
  ) {
    // why: a new verdict on a card coming back into view must not also replay the buzz of its old one.
    if (looked !== card.looked) unreadSince.current = undefined
    if (looked === "matched") return keepSkipped({ ...card, ...change }, looked)
    if (card.looked === "matched") {
      lookups.current.delete(card.id)
      removeCard?.(card.name, card.id)
    }
    updateCard(card.id, { ...change, looked })
  }

  function playHaptic(kind: ScanHaptic) {
    if (localGameRepository.hapticsEnabled()) scanHaptic(kind)
  }

  function flashFrame(color: string) {
    flashColor.set(color)
    // why: Reduce Motion skips timings, which would drop the flash; a color change is not motion.
    flash.set(
      withSequence(
        ReduceMotion.Never,
        withTiming(1, { duration: 0, reduceMotion: ReduceMotion.Never }),
        withTiming(0, { duration: FRAME_FLASH_MS, reduceMotion: ReduceMotion.Never }),
      ),
    )
  }

  function reject() {
    playHaptic("rejected")
    flashFrame(SCAN_RED)
  }

  function celebrateMatch() {
    playHaptic("match")
    flashFrame(SCAN_GREEN)
    setStatus({ feedback: translate("decks:cardScan.match"), tone: "matched" })
  }

  // why: every add feels the same, even an uncertain one, since it was added too; its red border asks for the check.
  function confirm(card: ScannedCard) {
    if (card.looked === "matched") celebrateMatch()
    else {
      playHaptic("added")
      if (!card.looked) flashFrame(SCAN_GREEN)
    }
    clearTimeout(sessionPulseTimer.current)
    const pulse = () => {
      sessionPulse.set(
        withSequence(
          ReduceMotion.Never,
          withTiming(1, { duration: 120, reduceMotion: ReduceMotion.Never }),
          withTiming(0, { duration: 280, reduceMotion: ReduceMotion.Never }),
        ),
      )
    }
    if (reducedMotion !== false) {
      pulse()
      return
    }
    sessionPulseTimer.current = setTimeout(pulse, SESSION_PULSE_DELAY_MS)
    clearTimeout(flightTimer.current)
    const previousCard = addedRef.current[0]
    setFlight({
      id: card.id,
      name: card.name,
      initialImageUrl: card.imageUrl,
      previousCard: previousCard?.id !== card.id ? previousCard : undefined,
      from: outlinedCard.current,
    })
    flightTimer.current = setTimeout(() => {
      setFlight((current) => current && { ...current, landed: true })
      // why: the landed card covers the thumbnail while its art fades in, so the slot never blinks empty.
      flightTimer.current = setTimeout(() => setFlight(undefined), LANDED_COVER_MS)
    }, SCAN_FLIGHT_MS)
  }

  function count({ cardCorners, detection, processingMs, acquisition }: CardPhotoText) {
    const scan = session.current
    scan.reads += 1
    if (cardCorners) scan.outlinedReads += 1
    else if (detection?.rectangles.some((rect) => rect.rejected === "size")) scan.sizeRejected += 1
    diagnostics.observeHeat(heatAvailable ? detection?.thermal : undefined)
    diagnostics.recordProcessing(processingMs)
    diagnostics.recordAcquisition(acquisition)
  }

  function flushAutoFinishSamples(onlyScanId?: number) {
    const entries =
      onlyScanId !== undefined
        ? (() => {
            const tally = cameraAdds.current.get(onlyScanId)
            return tally ? ([[onlyScanId, tally]] as const) : ([] as const)
          })()
        : [...cameraAdds.current.entries()]
    for (const [scanId, tally] of entries) {
      const auto = tally.autoFinishLabel
      if (
        !auto ||
        reportedFinishCardIds.current.has(scanId) ||
        (pendingAutoFinishUpgrades.current.get(scanId) ?? 0) > 0
      )
        continue
      const summary = summarizeFoilFeatures(tally.foilFeatures)
      if (!summary) continue
      reportedFinishCardIds.current.add(scanId)
      const payload = {
        system: game,
        ...(auto.printingId ? { scanned_printing_id: auto.printingId } : {}),
        predicted_finish: tally.predictedFinish,
        final_finish: auto.finish,
        label_source: auto.source,
        has_variant: auto.hasVariant,
        ...summary,
      }
      if (__DEV__) console.log(`SCANFINISH ${JSON.stringify(payload)}`)
      captureAnalytics("card_scan_finish_sample", payload)
    }
  }

  function takeFoilAccumulator(name: string): FoilFeatureAccumulator {
    const current = foilAccumulatorRef.current
    foilAccumulatorRef.current = { acc: newFoilFeatureAccumulator() }
    return !current.key || current.key === name ? current.acc : newFoilFeatureAccumulator()
  }

  function applyUpgrade(
    { last, next, refined, change, language }: ScanUpgrade,
    bottomHint: CollectorHint,
  ) {
    const scan = scanState.current
    if (namesOnly) {
      scan.lastAccepted = next
      return
    }
    const confirmedPrinting = refined?.printing === "confirmed" || next.evidence === "setAndNumber"
    const noteRefined = (
      finishUpgraded = false,
      upgradedFinish?: CardFinish,
      upgradedPrinting?: CatalogPrinting,
    ) => {
      const tally = cameraAdds.current.get(last.id)
      if (!tally) return
      if (upgradedFinish !== undefined) {
        tally.predictedFinish = upgradedFinish
        const existingAuto = tally.autoFinishLabel
        const sameAutoTarget =
          existingAuto !== undefined &&
          existingAuto.finish === upgradedFinish &&
          existingAuto.printingId === upgradedPrinting?.printingId
        if (!sameAutoTarget) {
          const upgradeCatalogGame = localizedCatalogGame(game, next.language)
          const upgradeFinishChoices = upgradedPrinting
            ? finishChoicesForPrinting(
                upgradeCatalogGame,
                upgradedPrinting,
                listCardPrintings(
                  upgradeCatalogGame,
                  printingLevelIdentity
                    ? { name: upgradedPrinting.name }
                    : { name: upgradedPrinting.name, cardId: upgradedPrinting.cardId },
                  { cardIdMayBePrinting: true },
                ),
                gameFinishes,
              ).length
            : gameFinishes.length
          tally.autoFinishLabel = resolveAutoFinishLabel({
            printing: upgradedPrinting,
            finish: upgradedFinish,
            hasVariant: Boolean(
              upgradedPrinting && copyVariant(upgradedPrinting, upgradedFinish, upgradeCatalogGame),
            ),
            foilStarSeen: Boolean(next.foilStar || bottomHint.isFoilStar),
            variantHint: bottomHint.variantHint,
            finishChoiceCount: upgradeFinishChoices,
            printingConfirmed: confirmedPrinting,
          })
        }
      }
      if (refined) {
        if (refined.printing === "confirmed") tally.printing = "confirmed"
        else tally.viablePrintings = refined.viablePrintings
      }
      const nextConfidence = refineScanConfidence(tally.confidence, {
        printingConfirmed: refined?.printing === "confirmed" || next.evidence === "setAndNumber",
        printingAmbiguous: refined?.printing === "ambiguous",
        finishConfirmed: finishUpgraded,
        finishLocked,
      })
      if (nextConfidence !== tally.confidence) {
        tally.confidence = nextConfidence
        updateCard(last.id, { confidence: nextConfidence })
      }
    }
    const finishMatchUpgrade = (id: number, upgradedCard: Omit<ScannedCard, "id" | "state">) => {
      if (!onMatchScan) return
      if (!confirmedPrinting) {
        unmatchedSymbolScans.current.set(id, upgradedCard)
        if (pendingOfferRef.current?.card.id === id) {
          updatePendingOffer({
            ...pendingOfferRef.current,
            card: { ...pendingOfferRef.current.card, ...upgradedCard },
          })
        }
        return
      }
      unmatchedSymbolScans.current.delete(id)
      const upgradedScanned: ScannedCard = {
        ...upgradedCard,
        symbolOnly: undefined,
        id,
        state: "added",
      }
      const outcome = onMatchScan(payloadFromCard(upgradedScanned))
      setStatus({ feedback: outcome.message, tone: outcome.kind })
      if (outcome.kind === "matched") {
        commitMatchedScan(upgradedScanned, outcome)
        holdCameraAdd(scan, scan.held ?? scan.lastFrameKey ?? last.name, id)
        return
      }
      if (supportsOffListOffer && pendingOfferRef.current?.card.id === id) {
        updatePendingOffer({ card: upgradedScanned, feedback: outcome })
      }
    }
    const matchedSymbolOnly = Boolean(
      onMatchScan &&
      matchedScanIds.current.has(last.id) &&
      addedRef.current.find((card) => card.id === last.id)?.symbolOnly,
    )
    // why: a clearer read can settle which printing this is, so the first verdict on it may flip either way.
    const relookUpgrade = (update: Partial<ScannedCard>, printing?: CatalogPrinting) => {
      const shown = addedRef.current.find((card) => card.id === last.id)
      if (!shown?.looked) return false
      const candidates =
        refined?.printing === "ambiguous"
          ? [...catalogDb.getPrintingsBatch(catalogGame, refined.viablePrintings).values()]
          : refined && printing
            ? [printing]
            : undefined
      const looked = looking && candidates ? lookedAt(candidates) : shown.looked
      if (looked === "matched" && shown.looked === "matched") return false
      relook(shown, update, looked)
      if (looked !== shown.looked) {
        if (looked === "matched") celebrateMatch()
        else setStatus("same")
      }
      return true
    }
    const lastPrinting = last.printingId
      ? catalogDb.getPrinting(catalogGame, last.printingId)
      : undefined
    if (!change && !language && !(matchedSymbolOnly && confirmedPrinting && onUpdatePrinting)) {
      scan.lastAccepted = next
      noteRefined()
      if (relookUpgrade({}, lastPrinting)) return
      if (onMatchScan) {
        if (matchedScanIds.current.has(last.id)) {
          if (confirmedPrinting) updateCard(last.id, { symbolOnly: undefined })
        } else {
          const pendingSymbolCard = unmatchedSymbolScans.current.get(last.id)
          if (pendingSymbolCard) finishMatchUpgrade(last.id, pendingSymbolCard)
        }
      }
      return
    }
    const committed = change?.printing ?? lastPrinting
    const nextFinish = change?.finish ?? next.finish
    const price =
      change?.price ??
      (committed
        ? lookupPrintingPrice(catalogGame, committed.printingId, nextFinish, last.condition)
        : undefined)
    if (__DEV__) {
      console.log(
        `SCANUPGRADE ${JSON.stringify({
          game,
          name: last.name,
          set: committed?.setCode ?? last.setCode,
          num: committed?.collectorNumber ?? last.collectorNumber,
          finish: nextFinish,
          language: next.language,
          evidence: next.evidence,
        })}`,
      )
    }
    const finishUpgraded =
      nextFinish !== last.finish && (nextFinish === "foil" || nextFinish === "first_ed")
    const scannerUpdate: Partial<ScannedCard> = {
      finish: nextFinish,
      ...(committed
        ? {
            cardId: committed.cardId,
            printingId: committed.printingId,
            setCode: committed.setCode,
            collectorNumber: committed.collectorNumber,
            imageUrl: committed.smallImageUrl ?? committed.imageUrl,
          }
        : {}),
      retailCents: price?.retailCents,
      buylistCents: price?.buylistCents,
      language: next.language,
    }
    if (onMatchScan) {
      if (!matchedScanIds.current.has(last.id)) {
        scan.lastAccepted = next
        noteRefined(finishUpgraded, nextFinish, committed)
        const pendingSymbolCard = unmatchedSymbolScans.current.get(last.id)
        if (pendingSymbolCard) {
          if (!committed && !pendingSymbolCard.printingId) return
          finishMatchUpgrade(last.id, { ...pendingSymbolCard, ...scannerUpdate })
          return
        }
        const activeOffer = pendingOfferRef.current
        if (activeOffer?.card.id === last.id) {
          const nextCard: ScannedCard = {
            ...activeOffer.card,
            ...scannerUpdate,
            ...(confirmedPrinting ? { symbolOnly: undefined } : {}),
          }
          const printingChanged =
            Boolean(committed) && committed?.printingId !== activeOffer.card.printingId
          if (printingChanged) {
            const outcome = onMatchScan(payloadFromCard(nextCard))
            setStatus({ feedback: outcome.message, tone: outcome.kind })
            if (outcome.kind === "matched") {
              commitMatchedScan(nextCard, outcome)
              holdCameraAdd(scan, scan.held ?? scan.lastFrameKey ?? last.name, last.id)
              return
            }
            updatePendingOffer({ card: nextCard, feedback: outcome })
          } else {
            updatePendingOffer({ ...activeOffer, card: nextCard })
          }
        }
        return
      }
      if (!onUpdatePrinting || !committed || (matchedSymbolOnly && !confirmedPrinting)) {
        scan.lastAccepted = next
        noteRefined(finishUpgraded, nextFinish, committed)
        updateCard(last.id, {
          ...scannerUpdate,
          ...(confirmedPrinting ? { symbolOnly: undefined } : {}),
        })
        return
      }
    }
    const revision = (printingEditRevision.current.get(last.id) ?? 0) + 1
    if (relookUpgrade(scannerUpdate, committed)) {
      printingEditRevision.current.set(last.id, revision)
      scan.lastAccepted = next
      noteRefined(finishUpgraded, nextFinish, committed)
      return
    }
    const queued = waiting.current.find((item) => item.id === last.id)
    if (queued) {
      printingEditRevision.current.set(last.id, revision)
      Object.assign(queued, scannerUpdate)
      updateCard(last.id, scannerUpdate)
      scan.lastAccepted = next
      noteRefined(finishUpgraded, nextFinish, committed)
      return
    }
    if (!onUpdatePrinting || !committed) return
    printingEditRevision.current.set(last.id, revision)
    scan.lastAccepted = next
    // why: an add already sent to the deck has no scan ID there until it settles, so wait for it like a manual correction does.
    const apply = async () => {
      await lookups.current.get(last.id)
      if (printingEditRevision.current.get(last.id) !== revision) return
      const accepted = onUpdatePrinting(last.id, {
        name: last.name,
        printingId: committed.printingId,
        setCode: committed.setCode,
        collectorNumber: committed.collectorNumber,
        finish: nextFinish,
        condition: last.condition,
        language: next.language,
        imageUrl: committed.imageUrl,
        smallImageUrl: committed.smallImageUrl,
        retailCents: price?.retailCents,
        buylistCents: price?.buylistCents,
      })
      if (accepted !== false) {
        noteRefined(finishUpgraded, nextFinish, committed)
        return updateCard(last.id, {
          ...scannerUpdate,
          ...(confirmedPrinting ? { symbolOnly: undefined } : {}),
        })
      }
      if (scan.lastAccepted?.id !== last.id) return
      // why: the row only changes once the deck accepts, so it holds what the deck has; reset evidence so a later frame can retry.
      const shown = addedRef.current.find((card) => card.id === last.id)
      scan.lastAccepted = {
        ...last,
        language: shown?.language ?? last.language,
        printingId: shown?.printingId,
        setCode: shown?.setCode,
        collectorNumber: shown?.collectorNumber,
        finish: shown?.finish ?? last.finish,
        evidence: "none",
      }
    }
    const pendingCount = (pendingAutoFinishUpgrades.current.get(last.id) ?? 0) + 1
    pendingAutoFinishUpgrades.current.set(last.id, pendingCount)
    const task = apply().finally(() => {
      corrections.current.delete(task)
      const remaining = (pendingAutoFinishUpgrades.current.get(last.id) ?? 1) - 1
      if (remaining <= 0) pendingAutoFinishUpgrades.current.delete(last.id)
      else pendingAutoFinishUpgrades.current.set(last.id, remaining)
    })
    corrections.current.add(task)
  }

  function readText(photo: CardPhotoText) {
    if (closingRef.current || !scanningRef.current || !view.current || !frame) return
    if (looking && needsCardFile(picks) && !magicCards) {
      setStatus("loading")
      setCueNow(Date.now())
      return
    }
    const lookup = createScanCatalogLookup()
    const upsideDown = nextUpsideDown(photo, cardUpsideDown)
    if (upsideDown !== cardUpsideDown) setCardUpsideDown(upsideDown)
    const framing = { view: view.current, frame }
    const frameRead = readScanFrame({
      game: catalogGame,
      profile: scanProfile,
      nameIndex: effectiveNameIndex,
      tokenIndex,
      scanTokens,
      photo,
      framing,
      upsideDown,
      lookup,
    })
    frameSignature.current = frameRead.faceSignature
    outlinedCard.current = outlinedCardInView(photo, view.current)
    const nextTooFar = Boolean(
      photo.detection?.rectangles.some((rect) => rect.rejected === "size") ||
      (outlinedCard.current && outlinedCard.current.width < frame.width * 0.72),
    )
    if (frameRead.frameHint.isToken && !scanTokens) session.current.tokenSkipped += 1
    const now = Date.now()
    const scan = scanState.current
    const heldBefore = scan.held
    const heldScanBefore = scan.heldScanId
    const step = stepScanSession(
      scan,
      {
        game: catalogGame,
        profile: scanProfile,
        hasNameIndex: Boolean(effectiveNameIndex),
        lockedSet,
        finish,
        finishLocked,
        condition,
        canUpdateLanguage: namesOnly || Boolean(onUpdatePrinting),
      },
      { read: frameRead, photo, upsideDown, now, lookup },
      (upgrade) =>
        applyUpgrade(
          upgrade,
          frameRead.recoveredHint
            ? { ...frameRead.frameHint, ...frameRead.recoveredHint }
            : frameRead.frameHint,
        ),
    )
    // why: scanning Bolt, Elf, Bolt inside the re-add cooldown is likely a second Bolt, so moving back to a card counts too.
    const cameBack =
      step.kind === "held"
        ? unreadSince.current !== undefined && now - unreadSince.current >= REPEAT_GAP_MS
        : step.kind === "cooldown" && step.show === "moved"
    unreadSince.current =
      step.kind === "held" || step.kind === "cooldown" || !scan.held
        ? undefined
        : (unreadSince.current ?? now)
    const repeated =
      looking && cameBack
        ? addedRef.current.find((card) => card.id === scan.heldScanId)?.looked
        : undefined
    if (heldBefore && !scan.held) {
      if (heldScanBefore !== undefined) flushAutoFinishSamples(heldScanBefore)
      diagnostics.noteBlankReset()
      cardRead.current = undefined
      foilAccumulatorRef.current = { acc: newFoilFeatureAccumulator() }
    }
    const { match } = step
    if (match) setReadsLandText(isBasicLandName(match.name) && !frameRead.frameHint.setCode)
    const torchOn = torchLevel > 0.001
    if (step.kind === "empty" && !scan.held) {
      setReadsLandText(false)
      foilAccumulatorRef.current = { acc: newFoilFeatureAccumulator() }
    } else if (photo.signature) {
      if (scan.held && scan.heldScanId !== undefined && step.kind === "held") {
        const heldTally = cameraAdds.current.get(scan.heldScanId)
        if (heldTally && heldTally.cardName === step.name) {
          observeFoilFrame(heldTally.foilFeatures, {
            signature: photo.signature,
            upsideDown,
            cardCorners: photo.cardCorners,
            usedTorch: torchOn,
          })
        }
      } else if (!scan.held || step.kind === "accept") {
        if (match?.name && foilAccumulatorRef.current.key !== match.name) {
          foilAccumulatorRef.current = { key: match.name, acc: newFoilFeatureAccumulator() }
        }
        observeFoilFrame(foilAccumulatorRef.current.acc, {
          signature: photo.signature,
          upsideDown,
          cardCorners: photo.cardCorners,
          usedTorch: torchOn,
        })
      }
    }
    const { rowsFromCardTop } = frameRead
    if (rowsFromCardTop.length) onRead?.({ rowsFromCardTop, photo, framing }, match?.name)
    const hintLines = [
      ...rowsFromCardTop.flat(),
      ...(photo.bottomLines?.map((line) => line.text) ?? []),
    ]
    const wantsJapaneseHint = supportsJaCatalog && pokemonJaAvailable && catalogGame === game
    const probeFrame =
      !scan.held &&
      (step.kind === "unread" || (step.kind === "empty" && Boolean(photo.cardCorners)))
        ? "unmatched"
        : !scan.held && step.kind === "empty"
          ? "empty"
          : "matched"
    const canProbeCjk =
      Platform.OS === "ios" &&
      hasPokemonLanguagePicker &&
      Boolean(effectiveNameIndex) &&
      ((wantsJapaneseHint && !languageHintState.current.shown) || !chineseHintState.current.shown)
    const nextProbeCjk = stepCjkOcrProbe(cjkProbeState.current, {
      enabled: canProbeCjk,
      frame: probeFrame,
    })
    setProbeCjkOcr((current) => (current === nextProbeCjk ? current : nextProbeCjk))
    const triggeredLanguageHint = stepLanguageMismatchHint(languageHintState.current, {
      enabled: wantsJapaneseHint,
      unmatchedSteady: step.kind === "unread" && !scan.held,
      lines: hintLines,
    })
    if (triggeredLanguageHint) {
      dismissLanguageMismatchHint(chineseHintState.current)
      setShowChineseHint(false)
      setShowLanguageHint(true)
    }
    const triggeredChineseHint = stepChineseComingSoonHint(chineseHintState.current, {
      enabled: hasPokemonLanguagePicker,
      unmatchedSteady: step.kind === "unread" && !scan.held,
      lines: hintLines,
    })
    if (triggeredChineseHint) {
      dismissLanguageMismatchHint(languageHintState.current)
      setShowLanguageHint(false)
      setShowChineseHint(true)
    }
    if (step.kind === "locked") {
      dismissLanguageMismatchHint(chineseHintState.current)
      setShowChineseHint(false)
    }
    if (match) {
      const named = cardRead.current
      cardRead.current =
        named?.name === match.name
          ? { ...named, reads: named.reads + 1 }
          : { name: match.name, firstAt: now, reads: 1 }
    }
    const syncFrameCue = (acceptedOrHeld: boolean) => {
      observeFrameCue(frameCueState.current, {
        now,
        hasCardOutline: Boolean(photo.cardCorners),
        cardTooFar: nextTooFar,
        acceptedOrHeld,
        unreadableStep: step.kind === "unread" || step.kind === "steady",
      })
      const currentStatus = statusRef.current
      const currentLast = addedRef.current[0]
      const printingUncertain = Boolean(
        currentLast &&
        (currentLast.confidence?.printing === "amber" ||
          currentLast.confidence?.printing === "red"),
      )
      const lastMatchesHeld = Boolean(
        currentLast &&
        (currentStatus === "same" ||
          (typeof currentStatus === "object" &&
            "added" in currentStatus &&
            currentStatus.added === currentLast.name)),
      )
      const nextCue = resolveFrameCue(frameCueState.current, {
        now,
        status: currentStatus,
        catalogUnavailable,
        catalogOffline: catalogSync.offline,
        catalogLoading,
        showLanguageHint: Boolean(
          (showLanguageHint || triggeredLanguageHint) && showJaOption && catalogGame === game,
        ),
        showChineseHint: Boolean(
          (showChineseHint || triggeredChineseHint) && hasPokemonLanguagePicker,
        ),
        lastMatchesHeld,
        printingUncertain,
        lastAcceptedAt: scan.lastAccepted?.acceptedAt,
      })
      if (!frameCueEqual(lastFrameCueRef.current, nextCue)) {
        lastFrameCueRef.current = nextCue
        setCueNow(now)
      }
    }
    switch (step.kind) {
      case "empty":
        if (!scan.held) setStatus("looking")
        syncFrameCue(Boolean(scan.held))
        return
      case "unread":
        // why: glare can hide the name of a card that was already read, and that card is still the one in view.
        if (!scan.held) setStatus(effectiveNameIndex ? "unsure" : "loading")
        syncFrameCue(Boolean(scan.held))
        return
      case "held":
        if (repeated) {
          playHaptic(repeated === "matched" ? "match" : "added")
          setStatus("same")
        } else showSameCard(step.name)
        syncFrameCue(true)
        return
      case "cooldown":
        if (repeated) playHaptic(repeated === "matched" ? "match" : "added")
        if (step.show === "moved") setStatus(heldCardStatus(step.name))
        else if (step.show === "same") showSameCard(step.name)
        syncFrameCue(true)
        return
      case "steady":
        if (step.voting) prepareScanHaptics()
        // why: glare can let one frame read a card behind the held one, and the held card's prompt still applies.
        if (!scan.held) setStatus("steady")
        syncFrameCue(Boolean(scan.held))
        return
      case "locked":
        foilAccumulatorRef.current = { acc: newFoilFeatureAccumulator() }
        rejectedBySetLock.current.add(step.name)
        session.current.skipped += 1
        reject()
        setStatus({
          error: translate("decks:cardScan.notInLockedSet", { set: lockedSet }),
        })
        syncFrameCue(true)
        return
    }
    observeFrameCue(frameCueState.current, {
      now,
      hasCardOutline: Boolean(photo.cardCorners),
      cardTooFar: nextTooFar,
      acceptedOrHeld: true,
      unreadableStep: false,
    })
    const { frameKey, resolved, bottomHint, judgment } = step
    // why: the card counts as in the deck from here, before add() puts it in addedRef.
    if (!onMatchScan) {
      setStatus(
        singleton && !BASIC_LANDS.has(step.match.name) ? { added: step.match.name } : "same",
      )
    }
    const alternates = effectiveNameIndex
      ? closestNamesFromCardTop(
          effectiveNameIndex,
          rowsFromCardTop,
          ALTERNATE_COUNT + 1,
          scanProfile,
        )
          .filter((name) => name !== step.match.name)
          .slice(0, ALTERNATE_COUNT)
      : []
    rejectedBySetLock.current.delete(step.match.name)
    if (frameRead.usedCollectorFallback) session.current.collectorFallbacks += 1
    const acceptedLanguage = bottomHint.language ?? defaultCatalogLanguage
    const finishChoiceCount = resolved.printing
      ? finishChoicesForPrinting(
          localizedCatalogGame(game, acceptedLanguage),
          resolved.printing,
          resolved.alternates,
          gameFinishes,
        ).length
      : gameFinishes.length
    const foilStarSeen = Boolean(scan.starredAccept || bottomHint.isFoilStar)
    const acceptCatalogGame = localizedCatalogGame(game, acceptedLanguage)
    const autoFinishLabel = resolveAutoFinishLabel({
      printing: resolved.printing,
      finish: resolved.finish,
      hasVariant: Boolean(
        resolved.printing && copyVariant(resolved.printing, resolved.finish, acceptCatalogGame),
      ),
      foilStarSeen,
      variantHint: bottomHint.variantHint,
      finishChoiceCount,
      printingConfirmed: judgment.printing === "confirmed" || resolved.alternates.length <= 1,
    })
    const assessed = assessScanConfidence({
      judgment,
      bottomHint,
      printing: resolved.printing,
      alternates: resolved.alternates,
      alternateCount: resolved.alternates.length,
      finish: resolved.finish,
      finishLocked,
      finishChoiceCount,
      foilStarSeen,
      firstEditionSeen: Boolean(bottomHint.isFirstEdition),
      peekingCount: frameRead.peeking.length,
      sublineSuspect: frameRead.sublineSuspect,
    })
    const confidence: ScanConfidence = namesOnly
      ? { ...CONFIDENT_SCAN, card: assessed.card }
      : assessed
    const candidates =
      judgment.printing === "ambiguous"
        ? resolved.alternates.filter((row) => judgment.viablePrintings.includes(row.printingId))
        : resolved.printing
          ? [resolved.printing]
          : []
    const existing = rescanTarget()
    if (existing && sameCardName(existing.name, step.match.name)) {
      if (!resolved.printing) return
      rescanTargetIdRef.current = undefined
      const rescanFoilFeatures = takeFoilAccumulator(step.match.name)
      const tally = cameraAdds.current.get(existing.id)
      if (tally) {
        tally.card = judgment.card
        tally.printing = judgment.printing
        tally.viablePrintings = judgment.viablePrintings
        tally.confidence = confidence
        tally.predictedFinish = resolved.finish
        tally.foilFeatures = rescanFoilFeatures
        tally.autoFinishLabel = autoFinishLabel
      }
      editCard(existing, {
        printing: resolved.printing,
        finish: resolved.finish,
        condition: existing.condition,
        language: acceptedLanguage,
        retailCents: resolved.price.retailCents,
        buylistCents: resolved.price.buylistCents,
        confirmed: {
          printing: confidence.printing === "green",
          finish: confidence.finish === "green",
        },
        fromUser: false,
        candidates,
      })
      updateCard(existing.id, { confidence })
      noteAccepted(
        scan,
        {
          id: existing.id,
          name: existing.name,
          printingId: resolved.printing.printingId,
          setCode: resolved.printing.setCode,
          collectorNumber: resolved.printing.collectorNumber,
          finish: resolved.finish,
          condition: existing.condition,
          language: acceptedLanguage,
          evidence: judgment.evidence,
        },
        now,
      )
      holdRescan(scan, frameKey, existing, now)
      setUpgradeWindowEndsAt(
        confidence.printing === "amber" || confidence.printing === "red"
          ? now + IN_FRAME_UPGRADE_WINDOW_MS
          : undefined,
      )
      setCueNow(now)
      const looked = looking && existing.looked ? lookedAt(candidates) : undefined
      if (looked === "matched" && existing.looked === "skipped") celebrateMatch()
      else if (looked !== "skipped") flashFrame(SCAN_GREEN)
      return
    }
    // why: a different card ends the rescan and scans normally; ignoring it would leave the user with no buzz and no hint.
    rescanTargetIdRef.current = undefined
    const acceptedFoilFeatures = takeFoilAccumulator(step.match.name)
    const scanId = accept(
      {
        ...step.match,
        alternates,
        cardId: resolved.printing?.cardId,
        printingId: resolved.printing?.printingId,
        setCode: resolved.printing?.setCode ?? bottomHint.setCode,
        collectorNumber: resolved.printing?.collectorNumber ?? bottomHint.collectorNumber,
        finish: resolved.finish,
        condition,
        language: acceptedLanguage,
        imageUrl: resolved.printing?.smallImageUrl ?? resolved.printing?.imageUrl,
        retailCents: resolved.price.retailCents,
        buylistCents: resolved.price.buylistCents,
        confidence,
      },
      {
        evidence: judgment.evidence,
        bottomLines: step.bottomLines,
        visualPick: visualPickOf(resolved),
        symbolOnly: isSymbolOnlyPrinting(judgment),
        candidates,
      },
    )?.id
    holdCameraAdd(scan, frameKey, scanId)
    setUpgradeWindowEndsAt(
      confidence.printing === "amber" || confidence.printing === "red"
        ? now + IN_FRAME_UPGRADE_WINDOW_MS
        : undefined,
    )
    setCueNow(now)
    if (scanId === undefined) return
    if (judgment.typeOnly) session.current.energySymbolAdds += 1
    if (heldScanBefore !== undefined && heldScanBefore !== scanId) {
      flushAutoFinishSamples(heldScanBefore)
    }
    cameraAdds.current.set(scanId, {
      cardName: step.match.name,
      card: judgment.card,
      printing: judgment.printing,
      viablePrintings: judgment.viablePrintings,
      ambiguousAtAdd: judgment.printing === "ambiguous",
      printingEdited: false,
      confidence,
      predictedFinish: resolved.finish,
      foilFeatures: acceptedFoilFeatures,
      ...(autoFinishLabel ? { autoFinishLabel } : {}),
    })
  }

  function finishActivePrompt(
    scanId: number,
    dimension: ConfidenceDimension,
    review: "confirmed" | "changed" | "dismissed",
    rank?: number,
  ) {
    const active = activePromptRef.current
    if (!active || active.scanId !== scanId || active.dimension !== dimension) return
    activePromptRef.current = undefined
    captureAnalytics("card_scan_review_prompt", {
      system: game,
      dimension,
      review,
      ...(active.candidateCount !== undefined ? { candidate_count: active.candidateCount } : {}),
      ...(rank && rank > 0 ? { rank } : {}),
    })
  }

  function pickPrinting(pick: PrintingPickResult) {
    if (!pickingPrinting) return
    const { card, likely, draft } = pickingPrinting
    setPickingPrinting(undefined)
    if (draft) {
      const { printing } = pick
      acceptSearched({
        ...card,
        cardId: printing.cardId ?? card.cardId,
        printingId: printing.printingId,
        setCode: printing.setCode,
        collectorNumber: printing.collectorNumber,
        finish: pick.finish,
        condition: pick.condition,
        imageUrl: printing.smallImageUrl ?? printing.imageUrl,
        retailCents: pick.retailCents,
        buylistCents: pick.buylistCents,
      })
      return
    }
    // why: a refinement that settled after the picker opened changed the row, so the edit compares against what is shown now.
    const target =
      pendingOfferRef.current?.card.id === card.id
        ? pendingOfferRef.current.card
        : addedRef.current.find((item) => item.id === card.id)
    if (!target) return
    const picked = pick.printing.printingId
    if (likely) {
      const rank = likely.indexOf(picked) + 1
      const outcome = picked === target.printingId ? "confirmed" : "changed"
      captureAnalytics("card_scan_printing_review", {
        system: game,
        review: outcome,
        candidate_count: likely.length,
        ...(rank > 0 && { rank }),
      })
      finishActivePrompt(card.id, "printing", outcome, rank)
    }
    const pickedFinishChoices = finishChoicesFor({
      ...target,
      printingId: pick.printing.printingId,
    }).choices
    const finishConfirmed = pick.finish !== target.finish || pickedFinishChoices.length <= 1
    editCard(target, {
      ...pick,
      language: target.language,
      confirmed: { card: true, printing: true, finish: finishConfirmed },
    })
  }

  function closePrintingPicker() {
    // why: closing the grid keeps the guessed printing, but closing a search opened from it rejects the card.
    if (pickingPrinting?.draft && !searching) acceptSearched(pickingPrinting.card)
    if (pickingPrinting?.likely) {
      captureAnalytics("card_scan_printing_review", {
        system: game,
        review: "dismissed",
        candidate_count: pickingPrinting.likely.length,
      })
      finishActivePrompt(pickingPrinting.card.id, "printing", "dismissed")
    }
    setPickingPrinting(undefined)
  }

  function closeSearch() {
    pickingFor.current = undefined
    if (searching?.replacing) finishActivePrompt(searching.replacing.id, "card", "dismissed")
    setSearching(undefined)
  }

  function inDeckAlready(name: string) {
    return (
      singleton &&
      !BASIC_LANDS.has(name) &&
      (copiesInDeck(name) > 0 ||
        addedRef.current.some((scanned) => scanned.name === name && scanned.state !== "failed"))
    )
  }

  // why: a warning like a set-lock rejection or pull-list match feedback is about the card still in view, so its repeat frames keep it.
  function keepErrorOr(next: ScanStatus) {
    setStatus((current) =>
      typeof current === "object" && ("error" in current || "feedback" in current) ? current : next,
    )
  }

  function rescanTarget() {
    const id = rescanTargetIdRef.current
    if (id === undefined) return undefined
    const offered = pendingOfferRef.current?.card
    return offered?.id === id ? offered : addedRef.current.find((card) => card.id === id)
  }

  function heldCardStatus(name: string): ScanStatus {
    if (rejectedBySetLock.current.has(name))
      return {
        error: translate("decks:cardScan.notInLockedSet", {
          set: lockedSet,
        }),
      }
    return heldStatus(name, {
      inDeck: inDeckAlready(name),
      heldScanId: scanState.current.heldScanId,
      added: addedRef.current,
    })
  }

  function showSameCard(name: string) {
    keepErrorOr(heldCardStatus(name))
  }

  // why: holding the card that was just added reads as the same card, so another copy needs a tap.
  function addAnother() {
    if (!scanState.current.held || Date.now() - lastAcceptedAt.current < ADD_ANOTHER_DEBOUNCE_MS)
      return
    rescanTargetIdRef.current = undefined
    releaseHeld(scanState.current)
    resetFrameCueTiming(frameCueState.current)
    setUpgradeWindowEndsAt(undefined)
    diagnostics.noteRepeatTap()
    setStatus("looking")
    setCueNow(Date.now())
  }

  function rescanLast(target: ScannedCard) {
    rescanTargetIdRef.current = target.id
    releaseHeld(scanState.current)
    resetFrameCueTiming(frameCueState.current)
    setUpgradeWindowEndsAt(undefined)
    setStatus("looking")
    setCueNow(Date.now())
  }

  function reportScanError({
    card,
    kind,
    correctedPrintingId,
    tally = cameraAdds.current.get(card.id),
  }: {
    card: ScannedCard
    kind: "wrong_card" | "printing" | "finish" | "language"
    correctedPrintingId?: string
    tally?: CameraAddTally
  }) {
    const key = `${card.id}:${kind}`
    if (reportedErrors.current.has(key)) return
    reportedErrors.current.add(key)
    captureAnalytics("card_scan_error", {
      system: game,
      kind,
      ...(card.printingId ? { scanned_printing_id: card.printingId } : {}),
      ...(correctedPrintingId ? { corrected_printing_id: correctedPrintingId } : {}),
      ...(tally
        ? {
            card_certainty: tally.card,
            printing_certainty: tally.printing,
            ambiguous_at_add: tally.ambiguousAtAdd,
            viable_printing_count: tally.viablePrintings.length,
          }
        : {}),
      finish: card.finish,
      language: card.language,
    })
  }

  function reportFinishSample({
    card,
    printing,
    finalFinish,
    labelSource,
    tally = cameraAdds.current.get(card.id),
  }: {
    card: ScannedCard
    printing: CatalogPrinting
    finalFinish: CardFinish
    labelSource: "confirmed" | "changed"
    tally?: CameraAddTally
  }) {
    if (!tally) return
    const summary = summarizeFoilFeatures(tally.foilFeatures)
    if (!summary) return
    const choices = finishChoicesFor({ ...card, printingId: printing.printingId }).choices
    if (labelSource === "confirmed" && choices.length <= 1) return
    const key = `${card.id}:${finalFinish}`
    if (reportedFinishSamples.current.has(key)) return
    reportedFinishSamples.current.add(key)
    reportedFinishCardIds.current.add(card.id)
    const payload = {
      system: game,
      ...(printing.printingId ? { scanned_printing_id: printing.printingId } : {}),
      predicted_finish: tally.predictedFinish,
      final_finish: finalFinish,
      label_source: labelSource,
      has_variant: Boolean(copyVariant(printing, finalFinish, catalogGame)),
      ...summary,
    }
    if (__DEV__) console.log(`SCANFINISH ${JSON.stringify(payload)}`)
    captureAnalytics("card_scan_finish_sample", payload)
  }

  // why: the readout bar and the printing picker both fix a card already scanned, so both go through one update by scan ID.
  function editCard(
    target: ScannedCard,
    edit: {
      printing: CatalogPrinting
      finish: CardFinish
      condition: CardCondition
      language: string
      retailCents?: number
      buylistCents?: number
      confirmed?: { card?: boolean; printing?: boolean; finish?: boolean }
      fromUser?: boolean
      candidates?: readonly CatalogPrinting[]
    },
  ) {
    const { printing } = edit
    const printingChanged = printing.printingId !== target.printingId
    const finishChanged = edit.finish !== target.finish
    const languageChanged = edit.language !== target.language
    if (printingChanged) {
      session.current.printingEdited += 1
      const tally = cameraAdds.current.get(target.id)
      if (tally) tally.printingEdited = true
    }
    if (finishChanged) session.current.finishEdited += 1
    if (printingChanged || finishChanged || languageChanged)
      reportScanError({
        card: target,
        kind: printingChanged ? "printing" : finishChanged ? "finish" : "language",
        ...(printingChanged && { correctedPrintingId: printing.printingId }),
      })
    if (edit.fromUser !== false && (finishChanged || Boolean(edit.confirmed?.finish))) {
      reportFinishSample({
        card: target,
        printing,
        finalFinish: edit.finish,
        labelSource: finishChanged ? "changed" : "confirmed",
      })
    }
    if (scanState.current.lastAccepted?.id === target.id) {
      scanState.current.lastAccepted = undefined
      setUpgradeWindowEndsAt(undefined)
    }
    const tally = cameraAdds.current.get(target.id)
    if (edit.fromUser !== false && (printingChanged || edit.confirmed?.printing)) {
      rememberPickedSet(scanState.current, scanProfile, printing.setCode)
    }
    if (edit.fromUser !== false && printingChanged && tally) {
      tally.autoFinishLabel = undefined
    }
    const nextConfidence = resolveConfidenceAfterEdit(
      tally?.confidence ?? target.confidence ?? CONFIDENT_SCAN,
      {
        card: Boolean(edit.confirmed?.card),
        printing: printingChanged || Boolean(edit.confirmed?.printing),
        finish: finishChanged || Boolean(edit.confirmed?.finish),
        finishLocked,
      },
    )
    const revision = (printingEditRevision.current.get(target.id) ?? 0) + 1
    printingEditRevision.current.set(target.id, revision)
    const change = {
      cardId: printing.cardId ?? target.cardId,
      printingId: printing.printingId,
      setCode: printing.setCode,
      collectorNumber: printing.collectorNumber,
      finish: edit.finish,
      condition: edit.condition,
      language: edit.language,
      imageUrl: printing.smallImageUrl ?? printing.imageUrl,
      retailCents: edit.retailCents,
      buylistCents: edit.buylistCents,
      symbolOnly: undefined,
      confidence: nextConfidence,
    }
    if (pendingOfferRef.current?.card.id === target.id) {
      const nextCard: ScannedCard = { ...pendingOfferRef.current.card, ...change }
      unmatchedSymbolScans.current.delete(target.id)
      if (onMatchScan && (printingChanged || (target.symbolOnly && edit.confirmed?.printing))) {
        const outcome = onMatchScan(payloadFromCard(nextCard))
        setStatus({ feedback: outcome.message, tone: outcome.kind })
        if (outcome.kind === "matched") {
          commitMatchedScan(nextCard, outcome)
          return
        }
        updatePendingOffer({ card: nextCard, feedback: outcome })
        return
      }
      updatePendingOffer({ ...pendingOfferRef.current, card: nextCard })
      return
    }
    const looked =
      looking && target.looked ? lookedAt(edit.candidates ?? [printing]) : target.looked
    // why: a match the player corrected by hand stays; only the scanner's own rescan may drop it.
    if (
      target.looked === "skipped" ||
      (target.looked && edit.fromUser === false && looked === "skipped")
    ) {
      if (tally) tally.confidence = nextConfidence
      relook(target, change, looked ?? "skipped")
      return
    }
    const queued = waiting.current.find((item) => item.id === target.id)
    if (queued) {
      pendingEdits.current.delete(target.id)
      if (tally) tally.confidence = nextConfidence
      Object.assign(queued, change)
      updateCard(target.id, change)
      return
    }
    pendingEdits.current.set(target.id, change)
    const apply = async () => {
      await lookups.current.get(target.id)
      if (printingEditRevision.current.get(target.id) !== revision) return
      if (!onUpdatePrinting) return
      const accepted = onUpdatePrinting(target.id, {
        name: target.name,
        printingId: printing.printingId,
        setCode: printing.setCode,
        collectorNumber: printing.collectorNumber,
        finish: edit.finish,
        condition: edit.condition,
        language: edit.language,
        imageUrl: printing.imageUrl,
        smallImageUrl: printing.smallImageUrl,
        retailCents: edit.retailCents,
        buylistCents: edit.buylistCents,
      })
      if (accepted === false) return
      if (printingEditRevision.current.get(target.id) !== revision) return
      if (tally) tally.confidence = nextConfidence
      updateCard(target.id, change)
    }
    const task = apply().finally(() => {
      corrections.current.delete(task)
      if (printingEditRevision.current.get(target.id) === revision)
        pendingEdits.current.delete(target.id)
    })
    corrections.current.add(task)
  }

  function editCopy(target: ScannedCard, copy: { finish?: CardFinish; language?: string }) {
    const printing = target.printingId
      ? catalogDb.getPrinting(catalogGame, target.printingId)
      : undefined
    if (!printing) return
    const finish = copy.finish ?? target.finish
    const price = lookupPrintingPrice(catalogGame, printing.printingId, finish, target.condition)
    editCard(target, {
      printing,
      finish,
      condition: target.condition,
      language: copy.language ?? target.language,
      retailCents: price.retailCents,
      buylistCents: price.buylistCents,
      confirmed: { finish: copy.finish !== undefined },
    })
  }

  function forgetSetLockRejections() {
    const heldName = scanFrameName(scanState.current.held)
    if (heldName && rejectedBySetLock.current.has(heldName)) {
      releaseHeld(scanState.current)
      setStatus("looking")
    }
    rejectedBySetLock.current.clear()
  }

  function applySetLock(next: string) {
    setSetLock(next)
    setSetLockDraft(next)
    forgetSetLockRejections()
    // why: refining under the new lock could move the card just added to another printing.
    scanState.current.lastAccepted = undefined
    setUpgradeWindowEndsAt(undefined)
    setSettingsSheet(undefined)
  }

  function skip() {
    session.current.skipped += 1
    reject()
    setStatus("alreadyInDeck")
  }

  function accept(card: Omit<ScannedCard, "id" | "state">, options?: AcceptOptions) {
    if (inDeckAlready(card.name)) {
      skip()
      return undefined
    }
    return add(
      namesOnly
        ? {
            ...card,
            cardId: undefined,
            printingId: undefined,
            setCode: undefined,
            collectorNumber: undefined,
            finish: "nonfoil",
            imageUrl: undefined,
            retailCents: undefined,
            buylistCents: undefined,
          }
        : card,
      options,
    )
  }

  function resolveNamedPrinting(
    name: string,
    { finish: copyFinish, condition: copyCondition }: Pick<ScannedCard, "finish" | "condition">,
  ) {
    const copy = { finish: copyFinish, condition: copyCondition }
    const locked = lockedSet
      ? resolveScannedPrinting(catalogGame, name, {}, { ...copy, setLock: lockedSet })
      : undefined
    return locked?.printing ? locked : resolveScannedPrinting(catalogGame, name, {}, copy)
  }

  function namedCard(
    name: string,
    copy: Pick<ScannedCard, "finish" | "condition" | "language">,
  ): Omit<ScannedCard, "id" | "state"> {
    const { printing, finish: resolvedFinish, price } = resolveNamedPrinting(name, copy)
    return {
      name,
      similarity: 1,
      alternates: [],
      cardId: printing?.cardId,
      printingId: printing?.printingId,
      setCode: printing?.setCode,
      collectorNumber: printing?.collectorNumber,
      finish: resolvedFinish,
      condition: copy.condition,
      language:
        localizedCatalogGame(game, copy.language) === catalogGame
          ? copy.language
          : defaultCatalogLanguage,
      imageUrl: printing?.smallImageUrl ?? printing?.imageUrl,
      retailCents: price.retailCents,
      buylistCents: price.buylistCents,
    }
  }

  function acceptSearched(card: Omit<ScannedCard, "id" | "state">) {
    const accepted = accept(card)
    const scan = scanState.current
    // why: the card in view may be the one the camera could not read, and a late read of it would add it again.
    if (accepted && !scan.held)
      holdRescan(scan, accepted.name, { id: accepted.id, name: accepted.name }, Date.now())
    return accepted
  }

  async function pickSearchedCard(name: string) {
    if (!searching || pickingFor.current) return
    const { replacing } = searching
    if (name === replacing?.name) {
      closeSearch()
      return
    }
    pickingFor.current = searching
    const copy = replacing ?? { finish, condition, language: defaultCatalogLanguage }
    const card = namedCard(name, copy)
    const choosesPrinting = Boolean(onUpdatePrinting) && hasOtherPrintings(card)
    // why: a pull list matches by printing, so a guessed one could mark the wrong row as pulled.
    const draft = choosesPrinting && Boolean(onMatchScan)
    let picked: ScannedCard | undefined
    if (replacing) {
      finishActivePrompt(
        replacing.id,
        "card",
        "changed",
        replacing.alternates.indexOf(name) + 1 || undefined,
      )
      picked = await correct(replacing, draft ? undefined : name)
    } else if (!draft) picked = acceptSearched(card)
    // why: replacing waits on the wrong card's lookup, and the player may close the search meanwhile.
    if (pickingFor.current !== searching) return
    pickingFor.current = undefined
    setSearching(undefined)
    const shown = draft ? { ...card, id: UNLOGGED_DRAFT_ID, state: "adding" as const } : picked
    // why: the guessed printing may not come in the finish asked for, while the one the player chooses does.
    setPickingPrinting(
      shown && choosesPrinting ? { card: shown, draft, finish: copy.finish } : undefined,
    )
  }

  function hasOtherPrintings(card: Pick<ScannedCard, "name" | "cardId" | "language">) {
    return (
      listCardPrintings(
        localizedCatalogGame(game, card.language),
        printingLevelIdentity ? { name: card.name } : { name: card.name, cardId: card.cardId },
        { cardIdMayBePrinting: true },
      ).length > 1
    )
  }

  function correct(wrong: ScannedCard, name?: string) {
    session.current.fixed += 1
    // why: a wrong card's printing was never the question, and fixed_count already counts it.
    const tally = cameraAdds.current.get(wrong.id)
    cameraAdds.current.delete(wrong.id)
    const correction = replace(wrong, name, tally).finally(() =>
      corrections.current.delete(correction),
    )
    corrections.current.add(correction)
    return correction
  }

  async function replace(wrong: ScannedCard, name?: string, tally?: CameraAddTally) {
    const scan = scanState.current
    const held = wrong.id === scan.heldScanId && wrong.name === scanFrameName(scan.held)
    const replacement = name ? resolveNamedPrinting(name, wrong) : undefined
    reportScanError({
      card: wrong,
      kind: "wrong_card",
      correctedPrintingId: replacement?.printing?.printingId,
      tally,
    })
    const originalKey = scan.held
    const correction =
      held && name && originalKey ? { misread: wrong.name, originalKey, name } : undefined
    // why: set before the removal awaits, so a right read of the held card meanwhile counts as the replacement.
    if (correction) {
      holdCorrection(scan, correction, Date.now())
      setStatus(heldCardStatus(correction.name))
    }
    matchedScanIds.current.delete(wrong.id)
    if (pendingOfferRef.current?.card.id === wrong.id) updatePendingOffer(undefined)
    if (scan.lastAccepted?.id === wrong.id) {
      scan.lastAccepted = undefined
      setUpgradeWindowEndsAt(undefined)
    }
    setAdded((current) => current.filter((card) => card.id !== wrong.id))
    const stillWaiting = waiting.current.findIndex((card) => card.id === wrong.id)
    const retryTimer = retryTimers.current.get(wrong.id)
    if (stillWaiting >= 0 || retryTimer) {
      if (stillWaiting >= 0) waiting.current.splice(stillWaiting, 1)
      clearTimeout(retryTimer)
      retryTimers.current.delete(wrong.id)
      settleLookup.current.get(wrong.id)?.({ error: translate("decks:cardScan.failed") })
      settleLookup.current.delete(wrong.id)
    } else {
      const result = await lookups.current.get(wrong.id)
      if (result && !("error" in result)) removeCard?.(wrong.name, wrong.id)
    }
    if (!name) return undefined
    const added = accept(namedCard(name, wrong), {
      replacesId: wrong.id,
      candidates:
        wrong.looked === "skipped" && replacement?.printing
          ? [replacement.printing, ...replacement.alternates]
          : undefined,
    })
    // why: blank frames or another card in view end the fix, and whatever is in frame then keeps its own scan.
    if (correction && added && scan.corrected === correction) holdCameraAdd(scan, name, added.id)
    return added
  }

  function removeFromReview(card: ScannedCard) {
    setOpenSwipeId(undefined)
    setReviewMenu(undefined)
    const currentCard = addedRef.current.find((entry) => entry.id === card.id) ?? card
    const index = Math.max(
      0,
      addedRef.current.findIndex((entry) => entry.id === currentCard.id),
    )
    const cameraTally = cameraAdds.current.get(currentCard.id)
    cameraAdds.current.delete(currentCard.id)
    removedIds.current.add(currentCard.id)
    matchedScanIds.current.delete(currentCard.id)
    if (scanState.current.lastAccepted?.id === currentCard.id) {
      scanState.current.lastAccepted = undefined
      setUpgradeWindowEndsAt(undefined)
    }
    setAdded((current) => current.filter((entry) => entry.id !== currentCard.id))
    const stillWaiting = waiting.current.findIndex((entry) => entry.id === currentCard.id)
    const retryTimer = retryTimers.current.get(currentCard.id)
    let destinationState: PendingUndo["destinationState"]
    if (stillWaiting >= 0 || retryTimer) {
      if (stillWaiting >= 0) waiting.current.splice(stillWaiting, 1)
      clearTimeout(retryTimer)
      retryTimers.current.delete(currentCard.id)
      settleLookup.current.get(currentCard.id)?.({ error: translate("decks:cardScan.failed") })
      settleLookup.current.delete(currentCard.id)
      lookups.current.delete(currentCard.id)
      destinationState = "cancelled"
    } else if (currentCard.state === "failed" || currentCard.looked === "skipped") {
      lookups.current.delete(currentCard.id)
      destinationState = "failed"
    } else if (currentCard.state === "added") {
      lookups.current.delete(currentCard.id)
      removeCard?.(currentCard.name, currentCard.id)
      destinationState = "removed"
    } else {
      destinationState = "inFlight"
    }
    updatePendingUndo({
      card: currentCard,
      index,
      cameraTally,
      destinationState,
    })
  }

  function undoRemove() {
    const pending = pendingUndoRef.current
    if (!pending) return
    if (pending.destinationState === "removed") {
      const restored = restoreCard?.(pending.card.id)
      if (restored === false) return
      if (onMatchScan) matchedScanIds.current.add(pending.card.id)
      lookups.current.set(pending.card.id, Promise.resolve({ imageUrl: pending.card.imageUrl }))
    } else if (pending.destinationState === "cancelled") {
      lookups.current.set(
        pending.card.id,
        new Promise((resolve) => settleLookup.current.set(pending.card.id, resolve)),
      )
      queue(pending.card)
    }
    updatePendingUndo(undefined)
    removedIds.current.delete(pending.card.id)
    if (pending.cameraTally) cameraAdds.current.set(pending.card.id, pending.cameraTally)
    setAdded((current) => {
      if (current.some((entry) => entry.id === pending.card.id)) return current
      const next = [...current]
      next.splice(Math.min(pending.index, next.length), 0, repriced(game, pending.card))
      return next
    })
  }

  function switchGame(next: CollectionGame) {
    if (closingRef.current) return
    closingRef.current = true
    flushAutoFinishSamples()
    scanAnalyticsRef.current?.interrupt("switch_game")
    updatePendingUndo(undefined)
    onGameChange?.(next)
  }

  async function close() {
    if (closingRef.current) return
    closingRef.current = true
    scanAnalyticsRef.current?.beginClose()
    updatePendingUndo(undefined)
    updatePendingOffer(undefined)
    pendingReplace.current = undefined
    setChoosingExtra(undefined)
    setReplacingCard(undefined)
    setOpenSwipeId(undefined)
    setReviewMenu(undefined)
    setClosing(true)
    await Promise.all(corrections.current)
    await addWaitingCards()
    flushAutoFinishSamples()
    const results = (
      await Promise.all(
        [...lookups.current.entries()].map(async ([id, promise]) => ({
          id,
          result: await promise,
        })),
      )
    )
      .filter(({ id }) => !removedIds.current.has(id))
      .map(({ result }) => result)
    const failed = results.filter((result) => "error" in result).length
    scanAnalyticsRef.current?.complete(
      buildScanSnapshot({
        added_count: results.length - failed,
        failed_count: failed,
      }),
    )
    onClose()
  }
  function dismissFinishMenu(card: ScannedCard) {
    finishActivePrompt(card.id, "finish", "dismissed")
    setPickingFinish(undefined)
  }
  const popoverOpen = Boolean(
    pickingFinish || pickingLanguage || choosingInto || choosingGame || choosingCatalogLanguage,
  )
  const cardSheetOpen = Boolean(
    searching || pickingPrinting || previewing || choosingExtra || replacingCard,
  )
  requestCloseRef.current = () => {
    if (popoverOpen) {
      if (pickingFinish) dismissFinishMenu(pickingFinish)
      setPickingLanguage(undefined)
      setChoosingInto(false)
      setChoosingGame(false)
      setChoosingCatalogLanguage(false)
      return
    }
    if (replacingCard) {
      setReplacingCard(undefined)
      return
    }
    if (choosingExtra) {
      pendingReplace.current = undefined
      setChoosingExtra(undefined)
      return
    }
    if (reviewMenu) {
      setReviewMenu(undefined)
      return
    }
    if (reviewing) {
      setOpenSwipeId(undefined)
      setReviewing(false)
      return
    }
    void close()
  }

  const canAsk = permission?.canAskAgain !== false
  function missingCopy(card: ScannedCard) {
    if (!showPrices || card.retailCents !== undefined) return undefined
    if (!card.printingId || !supportsCardPricing(game)) return undefined
    return {
      game: localizedCatalogGame(game, card.language),
      printingId: card.printingId,
      finish: card.finish,
    }
  }
  function priceText(card: ScannedCard) {
    return showPrices && card.retailCents !== undefined
      ? formatCurrency(card.retailCents, "USD")
      : ""
  }
  function renderPrice(card: ScannedCard, textProps: PriceTextProps) {
    const missing = missingCopy(card)
    if (missing) return <MissingPrice {...textProps} {...missing} stacked size="sm" />
    const text = priceText(card)
    return text ? <Text {...textProps} size="sm" text={text} /> : null
  }
  function previewDetail(card: ScannedCard) {
    const missing = missingCopy(card)
    const detail = joinParts([
      card.setCode ? card.setCode.toUpperCase() : "",
      card.collectorNumber ? `#${card.collectorNumber}` : "",
      finishLabelFor(card),
      namesOnly ? "" : card.condition,
      namesOnly ? "" : card.language.toUpperCase(),
      priceText(card),
      card.matchDetail ?? "",
      card.slot?.kind === "extra" && card.slot.replaced
        ? translate("decks:cardScan.replacedCard", { card: card.slot.replaced.name })
        : "",
    ])
    return missing ? <UnpricedDetail size="sm" {...missing} detail={detail} /> : detail
  }
  const last = added[0]
  const displayCard = pendingOffer?.card ?? last
  const flyingCard = flight ? added.find((card) => card.id === flight.id) : undefined
  const flightImageUrl = flyingCard?.imageUrl ?? flight?.initialImageUrl
  const displayInFlight = Boolean(flight && !flight.landed && flight.id === displayCard?.id)
  const thumbCard = displayInFlight ? flight?.previousCard : displayCard
  const failedCount = added.filter((card) => card.state === "failed").length
  const retryingCount = added.filter((card) => card.state === "retrying").length
  const skippedCount = added.filter((card) => card.looked === "skipped").length
  const confirmedCount = added.length - failedCount - retryingCount - skippedCount
  const matchCount =
    looking || skippedCount
      ? translate("decks:cardScan.matchCount", { matches: confirmedCount, count: added.length })
      : undefined
  const addedSummary = joinParts([
    matchCount ??
      translate(onScanPrinting ? "decks:cardScan.scannedCount" : "decks:cardScan.addedCount", {
        count: confirmedCount,
      }),
    retryingCount ? translate("decks:cardScan.retryingCount", { count: retryingCount }) : "",
    failedCount ? translate("decks:cardScan.failedCount", { count: failedCount }) : "",
    showPrices && sessionTotalCents !== undefined
      ? translate("decks:cardScan.sessionTotal", {
          total: formatCurrency(sessionTotalCents, "USD"),
        })
      : "",
  ])
  const railLogLabel =
    added.length === 0
      ? translate("decks:cardScan.log")
      : showPrices && sessionTotalCents !== undefined
        ? joinParts([formatNumber(confirmedCount), formatCurrency(sessionTotalCents, "USD")])
        : joinParts([translate("decks:cardScan.log"), matchCount ?? formatNumber(confirmedCount)])
  const scanning =
    Boolean(permission?.granted) &&
    !searching &&
    !previewing &&
    !pickingPrinting &&
    !pickingFinish &&
    !pickingLanguage &&
    !choosingExtra &&
    !replacingCard &&
    !settingsSheet &&
    !choosingInto &&
    !choosingGame &&
    !choosingCatalogLanguage &&
    !closing &&
    !reviewing
  useEffect(() => {
    scanningRef.current = scanning
    unreadSince.current = undefined
    if (!scanning) resetFrameCueTiming(frameCueState.current)
  }, [scanning])

  function finishChoicesFor(card: ScannedCard | undefined) {
    if (!card?.printingId) return { printing: undefined, choices: [] }
    const cardCatalogGame = localizedCatalogGame(game, card.language)
    const printing = catalogDb.getPrinting(cardCatalogGame, card.printingId)
    if (!printing) return { printing: undefined, choices: [] }
    const siblings = listCardPrintings(
      cardCatalogGame,
      printingLevelIdentity
        ? { name: printing.name }
        : { name: printing.name, cardId: printing.cardId },
      { cardIdMayBePrinting: true },
    )
    return {
      printing,
      choices: finishChoicesForPrinting(cardCatalogGame, printing, siblings, gameFinishes),
    }
  }

  const lastFinishInfo = useMemo(
    () => finishChoicesFor(displayCard),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [game, displayCard?.printingId, displayCard?.language, printingLevelIdentity, gameFinishes],
  )
  const lastPrinting = lastFinishInfo.printing
  const lastFinishChoices = lastFinishInfo.choices
  const pickingFinishInfo = useMemo(
    () => finishChoicesFor(pickingFinish),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [game, pickingFinish?.printingId, pickingFinish?.language, printingLevelIdentity, gameFinishes],
  )

  function canEditPrinting(card: ScannedCard) {
    return !namesOnly && (Boolean(onUpdatePrinting) || card.state !== "added")
  }

  function finishLabelFor(card: ScannedCard) {
    if (namesOnly) return ""
    const printing = card.printingId
      ? catalogDb.getPrinting(localizedCatalogGame(game, card.language), card.printingId)
      : undefined
    const activeVariant = printing && copyVariant(printing, card.finish, game)
    return activeVariant ?? translate(`decks:cardScan.finish.${card.finish}`)
  }

  function sectionLabel(id: string) {
    return deck?.sections.find((section) => section.id === id)?.label ?? id
  }

  function applyExtraMove(card: ScannedCard, next: string | undefined) {
    if (!deck) return
    const moved = deck.moveExtra(card.id, next)
    if (!moved) return
    if ("error" in moved) return setStatus(moved)
    updateCard(card.id, { slot: moved })
    const heldName = scanFrameName(scanState.current.held)
    setStatus(heldName ? heldCardStatus(heldName) : "looking")
  }

  function applyExtraReplace(card: ScannedCard, targetId: string) {
    if (!onReplaceExtra) return
    const replaced = onReplaceExtra(card.id, targetId)
    if (!replaced) return
    if ("error" in replaced) return setStatus(replaced)
    updateCard(card.id, { slot: replaced })
    const heldName = scanFrameName(scanState.current.held)
    setStatus(heldName ? heldCardStatus(heldName) : "looking")
  }

  function commitOfferAdd(card: ScannedCard) {
    if (!onAddOffList) return
    const outcome = onAddOffList(payloadFromCard(card))
    if (!outcome) return
    setStatus({ feedback: outcome.message, tone: outcome.kind })
    if (outcome.kind !== "matched") {
      reject()
      return
    }
    commitMatchedScan({ ...card, symbolOnly: undefined }, outcome)
  }

  function commitOfferReplace(card: ScannedCard, targetId: string) {
    if (!onReplaceMatch) return
    const outcome = onReplaceMatch(payloadFromCard(card), targetId)
    if (!outcome) return
    setStatus({ feedback: outcome.message, tone: outcome.kind })
    if (outcome.kind !== "matched") {
      reject()
      return
    }
    commitMatchedScan({ ...card, symbolOnly: undefined }, outcome)
  }

  function whereItem(card: ScannedCard, deck: ScanDeck): ScanBarItem {
    const slot = card.slot
    const where = !slot
      ? "…"
      : slot.kind === "slot"
        ? sectionLabel(slot.section)
        : slot.replaced
          ? translate("decks:cardScan.replacedCard", { card: slot.replaced.name })
          : slot.section
            ? translate("decks:cardScan.addToSection", { section: sectionLabel(slot.section) })
            : translate("decks:cardScan.boxOnly")
    const hasReplace = Boolean(replaceTargets && onReplaceExtra)
    const choices = [undefined, ...deck.extras]
    return {
      key: "where",
      label: where,
      accessibilityLabel: `${translate("decks:cardScan.where")} ${where}`,
      tone:
        slot?.kind === "extra"
          ? slot.section || slot.replaced
            ? "tint"
            : "warn"
          : slot
            ? undefined
            : "dim",
      dropdown: slot?.kind === "extra" && hasReplace,
      onPress:
        slot?.kind === "extra"
          ? () => {
              if (hasReplace) {
                setChoosingExtra(card)
                return
              }
              const next = choices[(choices.indexOf(slot.section) + 1) % choices.length]
              applyExtraMove(card, next)
            }
          : undefined,
    }
  }

  function barItems(card: ScannedCard): ScanBarItem[] {
    if (card.looked === "skipped")
      return [
        {
          key: "keep",
          label: translate("decks:cardScan.keep"),
          tone: "tint",
          onPress: () => keepSkipped(card),
        },
      ]
    const editsCopy = Boolean(
      (onScanPrinting || onMatchScan || deck) && onUpdatePrinting && lastPrinting,
    )
    const activeVariant = lastPrinting && copyVariant(lastPrinting, card.finish, game)
    const items: ScanBarItem[] = []
    if (editsCopy && lastPrinting) {
      const hasMultipleFinishes = lastFinishChoices.length > 1
      const finishUncertain = Boolean(card.confidence?.finish && card.confidence.finish !== "green")
      items.push({
        key: "finish",
        label: activeVariant ?? translate(`decks:cardScan.finish.${card.finish}`),
        tone: card.finish === "nonfoil" && !activeVariant ? "dim" : "tint",
        confidence: card.confidence?.finish,
        dropdown: hasMultipleFinishes,
        onConfirm: finishUncertain ? () => editCopy(card, { finish: card.finish }) : undefined,
        onPress: hasMultipleFinishes ? () => setPickingFinish(card) : undefined,
      })
    }
    if (canEditPrinting(card)) {
      const printingUncertain = Boolean(
        card.confidence?.printing && card.confidence.printing !== "green",
      )
      const cardUncertain = Boolean(card.confidence?.card && card.confidence.card !== "green")
      items.push({
        key: "set",
        label: card.setCode
          ? card.setCode.toUpperCase()
          : translate("decks:cardScan.confidence.printing"),
        accessibilityLabel: card.setCode
          ? `${translate("decks:cardScan.confidence.printing")} ${card.setCode.toUpperCase()}`
          : translate("decks:cardScan.confidence.printing"),
        tone: printingUncertain ? "warn" : "dim",
        confidence: card.confidence?.printing,
        dropdown: true,
        onConfirm:
          printingUncertain || cardUncertain
            ? () => {
                if (onMatchScan && card.symbolOnly && lastPrinting) {
                  const price = lookupPrintingPrice(
                    localizedCatalogGame(game, card.language),
                    lastPrinting.printingId,
                    card.finish,
                    card.condition,
                  )
                  editCard(card, {
                    printing: lastPrinting,
                    finish: card.finish,
                    condition: card.condition,
                    language: card.language,
                    retailCents: price.retailCents,
                    buylistCents: price.buylistCents,
                    confirmed: { card: true, printing: true },
                  })
                  return
                }
                const nextConfidence = card.confidence
                  ? resolveConfidenceAfterEdit(card.confidence, { card: true, printing: true })
                  : CONFIDENT_SCAN
                const tally = cameraAdds.current.get(card.id)
                if (tally) tally.confidence = nextConfidence
                if (pendingOfferRef.current?.card.id === card.id) {
                  updatePendingOffer({
                    ...pendingOfferRef.current,
                    card: { ...pendingOfferRef.current.card, confidence: nextConfidence },
                  })
                } else {
                  updateCard(card.id, { confidence: nextConfidence })
                }
              }
            : undefined,
        onPress: () => setPickingPrinting({ card }),
      })
    } else if (editsCopy && editsLanguage)
      items.push({
        key: "language",
        label: card.language.toUpperCase(),
        accessibilityLabel: `${translate("decks:cardScan.language")} ${card.language.toUpperCase()}`,
        tone: card.language === "en" ? "dim" : "tint",
        dropdown: true,
        onPress: () => setPickingLanguage(card),
      })
    if (deck) items.push(whereItem(card, deck))
    return items
  }

  const pinchZoom = useMemo(() => {
    const minZoom = capabilities?.minZoom ?? 1
    const maxZoom = capabilities?.maxZoom ?? 1
    const presets = capabilities?.zoomPresets
    return Gesture.Pinch()
      .enabled(maxZoom > minZoom)
      .runOnJS(true)
      .onStart(() => {
        pinchStartZoom.current = zoomRef.current
      })
      .onUpdate((event) => {
        const next = clampZoom(pinchStartZoom.current * event.scale, minZoom, maxZoom, presets)
        if (Math.abs(next - 1) > 0.05) session.current.usedZoom = true
        setZoom(next)
      })
  }, [capabilities])

  const canSwitchGame = Boolean(onGameChange && scannableSystems.length > 1)
  const displaySlot = displayCard?.slot
  const lastCanPickPrinting = Boolean(displayCard && canEditPrinting(displayCard))
  const lastDetails = displayCard
    ? joinParts([
        !lastCanPickPrinting && displayCard.setCode ? displayCard.setCode.toUpperCase() : "",
        displayCard.collectorNumber ? `#${displayCard.collectorNumber}` : "",
        displayCard.condition !== "NM"
          ? translate(`decks:cardScan.condition.${displayCard.condition}`)
          : "",
      ])
    : ""
  const slotStatus =
    displaySlot?.kind === "slot"
      ? translate("decks:cardScan.slot", {
          section: sectionLabel(displaySlot.section),
          nth: displaySlot.nth,
          of: displaySlot.of,
        })
      : undefined
  const offerTargets = useMemo(
    () =>
      pendingOffer && replaceTargets
        ? replaceTargets({
            id: pendingOffer.card.id,
            name: pendingOffer.card.name,
            cardId: pendingOffer.card.cardId,
            printingId: pendingOffer.card.printingId,
          })
        : [],
    [pendingOffer, replaceTargets],
  )
  const offerSameCardTarget = pendingOffer?.feedback.sameCardTarget
  const showOfferReplacePicker = Boolean(
    pendingOffer &&
    onReplaceMatch &&
    replaceTargets &&
    offerTargets.length > 0 &&
    !(
      offerSameCardTarget &&
      offerTargets.length === 1 &&
      offerTargets[0].id === offerSameCardTarget.id
    ),
  )
  // why: "Price check" would be wrong while looking for cards hides every price.
  const intoTitle = priceCheck && hidesPrices ? into?.label : into?.title
  const hasIntoOptions = Boolean(into && into.options.length > 0)
  const activeExtraCard = choosingExtra
    ? (added.find((item) => item.id === choosingExtra.id) ?? choosingExtra)
    : undefined
  const activeExtraSlot = activeExtraCard?.slot?.kind === "extra" ? activeExtraCard.slot : undefined
  const activeExtraTargets =
    activeExtraCard && replaceTargets
      ? replaceTargets({
          id: activeExtraCard.id,
          name: activeExtraCard.name,
          cardId: activeExtraCard.cardId,
        })
      : undefined
  const replacePickerTargets = useMemo(() => {
    const active =
      replacingCard && pendingOffer && pendingOffer.card.id === replacingCard.id
        ? pendingOffer.card
        : replacingCard
    return active && replaceTargets
      ? replaceTargets({
          id: active.id,
          name: active.name,
          cardId: active.cardId,
          printingId: active.printingId,
        })
      : []
  }, [pendingOffer, replaceTargets, replacingCard])
  const railBottom = Math.max(insets.bottom + spacing.xxs, spacing.md)
  const overlayBottomPadding = railBottom + 44 + spacing.xs
  const intoTrigger = reviewing ? intoTriggers.current.review : intoTriggers.current.empty
  const intoTriggerParentTop = reviewing
    ? Math.max(insets.top, theme.spacing.md) + theme.spacing.xs
    : insets.top + HEADER_HEIGHT + (readoutRect?.y ?? 0)
  const intoMenuTop =
    intoTriggerParentTop + (intoTrigger ? intoTrigger.y + intoTrigger.height : 0) + spacing.xxs
  const intoMenuMaxHeight = screenHeight - intoMenuTop - insets.bottom - spacing.md
  const lastPrintingUncertain = Boolean(
    last && (last.confidence?.printing === "amber" || last.confidence?.printing === "red"),
  )
  useEffect(() => {
    if (!lastPrintingUncertain || upgradeWindowEndsAt === undefined) return
    const remaining = upgradeWindowEndsAt + 50 - Date.now()
    if (remaining <= 0) return
    const timer = setTimeout(() => setCueNow(Date.now()), remaining)
    return () => clearTimeout(timer)
  }, [lastPrintingUncertain, upgradeWindowEndsAt])
  const lastMatchesHeld = Boolean(
    last &&
    (pausedOnSame ||
      (typeof status === "object" && "added" in status && status.added === last.name)),
  )
  const frameCue = resolveFrameCue(frameCueState.current, {
    now: cueNow,
    status,
    catalogUnavailable,
    catalogOffline: catalogSync.offline,
    catalogLoading,
    showLanguageHint: Boolean(showLanguageHint && showJaOption && catalogGame === game),
    showChineseHint: Boolean(showChineseHint && hasPokemonLanguagePicker),
    lastMatchesHeld,
    printingUncertain: lastPrintingUncertain,
    lastAcceptedAt:
      upgradeWindowEndsAt !== undefined
        ? upgradeWindowEndsAt - IN_FRAME_UPGRADE_WINDOW_MS
        : undefined,
  })
  lastFrameCueRef.current = frameCue
  const emptyPromptTx = onMatchScan
    ? "decks:pullList.scanPrompt"
    : onScanPrinting
      ? "decks:collection.emptySession"
      : "decks:cardScan.empty"

  return (
    <>
      <GestureHandlerRootView
        style={$screen}
        // why: iOS drops a second sheet asked for while the first slides in, so a quick second tap must not land.
        pointerEvents={popoverOpen || cardSheetOpen || settingsSheet ? "none" : "auto"}
        accessibilityElementsHidden={popoverOpen}
        importantForAccessibility={popoverOpen ? "no-hide-descendants" : "auto"}
      >
        <Screen
          preset="fixed"
          safeAreaEdges={[]}
          backgroundColor={theme.colors.background}
          contentContainerStyle={$screen}
        >
          <Header
            title={systemLabel}
            titleTestID="card-scan-system"
            titleAccessibilityLabel={
              canSwitchGame ? joinParts([translate("decks:shelf.system"), systemLabel]) : undefined
            }
            titleAccessory={
              canSwitchGame ? (
                <Icon icon="chevronDown" size={16} color={theme.colors.textDim} />
              ) : undefined
            }
            onTitlePress={canSwitchGame ? () => setChoosingGame(true) : undefined}
            rightTx="common:done"
            onRightPress={() => void close()}
            backgroundColor={theme.colors.background}
          />
          {permission?.granted ? (
            <View style={$screen} onLayout={(event) => (view.current = event.nativeEvent.layout)}>
              <CardTextCamera
                style={StyleSheet.absoluteFill}
                active={scanning}
                guide={frame}
                torch={torchLevel > 0.001}
                torchLevel={torchLevel}
                zoom={zoom}
                foilLanguages={usesMtgFoilStar ? COLLECTOR_LANGUAGES : undefined}
                ocrBands={scanBands}
                cardAspect={scanSpec.cardAspect}
                artBand={scanSpec.artBand}
                faceSignatures={
                  Boolean(systemCaps.faceSignatures) || systemCaps.finishes.includes("foil")
                }
                energySymbols={scanProfile === "pokemon_tcg"}
                onCapabilities={(event) => setCapabilities(event.nativeEvent)}
                onText={(event) => {
                  const photo = event.nativeEvent
                  count(photo)
                  const queued = pendingPhoto.current
                  pendingPhoto.current = photo
                  if (queued) return
                  // why: the timer runs after frames already queued behind this one, so a slow read skips stale frames instead of replaying them.
                  setTimeout(() => {
                    const next = pendingPhoto.current
                    pendingPhoto.current = undefined
                    if (!next) return
                    readText(next)
                    if (showStats) setLastPhoto(next)
                  }, 0)
                }}
              />
              <GestureDetector gesture={pinchZoom}>
                <Pressable
                  testID="card-scan-add-another"
                  style={[$overlay, { paddingBottom: overlayBottomPadding }]}
                  accessible={false}
                  onPress={addAnother}
                  accessibilityElementsHidden={reviewing}
                  importantForAccessibility={reviewing ? "no-hide-descendants" : "auto"}
                >
                  {/* why: a tap on a disabled bar segment must not fall through and add another copy. */}
                  <View
                    style={$readout}
                    onStartShouldSetResponder={() => true}
                    onLayout={(event) => setReadoutRect(event.nativeEvent.layout)}
                  >
                    {displayCard ? (
                      <>
                        <View style={$readoutMain}>
                          <TouchableOpacity
                            testID="card-scan-preview"
                            accessibilityRole="button"
                            accessibilityLabel={cardConfidenceLabel(displayCard)}
                            onPress={() => {
                              if (lastCanPickPrinting) setPickingPrinting({ card: displayCard })
                              else setPreviewing(displayCard)
                            }}
                          >
                            <View
                              testID="card-scan-preview-thumb-border"
                              style={[
                                $previewThumbFrame,
                                confidenceBorderStyle(thumbCard?.confidence?.card ?? "green", true),
                              ]}
                            >
                              <View style={$previewThumbClip}>
                                {thumbCard?.imageUrl ? (
                                  <CardImage
                                    game={game}
                                    source={thumbCard.imageUrl}
                                    crossfadeKey={String(thumbCard.id)}
                                    compact
                                    style={$previewReadoutImage}
                                    accessibilityLabel={thumbCard.name}
                                  />
                                ) : (
                                  <View style={$previewThumbPlaceholder} />
                                )}
                                {!displayInFlight ? (
                                  <CardFinishOverlay
                                    finish={displayCard.finish}
                                    variant={
                                      lastPrinting
                                        ? copyVariant(lastPrinting, displayCard.finish, game)
                                        : undefined
                                    }
                                    width={PREVIEW_IMAGE.width}
                                    height={PREVIEW_IMAGE.height}
                                    badgeSize={22}
                                  />
                                ) : null}
                              </View>
                            </View>
                          </TouchableOpacity>
                          <View style={$readoutRight}>
                            <TouchableOpacity
                              accessibilityRole="button"
                              accessibilityLabel={cardConfidenceLabel(displayCard)}
                              style={$readoutHeaderTap}
                              onPress={() => {
                                if (lastCanPickPrinting) setPickingPrinting({ card: displayCard })
                                else setPreviewing(displayCard)
                              }}
                            >
                              <View style={$readoutInfoRow}>
                                <Text
                                  size="sm"
                                  weight="semiBold"
                                  numberOfLines={2}
                                  style={[$onCamera, $readoutName]}
                                  text={cardLabel(displayCard)}
                                />
                                {displaySlot ? null : renderPrice(displayCard, READOUT_PRICE)}
                              </View>
                              {lastDetails ||
                              slotStatus ||
                              displaySlot?.kind === "extra" ||
                              (!pendingOffer && displayCard.matchDetail) ? (
                                <Text size="xs" numberOfLines={1} style={$readoutMetaText}>
                                  {joinParts([
                                    lastDetails,
                                    slotStatus,
                                    !pendingOffer ? (displayCard.matchDetail ?? "") : "",
                                    displaySlot?.kind === "extra" && displaySlot.replaced
                                      ? translate("decks:cardScan.replacedCard", {
                                          card: displaySlot.replaced.name,
                                        })
                                      : "",
                                  ])}
                                  {displaySlot?.kind === "extra" && !displaySlot.replaced ? (
                                    <>
                                      {lastDetails ? separator("common:separator") : null}
                                      <Text
                                        size="xs"
                                        style={$onCameraWarn}
                                        tx="decks:cardScan.extra"
                                      />
                                    </>
                                  ) : null}
                                </Text>
                              ) : null}
                              {pendingOffer ? (
                                <Text
                                  testID="card-scan-offer-status"
                                  size="xs"
                                  numberOfLines={1}
                                  style={$onCameraWarn}
                                  text={pendingOffer.feedback.message}
                                />
                              ) : displayCard.looked === "skipped" ? (
                                <Text
                                  testID="card-scan-no-match"
                                  size="xs"
                                  style={$onCameraDim}
                                  tx="decks:cardScan.noMatch"
                                />
                              ) : displayCard.state !== "added" ? (
                                <Text
                                  size="xs"
                                  style={$onCameraDim}
                                  tx={`decks:cardScan.state.${displayCard.state}`}
                                />
                              ) : null}
                            </TouchableOpacity>
                            {into && !deck && displayCard.looked !== "skipped" ? (
                              <View testID="card-scan-into-pill" style={$readoutDestination}>
                                <Icon icon="forward" size={11} color={ON_CAMERA_DIM} />
                                <Text
                                  size="xxs"
                                  weight="medium"
                                  numberOfLines={1}
                                  style={$readoutDestinationText}
                                  text={into.label ?? into.title}
                                />
                              </View>
                            ) : null}
                            <LastCardBar items={barItems(displayCard)} />
                          </View>
                        </View>
                        {pendingOffer &&
                        (onAddOffList ||
                          (onReplaceMatch && (offerSameCardTarget || showOfferReplacePicker))) ? (
                          <View testID="card-scan-offer-actions" style={$offerActions}>
                            {offerSameCardTarget && onReplaceMatch ? (
                              <TouchableOpacity
                                testID="card-scan-offer-replace-same"
                                accessibilityRole="button"
                                style={[$offerButton, { borderColor: theme.colors.tint }]}
                                onPress={() =>
                                  commitOfferReplace(pendingOffer.card, offerSameCardTarget.id)
                                }
                              >
                                <Text
                                  size="xs"
                                  weight="semiBold"
                                  numberOfLines={1}
                                  style={{ color: theme.colors.tint }}
                                  text={translate("decks:pullList.replaceCardAction", {
                                    card: offerSameCardTarget.name,
                                  })}
                                />
                              </TouchableOpacity>
                            ) : null}
                            {onAddOffList ? (
                              <TouchableOpacity
                                testID="card-scan-offer-add"
                                accessibilityRole="button"
                                style={[
                                  $offerButton,
                                  !offerSameCardTarget && { borderColor: theme.colors.tint },
                                ]}
                                onPress={() => commitOfferAdd(pendingOffer.card)}
                              >
                                <Text
                                  size="xs"
                                  weight="semiBold"
                                  numberOfLines={1}
                                  style={
                                    offerSameCardTarget ? $onCamera : { color: theme.colors.tint }
                                  }
                                  tx="decks:pullList.addToListAction"
                                />
                              </TouchableOpacity>
                            ) : null}
                            {showOfferReplacePicker ? (
                              <TouchableOpacity
                                testID="card-scan-offer-replace"
                                accessibilityRole="button"
                                style={$offerButton}
                                onPress={() => setReplacingCard(pendingOffer.card)}
                              >
                                <Text
                                  size="xs"
                                  weight="medium"
                                  numberOfLines={1}
                                  style={$onCamera}
                                  tx="decks:cardScan.replaceAction"
                                />
                              </TouchableOpacity>
                            ) : null}
                          </View>
                        ) : null}
                      </>
                    ) : (
                      <View style={$readoutEmptyRow}>
                        <Text
                          size="sm"
                          style={[$onCameraDim, $readoutEmptyText]}
                          tx={emptyPromptTx}
                        />
                        {into ? (
                          hasIntoOptions ? (
                            <TouchableOpacity
                              testID="card-scan-into-empty"
                              onLayout={(event) => {
                                intoTriggers.current.empty = event.nativeEvent.layout
                              }}
                              accessibilityRole="button"
                              accessibilityLabel={intoTitle}
                              style={$emptyDestination}
                              onPress={() => setChoosingInto(true)}
                            >
                              <Text
                                size="xs"
                                weight="medium"
                                numberOfLines={1}
                                style={$onCamera}
                                text={intoTitle}
                              />
                              <Icon icon="chevronDown" size={13} color={theme.colors.tint} />
                            </TouchableOpacity>
                          ) : (
                            <View testID="card-scan-into-empty" style={$emptyDestination}>
                              <Text
                                size="xs"
                                weight="medium"
                                numberOfLines={1}
                                style={$onCameraDim}
                                text={intoTitle}
                              />
                            </View>
                          )
                        ) : null}
                      </View>
                    )}
                  </View>
                  <View
                    testID="card-scan-frame-slot"
                    style={[$frameSlot, { height: (screenWidth * FRAME_WIDTH * 88) / 63 }]}
                    pointerEvents="box-none"
                    onLayout={(event) => setFrame(frameIn(event.nativeEvent.layout))}
                  >
                    {frame ? (
                      <Animated.View
                        pointerEvents="box-none"
                        style={[
                          $frame,
                          pausedOnSame && $framePaused,
                          { width: frame.width, height: frame.height },
                          flashingFrame,
                        ]}
                      >
                        <View style={$hintSlot} pointerEvents="box-none">
                          {frameCue.kind === "catalogOffline" ? (
                            <FramePill
                              testID="card-scan-catalog-offline"
                              tx="decks:cardScan.catalogOffline"
                            />
                          ) : frameCue.kind === "catalogRetry" ? (
                            <FramePill
                              testID="card-scan-catalog-retry"
                              color={CAMERA_WARN}
                              onPress={catalogSync.retry}
                              tx="decks:cardScan.catalogRetry"
                            />
                          ) : frameCue.kind === "catalogLoading" ? (
                            <FramePill
                              testID="card-scan-catalog-loading"
                              tx="decks:cardScan.loading"
                            />
                          ) : frameCue.kind === "matched" ? (
                            <FramePill
                              testID="card-scan-match-feedback"
                              icon="check"
                              color={theme.colors.tint}
                              onPress={addAnother}
                              text={frameCue.message}
                            />
                          ) : frameCue.kind === "rejected" ? (
                            <FramePill
                              testID="card-scan-rejected"
                              color={SCAN_RED}
                              text={frameCue.message}
                            />
                          ) : frameCue.kind === "alreadyInDeck" ? (
                            <FramePill
                              testID="card-scan-rejected"
                              color={SCAN_RED}
                              tx="decks:cardScan.alreadyInDeck"
                            />
                          ) : frameCue.kind === "added" ? (
                            <FramePill
                              testID="card-scan-added"
                              icon="check"
                              color={theme.colors.tint}
                              tx="decks:cardScan.added"
                            />
                          ) : frameCue.kind === "same" ? (
                            <FramePill
                              testID="card-scan-same-pill"
                              icon="check"
                              color={theme.colors.tint}
                              onPress={addAnother}
                              tx="decks:cardScan.same"
                            />
                          ) : frameCue.kind === "languageHint" ? (
                            <FramePill
                              testID="card-scan-language-hint"
                              color={theme.colors.tint}
                              onPress={() => {
                                if (jaBothReady) {
                                  applyPokemonScanLanguage("ja")
                                } else {
                                  dismissLanguageMismatchHint(languageHintState.current)
                                  setShowLanguageHint(false)
                                  setChoosingCatalogLanguage(true)
                                }
                              }}
                              tx="decks:cardScan.switchToJapaneseHint"
                            />
                          ) : frameCue.kind === "chineseHint" ? (
                            <FramePill
                              testID="card-scan-chinese-hint"
                              tx="decks:cardScan.chineseComingSoonHint"
                            />
                          ) : frameCue.kind === "tooFar" ? (
                            <FramePill
                              testID="card-scan-distance-cue"
                              tx="decks:cardScan.moveCloserForSet"
                            />
                          ) : frameCue.kind === "unsure" ? (
                            <FramePill testID="card-scan-unsure-cue" tx="decks:cardScan.unsure" />
                          ) : null}
                        </View>
                        {frameCue.kind === "collectorGuide" && last ? (
                          <View
                            testID="card-scan-collector-guide"
                            pointerEvents="box-none"
                            style={[
                              $collectorGuideWrap,
                              cardUpsideDown ? $collectorGuideTop : $collectorGuideBottom,
                            ]}
                          >
                            <View style={$inFrameCueRow}>
                              {frameCue.mode === "rescan" ? (
                                <TouchableOpacity
                                  testID="card-scan-rescan"
                                  accessibilityRole="button"
                                  style={[$rescanPill, { backgroundColor: theme.colors.tint }]}
                                  onPress={() => rescanLast(last)}
                                >
                                  <Text
                                    size="xs"
                                    weight="semiBold"
                                    style={$rescanText}
                                    tx="decks:cardScan.rescan"
                                  />
                                </TouchableOpacity>
                              ) : frameCue.mode === "moveCloser" ? (
                                <FramePill
                                  testID="card-scan-set-closer"
                                  color={CAMERA_WARN}
                                  tx="decks:cardScan.moveCloserForSet"
                                />
                              ) : null}
                            </View>
                            <View style={$collectorGuideBox} pointerEvents="none" />
                          </View>
                        ) : null}
                      </Animated.View>
                    ) : null}
                  </View>
                  <View style={$spacer} />
                </Pressable>
              </GestureDetector>
              {frame && !reviewing ? (
                <ScanRail
                  bottom={railBottom}
                  log={{
                    label: railLogLabel,
                    accessibilityLabel: joinParts([
                      translate("decks:cardScan.review"),
                      addedSummary,
                    ]),
                    active: added.length > 0,
                    warn: failedCount > 0,
                    pulseStyle: pulsingSession,
                    onPress: () => setReviewing(true),
                  }}
                  torchLevel={torchLevel}
                  torchLevels={capabilities?.torchLevels ?? 1}
                  hasTorch={capabilities?.hasTorch ?? true}
                  onTorch={() =>
                    setTorchLevel((level) => {
                      const next = nextTorchLevel(level, capabilities?.torchLevels ?? 1)
                      if (next > 0.001) session.current.usedTorch = true
                      return next
                    })
                  }
                  zoom={
                    capabilities && capabilities.maxZoom > capabilities.minZoom ? zoom : undefined
                  }
                  zoomPresets={capabilities?.zoomPresets}
                  onZoom={(next) => {
                    if (Math.abs(next - 1) > 0.05) session.current.usedZoom = true
                    setZoom(next)
                  }}
                  language={
                    hasPokemonLanguagePicker
                      ? {
                          code: pokemonScanLanguage.toUpperCase(),
                          active: pokemonScanLanguage === "ja",
                          accessibilityLabel: joinParts([
                            translate("decks:cardScan.catalogLanguage"),
                            translate(
                              pokemonScanLanguage === "ja"
                                ? "decks:cardScan.catalogLanguageJa"
                                : "decks:cardScan.catalogLanguageEn",
                            ),
                          ]),
                        }
                      : undefined
                  }
                  onLanguage={
                    hasPokemonLanguagePicker ? () => setChoosingCatalogLanguage(true) : undefined
                  }
                  onSearch={() => setSearching({})}
                  onSettings={namesOnly ? undefined : () => setSettingsSheet("defaults")}
                />
              ) : null}
              {flight && frame && readoutRect ? (
                <ScanFlight
                  key={flight.id}
                  name={flight.name}
                  imageUrl={flightImageUrl}
                  from={flight.from ?? frame}
                  to={{
                    x: readoutRect.x + READOUT_PADDING + PREVIEW_INSET,
                    y: readoutRect.y + READOUT_PADDING + PREVIEW_INSET,
                    ...PREVIEW_IMAGE,
                  }}
                />
              ) : null}
              {showStats && lastPhoto ? <CardScanStats photo={lastPhoto} /> : null}
            </View>
          ) : (
            <View style={themed($permission)}>
              {permission ? (
                <Text
                  tx={canAsk ? "decks:cardScan.permission" : "decks:cardScan.permissionDenied"}
                />
              ) : null}
            </View>
          )}
          {permission && !permission.granted ? (
            <BottomActionBar>
              <Button
                preset="primary"
                tx={canAsk ? "decks:cardScan.allow" : "decks:cardScan.openSettings"}
                onPress={() => void (canAsk ? requestPermission() : Linking.openSettings())}
              />
            </BottomActionBar>
          ) : null}
        </Screen>
        {reviewing ? (
          <View
            testID="card-scan-review-sheet"
            accessibilityViewIsModal
            style={[
              themed($reviewOverlay),
              {
                paddingTop: Math.max(insets.top, theme.spacing.md) + theme.spacing.xs,
                paddingBottom: Math.max(insets.bottom, theme.spacing.md),
              },
            ]}
          >
            <View
              ref={reviewSheetRef}
              style={themed($reviewSheet)}
              onLayout={(event) => {
                const { width, height } = event.nativeEvent.layout
                setReviewSheetBounds({ width, height })
              }}
            >
              <View style={$reviewHeader}>
                <Text preset="subheading" tx="decks:cardScan.review" />
                <Text size="sm" tone="dim" style={$tabular} text={addedSummary} />
                {typeof status === "object" && "error" in status ? (
                  <Text
                    testID="card-scan-review-error"
                    size="sm"
                    style={{ color: theme.colors.error }}
                    text={status.error}
                  />
                ) : null}
              </View>
              {into ? (
                hasIntoOptions ? (
                  <TouchableOpacity
                    testID="card-scan-into"
                    onLayout={(event) => {
                      intoTriggers.current.review = event.nativeEvent.layout
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={intoTitle}
                    style={themed($reviewDestination)}
                    onPress={() => setChoosingInto(true)}
                  >
                    <Text
                      size="sm"
                      weight="medium"
                      numberOfLines={1}
                      style={$addedName}
                      text={intoTitle}
                    />
                    <Icon icon="chevronDown" size={16} color={theme.colors.tint} />
                  </TouchableOpacity>
                ) : (
                  <View testID="card-scan-into" style={themed($reviewDestination)}>
                    <Text
                      size="sm"
                      weight="medium"
                      tone="dim"
                      numberOfLines={1}
                      style={$addedName}
                      text={intoTitle}
                    />
                  </View>
                )
              ) : null}
              {into?.save ? (
                <Button
                  testID="card-scan-save"
                  text={into.save.label}
                  onPress={into.save.onPress}
                />
              ) : into?.note ? (
                <Text testID="card-scan-saved" size="sm" tone="dim" text={into.note} />
              ) : null}
              <List
                testID="card-scan-review-list"
                style={$screen}
                data={added}
                extraData={openSwipeId}
                keyExtractor={(card) => `${card.id}`}
                estimatedItemSize={REVIEW_ROW_HEIGHT}
                ListEmptyComponent={
                  <View style={themed($reviewEmpty)}>
                    <Text size="sm" tone="dim" tx={emptyPromptTx} />
                  </View>
                }
                renderItem={({ item }) => {
                  const editable = canEditPrinting(item)
                  const skipped = item.looked === "skipped"
                  const detail = joinParts([
                    item.setCode ? item.setCode.toUpperCase() : "",
                    item.collectorNumber ? `#${item.collectorNumber}` : "",
                    finishLabelFor(item),
                    item.condition !== "NM"
                      ? translate(`decks:cardScan.condition.${item.condition}`)
                      : "",
                    editsLanguage ? item.language.toUpperCase() : "",
                    item.matchDetail ?? "",
                    item.slot?.kind === "extra" && item.slot.replaced
                      ? translate("decks:cardScan.replacedCard", {
                          card: item.slot.replaced.name,
                        })
                      : "",
                  ])
                  return (
                    <SwipeActionRow
                      resetKey={item.id}
                      enabled={Boolean(removeCard)}
                      isOpen={openSwipeId === item.id}
                      onOpenChange={(open) =>
                        setOpenSwipeId((current) =>
                          open ? item.id : current === item.id ? undefined : current,
                        )
                      }
                      actionLabel={translate("decks:cardScan.remove")}
                      actionAccessibilityLabel={translate("decks:cardScan.removeCard", {
                        card: item.name,
                      })}
                      actionIcon="minus"
                      backgroundColor={theme.colors.surface}
                      onAction={() => removeFromReview(item)}
                      testID={`card-scan-review-row-${item.id}`}
                    >
                      <View style={themed($reviewRow)}>
                        <TouchableOpacity
                          style={themed($reviewCardTap)}
                          accessibilityRole="button"
                          accessibilityLabel={joinParts([
                            cardConfidenceLabel(item),
                            skipped ? translate("decks:cardScan.noMatch") : "",
                          ])}
                          accessibilityHint={skipped ? translate("decks:cardScan.keep") : undefined}
                          accessibilityActions={
                            removeCard
                              ? [
                                  {
                                    name: "delete",
                                    label: translate("decks:cardScan.removeCard", {
                                      card: item.name,
                                    }),
                                  },
                                ]
                              : undefined
                          }
                          onAccessibilityAction={(event) => {
                            if (event.nativeEvent.actionName === "delete" && removeCard) {
                              removeFromReview(item)
                            }
                          }}
                          onPress={() => {
                            setOpenSwipeId(undefined)
                            setReviewMenu(undefined)
                            if (skipped) keepSkipped(item)
                            else if (editable) setPickingPrinting({ card: item })
                            else setPreviewing(item)
                          }}
                          onLongPress={(event) => {
                            setOpenSwipeId(undefined)
                            const pageX = event?.nativeEvent?.pageX
                            const pageY = event?.nativeEvent?.pageY
                            if (
                              typeof pageX === "number" &&
                              typeof pageY === "number" &&
                              reviewSheetRef.current?.measureInWindow
                            ) {
                              reviewSheetRef.current.measureInWindow((sx, sy, sw, sh) => {
                                if (sw > 0 && sh > 0)
                                  setReviewSheetBounds({ width: sw, height: sh })
                                setReviewMenu({ card: item, x: pageX - sx, y: pageY - sy })
                              })
                            } else {
                              setReviewMenu({
                                card: item,
                                x: reviewSheetBounds.width / 2 || 160,
                                y: reviewSheetBounds.height * 0.35 || 180,
                              })
                            }
                          }}
                        >
                          <View
                            testID={`card-scan-review-thumb-border-${item.id}`}
                            style={[
                              $thumbFrame,
                              skipped && $skipped,
                              confidenceBorderStyle(
                                item.confidence
                                  ? cardAndPrintingConfidence(item.confidence)
                                  : "green",
                                theme.isDark,
                              ),
                            ]}
                          >
                            <CardImage
                              game={game}
                              source={item.imageUrl}
                              compact
                              style={$readoutImage}
                              accessibilityLabel={item.name}
                            />
                          </View>
                          <View style={[$addedName, skipped && $skipped]}>
                            <Text
                              size="sm"
                              weight="medium"
                              numberOfLines={1}
                              text={cardLabel(item)}
                            />
                            {detail ? (
                              <Text size="meta" tone="dim" numberOfLines={1} text={detail} />
                            ) : null}
                            {item.state !== "added" ? (
                              <Text
                                size="meta"
                                tone="dim"
                                tx={`decks:cardScan.state.${item.state}`}
                              />
                            ) : null}
                          </View>
                          {skipped ? (
                            <Text
                              size="sm"
                              weight="medium"
                              style={{ color: theme.colors.tint }}
                              tx="decks:cardScan.keep"
                            />
                          ) : (
                            renderPrice(item, REVIEW_PRICE)
                          )}
                        </TouchableOpacity>
                      </View>
                    </SwipeActionRow>
                  )
                }}
              />
              {pendingUndo && (restoreCard || pendingUndo.destinationState !== "removed") ? (
                <View testID="card-scan-undo-bar" style={themed($undoBar)}>
                  <Text
                    size="sm"
                    numberOfLines={1}
                    style={$addedName}
                    text={translate("decks:cardScan.removed", { card: pendingUndo.card.name })}
                  />
                  <Button testID="card-scan-undo" tx="common:undo" onPress={undoRemove} />
                </View>
              ) : null}
              {reviewMenu
                ? (() => {
                    const sheetW = reviewSheetBounds.width
                    const sheetH = reviewSheetBounds.height
                    const popW = sheetW > 0 ? Math.min(232, Math.max(180, sheetW - 16)) : 232
                    const rawLeft =
                      sheetW > 0
                        ? Math.min(Math.max(reviewMenu.x - popW / 2, 8), sheetW - popW - 8)
                        : 8
                    const start = sheetW > 0 ? startFromLeft(rawLeft, popW, sheetW) : 8
                    const placeAbove =
                      sheetH > 0 && reviewMenu.y + 14 + reviewPopoverHeight > sheetH - 76
                    const top = placeAbove
                      ? Math.max(8, reviewMenu.y - reviewPopoverHeight - 14)
                      : reviewMenu.y + 14
                    const arrowLeft = Math.min(Math.max(reviewMenu.x - rawLeft - 6, 16), popW - 28)
                    const arrowStart = startFromLeft(arrowLeft, 12, popW)
                    const target = reviewMenu.card
                    return (
                      <>
                        <Pressable
                          testID="card-scan-review-menu-backdrop"
                          style={$reviewMenuScrim}
                          accessibilityRole="button"
                          accessibilityLabel={translate("common:close")}
                          onPress={() => setReviewMenu(undefined)}
                        />
                        <View
                          testID="card-scan-review-menu"
                          style={[themed($reviewPopover), { width: popW, start, top }]}
                          onLayout={(event) =>
                            setReviewPopoverHeight(event.nativeEvent.layout.height)
                          }
                        >
                          <View
                            pointerEvents="none"
                            style={[
                              themed($reviewPopoverArrow),
                              placeAbove ? $reviewPopoverArrowBottom : $reviewPopoverArrowTop,
                              { start: arrowStart },
                            ]}
                          />
                          <View style={themed($reviewPopoverHeader)}>
                            <Text
                              size="xs"
                              weight="semiBold"
                              numberOfLines={1}
                              text={cardLabel(target)}
                            />
                          </View>
                          {canEditPrinting(target) ? (
                            <TouchableOpacity
                              accessibilityRole="button"
                              style={themed($reviewPopoverAction)}
                              onPress={() => {
                                setReviewMenu(undefined)
                                setPickingPrinting({ card: target })
                              }}
                            >
                              <Text size="sm" weight="medium" tx="decks:cardScan.editPrinting" />
                            </TouchableOpacity>
                          ) : null}
                          {deck &&
                          target.slot?.kind === "extra" &&
                          replaceTargets &&
                          onReplaceExtra &&
                          replaceTargets({
                            id: target.id,
                            name: target.name,
                            cardId: target.cardId,
                          }).length > 0 ? (
                            <TouchableOpacity
                              accessibilityRole="button"
                              style={themed($reviewPopoverAction)}
                              onPress={() => {
                                setReviewMenu(undefined)
                                setReplacingCard(target)
                              }}
                            >
                              <Text size="sm" weight="medium" tx="decks:cardScan.replaceAction" />
                            </TouchableOpacity>
                          ) : null}
                          {removeCard ? (
                            <>
                              <TouchableOpacity
                                accessibilityRole="button"
                                style={themed($reviewPopoverAction)}
                                onPress={() => {
                                  setReviewMenu(undefined)
                                  setSearching({ replacing: target })
                                }}
                              >
                                <Text size="sm" weight="medium" tx="decks:cardScan.wrongCard" />
                              </TouchableOpacity>
                              <TouchableOpacity
                                accessibilityRole="button"
                                style={themed($reviewPopoverAction)}
                                onPress={() => {
                                  setReviewMenu(undefined)
                                  removeFromReview(target)
                                }}
                              >
                                <Text
                                  size="sm"
                                  weight="semiBold"
                                  style={{ color: theme.colors.error }}
                                  tx="decks:cardScan.remove"
                                />
                              </TouchableOpacity>
                            </>
                          ) : null}
                        </View>
                      </>
                    )
                  })()
                : null}
              <Button
                testID="card-scan-keep-scanning"
                preset="primary"
                tx="decks:cardScan.keepScanning"
                onPress={() => {
                  setOpenSwipeId(undefined)
                  setReviewMenu(undefined)
                  setReviewing(false)
                }}
              />
            </View>
          </View>
        ) : null}
      </GestureHandlerRootView>
      {previewing ? (
        <Sheet visible testID="card-scan-preview-sheet" onClose={() => setPreviewing(undefined)}>
          <View style={themed($previewSheet)}>
            <CardImage
              game={game}
              source={
                (previewing.printingId
                  ? catalogDb.getPrinting(
                      localizedCatalogGame(game, previewing.language),
                      previewing.printingId,
                    )?.imageUrl
                  : undefined) ?? previewing.imageUrl
              }
              style={$previewImage}
              accessibilityLabel={previewing.name}
            />
            <View style={$previewMeta}>
              <Text preset="subheading" text={cardLabel(previewing)} />
              <Text size="sm" tone="dim">
                {previewDetail(previewing)}
              </Text>
            </View>
            <View style={$previewActions}>
              <Button
                preset="primary"
                tx="decks:cardScan.keepScanning"
                onPress={() => setPreviewing(undefined)}
              />
            </View>
          </View>
        </Sheet>
      ) : null}
      {pickingFinish ? (
        <ScanPopover
          name="finish"
          onClose={() => dismissFinishMenu(pickingFinish)}
          style={[
            $barPopover,
            (() => {
              const top = readoutRect ? readoutRect.y + readoutRect.height + 6 : 220
              const start = readoutRect ? readoutRect.x + PREVIEW_IMAGE.width + 16 : spacing.md
              const maxHeight = Math.max(160, screenHeight - top - insets.bottom - 16)
              return { top, start, maxHeight }
            })(),
          ]}
        >
          <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
            {pickingFinishInfo.choices.map((choice, index) => {
              const finishCatalogGame = localizedCatalogGame(game, pickingFinish.language)
              const activeVariant =
                pickingFinishInfo.printing &&
                copyVariant(pickingFinishInfo.printing, pickingFinish.finish, game)
              const selected = activeVariant
                ? choice.variant?.toLowerCase() === activeVariant.toLowerCase()
                : choice.printing.printingId === pickingFinish.printingId &&
                  !choice.variant &&
                  choice.finish === pickingFinish.finish
              const price = lookupPrintingPrice(
                finishCatalogGame,
                choice.printing.printingId,
                choice.finish,
                pickingFinish.condition,
              )
              return (
                <TouchableOpacity
                  key={choice.key}
                  testID={`deck-action-${choice.key}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  style={[themed($reviewPopoverAction), $barPopoverRow]}
                  onPress={() => {
                    const target = pickingFinish
                    setPickingFinish(undefined)
                    finishActivePrompt(
                      target.id,
                      "finish",
                      choice.finish === target.finish &&
                        choice.printing.printingId === target.printingId
                        ? "confirmed"
                        : "changed",
                      index + 1,
                    )
                    editCard(target, {
                      printing: choice.printing,
                      finish: choice.finish,
                      condition: target.condition,
                      language: target.language,
                      retailCents: price.retailCents,
                      buylistCents: price.buylistCents,
                      confirmed: { finish: true },
                    })
                  }}
                >
                  <View style={$finishOptionLeft}>
                    <View style={$finishSwatch}>
                      <CardFinishIcon
                        kind={finishMarkKind(choice.finish, choice.variant)}
                        size={22}
                      />
                    </View>
                    <Text
                      size="sm"
                      weight={selected ? "semiBold" : "medium"}
                      style={selected ? { color: theme.colors.tint } : undefined}
                      text={choice.variant ?? translate(`decks:cardScan.finish.${choice.finish}`)}
                    />
                  </View>
                  <View style={$finishOptionRight}>
                    {hidesPrices ? null : price.retailCents !== undefined ? (
                      <Text
                        size="xs"
                        tone="dim"
                        style={$tabular}
                        text={formatCurrency(price.retailCents, "USD")}
                      />
                    ) : showPrices && supportsCardPricing(game) ? (
                      <MissingPrice
                        stacked
                        size="xs"
                        style={$tabular}
                        game={finishCatalogGame}
                        printingId={choice.printing.printingId}
                        finish={choice.finish}
                      />
                    ) : null}
                    {selected ? <Icon icon="check" size={14} color={theme.colors.tint} /> : null}
                  </View>
                </TouchableOpacity>
              )
            })}
          </ScrollView>
        </ScanPopover>
      ) : null}
      {pickingPrinting || searching ? (
        <PrintingPickerSheet
          visible
          game={
            searching || !pickingPrinting
              ? catalogGame
              : localizedCatalogGame(game, pickingPrinting.card.language)
          }
          cardName={pickingPrinting?.card.name ?? ""}
          cardId={pickingPrinting?.card.cardId}
          selectedPrintingId={pickingPrinting?.card.printingId}
          likelyPrintingIds={pickingPrinting?.likely}
          initialFinish={pickingPrinting?.finish ?? pickingPrinting?.card.finish}
          initialCondition={pickingPrinting?.card.condition}
          commitOnSelect
          showPrices={!hidesPrices}
          cardSearch={{
            active: Boolean(searching),
            title: searching?.replacing
              ? "decks:cardScan.changeCard"
              : "decks:cardScan.addCardTitle",
            nameIndex: effectiveNameIndex,
            suggestions: searching?.replacing
              ? {
                  heading: "decks:cardScan.closestReads",
                  names: searching.replacing.alternates,
                }
              : {
                  heading: "decks:cardScan.recentCards",
                  names: added.filter((card) => card.state !== "failed").map((card) => card.name),
                },
            setLock,
            onClearSetLock: () => applySetLock(""),
            confidence: pickingPrinting?.card.confidence?.card,
            onOpen:
              pickingPrinting && (pickingPrinting.draft || removeCard)
                ? () =>
                    setSearching(pickingPrinting.draft ? {} : { replacing: pickingPrinting.card })
                : undefined,
            onBack: pickingPrinting ? closeSearch : undefined,
            onPickCard: (name) => void pickSearchedCard(name),
            onRemoveCard: searching?.replacing
              ? () => {
                  const wrong = searching.replacing
                  if (!wrong || pickingFor.current) return
                  finishActivePrompt(wrong.id, "card", "changed")
                  setSearching(undefined)
                  setPickingPrinting(undefined)
                  void correct(wrong)
                }
              : undefined,
          }}
          onPick={pickPrinting}
          onClose={() => {
            closeSearch()
            closePrintingPicker()
          }}
        />
      ) : null}
      {choosingGame ? (
        <ScanPopover
          name="system"
          onClose={() => setChoosingGame(false)}
          style={[$centeredPopover, { top: insets.top + HEADER_HEIGHT }]}
        >
          {scannableSystems.map((id) => (
            <ScanPopoverRow
              key={id}
              testID={`card-scan-system-${id}`}
              label={collectionGameLabel(id)}
              selected={id === game}
              onPress={() => {
                setChoosingGame(false)
                if (id !== game) switchGame(id)
              }}
            />
          ))}
        </ScanPopover>
      ) : null}
      {choosingCatalogLanguage ? (
        <ScanActionsMenu
          name="catalog-language"
          onClose={() => setChoosingCatalogLanguage(false)}
          style={[
            $centeredPopover,
            {
              bottom: overlayBottomPadding,
              maxHeight: screenHeight - insets.top - HEADER_HEIGHT - overlayBottomPadding,
            },
          ]}
          actions={[
            {
              id: "catalog-language-en",
              label: translate("decks:cardScan.catalogLanguageEn"),
              selected: pokemonScanLanguage === "en",
              onPress: () => {
                nextPokemonLanguageIntent()
                setChoosingCatalogLanguage(false)
                if (
                  pokemonScanLanguage !== "en" ||
                  (showJaOption && savedPokemonLanguage === "ja")
                ) {
                  applyPokemonScanLanguage("en")
                }
              },
            },
            ...(showJaOption
              ? [
                  {
                    id: "catalog-language-ja",
                    label: translate("decks:cardScan.catalogLanguageJa"),
                    selected: pokemonScanLanguage === "ja",
                    blocked: jaIsDownloading
                      ? translate("decks:cardScan.downloadingLanguage")
                      : undefined,
                    detail:
                      pokemonScanLanguage === "ja" || jaIsDownloading
                        ? undefined
                        : jaBothReady
                          ? translate("decks:cardScan.availableOffline")
                          : jaIsFailed
                            ? translate("decks:cardScan.retryDownloadLanguage")
                            : translate("decks:cardScan.downloadLanguage"),
                    onPress: () => {
                      if (jaBothReady) {
                        setChoosingCatalogLanguage(false)
                        if (pokemonScanLanguage !== "ja") applyPokemonScanLanguage("ja")
                      } else {
                        void startJapaneseDownload()
                      }
                    },
                  },
                ]
              : []),
            {
              id: "catalog-language-zhs",
              label: "简体中文",
              blocked: translate("decks:cardScan.comingSoon"),
              onPress: () => {},
            },
            {
              id: "catalog-language-zht",
              label: "繁體中文",
              blocked: translate("decks:cardScan.comingSoon"),
              onPress: () => {},
            },
          ]}
        />
      ) : null}
      {into && choosingInto ? (
        <ScanActionsMenu
          name="into"
          onClose={() => setChoosingInto(false)}
          style={[$centeredPopover, { top: intoMenuTop, maxHeight: intoMenuMaxHeight }]}
          actions={into.options.map((option) => ({
            ...option,
            onPress: () => {
              setChoosingInto(false)
              option.onPress()
            },
          }))}
        />
      ) : null}
      {deck && replaceTargets && onReplaceExtra ? (
        <DeckActionsSheet
          testID="card-scan-extra-sheet"
          visible={Boolean(activeExtraCard && activeExtraSlot)}
          actions={
            activeExtraCard && activeExtraSlot
              ? [
                  {
                    id: "extra-box",
                    label: translate("decks:cardScan.boxOnly"),
                    selected: !activeExtraSlot.section && !activeExtraSlot.replaced,
                    onPress: () => {
                      setChoosingExtra(undefined)
                      applyExtraMove(activeExtraCard, undefined)
                    },
                  },
                  ...deck.extras.map((id) => ({
                    id: `extra-section-${id}`,
                    label: translate("decks:cardScan.addToSection", {
                      section: sectionLabel(id),
                    }),
                    selected: activeExtraSlot.section === id && !activeExtraSlot.replaced,
                    onPress: () => {
                      setChoosingExtra(undefined)
                      applyExtraMove(activeExtraCard, id)
                    },
                  })),
                  ...(activeExtraTargets && activeExtraTargets.length > 0
                    ? [
                        {
                          id: "extra-replace",
                          label: translate("decks:cardScan.replaceAction"),
                          selected: Boolean(activeExtraSlot.replaced),
                          detail: activeExtraSlot.replaced
                            ? translate("decks:cardScan.replacedCard", {
                                card: activeExtraSlot.replaced.name,
                              })
                            : undefined,
                          onPress: () => {
                            pendingReplace.current = activeExtraCard
                            setChoosingExtra(undefined)
                          },
                        },
                      ]
                    : []),
                ]
              : []
          }
          onClose={() => setChoosingExtra(undefined)}
          onDismissed={() => {
            const next = pendingReplace.current
            pendingReplace.current = undefined
            if (next) setReplacingCard(next)
          }}
        />
      ) : null}
      {replaceTargets && (onReplaceExtra || onReplaceMatch) ? (
        <ScanReplacePickerSheet
          visible={Boolean(replacingCard)}
          game={game}
          scannedName={replacingCard?.name ?? ""}
          targets={replacePickerTargets}
          onPick={(target) => {
            const card = replacingCard
            setReplacingCard(undefined)
            if (!card) return
            if (onReplaceMatch && pendingOfferRef.current?.card.id === card.id) {
              commitOfferReplace(pendingOfferRef.current.card, target.id)
            } else {
              applyExtraReplace(card, target.id)
            }
          }}
          onClose={() => setReplacingCard(undefined)}
        />
      ) : null}
      <Sheet
        // why: two fingers can still ask for both at once, so settings waits for the other sheet to close.
        visible={Boolean(settingsSheet) && !cardSheetOpen}
        onClose={() => setSettingsSheet(undefined)}
        testID="card-scan-settings-sheet"
      >
        <View style={themed(lastSheet.current === "lookingFor" ? $lookingForSheet : $scanSheet)}>
          {lastSheet.current === "lookingFor" ? (
            <LookingForPicker
              game={game}
              magicCards={magicCards}
              picked={picks}
              onChange={(next) => {
                setPicks(next)
                if (pickedCount(LOOKING_FOR_FILTERS, next) === 0) return
                forgetSetLockRejections()
                onHidePrices()
              }}
              onDone={() => setSettingsSheet(undefined)}
            />
          ) : lastSheet.current === "setLock" ? (
            <>
              <Text preset="subheading" tx="decks:cardScan.setLockTitle" />
              <TextField
                testID="card-scan-set-lock-input"
                value={setLockDraft}
                onChangeText={(value) => setSetLockDraft(value.toUpperCase().slice(0, 6))}
                placeholder={translate("decks:cardScan.setLockPlaceholder")}
                autoCapitalize="characters"
                autoCorrect={false}
              />
              <View style={$alternates}>
                <Button
                  preset="primary"
                  tx="common:done"
                  onPress={() => applySetLock(setLockDraft.trim().toUpperCase())}
                />
                {setLock ? (
                  <Button tx="decks:cardScan.setLockClear" onPress={() => applySetLock("")} />
                ) : null}
              </View>
            </>
          ) : (
            <NewScanDefaults
              choosesCopy={Boolean(onScanPrinting || onMatchScan || deck)}
              deck={deck}
              finishes={gameFinishes}
              finish={finish}
              condition={condition}
              setLock={setLock}
              lookingFor={
                canLookFor && systemDefinition(game)?.cardFilters
                  ? { picked, onOpen: () => setSettingsSheet("lookingFor") }
                  : undefined
              }
              showPrices={showPrices}
              onFinish={(next) => {
                setFinish(next)
                setFinishLocked(next !== "nonfoil")
              }}
              onCondition={setCondition}
              onSetLock={() => {
                setSetLockDraft(setLock)
                setSettingsSheet("setLock")
              }}
              onShowPrices={
                priceCheck || hidesPrices
                  ? undefined
                  : (next) => setSavedShowPrices(next ? "1" : "0")
              }
            />
          )}
        </View>
      </Sheet>
      {pickingLanguage ? (
        <ScanPopover
          name="language"
          onClose={() => setPickingLanguage(undefined)}
          style={[
            $languagePopover,
            (() => {
              const top = readoutRect ? readoutRect.y + readoutRect.height + 6 : 220
              const maxHeight = Math.min(
                280,
                Math.max(160, screenHeight - top - insets.bottom - 16),
              )
              return { top, end: spacing.md, maxHeight }
            })(),
          ]}
        >
          <ScrollView bounces={false} showsVerticalScrollIndicator>
            {COLLECTOR_LANGUAGES.map((code) => (
              <ScanPopoverRow
                key={code}
                testID={`scan-language-${code}`}
                label={code.toUpperCase()}
                selected={code === pickingLanguage.language}
                onPress={() => {
                  const target = pickingLanguage
                  setPickingLanguage(undefined)
                  editCopy(target, { language: code })
                }}
              />
            ))}
          </ScrollView>
        </ScanPopover>
      ) : null}
    </>
  )
}

// why: iOS drops a native sheet asked for while another is up, and its button then does nothing, so these menus are plain views.
function ScanPopover({
  name,
  style,
  onClose,
  children,
}: {
  name: "finish" | "language" | "system" | "into" | "catalog-language"
  style: StyleProp<ViewStyle>
  onClose: () => void
  children: ReactNode
}) {
  const { themed } = useAppTheme()
  const reducedMotion = useReducedMotion()
  return (
    <>
      <Pressable
        testID={`card-scan-${name}-backdrop`}
        style={$reviewMenuScrim}
        accessibilityRole="button"
        accessibilityLabel={translate("common:close")}
        onPress={onClose}
      />
      <Animated.View
        testID={`card-scan-${name}-sheet`}
        entering={reducedMotion ? undefined : FadeIn.duration(140)}
        exiting={reducedMotion ? undefined : FadeOut.duration(110)}
        style={[themed($reviewPopover), style]}
      >
        {children}
      </Animated.View>
    </>
  )
}

function ScanActionsMenu({
  actions,
  ...popover
}: Omit<ComponentProps<typeof ScanPopover>, "children"> & { actions: readonly DeckAction[] }) {
  const { themed } = useAppTheme()
  return (
    <ScanPopover {...popover}>
      <ScrollView bounces={false}>
        {actions.map(({ id, section, ...action }, index) => (
          <Fragment key={id}>
            {section && section !== actions[index - 1]?.section ? (
              <SectionHeader label={section} style={themed($popoverSection)} />
            ) : null}
            <ScanPopoverRow testID={`deck-action-${id}`} {...action} />
          </Fragment>
        ))}
      </ScrollView>
    </ScanPopover>
  )
}

function ScanPopoverRow({
  testID,
  label,
  detail,
  blocked,
  selected = false,
  onPress,
}: Pick<DeckAction, "label" | "detail" | "blocked" | "selected" | "onPress"> & {
  testID: string
}) {
  const { theme, themed } = useAppTheme()
  const note = blocked ?? detail
  return (
    <TouchableOpacity
      testID={testID}
      accessibilityRole="button"
      accessibilityHint={note}
      accessibilityState={{ selected, disabled: Boolean(blocked) }}
      disabled={Boolean(blocked)}
      style={[themed($reviewPopoverAction), $barPopoverRow]}
      onPress={onPress}
    >
      <View style={$popoverLabel}>
        <Text
          size="sm"
          weight={selected ? "semiBold" : "medium"}
          tone={blocked ? "dim" : undefined}
          style={selected ? { color: theme.colors.tint } : undefined}
          text={label}
        />
        {note ? <Text size="xs" tone="dim" text={note} /> : null}
      </View>
      {selected ? <Icon icon="check" size={14} color={theme.colors.tint} /> : null}
    </TouchableOpacity>
  )
}

const $screen: ViewStyle = { flex: 1 }
const $onCamera: TextStyle = { color: ON_CAMERA }
const $onCameraDim: TextStyle = { color: ON_CAMERA_DIM }
const $onCameraWarn: TextStyle = { color: CAMERA_WARN }
const $tabular: TextStyle = { fontVariant: ["tabular-nums"] }
const $overlay: ViewStyle = { ...StyleSheet.absoluteFill, paddingTop: spacing.xs, gap: spacing.xs }
const $spacer: ViewStyle = { flex: 1 }
const $readout: ViewStyle = {
  marginHorizontal: spacing.sm,
  borderRadius: radius.lg,
  overflow: "hidden",
  backgroundColor: CAMERA_BACKING,
}
const $readoutEmptyRow: ViewStyle = {
  alignItems: "center",
  justifyContent: "center",
  gap: spacing.xs,
  minHeight: PREVIEW_IMAGE.height + 2 * PREVIEW_INSET + 2 * READOUT_PADDING,
  paddingHorizontal: READOUT_PADDING,
  paddingVertical: READOUT_PADDING,
}
const $readoutEmptyText: TextStyle = { textAlign: "center" }
const $emptyDestination: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xxs,
  minHeight: 44,
  paddingHorizontal: spacing.md,
  borderRadius: radius.full,
  backgroundColor: "rgba(255,255,255,0.12)",
}
const $readoutMain: ViewStyle = {
  flexDirection: "row",
  alignItems: "stretch",
  gap: spacing.sm,
  padding: READOUT_PADDING,
}
const $readoutRight: ViewStyle = {
  flex: 1,
  minWidth: 0,
  justifyContent: "space-between",
  gap: 4,
}
const $readoutHeaderTap: ViewStyle = {
  gap: 2,
}
const $readoutInfoRow: ViewStyle = {
  flexDirection: "row",
  alignItems: "flex-start",
  gap: spacing.xs,
}
const $readoutName: TextStyle = { flex: 1, minWidth: 0 }
const $readoutMetaText: TextStyle = { color: ON_CAMERA_DIM }
const $readoutDestination: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  alignSelf: "flex-start",
  gap: 4,
  paddingHorizontal: 7,
  paddingVertical: 2,
  borderRadius: radius.full,
  backgroundColor: "rgba(255,255,255,0.08)",
}
const $readoutDestinationText: TextStyle = { color: ON_CAMERA_DIM, flexShrink: 1 }
const $readoutImage: ImageStyle = READOUT_IMAGE
const $previewReadoutImage: ImageStyle = PREVIEW_IMAGE
const $previewThumbPlaceholder: ViewStyle = {
  width: PREVIEW_IMAGE.width,
  height: PREVIEW_IMAGE.height,
  backgroundColor: "rgba(255,255,255,0.08)",
}
const $skipped: ViewStyle = { opacity: 0.4 }
const $lookingForSheet: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.sm,
  flexShrink: 1,
})
const $thumbFrame: ViewStyle = {
  width: READOUT_IMAGE.width + 6,
  height: READOUT_IMAGE.height + 6,
  borderRadius: radius.xs + 2,
  alignItems: "center",
  justifyContent: "center",
}
const $previewThumbFrame: ViewStyle = {
  width: PREVIEW_IMAGE.width + 2 * PREVIEW_INSET,
  height: PREVIEW_IMAGE.height + 2 * PREVIEW_INSET,
  borderRadius: radius.xs + 2,
  alignItems: "center",
  justifyContent: "center",
}
const $previewThumbClip: ViewStyle = {
  width: PREVIEW_IMAGE.width,
  height: PREVIEW_IMAGE.height,
  overflow: "hidden",
  borderRadius: radius.xs,
}
type PriceTextProps = Pick<TextProps, "weight" | "style">
const READOUT_PRICE: PriceTextProps = {
  weight: "semiBold",
  style: [$onCamera, $tabular, { flexShrink: 0 }],
}
const REVIEW_PRICE: PriceTextProps = { weight: "medium", style: $tabular }
const $hintSlot: ViewStyle = {
  alignItems: "center",
  justifyContent: "center",
  paddingTop: spacing.xs,
  paddingHorizontal: spacing.sm,
}
const $framePill: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: 6,
  paddingHorizontal: spacing.sm,
  paddingVertical: 5,
  borderRadius: radius.full,
  borderWidth: 1,
  borderColor: "transparent",
  backgroundColor: "rgba(0,0,0,0.85)",
}
const $framePillText: TextStyle = { flexShrink: 1, textAlign: "center" }
const $frameSlot: ViewStyle = { flexShrink: 1, alignItems: "center", justifyContent: "center" }
const $frame: ViewStyle = { borderWidth: 2, borderColor: ON_CAMERA, borderRadius: radius.xl }
const $framePaused: ViewStyle = { backgroundColor: "rgba(0,0,0,0.22)" }
const $collectorGuideWrap: ViewStyle = {
  position: "absolute",
  start: 6,
  end: 6,
  alignItems: "center",
  gap: 6,
}
const $collectorGuideBottom: ViewStyle = {
  bottom: 6,
}
const $collectorGuideTop: ViewStyle = {
  top: 6,
  flexDirection: "column-reverse",
}
const $collectorGuideBox: ViewStyle = {
  width: "100%",
  height: 36,
  borderRadius: radius.xs,
  borderWidth: 2,
  borderStyle: "dashed",
  borderColor: CAMERA_WARN,
  backgroundColor: "rgba(255,184,77,0.12)",
}
const $inFrameCueRow: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "center",
  flexWrap: "wrap",
  gap: spacing.xs,
}
const $rescanPill: ViewStyle = {
  borderRadius: radius.full,
  paddingHorizontal: spacing.sm,
  paddingVertical: 5,
}
const $rescanText: TextStyle = {
  color: "#111",
}
const $barPopover: ViewStyle = {
  minWidth: 210,
  maxWidth: 260,
}
const $centeredPopover: ViewStyle = { width: 240, start: "50%", marginStart: -120 }
const $popoverLabel: ViewStyle = { flexShrink: 1, paddingVertical: 4 }
const $popoverSection: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  marginTop: spacing.xs,
  paddingHorizontal: spacing.xs,
})
const $languagePopover: ViewStyle = {
  width: 112,
}
const $barPopoverRow: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.sm,
}
const $finishOptionLeft: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  flexShrink: 1,
}
const $finishOptionRight: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
}
const $finishSwatch: ViewStyle = {
  width: 22,
  height: 22,
  alignItems: "center",
  justifyContent: "center",
}
const $permission: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  paddingVertical: spacing.lg,
  paddingHorizontal: spacing.md,
})
const $reviewOverlay: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  position: "absolute",
  top: 0,
  bottom: 0,
  start: 0,
  end: 0,
  zIndex: 20,
  backgroundColor: colors.surface,
  paddingHorizontal: spacing.lg,
})
const $reviewSheet: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  gap: spacing.sm,
  position: "relative",
})
const $reviewHeader: ViewStyle = {
  gap: 2,
}
const $reviewDestination: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.xs,
  minHeight: 44,
  paddingHorizontal: spacing.sm,
  borderRadius: radius.md,
  borderWidth: 1,
  borderColor: colors.border,
  backgroundColor: colors.palette.neutral200,
})
const $reviewEmpty: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingVertical: spacing.xl,
  alignItems: "center",
})
const $reviewMenuScrim: ViewStyle = {
  position: "absolute",
  top: 0,
  bottom: 0,
  start: 0,
  end: 0,
  backgroundColor: "rgba(0,0,0,0.45)",
  zIndex: 10,
}
const $reviewPopover: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  position: "absolute",
  zIndex: 11,
  backgroundColor: colors.palette.neutral200,
  borderRadius: radius.lg,
  borderWidth: 1,
  borderColor: colors.border,
  padding: spacing.xs,
  gap: 2,
  shadowColor: "#000000",
  shadowOpacity: 0.45,
  shadowRadius: 16,
  shadowOffset: { width: 0, height: 8 },
  elevation: 12,
})
const $reviewPopoverArrow: ThemedStyle<ViewStyle> = ({ colors }) => ({
  position: "absolute",
  width: 12,
  height: 12,
  backgroundColor: colors.palette.neutral200,
  borderColor: colors.border,
  transform: [{ rotate: "45deg" }],
})
const $reviewPopoverArrowTop: ViewStyle = {
  top: -7,
  borderTopWidth: 1,
  borderStartWidth: 1,
}
const $reviewPopoverArrowBottom: ViewStyle = {
  bottom: -7,
  borderBottomWidth: 1,
  borderEndWidth: 1,
}
const $reviewPopoverHeader: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  paddingHorizontal: spacing.xs,
  paddingTop: spacing.xxxs,
  paddingBottom: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
  marginBottom: 2,
})
const $reviewPopoverAction: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 40,
  justifyContent: "center",
  paddingHorizontal: spacing.xs,
  borderRadius: radius.sm,
})
const $reviewRow: ThemedStyle<ViewStyle> = ({ colors }) => ({
  minHeight: REVIEW_ROW_HEIGHT,
  flexDirection: "row",
  alignItems: "center",
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $reviewCardTap: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingVertical: spacing.xs,
  minWidth: 0,
})
const $previewSheet: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignItems: "center",
  gap: spacing.md,
})
const $previewImage: ImageStyle = {
  width: 220,
  aspectRatio: 63 / 88,
  borderRadius: radius.lg,
}
const $previewMeta: ViewStyle = {
  alignItems: "center",
  gap: spacing.xxs,
}
const $previewActions: ViewStyle = {
  width: "100%",
  gap: spacing.xs,
}
const $addedName: ViewStyle = { flex: 1, minWidth: 0, gap: 2 }
const $undoBar: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingHorizontal: spacing.sm,
  paddingVertical: spacing.xs,
  borderRadius: radius.md,
  backgroundColor: colors.palette.neutral200,
})
const $alternates: ViewStyle = { gap: 8 }
const $replaceSheet: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexShrink: 1,
  gap: spacing.sm,
})
const $replaceSheetFull: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  gap: spacing.sm,
})
const $replaceRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  minHeight: REPLACE_ROW_HEIGHT,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingVertical: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $replaceImage: ImageStyle = REPLACE_IMAGE
const $offerActions: ViewStyle = {
  flexDirection: "row",
  flexWrap: "wrap",
  gap: spacing.xs,
  paddingTop: spacing.xs,
  borderTopWidth: StyleSheet.hairlineWidth,
  borderTopColor: CAMERA_HAIRLINE,
}
const $offerButton: ViewStyle = {
  flexGrow: 1,
  minHeight: 40,
  paddingHorizontal: spacing.sm,
  borderRadius: radius.sm,
  borderWidth: 1,
  borderColor: CAMERA_HAIRLINE,
  backgroundColor: "rgba(255,255,255,0.1)",
  alignItems: "center",
  justifyContent: "center",
}
