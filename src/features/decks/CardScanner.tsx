import { type RefObject, useEffect, useMemo, useRef, useState } from "react"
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
import type { ImageStyle, LayoutRectangle, TextStyle, ViewStyle } from "react-native"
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
import { DialogCard } from "@/components/DialogCard"
import { Header } from "@/components/Header"
import { Icon } from "@/components/Icon"
import { List } from "@/components/List"
import { Screen } from "@/components/Screen"
import { Sheet } from "@/components/Sheet"
import { SwipeActionRow } from "@/components/SwipeActionRow"
import { Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import {
  CardFinishIcon,
  CardFinishOverlay,
  finishMarkKind,
} from "@/features/collection/CardFinishOverlay"
import { listCardPrintings, lookupPrintingPrice } from "@/features/collection/cardPricing"
import {
  createScanCatalogLookup,
  resolveScannedPrinting,
  syncCatalogPrintingsAndPrices,
  useCatalogAvailable,
  useCatalogSync,
} from "@/features/collection/catalogSync"
import { COLLECTION_GAMES, collectionGameLabel } from "@/features/collection/collectionGames"
import { copyVariant, finishChoicesForPrinting } from "@/features/collection/printingFinishes"
import {
  PrintingPickerSheet,
  type PrintingPickResult,
} from "@/features/collection/PrintingPickerSheet"
import type { CollectionGame } from "@/features/collection/systemCapabilities"
import {
  supportsCardScanning,
  systemCommerceCapabilities,
} from "@/features/collection/systemCapabilities"
import { LOCAL_KEYS, syncStatsEnabled } from "@/features/game/localPersistence"
import { prereleaseBuild } from "@/features/updates/appUpdate"
import { formatConjunction, formatCurrency, formatList, joinParts, separator } from "@/i18n/format"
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
} from "./cardScan"
import { CardScanStats } from "./CardScanStats"
import { outlinedCardInView, type ScanFraming } from "./cardTextLayout"
import type { DeckScanSlot } from "./deckScanSlot"
import {
  dismissLanguageMismatchHint,
  newLanguageMismatchHintState,
  stepChineseComingSoonHint,
  stepLanguageMismatchHint,
} from "./languageMismatchHint"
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
  type ScanReplaceTarget,
} from "./ScanControls"
import { createScanDiagnostics, type ScanDiagnostics } from "./scanDiagnostics"
import { SCAN_FLIGHT_MS, ScanFlight } from "./ScanFlight"
import { readScanFrame, type CardCertainty, type PrintingCertainty } from "./scanFrame"
import type { PrintingEvidence } from "./scanReconcile"
import {
  holdCameraAdd,
  holdCorrection,
  isSymbolOnlyPrinting,
  newScanSession,
  nextUpsideDown,
  noteAccepted,
  releaseHeld,
  stepScanSession,
  visualPickOf,
  type ScanUpgrade,
  type VisualPick,
} from "./scanSession"
import type { CardCondition, CardFinish } from "../../../convex/lib/cardPricing"
import { localizedCatalogGame } from "../../../convex/lib/catalogManifest"
import {
  CardTextCamera,
  downloadJapaneseOcr,
  getJapaneseOcrStatus,
  prepareScanHaptics,
  scanHaptic,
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
  printingId?: string
  setCode?: string
  collectorNumber?: string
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
  detached?: boolean
}

export type { ScanReplaceTarget } from "./ScanControls"

export type ScanMatchFeedback = {
  kind: "matched" | "already" | "notFound"
  message: string
  badge?: string
  suggestedReplace?: ScanReplaceTarget
  settled?: Promise<{ rejected?: string } | void>
}

export type ScanOfferAction = { kind: "add" } | { kind: "replace"; targetId: string }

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
  badge?: string
  symbolOnly?: boolean
  confidence?: ScanConfidence
  state: "adding" | "retrying" | "added" | "failed"
}

type PendingScanOffer = ScannedCard & {
  offerKind: "notFound" | "already"
  suggestedReplace?: ScanReplaceTarget
}
type CameraAddTally = {
  card: CardCertainty
  printing: PrintingCertainty
  viablePrintings: readonly string[]
  ambiguousAtAdd: boolean
  printingEdited: boolean
  confidence: ScanConfidence
  prompted?: ConfidenceDimension
}
type ScanStatus =
  | "looking"
  | "loading"
  | "steady"
  | "unsure"
  | "same"
  | { error: string }
  | { alreadyInDeck: string }
  | { feedback: string; tone: ScanMatchFeedback["kind"] }

type AcceptOptions = {
  evidence?: PrintingEvidence
  bottomLines?: readonly string[]
  visualPick?: VisualPick
  explicitRepeat?: boolean
  symbolOnly?: boolean
}

const ALTERNATE_COUNT = 5
const ADD_BATCH_SIZE = 10
const ADD_BATCH_WAIT_MS = 1500
const CLOSE_CORRECTION_DRAIN_MS = 750
// why: a tap meant for the readout or a button just after a card is added should not add it again.
const ADD_ANOTHER_DEBOUNCE_MS = 350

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
      borderColor: darkSurface ? "#FF5C5C" : "#D12C2C",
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
    borderColor: darkSurface ? "#34C759" : "#1F9D45",
  }
}

function statusText(status: ScanStatus) {
  if (typeof status === "object") {
    if ("error" in status) return status.error
    if ("feedback" in status) return status.feedback
    return translate("decks:cardScan.alreadyInDeck", { card: status.alreadyInDeck })
  }
  return translate(`decks:cardScan.${status}`)
}

const FRAME_WIDTH = 0.88
const FRAME_FLASH_MS = 400
const SESSION_PULSE_DELAY_MS = Math.round(SCAN_FLIGHT_MS * 0.65)
const READOUT_PADDING = 10
const PILL_HIT_SLOP = { top: spacing.xs, bottom: spacing.xs }
const READOUT_IMAGE = { width: 50, height: 70 }
const PREVIEW_INSET = 3
const PREVIEW_IMAGE = { width: 104, height: 145 }
const REVIEW_ROW_HEIGHT = 86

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
  removeCard?: (
    name: string,
    scanId?: number,
  ) => { error: string } | Promise<{ error: string } | void> | void
  restoreCard?: (scanId: number) => boolean | Promise<boolean | void> | void
  onRead?: (scan: CardScan, match: string | undefined) => void
  onScanPrinting?: (scan: ScannedPrintingPayload) => void
  onMatchScan?: (scan: ScannedPrintingPayload) => ScanMatchFeedback
  onOfferScan?: (action: ScanOfferAction, scan: ScannedPrintingPayload) => ScanMatchFeedback
  replaceTargets?: (cardName: string) => readonly ScanReplaceTarget[]
  onUpdatePrinting?: (
    id: number,
    update: ScannedPrintingUpdate,
  ) => boolean | Promise<boolean | void> | void
  editsLanguage?: boolean
  instantLocalLookup?: boolean
  sessionTotalCents?: number
  initialSetLock?: string
  openGamePicker?: boolean
  into?: { title: string; options: readonly DeckAction[] }
  deck?: ScanDeck
  onClose: () => void
}

// why: a game switch remounts only the session inside, so the Modal stays presented instead of sliding away and back.
export function CardScanner(props: CardScannerProps) {
  const requestCloseRef = useRef<() => void>(undefined)
  const [initialPickerOpen, setInitialPickerOpen] = useState(Boolean(props.openGamePicker))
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
        openGamePicker={initialPickerOpen}
        onGamePickerClosed={() => setInitialPickerOpen(false)}
        requestCloseRef={requestCloseRef}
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
  onOfferScan,
  replaceTargets,
  onUpdatePrinting,
  editsLanguage = false,
  instantLocalLookup = false,
  sessionTotalCents,
  initialSetLock,
  openGamePicker = false,
  onGamePickerClosed,
  into,
  deck,
  onClose,
  requestCloseRef,
}: CardScannerProps & {
  onGamePickerClosed?: () => void
  requestCloseRef: RefObject<(() => void) | undefined>
}) {
  const insets = useSafeAreaInsets()
  const [permission, requestPermission] = useCameraPermissions()
  const [settings] = useMMKVString(LOCAL_KEYS.settings, storage)
  const showStats = syncStatsEnabled(settings)
  const showPrereleaseHud = prereleaseBuild()
  const systemCaps = systemCommerceCapabilities(game)
  const gameFinishes = systemCaps.finishes
  const scanProfile = systemCaps.scanProfile ?? "magic"
  const scanSpec = cardScanSpec(scanProfile)
  // why: Android before Q has no thermal status, and older native builds send "nominal" as its placeholder.
  const heatAvailable = Platform.OS !== "android" || Number(Platform.Version) >= 29
  const usesMtgFoilStar = Boolean(systemCaps.foilStarDetection)
  const printingLevelIdentity = Boolean(systemCaps.printingLevelIdentity)
  const [savedPokemonLanguage, setSavedPokemonLanguage] = useMMKVString(
    "decks.pokemonScannerLanguage.v1",
    storage,
  )
  const jaCatalogGame = localizedCatalogGame(game, "ja")
  const hasPokemonLanguagePicker = jaCatalogGame !== game
  const supportsJaCatalog = hasPokemonLanguagePicker && supportsJapaneseCardText()
  const pokemonJaAvailable = useCatalogAvailable(jaCatalogGame, supportsJaCatalog)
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
  const catalogSync = useCatalogSync(catalogGame, showPrereleaseHud || catalogGame === "pokemon-ja")
  const effectiveNameIndex = useMemo(() => {
    if (catalogGame === game) return nameIndex
    const names = catalogSync.version >= 0 ? catalogDb.listPrintingNames(catalogGame) : []
    return names.length > 0 ? cardNameIndex(names) : undefined
  }, [catalogGame, catalogSync.version, game, nameIndex])
  const catalogUnavailable =
    !effectiveNameIndex &&
    catalogSync.supported &&
    (catalogSync.offline || (!catalogSync.syncing && catalogSync.failed))
  const catalogLoading =
    !effectiveNameIndex && catalogSync.supported && !catalogSync.offline && catalogSync.syncing
  const languageHintState = useRef(newLanguageMismatchHintState())
  const [showLanguageHint, setShowLanguageHint] = useState(false)
  const chineseHintState = useRef(newLanguageMismatchHintState())
  const [showChineseHint, setShowChineseHint] = useState(false)
  function applyPokemonScanLanguage(next: "en" | "ja") {
    nextPokemonLanguageIntent()
    setSavedPokemonLanguage(next)
    scanState.current = newScanSession()
    dismissLanguageMismatchHint(languageHintState.current)
    setShowLanguageHint(false)
    dismissLanguageMismatchHint(chineseHintState.current)
    setShowChineseHint(false)
    setStatus("looking")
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
  const [status, setStatus] = useState<ScanStatus>("looking")
  useEffect(() => {
    if (effectiveNameIndex && status === "loading") setStatus("looking")
  }, [effectiveNameIndex, status])
  const [fixing, setFixing] = useState<ScannedCard>()
  const [previewing, setPreviewing] = useState<ScannedCard>()
  const [pickingPrinting, setPickingPrinting] = useState<{
    card: ScannedCard
    likely?: string[]
  }>()
  const [pickingFinish, setPickingFinish] = useState<ScannedCard>()
  const [pendingOffer, setPendingOffer] = useState<PendingScanOffer>()
  const pendingOfferRef = useRef<PendingScanOffer>(undefined)
  function updatePendingOffer(next: PendingScanOffer | undefined) {
    pendingOfferRef.current = next
    setPendingOffer(next)
  }
  const [pickingReplace, setPickingReplace] = useState<
    { mode: "pullList"; card: PendingScanOffer } | { mode: "deck"; card: ScannedCard }
  >()
  const [replaceQuery, setReplaceQuery] = useState("")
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
  const reportedErrors = useRef(new Set<string>())
  const [torchLevel, setTorchLevel] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [cardUpsideDown, setCardUpsideDown] = useState(false)
  const [cardTooFar, setCardTooFar] = useState(false)
  const rescanTargetIdRef = useRef<number>(undefined)
  const prevPreviewRef = useRef<{ id: number; imageUrl?: string }>(undefined)
  const [slidingOutImage, setSlidingOutImage] = useState<string>()
  const slideProgress = useSharedValue(1)
  const slideInStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (1 - slideProgress.value) * PREVIEW_IMAGE.width }],
  }))
  const slideOutStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -slideProgress.value * PREVIEW_IMAGE.width }],
  }))
  const scanBands = useMemo(() => {
    const base = scanOcrBands(scanSpec, Platform.OS)
    const includeJaLanguages =
      supportsJaCatalog &&
      pokemonJaAvailable &&
      base.length > 0 &&
      (Platform.OS === "ios" || pokemonScanLanguage === "ja")
    const bands = includeJaLanguages
      ? [
          {
            ...base[0],
            ...(pokemonScanLanguage === "ja"
              ? { level: "accurate" as const, fallback: false }
              : {}),
            languages: ["ja-JP", "en-US"] as const,
          },
          ...base.slice(1),
        ]
      : base
    return cardUpsideDown ? flippedScanBands(bands) : bands
  }, [scanSpec, cardUpsideDown, supportsJaCatalog, pokemonJaAvailable, pokemonScanLanguage])
  const [capabilities, setCapabilities] = useState<CardCameraCapabilities>()
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  const pinchStartZoom = useRef(1)
  const [finish, setFinish] = useState<CardFinish>("nonfoil")
  const [finishLocked, setFinishLocked] = useState(false)
  const [condition, setCondition] = useState<CardCondition>("NM")
  const [setLock, setSetLock] = useState(initialSetLock?.toUpperCase() ?? "")
  const [settingsSheet, setSettingsSheet] = useState<"defaults" | "setLock">()
  const [pickingLanguage, setPickingLanguage] = useState<ScannedCard>()
  const [choosingInto, setChoosingInto] = useState(false)
  const scannableSystems = useMemo(
    () => COLLECTION_GAMES.filter((id) => supportsCardScanning(id)),
    [],
  )
  const [choosingGame, setChoosingGame] = useState(
    Boolean(openGamePicker && onGameChange && scannableSystems.length > 1),
  )
  const pendingGame = useRef<CollectionGame>(undefined)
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
  const waiting = useRef<ScannedCard[]>([])
  const batchTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const lookups = useRef(new Map<number, Promise<ScannedCardAdd>>())
  const matchedScanIds = useRef(new Set<number>())
  const removingIds = useRef(new Set<number>())
  const restoringIds = useRef(new Set<number>())
  const pendingInFlightRemovals = useRef(
    new Map<
      number,
      {
        promise: Promise<{ error: string } | void>
        result: Exclude<ScannedCardAdd, { error: string }>
      }
    >(),
  )
  const unmountedRef = useRef(false)
  useEffect(() => {
    unmountedRef.current = false
    return () => {
      unmountedRef.current = true
    }
  }, [])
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
  const printingAcceptedRevision = useRef(new Map<number, number>())
  const pendingEdits = useRef(
    new Map<
      number,
      {
        patch: Partial<ScannedCard>
        manual?: { finish?: CardFinish; condition?: CardCondition; language?: string }
      }
    >(),
  )
  const corrections = useRef(new Set<Promise<void>>())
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
  const [readoutRowY, setReadoutRowY] = useState(0)
  const [flight, setFlight] = useState<{
    id: number
    name: string
    imageUrl?: string
    from?: ReturnType<typeof outlinedCardInView>
  }>()
  const outlinedCard = useRef<ReturnType<typeof outlinedCardInView>>(undefined)
  const pausedOnSame = status === "same"
  const flash = useSharedValue(0)
  const sessionPulse = useSharedValue(0)
  const sessionPulseTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const tint = theme.colors.tint
  const baseFrameBorder = pausedOnSame ? "rgba(255,255,255,0.42)" : ON_CAMERA
  const flashingFrame = useAnimatedStyle(() => ({
    borderColor: interpolateColor(flash.value, [0, 1], [baseFrameBorder, tint]),
  }))
  const pulsingSession = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + sessionPulse.value * 0.06 }],
    backgroundColor: interpolateColor(
      sessionPulse.value,
      [0, 1],
      ["rgba(255,255,255,0)", "rgba(255,255,255,0.18)"],
    ),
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
      counts?.added_count ?? addedRef.current.filter((card) => card.state === "added").length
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
      for (const timer of timers.values()) clearTimeout(timer)
    }
  }, [])

  function updateCard(id: number, change: Partial<ScannedCard>) {
    setAdded((current) => current.map((card) => (card.id === id ? { ...card, ...change } : card)))
  }

  function queue(card: ScannedCard) {
    waiting.current.push(card)
    clearTimeout(batchTimer.current)
    if (instantLocalLookup || waiting.current.length >= ADD_BATCH_SIZE) void addWaitingCards()
    else batchTimer.current = setTimeout(() => void addWaitingCards(), ADD_BATCH_WAIT_MS)
  }

  function effectiveScannedCard<T extends ScannedCard>(target: T): T {
    const pending = pendingEdits.current.get(target.id)
    return pending ? { ...target, ...pending.patch } : target
  }

  function applyMatchPrintingUpdate(
    id: number,
    update: ScannedPrintingUpdate,
    nextState: Partial<ScannedCard>,
    callbacks?: { onAccepted?: () => void; onRejected?: () => void },
  ) {
    if (!onUpdatePrinting) {
      updateCard(id, nextState)
      callbacks?.onAccepted?.()
      return
    }
    const revision = (printingEditRevision.current.get(id) ?? 0) + 1
    printingEditRevision.current.set(id, revision)
    const existingPending = pendingEdits.current.get(id)
    const mergedPending = {
      patch: { ...existingPending?.patch, ...nextState },
      ...(existingPending?.manual ? { manual: existingPending.manual } : {}),
    }
    const accepted = onUpdatePrinting(id, update)
    if (accepted && typeof accepted === "object" && "then" in accepted) {
      pendingEdits.current.set(id, mergedPending)
      const task = accepted
        .then((ok) => {
          if (unmountedRef.current) return
          if (ok === false) {
            if (printingEditRevision.current.get(id) === revision) {
              pendingEdits.current.delete(id)
              callbacks?.onRejected?.()
            }
            return
          }
          if ((printingAcceptedRevision.current.get(id) ?? 0) < revision) {
            printingAcceptedRevision.current.set(id, revision)
            updateCard(id, nextState)
          }
          if (printingEditRevision.current.get(id) === revision) callbacks?.onAccepted?.()
        })
        .finally(() => {
          corrections.current.delete(task)
          if (printingEditRevision.current.get(id) === revision) pendingEdits.current.delete(id)
        })
      corrections.current.add(task)
      return
    }
    if (accepted === false) {
      callbacks?.onRejected?.()
      return
    }
    printingAcceptedRevision.current.set(id, revision)
    updateCard(id, nextState)
    callbacks?.onAccepted?.()
  }

  function trackMatchedLookup(
    id: number,
    outcome: ScanMatchFeedback,
    imageUrl: string | undefined,
  ) {
    lookups.current.set(id, Promise.resolve({ imageUrl }))
    if (!outcome.settled) return
    void outcome.settled.then((result) => {
      if (!result?.rejected) return
      matchedScanIds.current.delete(id)
      lookups.current.delete(id)
      if (unmountedRef.current || removedIds.current.has(id)) return
      removedIds.current.add(id)
      setAdded((current) => current.filter((entry) => entry.id !== id))
      if (pendingUndoRef.current?.card.id === id) updatePendingUndo(undefined)
      if (scanState.current.heldScanId === id) releaseHeld(scanState.current)
      setStatus({ feedback: result.rejected, tone: "already" })
      scanHaptic("skipped")
    })
  }

  function settle(card: ScannedCard, result: ScannedCardAdd) {
    settleLookup.current.get(card.id)?.(result)
    settleLookup.current.delete(card.id)
    if (removedIds.current.has(card.id)) {
      if (!("error" in result)) {
        const handleRemoval = (removal: { error: string } | void) => {
          if (unmountedRef.current) return
          if (removal && "error" in removal) {
            removedIds.current.delete(card.id)
            const pending =
              pendingUndoRef.current?.card.id === card.id ? pendingUndoRef.current : undefined
            if (pending) {
              if (pending.cameraTally) cameraAdds.current.set(card.id, pending.cameraTally)
              updatePendingUndo(undefined)
            }
            const restoredCard: ScannedCard = { ...card, ...result, state: "added" }
            setAdded((current) => {
              if (current.some((entry) => entry.id === card.id)) {
                return current.map((entry) => (entry.id === card.id ? restoredCard : entry))
              }
              const next = current.slice()
              const insertAt = pending ? Math.min(pending.index, next.length) : 0
              next.splice(insertAt, 0, restoredCard)
              return next
            })
            setStatus(removal)
            return
          }
          if (!restoringIds.current.has(card.id) && pendingUndoRef.current?.card.id === card.id) {
            updatePendingUndo({
              ...pendingUndoRef.current,
              card: { ...pendingUndoRef.current.card, ...result, state: "added" },
              destinationState: "removed",
            })
          }
        }
        const removalResult = removeCard?.(card.name, card.id)
        if (removalResult && "then" in removalResult) {
          pendingInFlightRemovals.current.set(card.id, { promise: removalResult, result })
          const task = removalResult.then(handleRemoval).finally(() => {
            pendingInFlightRemovals.current.delete(card.id)
            corrections.current.delete(task)
          })
          corrections.current.add(task)
          return
        }
        handleRemoval(removalResult)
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
      Boolean(onUpdatePrinting) || batch.some((card) => Boolean(card.printingId))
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

  function add(
    card: Omit<ScannedCard, "id" | "state">,
    {
      evidence = "setAndNumber",
      bottomLines,
      visualPick,
      explicitRepeat,
      symbolOnly,
    }: AcceptOptions = {},
  ) {
    const id = nextId.current++
    if (onMatchScan) {
      const outcome = onMatchScan({
        id,
        name: card.name,
        cardId: card.cardId,
        ...(symbolOnly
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
      })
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
        updatePendingOffer(undefined)
        matchedScanIds.current.add(id)
        unmatchedSymbolScans.current.delete(id)
        scanHaptic("added")
        const matchedScanned: ScannedCard = {
          ...card,
          ...(outcome.badge ? { badge: outcome.badge } : {}),
          ...(symbolOnly ? { symbolOnly: true } : {}),
          id,
          state: "added",
        }
        setAdded((current) => [matchedScanned, ...current])
        confirm(matchedScanned)
        trackMatchedLookup(id, outcome, card.imageUrl)
        return id
      }
      if (symbolOnly) unmatchedSymbolScans.current.set(id, card)
      if (onOfferScan) {
        updatePendingOffer({
          ...card,
          ...(symbolOnly ? { symbolOnly: true } : {}),
          id,
          state: "added",
          offerKind: outcome.kind,
          suggestedReplace: outcome.suggestedReplace,
        })
      }
      scanHaptic("skipped")
      return undefined
    }
    const scanned: ScannedCard = {
      ...card,
      id,
      state: onScanPrinting ? "added" : "adding",
    }
    const isRedConfidence = Boolean(card.confidence && overallConfidence(card.confidence) === "red")
    scanHaptic(isRedConfidence ? "skipped" : "added")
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
      onScanPrinting({
        id,
        name: card.name,
        cardId: card.cardId,
        printingId: card.printingId,
        setCode: card.setCode,
        collectorNumber: card.collectorNumber,
        finish: card.finish,
        condition: card.condition,
        language: card.language,
        imageUrl: card.imageUrl,
        retailCents: card.retailCents,
        buylistCents: card.buylistCents,
      })
      lookups.current.set(id, Promise.resolve({ imageUrl: card.imageUrl }))
      return id
    }
    lookups.current.set(
      scanned.id,
      new Promise((resolve) => settleLookup.current.set(scanned.id, resolve)),
    )
    queue(scanned)
    return id
  }

  // why: the haptic alone is easy to miss, so the frame flashes and the card flies into the readout.
  function confirm(card: ScannedCard) {
    // why: Reduce Motion skips timings, which would drop the flash; a color change is not motion.
    flash.set(
      withSequence(
        ReduceMotion.Never,
        withTiming(1, { duration: 0, reduceMotion: ReduceMotion.Never }),
        withTiming(0, { duration: FRAME_FLASH_MS, reduceMotion: ReduceMotion.Never }),
      ),
    )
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
    setFlight({
      id: card.id,
      name: card.name,
      imageUrl: card.imageUrl,
      from: outlinedCard.current,
    })
    setTimeout(
      () => setFlight((current) => (current?.id === card.id ? undefined : current)),
      SCAN_FLIGHT_MS,
    )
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

  function applyUpgrade({ last, next, refined, change, language }: ScanUpgrade) {
    const scan = scanState.current
    const noteRefined = (finishUpgraded = false) => {
      const tally = cameraAdds.current.get(last.id)
      if (!tally) return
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
    const confirmedPrinting = refined?.printing === "confirmed" || next.evidence === "setAndNumber"
    const refineOfferConfidence = (
      confidence: ScanConfidence | undefined,
      finishUpgraded = false,
    ): ScanConfidence | undefined =>
      confidence
        ? refineScanConfidence(confidence, {
            printingConfirmed: confirmedPrinting,
            printingAmbiguous: refined?.printing === "ambiguous",
            finishConfirmed: finishUpgraded,
            finishLocked,
          })
        : undefined
    const resetLastAcceptedFromRow = (id: number) => {
      if (scan.lastAccepted && scan.lastAccepted.id !== id) return
      const shown = addedRef.current.find((card) => card.id === id)
      const effective = shown ? effectiveScannedCard(shown) : undefined
      scan.lastAccepted = {
        ...last,
        language: effective?.language ?? last.language,
        printingId: effective?.printingId,
        setCode: effective?.setCode,
        collectorNumber: effective?.collectorNumber,
        finish: effective?.finish ?? last.finish,
        evidence: "none",
      }
    }
    const finishMatchUpgrade = (id: number, upgradedCard: Omit<ScannedCard, "id" | "state">) => {
      if (!onMatchScan) return
      if (!confirmedPrinting) {
        unmatchedSymbolScans.current.set(id, upgradedCard)
        return
      }
      unmatchedSymbolScans.current.delete(id)
      const outcome = onMatchScan({
        id,
        name: upgradedCard.name,
        cardId: upgradedCard.cardId,
        printingId: upgradedCard.printingId,
        setCode: upgradedCard.setCode,
        collectorNumber: upgradedCard.collectorNumber,
        finish: upgradedCard.finish,
        condition: upgradedCard.condition,
        language: upgradedCard.language,
        imageUrl: upgradedCard.imageUrl,
        retailCents: upgradedCard.retailCents,
        buylistCents: upgradedCard.buylistCents,
      })
      setStatus({ feedback: outcome.message, tone: outcome.kind })
      if (outcome.kind === "matched") {
        updatePendingOffer(undefined)
        matchedScanIds.current.add(id)
        scanHaptic("added")
        const matchedScanned: ScannedCard = {
          ...upgradedCard,
          ...(upgradedCard.confidence
            ? { confidence: refineOfferConfidence(upgradedCard.confidence) }
            : {}),
          ...(outcome.badge ? { badge: outcome.badge } : {}),
          symbolOnly: undefined,
          id,
          state: "added",
        }
        setAdded((current) => [matchedScanned, ...current])
        confirm(matchedScanned)
        trackMatchedLookup(id, outcome, upgradedCard.imageUrl)
        holdCameraAdd(scan, scan.held ?? scan.lastFrameKey ?? last.name, id)
        return
      }
      if (onOfferScan && pendingOfferRef.current?.id === id) {
        const nextConfidence = refineOfferConfidence(
          upgradedCard.confidence ?? pendingOfferRef.current.confidence,
        )
        updatePendingOffer({
          ...pendingOfferRef.current,
          ...upgradedCard,
          ...(nextConfidence ? { confidence: nextConfidence } : {}),
          symbolOnly: undefined,
          offerKind: outcome.kind,
          suggestedReplace: outcome.suggestedReplace,
        })
      }
      scanHaptic("skipped")
    }
    if (!change && !language) {
      if (onMatchScan && matchedScanIds.current.has(last.id)) {
        if (confirmedPrinting && last.symbolOnly && onUpdatePrinting && last.printingId) {
          const confirmedCatalog = catalogDb.getPrinting(catalogGame, last.printingId)
          if (confirmedCatalog) {
            const manualPending = pendingEdits.current.get(last.id)?.manual
            const confirmedFinish = manualPending?.finish ?? next.finish
            const confirmedCondition = manualPending?.condition ?? last.condition
            const confirmedLanguage = manualPending?.language ?? next.language
            const confirmedPrice = lookupPrintingPrice(
              catalogGame,
              confirmedCatalog.printingId,
              confirmedFinish,
              confirmedCondition,
            )
            applyMatchPrintingUpdate(
              last.id,
              {
                name: last.name,
                printingId: confirmedCatalog.printingId,
                setCode: confirmedCatalog.setCode,
                collectorNumber: confirmedCatalog.collectorNumber,
                finish: confirmedFinish,
                condition: confirmedCondition,
                language: confirmedLanguage,
                imageUrl: confirmedCatalog.imageUrl,
                smallImageUrl: confirmedCatalog.smallImageUrl,
                retailCents: confirmedPrice.retailCents,
                buylistCents: confirmedPrice.buylistCents,
              },
              {
                symbolOnly: undefined,
                finish: confirmedFinish,
                condition: confirmedCondition,
                language: confirmedLanguage,
                retailCents: confirmedPrice.retailCents,
                buylistCents: confirmedPrice.buylistCents,
              },
              {
                onAccepted: () => {
                  if (!scan.lastAccepted || scan.lastAccepted.id === last.id) {
                    scan.lastAccepted = next
                  }
                  noteRefined()
                },
                onRejected: () => resetLastAcceptedFromRow(last.id),
              },
            )
            return
          }
        }
        scan.lastAccepted = next
        noteRefined()
        if (confirmedPrinting) updateCard(last.id, { symbolOnly: undefined })
        return
      }
      scan.lastAccepted = next
      noteRefined()
      if (onMatchScan) {
        if (pendingOfferRef.current?.id === last.id) {
          const nextConfidence = refineOfferConfidence(pendingOfferRef.current.confidence)
          if (confirmedPrinting && pendingOfferRef.current.symbolOnly) {
            finishMatchUpgrade(last.id, {
              ...pendingOfferRef.current,
              ...(nextConfidence ? { confidence: nextConfidence } : {}),
              symbolOnly: undefined,
            })
          } else if (nextConfidence && nextConfidence !== pendingOfferRef.current.confidence) {
            updatePendingOffer({
              ...pendingOfferRef.current,
              confidence: nextConfidence,
            })
          }
        } else {
          const pendingSymbolCard = unmatchedSymbolScans.current.get(last.id)
          if (pendingSymbolCard) finishMatchUpgrade(last.id, pendingSymbolCard)
        }
      }
      return
    }
    const committed =
      change?.printing ??
      (last.printingId ? catalogDb.getPrinting(catalogGame, last.printingId) : undefined)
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
      if (matchedScanIds.current.has(last.id)) {
        const manualPending = pendingEdits.current.get(last.id)?.manual
        const effectiveFinish = manualPending?.finish ?? nextFinish
        const effectiveCondition = manualPending?.condition ?? last.condition
        const effectiveLanguage = manualPending?.language ?? next.language
        const effectivePrice =
          committed && (effectiveFinish !== nextFinish || effectiveCondition !== last.condition)
            ? lookupPrintingPrice(
                catalogGame,
                committed.printingId,
                effectiveFinish,
                effectiveCondition,
              )
            : price
        const trustedPrinting = !last.symbolOnly || confirmedPrinting
        const nextRowState: Partial<ScannedCard> = {
          ...scannerUpdate,
          finish: effectiveFinish,
          condition: effectiveCondition,
          language: effectiveLanguage,
          retailCents: effectivePrice?.retailCents,
          buylistCents: effectivePrice?.buylistCents,
          ...(confirmedPrinting ? { symbolOnly: undefined } : {}),
        }
        const acceptUpgrade = () => {
          if (!scan.lastAccepted || scan.lastAccepted.id === last.id) {
            scan.lastAccepted = next
          }
          noteRefined(finishUpgraded)
        }
        if (onUpdatePrinting) {
          if (trustedPrinting && committed) {
            applyMatchPrintingUpdate(
              last.id,
              {
                name: last.name,
                printingId: committed.printingId,
                setCode: committed.setCode,
                collectorNumber: committed.collectorNumber,
                finish: effectiveFinish,
                condition: effectiveCondition,
                language: effectiveLanguage,
                imageUrl: committed.imageUrl,
                smallImageUrl: committed.smallImageUrl,
                retailCents: effectivePrice?.retailCents,
                buylistCents: effectivePrice?.buylistCents,
              },
              nextRowState,
              {
                onAccepted: acceptUpgrade,
                onRejected: () => resetLastAcceptedFromRow(last.id),
              },
            )
          } else if (!trustedPrinting && (finishUpgraded || next.language !== last.language)) {
            applyMatchPrintingUpdate(
              last.id,
              {
                name: last.name,
                finish: effectiveFinish,
                condition: effectiveCondition,
                language: effectiveLanguage,
              },
              nextRowState,
              {
                onAccepted: acceptUpgrade,
                onRejected: () => resetLastAcceptedFromRow(last.id),
              },
            )
          } else {
            acceptUpgrade()
            updateCard(last.id, nextRowState)
          }
        } else {
          acceptUpgrade()
          updateCard(last.id, nextRowState)
        }
        return
      }
      scan.lastAccepted = next
      noteRefined(finishUpgraded)
      if (pendingOfferRef.current?.id === last.id) {
        const previousOffer = pendingOfferRef.current
        const nextConfidence = refineOfferConfidence(previousOffer.confidence, finishUpgraded)
        const nextOffer: PendingScanOffer = {
          ...previousOffer,
          ...scannerUpdate,
          ...(nextConfidence ? { confidence: nextConfidence } : {}),
          ...(confirmedPrinting ? { symbolOnly: undefined } : {}),
        }
        updatePendingOffer(nextOffer)
        const printingRefined = Boolean(
          committed && committed.printingId !== previousOffer.printingId,
        )
        const becameTrusted = Boolean(previousOffer.symbolOnly && confirmedPrinting)
        if (!nextOffer.symbolOnly && (printingRefined || becameTrusted)) {
          unmatchedSymbolScans.current.delete(last.id)
          const outcome = onMatchScan({
            id: nextOffer.id,
            name: nextOffer.name,
            cardId: nextOffer.cardId,
            printingId: nextOffer.printingId,
            setCode: nextOffer.setCode,
            collectorNumber: nextOffer.collectorNumber,
            finish: nextOffer.finish,
            condition: nextOffer.condition,
            language: nextOffer.language,
            imageUrl: committed?.imageUrl ?? nextOffer.imageUrl,
            retailCents: nextOffer.retailCents,
            buylistCents: nextOffer.buylistCents,
          })
          setStatus({ feedback: outcome.message, tone: outcome.kind })
          if (outcome.kind === "matched") {
            updatePendingOffer(undefined)
            matchedScanIds.current.add(nextOffer.id)
            scanHaptic("added")
            const matchedScanned: ScannedCard = {
              ...nextOffer,
              ...(outcome.badge ? { badge: outcome.badge } : {}),
              symbolOnly: undefined,
              state: "added",
            }
            setAdded((current) => [matchedScanned, ...current])
            confirm(matchedScanned)
            trackMatchedLookup(nextOffer.id, outcome, nextOffer.imageUrl)
            holdCameraAdd(scan, scan.held ?? scan.lastFrameKey ?? last.name, nextOffer.id)
            return
          }
          updatePendingOffer({
            ...nextOffer,
            offerKind: outcome.kind,
            suggestedReplace: outcome.suggestedReplace,
          })
          scanHaptic("skipped")
          return
        }
        if (nextOffer.symbolOnly && unmatchedSymbolScans.current.has(last.id)) {
          unmatchedSymbolScans.current.set(last.id, nextOffer)
        }
        return
      }
      const pendingSymbolCard = unmatchedSymbolScans.current.get(last.id)
      if (!pendingSymbolCard || (!committed && !pendingSymbolCard.printingId)) return
      finishMatchUpgrade(last.id, { ...pendingSymbolCard, ...scannerUpdate })
      return
    }
    const revision = (printingEditRevision.current.get(last.id) ?? 0) + 1
    const queued = waiting.current.find((item) => item.id === last.id)
    if (queued) {
      printingEditRevision.current.set(last.id, revision)
      printingAcceptedRevision.current.set(last.id, revision)
      Object.assign(queued, scannerUpdate)
      updateCard(last.id, scannerUpdate)
      scan.lastAccepted = next
      noteRefined(finishUpgraded)
      return
    }
    if (!onUpdatePrinting || !committed) return
    printingEditRevision.current.set(last.id, revision)
    scan.lastAccepted = next
    // why: an add already sent to the deck has no scan ID there until it settles, so wait for it like a manual correction does.
    const apply = async () => {
      await lookups.current.get(last.id)
      if (printingEditRevision.current.get(last.id) !== revision) return
      const accepted = await onUpdatePrinting(last.id, {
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
      if (unmountedRef.current) return
      if (accepted !== false) {
        if ((printingAcceptedRevision.current.get(last.id) ?? 0) < revision) {
          printingAcceptedRevision.current.set(last.id, revision)
          updateCard(last.id, scannerUpdate)
        }
        noteRefined(finishUpgraded)
        return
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
    const task = apply().finally(() => corrections.current.delete(task))
    corrections.current.add(task)
  }

  function readText(photo: CardPhotoText) {
    if (closingRef.current || !scanningRef.current || !view.current || !frame) return
    const lookup = createScanCatalogLookup()
    const upsideDown = nextUpsideDown(photo, cardUpsideDown)
    if (upsideDown !== cardUpsideDown) setCardUpsideDown(upsideDown)
    const framing = { view: view.current, frame }
    const frameRead = readScanFrame({
      game: catalogGame,
      profile: scanProfile,
      nameIndex: effectiveNameIndex,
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
    setCardTooFar((current) => (current === nextTooFar ? current : nextTooFar))
    if (frameRead.frameHint.isToken) session.current.tokenSkipped += 1
    const now = Date.now()
    const lockedSet = setLock.trim().toUpperCase()
    const scan = scanState.current
    const heldBefore = scan.held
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
        canUpdateLanguage: Boolean(onUpdatePrinting),
      },
      { read: frameRead, photo, upsideDown, now, lookup },
      applyUpgrade,
    )
    if (heldBefore && !scan.held) {
      diagnostics.noteBlankReset()
      cardRead.current = undefined
    }
    const { match } = step
    const { rowsFromCardTop } = frameRead
    if (rowsFromCardTop.length) onRead?.({ rowsFromCardTop, photo, framing }, match?.name)
    const hintLines = [
      ...rowsFromCardTop.flat(),
      ...(photo.bottomLines?.map((line) => line.text) ?? []),
    ]
    const triggeredLanguageHint = stepLanguageMismatchHint(languageHintState.current, {
      enabled: supportsJaCatalog && pokemonJaAvailable && catalogGame === game,
      unmatchedSteady: step.kind === "unread" && !scan.held,
      lines: hintLines,
    })
    if (triggeredLanguageHint) setShowLanguageHint(true)
    const triggeredChineseHint = stepChineseComingSoonHint(chineseHintState.current, {
      enabled: hasPokemonLanguagePicker,
      unmatchedSteady: step.kind === "unread" && !scan.held,
      lines: hintLines,
    })
    if (triggeredChineseHint) setShowChineseHint(true)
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
    switch (step.kind) {
      case "empty":
        if (!scan.held) setStatus("looking")
        return
      case "unread":
        // why: glare can hide the name of a card that was already read, and that card is still the one in view.
        if (!scan.held) setStatus(effectiveNameIndex ? "unsure" : "loading")
        return
      case "held":
        return showSameCard(step.name)
      case "cooldown":
        if (step.show === "moved") setStatus(heldCardStatus(step.name))
        else if (step.show === "same") showSameCard(step.name)
        return
      case "steady":
        if (step.voting) prepareScanHaptics()
        // why: glare can let one frame read a card behind the held one, and the held card's prompt still applies.
        if (!scan.held) setStatus("steady")
        return
      case "locked":
        rejectedBySetLock.current.add(step.name)
        session.current.skipped += 1
        scanHaptic("skipped")
        setStatus({
          error: translate("decks:cardScan.notInLockedSet", { card: step.name, set: lockedSet }),
        })
        return
    }
    const { frameKey, resolved, bottomHint, judgment } = step
    // why: the card counts as in the deck from here, before add() puts it in addedRef.
    if (!onMatchScan) {
      setStatus(
        singleton && !BASIC_LANDS.has(step.match.name)
          ? { alreadyInDeck: step.match.name }
          : "same",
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
    const confidence = assessScanConfidence({
      judgment,
      bottomHint,
      printing: resolved.printing,
      alternates: resolved.alternates,
      alternateCount: resolved.alternates.length,
      finish: resolved.finish,
      finishLocked,
      finishChoiceCount,
      foilStarSeen: Boolean(scan.starredAccept || bottomHint.isFoilStar),
      firstEditionSeen: Boolean(bottomHint.isFirstEdition),
      peekingCount: frameRead.peeking.length,
      sublineSuspect: frameRead.sublineSuspect,
    })
    const rescanId = rescanTargetIdRef.current
    if (rescanId !== undefined) {
      const existing = addedRef.current.find((item) => item.id === rescanId)
      if (!existing) {
        rescanTargetIdRef.current = undefined
        return
      }
      if (existing.name !== step.match.name || !resolved.printing) return
      rescanTargetIdRef.current = undefined
      const tally = cameraAdds.current.get(existing.id)
      if (tally) {
        tally.card = judgment.card
        tally.printing = judgment.printing
        tally.viablePrintings = judgment.viablePrintings
        tally.confidence = confidence
      }
      const current = effectiveScannedCard(existing)
      editCard(current, {
        printing: resolved.printing,
        finish: resolved.finish,
        condition: current.condition,
        language: acceptedLanguage,
        retailCents: resolved.price.retailCents,
        buylistCents: resolved.price.buylistCents,
        confirmed: {
          printing: confidence.printing === "green",
          finish: confidence.finish === "green",
        },
      })
      updateCard(existing.id, { confidence })
      scan.lastAccepted = {
        id: existing.id,
        name: existing.name,
        printingId: resolved.printing.printingId,
        setCode: resolved.printing.setCode,
        collectorNumber: resolved.printing.collectorNumber,
        finish: resolved.finish,
        condition: existing.condition,
        language: acceptedLanguage,
        evidence: judgment.evidence,
        acceptedAt: now,
      }
      holdCameraAdd(scan, frameKey, existing.id)
      scanHaptic(overallConfidence(confidence) === "red" ? "skipped" : "added")
      return
    }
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
      },
    )
    holdCameraAdd(scan, frameKey, scanId)
    if (scanId === undefined) return
    if (judgment.typeOnly) session.current.energySymbolAdds += 1
    cameraAdds.current.set(scanId, {
      card: judgment.card,
      printing: judgment.printing,
      viablePrintings: judgment.viablePrintings,
      ambiguousAtAdd: judgment.printing === "ambiguous",
      printingEdited: false,
      confidence,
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
    const { card, likely } = pickingPrinting
    setPickingPrinting(undefined)
    // why: a refinement that settled after the picker opened changed the row, so the edit compares against what is shown now.
    const rawTarget =
      addedRef.current.find((item) => item.id === card.id) ??
      (pendingOfferRef.current?.id === card.id ? pendingOfferRef.current : undefined)
    if (!rawTarget) return
    const target = effectiveScannedCard(rawTarget)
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
      confirmed: { printing: true, finish: finishConfirmed },
      manual: {
        finish: finishConfirmed,
        condition: pick.condition !== target.condition,
      },
    })
  }

  function closePrintingPicker() {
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

  function heldCardStatus(name: string): ScanStatus {
    if (rejectedBySetLock.current.has(name))
      return {
        error: translate("decks:cardScan.notInLockedSet", {
          card: name,
          set: setLock.trim().toUpperCase(),
        }),
      }
    return inDeckAlready(name) ? { alreadyInDeck: name } : "same"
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
    diagnostics.noteRepeatTap()
    setStatus("looking")
  }

  function rescanLast(target: ScannedCard) {
    rescanTargetIdRef.current = target.id
    releaseHeld(scanState.current)
    setStatus("looking")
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
      confirmed?: { printing?: boolean; finish?: boolean }
      manual?: { finish?: boolean; condition?: boolean; language?: boolean }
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
    if (scanState.current.lastAccepted?.id === target.id) {
      scanState.current.lastAccepted = undefined
    }
    const tally = cameraAdds.current.get(target.id)
    const nextConfidence = resolveConfidenceAfterEdit(
      tally?.confidence ?? target.confidence ?? CONFIDENT_SCAN,
      {
        printing: printingChanged || Boolean(edit.confirmed?.printing),
        finish: finishChanged || Boolean(edit.confirmed?.finish),
        finishLocked,
      },
    )
    const printingConfirmed = printingChanged || Boolean(edit.confirmed?.printing)
    const trustedPrinting = !target.symbolOnly || printingConfirmed
    const revision = (printingEditRevision.current.get(target.id) ?? 0) + 1
    printingEditRevision.current.set(target.id, revision)
    const change = {
      cardId: printing.cardId,
      printingId: printing.printingId,
      setCode: printing.setCode,
      collectorNumber: printing.collectorNumber,
      finish: edit.finish,
      condition: edit.condition,
      language: edit.language,
      imageUrl: printing.smallImageUrl ?? printing.imageUrl,
      retailCents: edit.retailCents,
      buylistCents: edit.buylistCents,
      symbolOnly: trustedPrinting ? undefined : (true as const),
      confidence: nextConfidence,
    }
    if (pendingOfferRef.current?.id === target.id) {
      const becameTrusted = Boolean(pendingOfferRef.current.symbolOnly && printingConfirmed)
      const updatedOffer: PendingScanOffer = {
        ...pendingOfferRef.current,
        ...change,
      }
      if ((printingChanged || becameTrusted) && !updatedOffer.symbolOnly && onMatchScan) {
        const outcome = onMatchScan({
          id: updatedOffer.id,
          name: updatedOffer.name,
          cardId: updatedOffer.cardId,
          printingId: updatedOffer.printingId,
          setCode: updatedOffer.setCode,
          collectorNumber: updatedOffer.collectorNumber,
          finish: updatedOffer.finish,
          condition: updatedOffer.condition,
          language: updatedOffer.language,
          imageUrl: printing.imageUrl ?? updatedOffer.imageUrl,
          retailCents: updatedOffer.retailCents,
          buylistCents: updatedOffer.buylistCents,
        })
        setStatus({ feedback: outcome.message, tone: outcome.kind })
        if (outcome.kind === "matched") {
          matchedScanIds.current.add(updatedOffer.id)
          unmatchedSymbolScans.current.delete(updatedOffer.id)
          updatePendingOffer(undefined)
          if (tally) tally.confidence = nextConfidence
          const matchedCard: ScannedCard = {
            ...updatedOffer,
            ...(outcome.badge ? { badge: outcome.badge } : {}),
            state: "added",
          }
          scanHaptic("added")
          setAdded((current) => [matchedCard, ...current])
          confirm(matchedCard)
          trackMatchedLookup(updatedOffer.id, outcome, updatedOffer.imageUrl)
          return
        }
        updatePendingOffer({
          ...updatedOffer,
          offerKind: outcome.kind,
          suggestedReplace: outcome.suggestedReplace,
        })
        return
      }
      updatePendingOffer(updatedOffer)
      return
    }
    const queued = waiting.current.find((item) => item.id === target.id)
    if (queued) {
      pendingEdits.current.delete(target.id)
      printingAcceptedRevision.current.set(target.id, revision)
      if (tally) tally.confidence = nextConfidence
      Object.assign(queued, change)
      updateCard(target.id, change)
      return
    }
    const existingManual = pendingEdits.current.get(target.id)?.manual
    const nextManual = {
      ...(existingManual ?? {}),
      ...(edit.manual?.finish ? { finish: edit.finish } : {}),
      ...(edit.manual?.condition ? { condition: edit.condition } : {}),
      ...(edit.manual?.language ? { language: edit.language } : {}),
    }
    pendingEdits.current.set(target.id, {
      patch: change,
      ...(Object.keys(nextManual).length > 0 ? { manual: nextManual } : {}),
    })
    const apply = async () => {
      await lookups.current.get(target.id)
      if (printingEditRevision.current.get(target.id) !== revision) return
      if (!onUpdatePrinting) return
      const accepted = await onUpdatePrinting(
        target.id,
        trustedPrinting
          ? {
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
            }
          : {
              name: target.name,
              finish: edit.finish,
              condition: edit.condition,
              language: edit.language,
            },
      )
      if (unmountedRef.current || accepted === false) return
      if ((printingAcceptedRevision.current.get(target.id) ?? 0) < revision) {
        printingAcceptedRevision.current.set(target.id, revision)
        if (tally) tally.confidence = nextConfidence
        updateCard(target.id, change)
      }
    }
    const task = apply().finally(() => {
      corrections.current.delete(task)
      if (printingEditRevision.current.get(target.id) === revision)
        pendingEdits.current.delete(target.id)
    })
    corrections.current.add(task)
  }

  function editCopy(target: ScannedCard, copy: { finish?: CardFinish; language?: string }) {
    const current = effectiveScannedCard(target)
    const printing = current.printingId
      ? catalogDb.getPrinting(catalogGame, current.printingId)
      : undefined
    if (!printing) return
    const finish = copy.finish ?? current.finish
    const price = lookupPrintingPrice(catalogGame, printing.printingId, finish, current.condition)
    editCard(current, {
      printing,
      finish,
      condition: current.condition,
      language: copy.language ?? current.language,
      retailCents: price.retailCents,
      buylistCents: price.buylistCents,
      confirmed: { finish: copy.finish !== undefined },
      manual: {
        finish: copy.finish !== undefined,
        language: copy.language !== undefined,
      },
    })
  }

  function commitPendingOffer(offer: PendingScanOffer, action: ScanOfferAction) {
    if (!onOfferScan || pendingOfferRef.current?.id !== offer.id) return
    const trustedPrinting = !offer.symbolOnly
    const printing =
      trustedPrinting && offer.printingId
        ? catalogDb.getPrinting(localizedCatalogGame(game, offer.language), offer.printingId)
        : undefined
    const outcome = onOfferScan(action, {
      id: offer.id,
      name: offer.name,
      cardId: trustedPrinting ? (offer.cardId ?? printing?.cardId) : undefined,
      printingId: trustedPrinting ? offer.printingId : undefined,
      setCode: trustedPrinting ? offer.setCode : undefined,
      collectorNumber: trustedPrinting ? offer.collectorNumber : undefined,
      finish: offer.finish,
      condition: offer.condition,
      language: offer.language,
      imageUrl: trustedPrinting ? (printing?.imageUrl ?? offer.imageUrl) : undefined,
      retailCents: trustedPrinting ? offer.retailCents : undefined,
      buylistCents: trustedPrinting ? offer.buylistCents : undefined,
    })
    setStatus({ feedback: outcome.message, tone: outcome.kind })
    if (outcome.kind === "matched") {
      matchedScanIds.current.add(offer.id)
      unmatchedSymbolScans.current.delete(offer.id)
      updatePendingOffer(undefined)
      const committed: ScannedCard = {
        ...offer,
        ...(outcome.badge ? { badge: outcome.badge } : {}),
        state: "added",
      }
      scanHaptic("added")
      setAdded((current) => [committed, ...current])
      confirm(committed)
      trackMatchedLookup(offer.id, outcome, trustedPrinting ? offer.imageUrl : undefined)
      return
    }
    scanHaptic("skipped")
  }

  function applySetLock(next: string) {
    setSetLock(next)
    setSetLockDraft(next)
    const heldName = scanFrameName(scanState.current.held)
    if (heldName && rejectedBySetLock.current.has(heldName)) releaseHeld(scanState.current)
    rejectedBySetLock.current.clear()
    // why: refining under the new lock could move the card just added to another printing.
    scanState.current.lastAccepted = undefined
    setSettingsSheet(undefined)
  }

  function skip(name: string) {
    session.current.skipped += 1
    scanHaptic("skipped")
    setStatus({ alreadyInDeck: name })
  }

  function accept(card: Omit<ScannedCard, "id" | "state">, options?: AcceptOptions) {
    if (inDeckAlready(card.name)) {
      skip(card.name)
      return undefined
    }
    return add(card, options)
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
  }

  async function replace(wrong: ScannedCard, name?: string, tally?: CameraAddTally) {
    setFixing(undefined)
    const scan = scanState.current
    const held = wrong.id === scan.heldScanId && wrong.name === scanFrameName(scan.held)
    const lockedSet = setLock.trim().toUpperCase()
    const replacement = name
      ? resolveScannedPrinting(
          catalogGame,
          name,
          {},
          {
            setLock: lockedSet || undefined,
            finish: wrong.finish,
            condition: wrong.condition,
          },
        )
      : undefined
    if (name && lockedSet && !replacement?.printing) {
      session.current.skipped += 1
      scanHaptic("skipped")
      setStatus({
        error: translate("decks:cardScan.notInLockedSet", { card: name, set: lockedSet }),
      })
      return
    }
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
      if (result && !("error" in result)) {
        const removal = await removeCard?.(wrong.name, wrong.id)
        if (removal && "error" in removal) {
          if (unmountedRef.current) return
          if (correction && scan.corrected === correction) scan.corrected = undefined
          setStatus(removal)
          return
        }
      }
    }
    if (unmountedRef.current) {
      if (name && onMatchScan) {
        onMatchScan({
          id: nextId.current++,
          name,
          cardId: replacement?.printing?.cardId,
          printingId: replacement?.printing?.printingId,
          setCode: replacement?.printing?.setCode,
          collectorNumber: replacement?.printing?.collectorNumber,
          finish: replacement?.finish ?? wrong.finish,
          condition: wrong.condition,
          language: wrong.language,
          imageUrl: replacement?.printing?.imageUrl,
          retailCents: replacement?.price.retailCents,
          buylistCents: replacement?.price.buylistCents,
          detached: true,
        })
      }
      return
    }
    setAdded((current) => current.filter((card) => card.id !== wrong.id))
    if (name) {
      const id = accept({
        name,
        similarity: 1,
        alternates: [],
        cardId: replacement?.printing?.cardId,
        printingId: replacement?.printing?.printingId,
        setCode: replacement?.printing?.setCode,
        collectorNumber: replacement?.printing?.collectorNumber,
        finish: replacement?.finish ?? wrong.finish,
        condition: wrong.condition,
        language: wrong.language,
        imageUrl: replacement?.printing?.smallImageUrl ?? replacement?.printing?.imageUrl,
        retailCents: replacement?.price.retailCents,
        buylistCents: replacement?.price.buylistCents,
      })
      // why: blank frames or another card in view end the fix, and whatever is in frame then keeps its own scan.
      if (correction && id !== undefined && scan.corrected === correction)
        holdCameraAdd(scan, name, id)
    }
  }

  function removeFromReview(card: ScannedCard) {
    if (removingIds.current.has(card.id)) return
    setOpenSwipeId(undefined)
    setReviewMenu(undefined)
    const currentCard = addedRef.current.find((entry) => entry.id === card.id) ?? card
    const stillWaiting = waiting.current.findIndex((entry) => entry.id === currentCard.id)
    const retryTimer = retryTimers.current.get(currentCard.id)
    const finalizeRemoval = () => {
      const latestCard = addedRef.current.find((entry) => entry.id === currentCard.id)
      if (!latestCard) return
      const index = Math.max(
        0,
        addedRef.current.findIndex((entry) => entry.id === currentCard.id),
      )
      const cameraTally = cameraAdds.current.get(currentCard.id)
      cameraAdds.current.delete(currentCard.id)
      removedIds.current.add(currentCard.id)
      setAdded((current) => current.filter((entry) => entry.id !== currentCard.id))
      let destinationState: PendingUndo["destinationState"]
      if (stillWaiting >= 0 || retryTimer) {
        if (stillWaiting >= 0) waiting.current.splice(stillWaiting, 1)
        clearTimeout(retryTimer)
        retryTimers.current.delete(currentCard.id)
        settleLookup.current.get(currentCard.id)?.({ error: translate("decks:cardScan.failed") })
        settleLookup.current.delete(currentCard.id)
        lookups.current.delete(currentCard.id)
        destinationState = "cancelled"
      } else if (latestCard.state === "failed") {
        lookups.current.delete(currentCard.id)
        destinationState = "failed"
      } else if (latestCard.state === "added") {
        lookups.current.delete(currentCard.id)
        destinationState = "removed"
      } else {
        destinationState = "inFlight"
      }
      updatePendingUndo({
        card: latestCard,
        index,
        cameraTally,
        destinationState,
      })
    }
    if (stillWaiting < 0 && !retryTimer && currentCard.state === "added") {
      const removalResult = removeCard?.(currentCard.name, currentCard.id)
      if (removalResult && "then" in removalResult) {
        removingIds.current.add(currentCard.id)
        const task = removalResult
          .then((removal) => {
            if (unmountedRef.current) return
            if (removal && "error" in removal) {
              setStatus(removal)
              return
            }
            finalizeRemoval()
          })
          .finally(() => {
            removingIds.current.delete(currentCard.id)
            corrections.current.delete(task)
          })
        corrections.current.add(task)
        return
      }
      if (removalResult && "error" in removalResult) {
        setStatus(removalResult)
        return
      }
    }
    finalizeRemoval()
  }

  function undoRemove() {
    const pending = pendingUndoRef.current
    if (!pending || restoringIds.current.has(pending.card.id)) return
    const finalizeRestore = (
      restoredCard: ScannedCard = pending.card,
      asRemovedDestination = pending.destinationState === "removed",
    ) => {
      if (asRemovedDestination) {
        lookups.current.set(restoredCard.id, Promise.resolve({ imageUrl: restoredCard.imageUrl }))
        if (onMatchScan) matchedScanIds.current.add(restoredCard.id)
      } else if (pending.destinationState === "cancelled") {
        lookups.current.set(
          restoredCard.id,
          new Promise((resolve) => settleLookup.current.set(restoredCard.id, resolve)),
        )
        queue(restoredCard)
      }
      if (pendingUndoRef.current === pending) updatePendingUndo(undefined)
      removedIds.current.delete(restoredCard.id)
      if (pending.cameraTally) cameraAdds.current.set(restoredCard.id, pending.cameraTally)
      setAdded((current) => {
        if (current.some((entry) => entry.id === restoredCard.id)) return current
        const next = [...current]
        next.splice(Math.min(pending.index, next.length), 0, restoredCard)
        return next
      })
    }
    if (pending.destinationState === "inFlight") {
      const inFlightRemoval = pendingInFlightRemovals.current.get(pending.card.id)
      if (inFlightRemoval) {
        restoringIds.current.add(pending.card.id)
        const task = (async () => {
          const removal = await inFlightRemoval.promise
          if (unmountedRef.current) return
          if (removal && "error" in removal) return
          const restored = await restoreCard?.(pending.card.id)
          if (unmountedRef.current) return
          if (restored === false) {
            if (pendingUndoRef.current?.card.id === pending.card.id) {
              updatePendingUndo({
                ...pendingUndoRef.current,
                card: { ...pendingUndoRef.current.card, ...inFlightRemoval.result, state: "added" },
                destinationState: "removed",
              })
            }
            return
          }
          finalizeRestore({ ...pending.card, ...inFlightRemoval.result, state: "added" }, true)
        })().finally(() => {
          restoringIds.current.delete(pending.card.id)
          corrections.current.delete(task)
        })
        corrections.current.add(task)
        return
      }
    }
    if (pending.destinationState === "removed") {
      const restored = restoreCard?.(pending.card.id)
      if (restored && typeof restored === "object" && "then" in restored) {
        restoringIds.current.add(pending.card.id)
        const task = restored
          .then((ok) => {
            if (unmountedRef.current || ok === false) return
            finalizeRestore()
          })
          .finally(() => {
            restoringIds.current.delete(pending.card.id)
            corrections.current.delete(task)
          })
        corrections.current.add(task)
        return
      }
      if (restored === false) return
    }
    finalizeRestore()
  }

  function switchGame(next: CollectionGame) {
    if (closingRef.current) return
    closingRef.current = true
    scanAnalyticsRef.current?.interrupt("switch_game")
    updatePendingUndo(undefined)
    onGameChange?.(next)
  }

  async function close() {
    if (closingRef.current) return
    closingRef.current = true
    scanAnalyticsRef.current?.beginClose()
    updatePendingUndo(undefined)
    setOpenSwipeId(undefined)
    setReviewMenu(undefined)
    setClosing(true)
    const deadline = onMatchScan ? Date.now() + CLOSE_CORRECTION_DRAIN_MS : undefined
    const drainCorrections = async () => {
      while (corrections.current.size > 0) {
        const pending = Promise.all([...corrections.current])
        if (deadline === undefined) {
          await pending
          continue
        }
        const remaining = deadline - Date.now()
        if (remaining <= 0) return
        let timer: ReturnType<typeof setTimeout> | undefined
        const settled = await Promise.race([
          pending.then(() => true),
          new Promise<boolean>((resolve) => {
            timer = setTimeout(() => resolve(false), remaining)
          }),
        ])
        clearTimeout(timer)
        if (!settled) return
      }
    }
    await drainCorrections()
    await addWaitingCards()
    const settledLookups = await Promise.all(
      [...lookups.current.entries()].map(async ([id, promise]) => ({
        id,
        result: await promise,
      })),
    )
    await drainCorrections()
    if (unmountedRef.current) return
    const results = settledLookups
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
  requestCloseRef.current = () => {
    if (pickingReplace) {
      setPickingReplace(undefined)
      setReplaceQuery("")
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
  const last = added[0]
  const previewCard = pendingOffer ?? last
  const previewCardId = previewCard?.id
  const previewCardImageUrl = previewCard?.imageUrl
  useEffect(() => {
    const prev = prevPreviewRef.current
    prevPreviewRef.current =
      previewCardId !== undefined ? { id: previewCardId, imageUrl: previewCardImageUrl } : undefined
    if (
      reducedMotion !== false ||
      !prev?.imageUrl ||
      prev.id !== previewCardId ||
      !previewCardImageUrl ||
      prev.imageUrl === previewCardImageUrl
    ) {
      setSlidingOutImage(undefined)
      slideProgress.value = 1
      return
    }
    setSlidingOutImage(prev.imageUrl)
    slideProgress.value = 0
    slideProgress.value = withTiming(1, { duration: 280 })
    const timer = setTimeout(() => setSlidingOutImage(undefined), 300)
    return () => clearTimeout(timer)
  }, [previewCardId, previewCardImageUrl, reducedMotion, slideProgress])
  const failedCount = added.filter((card) => card.state === "failed").length
  const retryingCount = added.filter((card) => card.state === "retrying").length
  const confirmedCount = added.length - failedCount - retryingCount
  const addedSummary = joinParts([
    translate("decks:cardScan.addedCount", { count: confirmedCount }),
    retryingCount ? translate("decks:cardScan.retryingCount", { count: retryingCount }) : "",
    failedCount ? translate("decks:cardScan.failedCount", { count: failedCount }) : "",
    sessionTotalCents !== undefined
      ? translate("decks:cardScan.sessionTotal", {
          total: formatCurrency(sessionTotalCents, "USD"),
        })
      : "",
  ])
  const sessionStripSummary = joinParts([
    translate("decks:cardScan.addedCount", { count: confirmedCount }),
    retryingCount ? translate("decks:cardScan.retryingCount", { count: retryingCount }) : "",
    failedCount ? translate("decks:cardScan.failedCount", { count: failedCount }) : "",
    sessionTotalCents !== undefined && added.length > 0
      ? formatCurrency(sessionTotalCents, "USD")
      : "",
  ])
  const scanning =
    Boolean(permission?.granted) &&
    !fixing &&
    !previewing &&
    !pickingPrinting &&
    !pickingFinish &&
    !pickingLanguage &&
    !pickingReplace &&
    !settingsSheet &&
    !choosingInto &&
    !choosingGame &&
    !choosingCatalogLanguage &&
    !closing &&
    !reviewing
  useEffect(() => {
    scanningRef.current = scanning
  }, [scanning])

  function finishChoicesFor(card: ScannedCard | undefined) {
    if (!showPrereleaseHud || !card?.printingId) return { printing: undefined, choices: [] }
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
    () => finishChoicesFor(previewCard),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      showPrereleaseHud,
      game,
      previewCard?.printingId,
      previewCard?.language,
      printingLevelIdentity,
      gameFinishes,
    ],
  )
  const lastPrinting = lastFinishInfo.printing
  const lastFinishChoices = lastFinishInfo.choices
  const pickingFinishInfo = useMemo(
    () => finishChoicesFor(pickingFinish),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      showPrereleaseHud,
      game,
      pickingFinish?.printingId,
      pickingFinish?.language,
      printingLevelIdentity,
      gameFinishes,
    ],
  )

  function canEditPrinting(card: ScannedCard) {
    return (
      showPrereleaseHud &&
      (Boolean(onUpdatePrinting) ||
        card.state !== "added" ||
        pendingOfferRef.current?.id === card.id)
    )
  }

  function finishLabelFor(card: ScannedCard) {
    const printing =
      showPrereleaseHud && card.printingId
        ? catalogDb.getPrinting(localizedCatalogGame(game, card.language), card.printingId)
        : undefined
    const activeVariant = printing && copyVariant(printing, card.finish)
    return activeVariant ?? translate(`decks:cardScan.finish.${card.finish}`)
  }

  function sectionLabel(id: string) {
    return deck?.sections.find((section) => section.id === id)?.label ?? id
  }

  function whereItem(card: ScannedCard, deck: ScanDeck): ScanBarItem {
    const slot = card.slot
    const where = !slot
      ? "…"
      : slot.kind === "slot"
        ? sectionLabel(slot.section)
        : slot.replaced
          ? sectionLabel(slot.replaced.section)
          : slot.section
            ? translate("decks:cardScan.addToSection", { section: sectionLabel(slot.section) })
            : translate("decks:cardScan.boxOnly")
    const choices = [undefined, ...deck.extras]
    return {
      key: "where",
      label: where,
      accessibilityLabel: `${translate("decks:cardScan.where")} ${where}`,
      tone: slot?.kind === "extra" ? (slot.section ? "tint" : "warn") : slot ? undefined : "dim",
      onPress:
        slot?.kind === "extra"
          ? () => {
              const next = choices[(choices.indexOf(slot.section) + 1) % choices.length]
              const moved = deck.moveExtra(card.id, next)
              if (!moved) return
              if ("error" in moved) {
                if (moved.slot) updateCard(card.id, { slot: moved.slot })
                setStatus({ error: moved.error })
                return
              }
              updateCard(card.id, { slot: moved })
              const heldName = scanFrameName(scanState.current.held)
              setStatus(heldName ? heldCardStatus(heldName) : "looking")
            }
          : undefined,
    }
  }

  const activeOfferId = pendingOffer?.id
  const activeOfferName = pendingOffer?.name
  const offerReplaceChoices = useMemo(
    () =>
      activeOfferId !== undefined && activeOfferName && onOfferScan
        ? (replaceTargets?.(activeOfferName) ?? [])
        : [],
    [activeOfferId, activeOfferName, onOfferScan, replaceTargets],
  )
  const deckReplaceTargetsFn = deck?.replaceTargets
  const deckHasReplaceExtra = Boolean(deck?.replaceExtra)
  const deckExtraCardId = !pendingOffer && last?.slot?.kind === "extra" ? last.id : undefined
  const deckExtraCardName = !pendingOffer && last?.slot?.kind === "extra" ? last.name : undefined
  const deckExtraSlot = !pendingOffer && last?.slot?.kind === "extra" ? last.slot : undefined
  const deckCanReplaceExtra = useMemo(() => {
    if (deckExtraCardId === undefined || !deckExtraCardName || !deckExtraSlot) return false
    if (!deckHasReplaceExtra || !deckReplaceTargetsFn) return false
    if (deckExtraSlot.replaced) return true
    return deckReplaceTargetsFn(deckExtraCardName).length > 0
  }, [deckExtraCardId, deckExtraCardName, deckExtraSlot, deckHasReplaceExtra, deckReplaceTargetsFn])

  function barItems(card: ScannedCard): ScanBarItem[] {
    const isOffer = pendingOfferRef.current?.id === card.id
    const editsCopy = Boolean(
      (onScanPrinting || onMatchScan || deck) && (onUpdatePrinting || isOffer) && lastPrinting,
    )
    const activeVariant = lastPrinting && copyVariant(lastPrinting, card.finish)
    const deckCanReplace = Boolean(!isOffer && card.id === deckExtraCardId && deckCanReplaceExtra)
    const hasSecondaryRow = Boolean(isOffer && onOfferScan) || deckCanReplace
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
        onPress: hasMultipleFinishes
          ? () => setPickingFinish(effectiveScannedCard(card))
          : undefined,
      })
    }
    if (canEditPrinting(card)) {
      const printingUncertain = Boolean(
        card.confidence?.printing && card.confidence.printing !== "green",
      )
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
        fullRow: hasSecondaryRow,
        onConfirm: printingUncertain
          ? () => {
              const current = effectiveScannedCard(card)
              const targetCatalog = localizedCatalogGame(game, current.language)
              const confirmedCatalog = current.printingId
                ? catalogDb.getPrinting(targetCatalog, current.printingId)
                : undefined
              if (
                confirmedCatalog &&
                (pendingOfferRef.current?.id === current.id || current.symbolOnly)
              ) {
                const price = lookupPrintingPrice(
                  targetCatalog,
                  confirmedCatalog.printingId,
                  current.finish,
                  current.condition,
                )
                editCard(current, {
                  printing: confirmedCatalog,
                  finish: current.finish,
                  condition: current.condition,
                  language: current.language,
                  retailCents: price.retailCents,
                  buylistCents: price.buylistCents,
                  confirmed: { printing: true },
                })
                return
              }
              const nextConfidence = card.confidence
                ? resolveConfidenceAfterEdit(card.confidence, { printing: true })
                : CONFIDENT_SCAN
              const tally = cameraAdds.current.get(card.id)
              if (tally) tally.confidence = nextConfidence
              if (pendingOfferRef.current?.id === card.id) {
                const becameTrusted = Boolean(pendingOfferRef.current.symbolOnly)
                const nextOffer: PendingScanOffer = {
                  ...pendingOfferRef.current,
                  confidence: nextConfidence,
                  symbolOnly: undefined,
                }
                if (becameTrusted && onMatchScan) {
                  const outcome = onMatchScan({
                    id: nextOffer.id,
                    name: nextOffer.name,
                    cardId: nextOffer.cardId,
                    printingId: nextOffer.printingId,
                    setCode: nextOffer.setCode,
                    collectorNumber: nextOffer.collectorNumber,
                    finish: nextOffer.finish,
                    condition: nextOffer.condition,
                    language: nextOffer.language,
                    imageUrl: nextOffer.imageUrl,
                    retailCents: nextOffer.retailCents,
                    buylistCents: nextOffer.buylistCents,
                  })
                  setStatus({ feedback: outcome.message, tone: outcome.kind })
                  if (outcome.kind === "matched") {
                    matchedScanIds.current.add(nextOffer.id)
                    unmatchedSymbolScans.current.delete(nextOffer.id)
                    updatePendingOffer(undefined)
                    const matchedCard: ScannedCard = {
                      ...nextOffer,
                      ...(outcome.badge ? { badge: outcome.badge } : {}),
                      state: "added",
                    }
                    scanHaptic("added")
                    setAdded((current) => [matchedCard, ...current])
                    confirm(matchedCard)
                    trackMatchedLookup(nextOffer.id, outcome, nextOffer.imageUrl)
                    return
                  }
                  updatePendingOffer({
                    ...nextOffer,
                    offerKind: outcome.kind,
                    suggestedReplace: outcome.suggestedReplace,
                  })
                  return
                }
                updatePendingOffer(nextOffer)
              } else {
                updateCard(card.id, { confidence: nextConfidence, symbolOnly: undefined })
              }
            }
          : undefined,
        onPress: () => setPickingPrinting({ card: effectiveScannedCard(card) }),
      })
    } else if (editsCopy && editsLanguage)
      items.push({
        key: "language",
        label: card.language.toUpperCase(),
        accessibilityLabel: `${translate("decks:cardScan.language")} ${card.language.toUpperCase()}`,
        tone: card.language === "en" ? "dim" : "tint",
        dropdown: true,
        fullRow: hasSecondaryRow,
        onPress: () => setPickingLanguage(effectiveScannedCard(card)),
      })
    if (isOffer && onOfferScan && pendingOffer) {
      items.push({
        key: "offerAdd",
        label: translate("decks:pullList.offerAdd"),
        accessibilityLabel: translate("decks:pullList.offerAdd"),
        tone: "tint",
        onPress: () => commitPendingOffer(pendingOffer, { kind: "add" }),
      })
      if (pendingOffer.suggestedReplace || offerReplaceChoices.length > 0) {
        const replaceLabel = pendingOffer.suggestedReplace
          ? translate("decks:pullList.offerReplaceCard", {
              card: pendingOffer.suggestedReplace.name,
            })
          : translate("decks:pullList.offerReplace")
        items.push({
          key: "offerReplace",
          label: replaceLabel,
          accessibilityLabel: replaceLabel,
          tone: "warn",
          dropdown: offerReplaceChoices.length > 1 || !pendingOffer.suggestedReplace,
          onPress: () => {
            if (pendingOffer.suggestedReplace && offerReplaceChoices.length <= 1) {
              commitPendingOffer(pendingOffer, {
                kind: "replace",
                targetId: pendingOffer.suggestedReplace.id,
              })
              return
            }
            setReplaceQuery("")
            setPickingReplace({ mode: "pullList", card: pendingOffer })
          },
        })
      }
    }
    if (deck) {
      items.push(whereItem(card, deck))
      if (deckCanReplace && card.slot?.kind === "extra") {
        const replaceLabel = card.slot.replaced
          ? translate("decks:pullList.replacesCard", { card: card.slot.replaced.name })
          : translate("decks:pullList.offerReplace")
        items.push({
          key: "replace",
          label: replaceLabel,
          accessibilityLabel: replaceLabel,
          tone: card.slot.replaced ? "tint" : "warn",
          dropdown: true,
          onPress: () => {
            setReplaceQuery("")
            setPickingReplace({ mode: "deck", card })
          },
        })
      }
    }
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
  const lastSlot = previewCard?.slot
  const lastDetails = previewCard
    ? joinParts([
        previewCard.setCode ? previewCard.setCode.toUpperCase() : "",
        previewCard.collectorNumber ? `#${previewCard.collectorNumber}` : "",
        previewCard.condition !== "NM"
          ? translate(`decks:cardScan.condition.${previewCard.condition}`)
          : "",
      ])
    : ""
  const slotStatus =
    lastSlot?.kind === "slot"
      ? translate("decks:cardScan.slot", {
          section: sectionLabel(lastSlot.section),
          nth: lastSlot.nth,
          of: lastSlot.of,
        })
      : undefined
  const previewBadge =
    pendingOffer && previewCard?.id === pendingOffer.id
      ? translate(
          pendingOffer.offerKind === "already"
            ? "decks:pullList.alreadyPulledBadge"
            : "decks:pullList.notOnListBadge",
        )
      : previewCard?.badge
  const lastCanPickPrinting = Boolean(previewCard && canEditPrinting(previewCard))
  const hasIntoOptions = Boolean(into && into.options.length > 0)

  return (
    <>
      <GestureHandlerRootView style={$screen}>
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
            LeftActionComponent={
              hasPokemonLanguagePicker ? (
                <TouchableOpacity
                  testID="card-scan-catalog-language"
                  accessibilityRole="button"
                  accessibilityLabel={joinParts([
                    translate("decks:cardScan.catalogLanguage"),
                    translate(
                      pokemonScanLanguage === "ja"
                        ? "decks:cardScan.catalogLanguageJa"
                        : "decks:cardScan.catalogLanguageEn",
                    ),
                  ])}
                  style={themed($headerLanguageButton)}
                  onPress={() => setChoosingCatalogLanguage(true)}
                >
                  <Text
                    size="sm"
                    weight="medium"
                    style={{
                      color:
                        pokemonScanLanguage === "ja" ? theme.colors.tint : theme.colors.textDim,
                    }}
                    tx={
                      pokemonScanLanguage === "ja"
                        ? "decks:cardScan.catalogLanguageJa"
                        : "decks:cardScan.catalogLanguageEn"
                    }
                  />
                  <Icon icon="chevronDown" size={14} color={theme.colors.tint} />
                </TouchableOpacity>
              ) : undefined
            }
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
                faceSignatures={Boolean(systemCaps.faceSignatures)}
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
                  style={[$overlay, { paddingBottom: Math.max(insets.bottom, spacing.xs) + 56 }]}
                  accessible={false}
                  onPress={addAnother}
                  accessibilityElementsHidden={reviewing}
                  importantForAccessibility={reviewing ? "no-hide-descendants" : "auto"}
                >
                  <View style={$topSpacer} />
                  {/* why: a tap on a disabled bar segment must not fall through and add another copy. */}
                  <View
                    style={$readout}
                    onStartShouldSetResponder={() => true}
                    onLayout={(event) => setReadoutRect(event.nativeEvent.layout)}
                  >
                    <View style={$sessionStrip}>
                      {into ? (
                        hasIntoOptions ? (
                          <TouchableOpacity
                            testID="card-scan-into"
                            accessibilityRole="button"
                            accessibilityLabel={into.title}
                            style={$sessionInto}
                            onPress={() => setChoosingInto(true)}
                          >
                            <Text
                              size="xs"
                              weight="medium"
                              numberOfLines={1}
                              style={[$onCamera, $sessionIntoText]}
                              text={into.title}
                            />
                            <Icon icon="chevronDown" size={14} color={theme.colors.tint} />
                          </TouchableOpacity>
                        ) : (
                          <View testID="card-scan-into" style={$sessionInto}>
                            <Text
                              size="xs"
                              weight="medium"
                              numberOfLines={1}
                              style={[$onCameraDim, $sessionIntoText]}
                              text={into.title}
                            />
                          </View>
                        )
                      ) : null}
                      <TouchableOpacity
                        testID="card-scan-review"
                        accessibilityRole="button"
                        accessibilityLabel={translate("decks:cardScan.review")}
                        accessibilityState={{ disabled: added.length === 0 }}
                        disabled={added.length === 0}
                        style={$sessionLogButton}
                        onPress={() => setReviewing(true)}
                      >
                        <Animated.View style={[$sessionLogPill, pulsingSession]}>
                          <Text
                            size="xs"
                            weight="medium"
                            numberOfLines={1}
                            style={[added.length > 0 ? $onCamera : $onCameraDim, $tabular]}
                            text={sessionStripSummary}
                          />
                          <Icon
                            icon="list"
                            size={14}
                            color={added.length > 0 ? theme.colors.tint : ON_CAMERA_DIM}
                          />
                        </Animated.View>
                      </TouchableOpacity>
                    </View>
                    {previewCard ? (
                      <View
                        style={$readoutMain}
                        onLayout={(event) => setReadoutRowY(event.nativeEvent.layout.y)}
                      >
                        <TouchableOpacity
                          testID="card-scan-preview"
                          accessibilityRole="button"
                          accessibilityLabel={cardConfidenceLabel(previewCard)}
                          onPress={() => {
                            if (lastCanPickPrinting)
                              setPickingPrinting({ card: effectiveScannedCard(previewCard) })
                            else setPreviewing(previewCard)
                          }}
                        >
                          <View
                            testID="card-scan-preview-thumb-border"
                            style={[
                              $previewThumbFrame,
                              confidenceBorderStyle(
                                previewCard.confidence ? previewCard.confidence.card : "green",
                                true,
                              ),
                            ]}
                          >
                            <View style={$previewThumbClip}>
                              {slidingOutImage ? (
                                <Animated.View style={[$previewThumbSlide, slideOutStyle]}>
                                  <CardImage
                                    game={game}
                                    source={slidingOutImage}
                                    compact
                                    style={$previewReadoutImage}
                                    accessibilityLabel={previewCard.name}
                                  />
                                </Animated.View>
                              ) : null}
                              <Animated.View style={[$previewThumbSlide, slideInStyle]}>
                                <CardImage
                                  game={game}
                                  source={previewCard.imageUrl}
                                  compact
                                  style={$previewReadoutImage}
                                  accessibilityLabel={previewCard.name}
                                />
                                <CardFinishOverlay
                                  finish={previewCard.finish}
                                  variant={
                                    lastPrinting
                                      ? copyVariant(lastPrinting, previewCard.finish)
                                      : undefined
                                  }
                                  width={PREVIEW_IMAGE.width}
                                  height={PREVIEW_IMAGE.height}
                                  badgeSize={22}
                                />
                              </Animated.View>
                            </View>
                          </View>
                        </TouchableOpacity>
                        <View style={$readoutRight}>
                          <TouchableOpacity
                            accessibilityRole="button"
                            accessibilityLabel={cardConfidenceLabel(previewCard)}
                            style={$readoutInfoRow}
                            onPress={() => {
                              if (lastCanPickPrinting)
                                setPickingPrinting({ card: effectiveScannedCard(previewCard) })
                              else setPreviewing(previewCard)
                            }}
                          >
                            <View style={$readoutText}>
                              <Text
                                size="sm"
                                weight="semiBold"
                                numberOfLines={2}
                                style={$onCamera}
                                text={cardLabel(previewCard)}
                              />
                              {lastDetails ||
                              slotStatus ||
                              lastSlot?.kind === "extra" ||
                              previewBadge ? (
                                <Text
                                  size="xs"
                                  numberOfLines={1}
                                  style={{ color: theme.colors.tint }}
                                >
                                  {joinParts([lastDetails, slotStatus])}
                                  {lastSlot?.kind === "extra" ? (
                                    <>
                                      {lastDetails ? separator("common:separator") : null}
                                      <Text
                                        size="xs"
                                        style={$onCameraWarn}
                                        tx="decks:cardScan.extra"
                                      />
                                    </>
                                  ) : previewBadge ? (
                                    <>
                                      {lastDetails || slotStatus
                                        ? separator("common:separator")
                                        : null}
                                      <Text
                                        size="xs"
                                        style={
                                          pendingOffer && previewCard.id === pendingOffer.id
                                            ? $onCameraWarn
                                            : { color: theme.colors.tint }
                                        }
                                        text={previewBadge}
                                      />
                                    </>
                                  ) : null}
                                </Text>
                              ) : null}
                              {previewCard.state !== "added" ? (
                                <Text
                                  size="xs"
                                  style={$onCameraDim}
                                  tx={`decks:cardScan.state.${previewCard.state}`}
                                />
                              ) : null}
                            </View>
                            {previewCard.retailCents !== undefined && !lastSlot ? (
                              <Text
                                size="sm"
                                weight="semiBold"
                                style={[$onCamera, $tabular, $readoutPrice]}
                                text={formatCurrency(previewCard.retailCents, "USD")}
                              />
                            ) : null}
                            {lastCanPickPrinting ? (
                              <Icon icon="forward" size={16} color={ON_CAMERA_DIM} />
                            ) : null}
                          </TouchableOpacity>
                          <LastCardBar items={barItems(previewCard)} />
                        </View>
                      </View>
                    ) : (
                      <View
                        style={$readoutEmptyRow}
                        onLayout={(event) => setReadoutRowY(event.nativeEvent.layout.y)}
                      >
                        <Text
                          size="sm"
                          style={[$onCameraDim, $readoutText]}
                          tx={
                            onMatchScan
                              ? "decks:pullList.scanPrompt"
                              : onScanPrinting
                                ? "decks:collection.emptySession"
                                : "decks:cardScan.empty"
                          }
                        />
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
                          {catalogUnavailable ? (
                            catalogSync.offline ? (
                              <Text
                                testID="card-scan-catalog-offline"
                                size="sm"
                                numberOfLines={2}
                                style={$hint}
                                tx="decks:cardScan.catalogOffline"
                              />
                            ) : (
                              <TouchableOpacity
                                testID="card-scan-catalog-retry"
                                accessibilityRole="button"
                                style={[$samePill, { borderColor: CAMERA_WARN }]}
                                hitSlop={PILL_HIT_SLOP}
                                onPress={catalogSync.retry}
                              >
                                <Text
                                  size="sm"
                                  weight="medium"
                                  numberOfLines={1}
                                  style={{ color: CAMERA_WARN }}
                                  tx="decks:cardScan.catalogRetry"
                                />
                              </TouchableOpacity>
                            )
                          ) : catalogLoading ? (
                            <Text
                              testID="card-scan-catalog-loading"
                              size="sm"
                              numberOfLines={2}
                              style={$hint}
                              tx="decks:cardScan.loading"
                            />
                          ) : typeof status === "object" && "feedback" in status ? (
                            <TouchableOpacity
                              testID="card-scan-match-feedback"
                              accessibilityRole="button"
                              style={[
                                $samePill,
                                {
                                  borderColor:
                                    status.tone === "matched"
                                      ? theme.colors.tint
                                      : status.tone === "already"
                                        ? CAMERA_WARN
                                        : ON_CAMERA_DIM,
                                },
                              ]}
                              hitSlop={PILL_HIT_SLOP}
                              onPress={addAnother}
                            >
                              {status.tone === "matched" ? (
                                <Icon icon="check" size={14} color={theme.colors.tint} />
                              ) : null}
                              <Text
                                size="sm"
                                weight="medium"
                                numberOfLines={1}
                                style={{
                                  color:
                                    status.tone === "matched"
                                      ? theme.colors.tint
                                      : status.tone === "already"
                                        ? CAMERA_WARN
                                        : ON_CAMERA,
                                }}
                                text={status.feedback}
                              />
                            </TouchableOpacity>
                          ) : pausedOnSame ? (
                            <TouchableOpacity
                              testID="card-scan-same-pill"
                              accessibilityRole="button"
                              style={[$samePill, { borderColor: theme.colors.tint }]}
                              hitSlop={PILL_HIT_SLOP}
                              onPress={addAnother}
                            >
                              <Icon icon="check" size={14} color={theme.colors.tint} />
                              <Text
                                size="sm"
                                weight="medium"
                                numberOfLines={1}
                                style={{ color: theme.colors.tint }}
                                text={statusText(status)}
                              />
                            </TouchableOpacity>
                          ) : showLanguageHint && showJaOption && catalogGame === game ? (
                            <TouchableOpacity
                              testID="card-scan-language-hint"
                              accessibilityRole="button"
                              style={[$samePill, { borderColor: theme.colors.tint }]}
                              hitSlop={PILL_HIT_SLOP}
                              onPress={() => {
                                if (jaBothReady) {
                                  applyPokemonScanLanguage("ja")
                                } else {
                                  dismissLanguageMismatchHint(languageHintState.current)
                                  setShowLanguageHint(false)
                                  setChoosingCatalogLanguage(true)
                                }
                              }}
                            >
                              <Text
                                size="sm"
                                weight="medium"
                                numberOfLines={1}
                                style={{ color: theme.colors.tint }}
                                tx="decks:cardScan.switchToJapaneseHint"
                              />
                            </TouchableOpacity>
                          ) : showChineseHint && hasPokemonLanguagePicker ? (
                            <Text
                              testID="card-scan-chinese-hint"
                              size="sm"
                              numberOfLines={2}
                              style={$hint}
                              tx="decks:cardScan.chineseComingSoonHint"
                            />
                          ) : (
                            <Text
                              size="sm"
                              numberOfLines={2}
                              style={$hint}
                              text={statusText(status)}
                            />
                          )}
                        </View>
                        {(pausedOnSame ||
                          (typeof status === "object" &&
                            "alreadyInDeck" in status &&
                            last !== undefined &&
                            status.alreadyInDeck === last.name)) &&
                        last &&
                        (last.confidence?.printing === "amber" ||
                          last.confidence?.printing === "red") ? (
                          <View
                            testID="card-scan-collector-guide"
                            pointerEvents="box-none"
                            style={[
                              $collectorGuideWrap,
                              cardUpsideDown ? $collectorGuideTop : $collectorGuideBottom,
                            ]}
                          >
                            <View style={$inFrameCueRow}>
                              <View style={$inFrameCuePill} pointerEvents="none">
                                <Text
                                  size="xs"
                                  weight="semiBold"
                                  style={$inFrameCueText}
                                  tx={
                                    cardTooFar
                                      ? "decks:cardScan.moveCloserForSet"
                                      : "decks:cardScan.holdForSet"
                                  }
                                />
                              </View>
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
                            </View>
                            <View style={$collectorGuideBox} pointerEvents="none" />
                          </View>
                        ) : !pausedOnSame && cardTooFar ? (
                          <View
                            testID="card-scan-distance-cue"
                            pointerEvents="none"
                            style={$distanceCueWrap}
                          >
                            <View style={$inFrameCuePill}>
                              <Text
                                size="xs"
                                weight="semiBold"
                                style={$inFrameCueText}
                                tx="decks:cardScan.moveCloserForSet"
                              />
                            </View>
                          </View>
                        ) : null}
                      </Animated.View>
                    ) : null}
                  </View>
                  <View style={$spacer} />
                </Pressable>
              </GestureDetector>
              {showPrereleaseHud && frame && !reviewing ? (
                <ScanRail
                  frame={frame}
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
                  onSettings={() => setSettingsSheet("defaults")}
                />
              ) : null}
              {flight && frame && readoutRect ? (
                <ScanFlight
                  key={flight.id}
                  name={flight.name}
                  imageUrl={flight.imageUrl}
                  from={flight.from ?? frame}
                  to={{
                    x: readoutRect.x + READOUT_PADDING + PREVIEW_INSET,
                    y: readoutRect.y + readoutRowY + spacing.xs + PREVIEW_INSET,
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
              </View>
              <List
                testID="card-scan-review-list"
                style={$screen}
                data={added}
                extraData={openSwipeId}
                keyExtractor={(card) => `${card.id}`}
                estimatedItemSize={REVIEW_ROW_HEIGHT}
                renderItem={({ item }) => {
                  const editable = canEditPrinting(item)
                  const replacedLabel =
                    item.slot?.kind === "extra" && item.slot.replaced
                      ? translate("decks:pullList.replacesCard", {
                          card: item.slot.replaced.name,
                        })
                      : ""
                  const detail = joinParts([
                    item.setCode ? item.setCode.toUpperCase() : "",
                    item.collectorNumber ? `#${item.collectorNumber}` : "",
                    finishLabelFor(item),
                    item.condition !== "NM"
                      ? translate(`decks:cardScan.condition.${item.condition}`)
                      : "",
                    editsLanguage ? item.language.toUpperCase() : "",
                    item.badge ?? replacedLabel,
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
                          accessibilityLabel={cardConfidenceLabel(item)}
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
                            if (editable) setPickingPrinting({ card: effectiveScannedCard(item) })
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
                          <View style={$addedName}>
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
                          {item.retailCents !== undefined ? (
                            <Text
                              size="sm"
                              weight="medium"
                              style={$tabular}
                              text={formatCurrency(item.retailCents, "USD")}
                            />
                          ) : null}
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
                                setPickingPrinting({ card: effectiveScannedCard(target) })
                              }}
                            >
                              <Text size="sm" weight="medium" tx="decks:cardScan.editPrinting" />
                            </TouchableOpacity>
                          ) : null}
                          {removeCard ? (
                            <>
                              <TouchableOpacity
                                accessibilityRole="button"
                                style={themed($reviewPopoverAction)}
                                onPress={() => {
                                  setReviewMenu(undefined)
                                  setFixing(target)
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
              <Text
                size="sm"
                tone="dim"
                text={joinParts([
                  previewing.setCode ? previewing.setCode.toUpperCase() : "",
                  previewing.collectorNumber ? `#${previewing.collectorNumber}` : "",
                  finishLabelFor(previewing),
                  previewing.condition,
                  previewing.language.toUpperCase(),
                  previewing.retailCents !== undefined
                    ? formatCurrency(previewing.retailCents, "USD")
                    : "",
                ])}
              />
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
      {fixing ? (
        <DialogCard
          visible
          onClose={() => {
            finishActivePrompt(fixing.id, "card", "dismissed")
            setFixing(undefined)
          }}
          dialogTestID="card-scan-alternates"
          backdropAccessibilityLabel={translate("common:close")}
        >
          <Text preset="subheading" tx="decks:cardScan.whichCard" />
          <View style={$alternates}>
            {fixing.alternates.map((name, index) => (
              <Button
                key={name}
                text={name}
                onPress={() => {
                  finishActivePrompt(fixing.id, "card", "changed", index + 1)
                  correct(fixing, name)
                }}
              />
            ))}
            <Button
              tx="decks:cardScan.removeIt"
              onPress={() => {
                finishActivePrompt(fixing.id, "card", "changed")
                correct(fixing)
              }}
            />
          </View>
        </DialogCard>
      ) : null}
      {pickingFinish ? (
        <>
          <Pressable
            testID="card-scan-finish-backdrop"
            style={$reviewMenuScrim}
            accessibilityRole="button"
            accessibilityLabel={translate("common:close")}
            onPress={() => {
              finishActivePrompt(pickingFinish.id, "finish", "dismissed")
              setPickingFinish(undefined)
            }}
          />
          <Animated.View
            testID="card-scan-finish-sheet"
            entering={reducedMotion ? undefined : FadeIn.duration(140)}
            exiting={reducedMotion ? undefined : FadeOut.duration(110)}
            style={[
              themed($reviewPopover),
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
                  copyVariant(pickingFinishInfo.printing, pickingFinish.finish)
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
                      const rawTarget =
                        addedRef.current.find((item) => item.id === pickingFinish.id) ??
                        (pendingOfferRef.current?.id === pickingFinish.id
                          ? pendingOfferRef.current
                          : undefined)
                      setPickingFinish(undefined)
                      if (!rawTarget) return
                      const target = effectiveScannedCard(rawTarget)
                      finishActivePrompt(
                        target.id,
                        "finish",
                        choice.finish === target.finish &&
                          choice.printing.printingId === target.printingId
                          ? "confirmed"
                          : "changed",
                        index + 1,
                      )
                      const nextPrice = lookupPrintingPrice(
                        localizedCatalogGame(game, target.language),
                        choice.printing.printingId,
                        choice.finish,
                        target.condition,
                      )
                      editCard(target, {
                        printing: choice.printing,
                        finish: choice.finish,
                        condition: target.condition,
                        language: target.language,
                        retailCents: nextPrice.retailCents,
                        buylistCents: nextPrice.buylistCents,
                        confirmed: { finish: true },
                        manual: { finish: true },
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
                      {price.retailCents !== undefined ? (
                        <Text
                          size="xs"
                          tone="dim"
                          style={$tabular}
                          text={formatCurrency(price.retailCents, "USD")}
                        />
                      ) : null}
                      {selected ? <Icon icon="check" size={14} color={theme.colors.tint} /> : null}
                    </View>
                  </TouchableOpacity>
                )
              })}
            </ScrollView>
          </Animated.View>
        </>
      ) : null}
      {pickingPrinting ? (
        <PrintingPickerSheet
          visible
          game={localizedCatalogGame(game, pickingPrinting.card.language)}
          cardName={pickingPrinting.card.name}
          cardId={pickingPrinting.card.cardId}
          selectedPrintingId={pickingPrinting.card.printingId}
          likelyPrintingIds={pickingPrinting.likely}
          initialFinish={pickingPrinting.card.finish}
          initialCondition={pickingPrinting.card.condition}
          commitOnSelect
          onPick={pickPrinting}
          onClose={closePrintingPicker}
        />
      ) : null}
      {onGameChange && scannableSystems.length > 1 ? (
        <DeckActionsSheet
          testID="card-scan-system-sheet"
          visible={choosingGame}
          actions={scannableSystems.map((id) => ({
            id: `scan-system-${id}`,
            label: collectionGameLabel(id),
            selected: id === game,
            onPress: () => {
              if (id !== game) pendingGame.current = id
              setChoosingGame(false)
              onGamePickerClosed?.()
            },
          }))}
          onClose={() => {
            setChoosingGame(false)
            onGamePickerClosed?.()
          }}
          onDismissed={() => {
            const next = pendingGame.current
            pendingGame.current = undefined
            if (next) switchGame(next)
          }}
        />
      ) : null}
      {hasPokemonLanguagePicker ? (
        <DeckActionsSheet
          testID="card-scan-catalog-language-sheet"
          visible={choosingCatalogLanguage}
          header={<Text preset="subheading" tx="decks:cardScan.catalogLanguage" />}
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
          onClose={() => setChoosingCatalogLanguage(false)}
        />
      ) : null}
      {into ? (
        <DeckActionsSheet
          testID="card-scan-into-sheet"
          visible={choosingInto}
          actions={into.options.map((option) => ({
            ...option,
            onPress: () => {
              setChoosingInto(false)
              option.onPress()
            },
          }))}
          onClose={() => setChoosingInto(false)}
        />
      ) : null}
      <Sheet
        visible={Boolean(settingsSheet)}
        onClose={() => setSettingsSheet(undefined)}
        testID="card-scan-settings-sheet"
      >
        <View style={themed($scanSheet)}>
          {settingsSheet === "setLock" ? (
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
              choosesCopy={Boolean(onScanPrinting || (onMatchScan && onUpdatePrinting) || deck)}
              deck={deck}
              finishes={gameFinishes}
              finish={finish}
              condition={condition}
              setLock={setLock}
              onFinish={(next) => {
                setFinish(next)
                setFinishLocked(next !== "nonfoil")
              }}
              onCondition={setCondition}
              onSetLock={() => {
                setSetLockDraft(setLock)
                setSettingsSheet("setLock")
              }}
            />
          )}
        </View>
      </Sheet>
      {pickingLanguage ? (
        <>
          <Pressable
            testID="card-scan-language-backdrop"
            style={$reviewMenuScrim}
            accessibilityRole="button"
            accessibilityLabel={translate("common:close")}
            onPress={() => setPickingLanguage(undefined)}
          />
          <Animated.View
            testID="card-scan-language-sheet"
            entering={reducedMotion ? undefined : FadeIn.duration(140)}
            exiting={reducedMotion ? undefined : FadeOut.duration(110)}
            style={[
              themed($reviewPopover),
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
              {COLLECTOR_LANGUAGES.map((code) => {
                const selected = code === pickingLanguage.language
                return (
                  <TouchableOpacity
                    key={code}
                    testID={`scan-language-${code}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    style={[themed($reviewPopoverAction), $barPopoverRow]}
                    onPress={() => {
                      const rawTarget =
                        addedRef.current.find((item) => item.id === pickingLanguage.id) ??
                        (pendingOfferRef.current?.id === pickingLanguage.id
                          ? pendingOfferRef.current
                          : undefined)
                      setPickingLanguage(undefined)
                      if (!rawTarget) return
                      const target = effectiveScannedCard(rawTarget)
                      editCopy(target, { language: code })
                    }}
                  >
                    <Text
                      size="sm"
                      weight={selected ? "semiBold" : "medium"}
                      style={selected ? { color: theme.colors.tint } : undefined}
                      text={code.toUpperCase()}
                    />
                    {selected ? <Icon icon="check" size={14} color={theme.colors.tint} /> : null}
                  </TouchableOpacity>
                )
              })}
            </ScrollView>
          </Animated.View>
        </>
      ) : null}
      {pickingReplace ? (
        <Sheet
          visible
          testID="card-scan-replace-sheet"
          onClose={() => {
            setPickingReplace(undefined)
            setReplaceQuery("")
          }}
        >
          {(() => {
            const rawTargets =
              pickingReplace.mode === "pullList"
                ? (replaceTargets?.(pickingReplace.card.name) ?? [])
                : (deck?.replaceTargets?.(pickingReplace.card.name) ?? [])
            const suggestedId =
              pickingReplace.mode === "pullList"
                ? pickingReplace.card.suggestedReplace?.id
                : undefined
            const orderedTargets = suggestedId
              ? [
                  ...rawTargets.filter((target) => target.id === suggestedId),
                  ...rawTargets.filter((target) => target.id !== suggestedId),
                ]
              : rawTargets
            const q = replaceQuery.trim().toLowerCase()
            const filteredTargets = q
              ? orderedTargets.filter(
                  (target) =>
                    target.name.toLowerCase().includes(q) ||
                    (target.detail?.toLowerCase().includes(q) ?? false),
                )
              : orderedTargets
            const currentReplacedName =
              pickingReplace.mode === "deck" && pickingReplace.card.slot?.kind === "extra"
                ? pickingReplace.card.slot.replaced?.name
                : undefined
            return (
              <View style={themed($scanSheet)}>
                <Text preset="subheading" tx="decks:pullList.replaceWhichTitle" />
                <Text
                  size="sm"
                  tone="dim"
                  text={translate("decks:pullList.replaceWhichSubtitle", {
                    card: pickingReplace.card.name,
                  })}
                />
                {orderedTargets.length > 6 ? (
                  <TextField
                    testID="card-scan-replace-search"
                    value={replaceQuery}
                    onChangeText={setReplaceQuery}
                    placeholder={translate("decks:pullList.searchPlaceholder")}
                    autoCorrect={false}
                  />
                ) : null}
                {currentReplacedName && deck?.replaceExtra ? (
                  <Button
                    testID="card-scan-replace-clear"
                    tx="decks:pullList.keepAsAddition"
                    onPress={() => {
                      const moved = deck.replaceExtra?.(pickingReplace.card.id, undefined)
                      setPickingReplace(undefined)
                      setReplaceQuery("")
                      if (!moved) return
                      if ("error" in moved) {
                        if (moved.slot) updateCard(pickingReplace.card.id, { slot: moved.slot })
                        setStatus({ error: moved.error })
                        return
                      }
                      updateCard(pickingReplace.card.id, { slot: moved })
                    }}
                  />
                ) : null}
                <View style={[$replaceListBox, { maxHeight: Math.min(340, screenHeight * 0.48) }]}>
                  <List
                    testID="card-scan-replace-list"
                    data={filteredTargets}
                    keyExtractor={(item) => item.id}
                    estimatedItemSize={56}
                    ListEmptyComponent={
                      <View style={$replaceEmpty}>
                        <Text size="sm" tone="dim" tx="decks:pullList.noMatches" />
                      </View>
                    }
                    renderItem={({ item: target }) => (
                      <TouchableOpacity
                        testID={`card-scan-replace-target-${target.id}`}
                        accessibilityRole="button"
                        accessibilityLabel={joinParts([target.name, target.detail])}
                        style={themed($replaceTargetRow)}
                        onPress={() => {
                          if (pickingReplace.mode === "pullList") {
                            const offer = pickingReplace.card
                            setPickingReplace(undefined)
                            setReplaceQuery("")
                            commitPendingOffer(offer, { kind: "replace", targetId: target.id })
                            return
                          }
                          const moved = deck?.replaceExtra?.(pickingReplace.card.id, target.id)
                          setPickingReplace(undefined)
                          setReplaceQuery("")
                          if (!moved) return
                          if ("error" in moved) {
                            if (moved.slot) updateCard(pickingReplace.card.id, { slot: moved.slot })
                            setStatus({ error: moved.error })
                            return
                          }
                          updateCard(pickingReplace.card.id, { slot: moved })
                          const heldName = scanFrameName(scanState.current.held)
                          setStatus(heldName ? heldCardStatus(heldName) : "looking")
                        }}
                      >
                        <CardImage
                          game={game}
                          source={target.imageUrl}
                          compact
                          style={$replaceThumb}
                          accessibilityLabel={target.name}
                        />
                        <View style={$addedName}>
                          <Text size="sm" weight="medium" numberOfLines={1} text={target.name} />
                          {target.detail ? (
                            <Text size="xs" tone="dim" numberOfLines={1} text={target.detail} />
                          ) : null}
                        </View>
                      </TouchableOpacity>
                    )}
                  />
                </View>
              </View>
            )
          })()}
        </Sheet>
      ) : null}
    </>
  )
}

const $screen: ViewStyle = { flex: 1 }
const $onCamera: TextStyle = { color: ON_CAMERA }
const $onCameraDim: TextStyle = { color: ON_CAMERA_DIM }
const $onCameraWarn: TextStyle = { color: CAMERA_WARN }
const $tabular: TextStyle = { fontVariant: ["tabular-nums"] }
const $overlay: ViewStyle = { ...StyleSheet.absoluteFill, gap: spacing.xs }
const $topSpacer: ViewStyle = { flex: 0.35 }
const $spacer: ViewStyle = { flex: 1 }
const $headerLanguageButton: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xxxs,
  height: "100%",
  paddingStart: spacing.md,
  paddingEnd: spacing.xs,
})
const $readout: ViewStyle = {
  marginHorizontal: spacing.sm,
  borderRadius: radius.lg,
  overflow: "hidden",
  backgroundColor: CAMERA_BACKING,
}
const $sessionStrip: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.sm,
  minHeight: 38,
  paddingHorizontal: READOUT_PADDING,
  backgroundColor: "rgba(0,0,0,0.26)",
  borderBottomWidth: StyleSheet.hairlineWidth,
  borderBottomColor: CAMERA_HAIRLINE,
}
const $sessionInto: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xxs,
  flexShrink: 1,
  minWidth: 0,
  minHeight: 38,
}
const $sessionIntoText: TextStyle = { flexShrink: 1 }
const $sessionLogButton: ViewStyle = {
  marginStart: "auto",
  flexShrink: 0,
  minHeight: 38,
  justifyContent: "center",
}
const $sessionLogPill: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: 6,
  paddingHorizontal: 6,
  paddingVertical: 4,
  borderRadius: radius.full,
}
const $readoutEmptyRow: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "center",
  minHeight: PREVIEW_IMAGE.height + 2 * PREVIEW_INSET + spacing.xs + READOUT_PADDING,
  paddingHorizontal: READOUT_PADDING,
}
const $readoutMain: ViewStyle = {
  flexDirection: "row",
  alignItems: "stretch",
  gap: spacing.sm,
  paddingHorizontal: READOUT_PADDING,
  paddingTop: spacing.xs,
  paddingBottom: READOUT_PADDING,
}
const $readoutRight: ViewStyle = {
  flex: 1,
  minWidth: 0,
  justifyContent: "space-between",
}
const $readoutInfoRow: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
}
const $readoutImage: ImageStyle = READOUT_IMAGE
const $previewReadoutImage: ImageStyle = PREVIEW_IMAGE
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
const $previewThumbSlide: ViewStyle = {
  position: "absolute",
  top: 0,
  start: 0,
  width: PREVIEW_IMAGE.width,
  height: PREVIEW_IMAGE.height,
}
const $readoutText: ViewStyle = { flex: 1, minWidth: 0, gap: 2 }
const $readoutPrice: TextStyle = { flexShrink: 0 }
const $hintSlot: ViewStyle = {
  alignItems: "center",
  justifyContent: "center",
  paddingTop: spacing.xs,
  paddingHorizontal: spacing.sm,
}
const $hint: TextStyle = {
  color: ON_CAMERA,
  textAlign: "center",
  paddingHorizontal: spacing.xs,
  textShadowColor: "rgba(0,0,0,0.75)",
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 4,
}
const $samePill: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: 6,
  paddingHorizontal: spacing.sm,
  paddingVertical: 6,
  borderRadius: radius.full,
  borderWidth: 1,
  backgroundColor: CAMERA_BACKING,
}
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
const $distanceCueWrap: ViewStyle = {
  flex: 1,
  alignItems: "center",
  justifyContent: "center",
  paddingHorizontal: spacing.sm,
}
const $inFrameCuePill: ViewStyle = {
  backgroundColor: "rgba(0,0,0,0.72)",
  borderWidth: 1,
  borderColor: CAMERA_WARN,
  borderRadius: radius.full,
  paddingHorizontal: spacing.sm,
  paddingVertical: 4,
}
const $inFrameCueText: TextStyle = {
  color: CAMERA_WARN,
  textAlign: "center",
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
const $replaceListBox: ViewStyle = { minHeight: 60 }
const $replaceEmpty: ViewStyle = { paddingVertical: spacing.md, alignItems: "center" }
const $replaceTargetRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 54,
  paddingVertical: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $replaceThumb: ImageStyle = { width: 28, height: 39 }
