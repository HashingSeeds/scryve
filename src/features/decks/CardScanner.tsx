import { type RefObject, useEffect, useMemo, useRef, useState } from "react"
import {
  AppState,
  BackHandler,
  Linking,
  Modal,
  Platform,
  Pressable,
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
import { $sizeStyles, Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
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
import { formatCurrency, joinParts, separator } from "@/i18n/format"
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
  ScanLanguageSheet,
  ScanRail,
  ScanZoomControl,
  type ScanDeck,
} from "./ScanControls"
import { createScanDiagnostics, type ScanDiagnostics } from "./scanDiagnostics"
import { SCAN_FLIGHT_MS, ScanFlight } from "./ScanFlight"
import { readScanFrame, type CardCertainty, type PrintingCertainty } from "./scanFrame"
import type { PrintingEvidence } from "./scanReconcile"
import {
  holdCameraAdd,
  holdCorrection,
  IN_FRAME_UPGRADE_WINDOW_MS,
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
  symbolOnly?: boolean
  state: "adding" | "retrying" | "added" | "failed"
}
type CameraAddTally = {
  card: CardCertainty
  printing: PrintingCertainty
  viablePrintings: readonly string[]
  ambiguousAtAdd: boolean
  printingEdited: boolean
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
const HIT_THRESHOLD_CENTS = 500
const BIG_HIT_THRESHOLD_CENTS = 2000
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

function offersPrintingReview() {
  return __DEV__ && process.env.EXPO_PUBLIC_SCAN_PRINTING_REVIEW !== "off"
}

function statusText(status: ScanStatus) {
  if (typeof status === "object") {
    if ("error" in status) return status.error
    if ("feedback" in status) return status.feedback
    return translate("decks:cardScan.alreadyInDeck", { card: status.alreadyInDeck })
  }
  return translate(`decks:cardScan.${status}`)
}

const FRAME_WIDTH = 0.72
const FRAME_FLASH_MS = 400
const SESSION_PULSE_DELAY_MS = Math.round(SCAN_FLIGHT_MS * 0.65)
const READOUT_PADDING = 10
const PILL_HIT_SLOP = { top: spacing.xs, bottom: spacing.xs }
const READOUT_IMAGE = { width: 50, height: 70 }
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
  removeCard?: (name: string, scanId?: number) => void
  restoreCard?: (scanId: number) => boolean | void
  onRead?: (scan: CardScan, match: string | undefined) => void
  onScanPrinting?: (scan: ScannedPrintingPayload) => void
  onMatchScan?: (scan: ScannedPrintingPayload) => ScanMatchFeedback
  onUpdatePrinting?: (id: number, update: ScannedPrintingUpdate) => boolean | void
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
  const [reviewing, setReviewing] = useState(false)
  const [openSwipeId, setOpenSwipeId] = useState<number>()
  const [reviewMenu, setReviewMenu] = useState<{ card: ScannedCard; x: number; y: number }>()
  const [reviewSheetBounds, setReviewSheetBounds] = useState({ width: 0, height: 0 })
  const [reviewPopoverHeight, setReviewPopoverHeight] = useState(168)
  const reviewSheetRef = useRef<View>(null)
  useEffect(() => {
    if (!reviewing) return
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (pickingPrinting || previewing || fixing) return false
      if (reviewMenu) {
        setReviewMenu(undefined)
        return true
      }
      setOpenSwipeId(undefined)
      setReviewing(false)
      return true
    })
    return () => sub.remove()
  }, [reviewing, reviewMenu, pickingPrinting, previewing, fixing])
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
  const unmatchedSymbolScans = useRef(new Map<number, Omit<ScannedCard, "id" | "state">>())
  const settleLookup = useRef(new Map<number, (result: ScannedCardAdd) => void>())
  const retries = useRef(new Map<number, number>())
  const retryTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>())
  // why: one entry per camera add, so the held card's repeat frames update it instead of counting again.
  const cameraAdds = useRef(new Map<number, CameraAddTally>())
  const reviewTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const scanningRef = useRef(false)
  const printingEditRevision = useRef(new Map<number, number>())
  const pendingEdits = useRef(new Map<number, Partial<ScannedCard>>())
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
  const { width: screenWidth, fontScale } = useWindowDimensions()
  const reducedMotion = useReducedMotion()
  const [readoutRect, setReadoutRect] = useState<LayoutRectangle>()
  const [readoutRowLayout, setReadoutRowLayout] = useState<{ y: number; height: number }>({
    y: 0,
    height: 0,
  })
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
      clearTimeout(reviewTimer.current)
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
        matchedScanIds.current.add(id)
        unmatchedSymbolScans.current.delete(id)
        scanHaptic("added")
        const matchedScanned: ScannedCard = {
          ...card,
          ...(symbolOnly ? { symbolOnly: true } : {}),
          id,
          state: "added",
        }
        setAdded((current) => [matchedScanned, ...current])
        confirm(matchedScanned)
        lookups.current.set(id, Promise.resolve({ imageUrl: card.imageUrl }))
        return id
      }
      if (symbolOnly) unmatchedSymbolScans.current.set(id, card)
      scanHaptic("skipped")
      return undefined
    }
    const scanned: ScannedCard = {
      ...card,
      id,
      state: onScanPrinting ? "added" : "adding",
    }
    const priceCents = card.retailCents ?? 0
    scanHaptic(
      priceCents >= BIG_HIT_THRESHOLD_CENTS
        ? "bigHit"
        : priceCents >= HIT_THRESHOLD_CENTS
          ? "hit"
          : "added",
    )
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
    const noteRefined = () => {
      const tally = cameraAdds.current.get(last.id)
      if (!tally || !refined) return
      if (refined.printing === "confirmed") tally.printing = "confirmed"
      else tally.viablePrintings = refined.viablePrintings
    }
    const confirmedPrinting = refined?.printing === "confirmed" || next.evidence === "setAndNumber"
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
        matchedScanIds.current.add(id)
        scanHaptic("added")
        const matchedScanned: ScannedCard = {
          ...upgradedCard,
          symbolOnly: undefined,
          id,
          state: "added",
        }
        setAdded((current) => [matchedScanned, ...current])
        confirm(matchedScanned)
        lookups.current.set(id, Promise.resolve({ imageUrl: upgradedCard.imageUrl }))
        holdCameraAdd(scan, scan.held ?? scan.lastFrameKey ?? last.name, id)
        return
      }
      scanHaptic("skipped")
    }
    if (!change && !language) {
      scan.lastAccepted = next
      noteRefined()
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
      scan.lastAccepted = next
      noteRefined()
      if (matchedScanIds.current.has(last.id)) {
        updateCard(last.id, {
          ...scannerUpdate,
          ...(confirmedPrinting ? { symbolOnly: undefined } : {}),
        })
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
      Object.assign(queued, scannerUpdate)
      updateCard(last.id, scannerUpdate)
      scan.lastAccepted = next
      noteRefined()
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
        noteRefined()
        return updateCard(last.id, scannerUpdate)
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
        language: bottomHint.language ?? defaultCatalogLanguage,
        imageUrl: resolved.printing?.smallImageUrl ?? resolved.printing?.imageUrl,
        retailCents: resolved.price.retailCents,
        buylistCents: resolved.price.buylistCents,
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
    })
    clearTimeout(reviewTimer.current)
    if (offersPrintingReview() && onUpdatePrinting)
      reviewTimer.current = setTimeout(
        () => void offerPrintingReview(scanId),
        IN_FRAME_UPGRADE_WINDOW_MS,
      )
  }

  async function offerPrintingReview(id: number) {
    // why: a refinement waits for the deck add to settle before it counts, so the tally can still say ambiguous until then.
    await Promise.all(corrections.current)
    const tally = cameraAdds.current.get(id)
    const card = addedRef.current.find((item) => item.id === id)
    if (!tally || !card?.printingId || card.state === "failed") return
    if (closingRef.current || !scanningRef.current) return
    // why: a newer add, a manual edit, a +1 copy, or a set lock change all clear or replace the last accepted card.
    const last = scanState.current.lastAccepted
    if (last?.id !== id || !last.printingId) return
    if (tally.card !== "confirmed" || tally.printing !== "ambiguous" || tally.printingEdited) return
    // why: addedRef catches up in an effect, so a refinement just before the deadline is only in the session's lastAccepted yet.
    const current = last.printingId
    // why: frames already queued behind this one run before the render that pauses the camera, and one could add a card the player never saw.
    scanningRef.current = false
    setPickingPrinting({
      card,
      likely: [current, ...tally.viablePrintings.filter((printingId) => printingId !== current)],
    })
  }

  function pickPrinting(pick: PrintingPickResult) {
    if (!pickingPrinting) return
    const { card, likely } = pickingPrinting
    setPickingPrinting(undefined)
    // why: a refinement that settled after the picker opened changed the row, so the edit compares against what is shown now.
    const target = addedRef.current.find((item) => item.id === card.id)
    if (!target) return
    const picked = pick.printing.printingId
    if (likely) {
      const rank = likely.indexOf(picked) + 1
      captureAnalytics("card_scan_printing_review", {
        system: game,
        review: picked === target.printingId ? "confirmed" : "changed",
        candidate_count: likely.length,
        ...(rank > 0 && { rank }),
      })
    }
    editCard(target, { ...pick, language: target.language })
  }

  function closePrintingPicker() {
    if (pickingPrinting?.likely)
      captureAnalytics("card_scan_printing_review", {
        system: game,
        review: "dismissed",
        candidate_count: pickingPrinting.likely.length,
      })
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
    releaseHeld(scanState.current)
    diagnostics.noteRepeatTap()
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
    if (scanState.current.lastAccepted?.id === target.id) scanState.current.lastAccepted = undefined
    const revision = (printingEditRevision.current.get(target.id) ?? 0) + 1
    printingEditRevision.current.set(target.id, revision)
    const change = {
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
    }
    const queued = waiting.current.find((item) => item.id === target.id)
    if (queued) {
      pendingEdits.current.delete(target.id)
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
    })
  }

  // why: +1 on the bar adds the card just scanned again without holding it back in the frame.
  function addCopy(card: ScannedCard) {
    const { id, state: _state, symbolOnly, ...copy } = card
    const pendingEdit = pendingEdits.current.get(id)
    // why: an edit still waiting on the first add is the printing the player chose, so the copy takes it.
    accept(
      { ...copy, ...pendingEdit },
      { explicitRepeat: true, ...(symbolOnly && !pendingEdit ? { symbolOnly: true } : {}) },
    )
    // why: the copy repeats a card already confirmed, so later frames must not refine its finish or printing.
    scanState.current.lastAccepted = undefined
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
    } else if (currentCard.state === "failed") {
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
      next.splice(Math.min(pending.index, next.length), 0, pending.card)
      return next
    })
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
    clearTimeout(reviewTimer.current)
    setClosing(true)
    await Promise.all(corrections.current)
    await addWaitingCards()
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
  requestCloseRef.current = () => void close()

  const canAsk = permission?.canAskAgain !== false
  const last = added[0]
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
    () => finishChoicesFor(last),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      showPrereleaseHud,
      game,
      last?.printingId,
      last?.language,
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
    return showPrereleaseHud && (Boolean(onUpdatePrinting) || card.state !== "added")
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
              if ("error" in moved) return setStatus(moved)
              updateCard(card.id, { slot: moved })
              const heldName = scanFrameName(scanState.current.held)
              setStatus(heldName ? heldCardStatus(heldName) : "looking")
            }
          : undefined,
    }
  }

  function barItems(card: ScannedCard): ScanBarItem[] {
    const editsCopy = Boolean((onScanPrinting || deck) && onUpdatePrinting && lastPrinting)
    const activeVariant = lastPrinting && copyVariant(lastPrinting, card.finish)
    const items: ScanBarItem[] = []
    if (editsCopy && lastPrinting) {
      const hasMultipleFinishes = lastFinishChoices.length > 1
      items.push({
        key: "finish",
        label: activeVariant ?? translate(`decks:cardScan.finish.${card.finish}`),
        tone: card.finish === "nonfoil" && !activeVariant ? "dim" : "tint",
        dropdown: hasMultipleFinishes,
        shrink: true,
        onPress: hasMultipleFinishes ? () => setPickingFinish(card) : undefined,
      })
    }
    if (editsCopy && editsLanguage)
      items.push({
        key: "language",
        label: card.language.toUpperCase(),
        accessibilityLabel: `${translate("decks:cardScan.language")} ${card.language.toUpperCase()}`,
        tone: card.language === "en" ? "dim" : "tint",
        dropdown: true,
        onPress: () => setPickingLanguage(card),
      })
    if (deck) items.push(whereItem(card, deck))
    if (!inDeckAlready(card.name))
      items.push({
        key: "add",
        label: "+1",
        accessibilityLabel: translate("decks:cardScan.addCopy"),
        onPress: () => addCopy(card),
      })
    if (removeCard)
      items.push({
        key: "wrong",
        label: translate("decks:cardScan.wrongCard"),
        tone: "dim",
        onPress: () => setFixing(card),
      })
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
  const lastSlot = last?.slot
  const lastDetails = last
    ? joinParts([
        last.setCode ? last.setCode.toUpperCase() : "",
        last.collectorNumber ? `#${last.collectorNumber}` : "",
        last.condition !== "NM" ? translate(`decks:cardScan.condition.${last.condition}`) : "",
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
  const lastCanPickPrinting = Boolean(last && canEditPrinting(last))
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
                  style={$overlay}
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
                    {last ? (
                      <TouchableOpacity
                        testID="card-scan-preview"
                        accessibilityRole="button"
                        accessibilityLabel={cardLabel(last)}
                        style={$readoutRow}
                        onLayout={(event) =>
                          setReadoutRowLayout({
                            y: event.nativeEvent.layout.y,
                            height: event.nativeEvent.layout.height,
                          })
                        }
                        onPress={() => {
                          if (lastCanPickPrinting) setPickingPrinting({ card: last })
                          else setPreviewing(last)
                        }}
                      >
                        <CardImage
                          game={game}
                          source={last.imageUrl}
                          compact
                          style={$readoutImage}
                          accessibilityLabel={last.name}
                        />
                        <View style={$readoutText}>
                          <Text
                            size="sm"
                            weight="semiBold"
                            numberOfLines={1}
                            style={$onCamera}
                            text={cardLabel(last)}
                          />
                          {lastDetails || slotStatus || lastSlot?.kind === "extra" ? (
                            <Text size="xs" numberOfLines={1} style={{ color: theme.colors.tint }}>
                              {joinParts([lastDetails, slotStatus])}
                              {lastSlot?.kind === "extra" ? (
                                <>
                                  {lastDetails ? separator("common:separator") : null}
                                  <Text size="xs" style={$onCameraWarn} tx="decks:cardScan.extra" />
                                </>
                              ) : null}
                            </Text>
                          ) : null}
                          {last.state !== "added" ? (
                            <Text
                              size="xs"
                              style={$onCameraDim}
                              tx={`decks:cardScan.state.${last.state}`}
                            />
                          ) : null}
                        </View>
                        {last.retailCents !== undefined && !lastSlot ? (
                          <Text
                            size="sm"
                            weight="semiBold"
                            style={[$onCamera, $tabular, $readoutPrice]}
                            text={formatCurrency(last.retailCents, "USD")}
                          />
                        ) : null}
                        {lastCanPickPrinting ? (
                          <Icon icon="forward" size={16} color={ON_CAMERA_DIM} />
                        ) : null}
                      </TouchableOpacity>
                    ) : (
                      <View
                        style={$readoutEmptyRow}
                        onLayout={(event) =>
                          setReadoutRowLayout({
                            y: event.nativeEvent.layout.y,
                            height: event.nativeEvent.layout.height,
                          })
                        }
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
                    {last ? <LastCardBar items={barItems(last)} /> : null}
                  </View>
                  <View
                    style={[$hintSlot, { minHeight: 2 * $sizeStyles.sm.lineHeight * fontScale }]}
                  >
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
                      <Text size="sm" numberOfLines={2} style={$hint} text={statusText(status)} />
                    )}
                  </View>
                  <View
                    testID="card-scan-frame-slot"
                    style={[$frameSlot, { height: (screenWidth * FRAME_WIDTH * 88) / 63 }]}
                    pointerEvents="none"
                    onLayout={(event) => setFrame(frameIn(event.nativeEvent.layout))}
                  >
                    {frame ? (
                      <Animated.View
                        style={[
                          $frame,
                          pausedOnSame && $framePaused,
                          { width: frame.width, height: frame.height },
                          flashingFrame,
                        ]}
                      />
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
                  onSettings={() => setSettingsSheet("defaults")}
                />
              ) : null}
              {frame &&
              !reviewing &&
              capabilities &&
              capabilities.maxZoom > capabilities.minZoom ? (
                <ScanZoomControl
                  top={Math.min(
                    frame.y + frame.height + 16,
                    (view.current?.height ?? frame.y + frame.height + 68) - 52 - insets.bottom,
                  )}
                  zoom={zoom}
                  minZoom={capabilities.minZoom}
                  maxZoom={capabilities.maxZoom}
                  presets={capabilities.zoomPresets}
                  onZoom={(next) => {
                    if (Math.abs(next - 1) > 0.05) session.current.usedZoom = true
                    setZoom(next)
                  }}
                />
              ) : null}
              {flight && frame && readoutRect ? (
                <ScanFlight
                  key={flight.id}
                  game={game}
                  name={flight.name}
                  imageUrl={flight.imageUrl}
                  from={flight.from ?? frame}
                  to={{
                    x: readoutRect.x + READOUT_PADDING,
                    y:
                      readoutRect.y +
                      readoutRowLayout.y +
                      (readoutRowLayout.height - READOUT_IMAGE.height) / 2,
                    ...READOUT_IMAGE,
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
                  const detail = joinParts([
                    item.setCode ? item.setCode.toUpperCase() : "",
                    item.collectorNumber ? `#${item.collectorNumber}` : "",
                    finishLabelFor(item),
                    item.condition !== "NM"
                      ? translate(`decks:cardScan.condition.${item.condition}`)
                      : "",
                    editsLanguage ? item.language.toUpperCase() : "",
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
                          accessibilityLabel={cardLabel(item)}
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
                            if (editable) setPickingPrinting({ card: item })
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
                          <CardImage
                            game={game}
                            source={item.imageUrl}
                            compact
                            style={$readoutImage}
                            accessibilityLabel={item.name}
                          />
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
                                setPickingPrinting({ card: target })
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
          onClose={() => setFixing(undefined)}
          dialogTestID="card-scan-alternates"
          backdropAccessibilityLabel={translate("common:close")}
        >
          <Text preset="subheading" tx="decks:cardScan.whichCard" />
          <View style={$alternates}>
            {fixing.alternates.map((name) => (
              <Button key={name} text={name} onPress={() => correct(fixing, name)} />
            ))}
            <Button tx="decks:cardScan.removeIt" onPress={() => correct(fixing)} />
          </View>
        </DialogCard>
      ) : null}
      {pickingFinish ? (
        <DeckActionsSheet
          testID="card-scan-finish-sheet"
          visible
          actions={pickingFinishInfo.choices.map((choice) => {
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
            return {
              id: choice.key,
              label: choice.variant ?? translate(`decks:cardScan.finish.${choice.finish}`),
              detail:
                price.retailCents !== undefined
                  ? formatCurrency(price.retailCents, "USD")
                  : undefined,
              selected,
              onPress: () => {
                const target = pickingFinish
                setPickingFinish(undefined)
                editCard(target, {
                  printing: choice.printing,
                  finish: choice.finish,
                  condition: target.condition,
                  language: target.language,
                  retailCents: price.retailCents,
                  buylistCents: price.buylistCents,
                })
              },
            }
          })}
          onClose={() => setPickingFinish(undefined)}
        />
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
              choosesCopy={Boolean(onScanPrinting || deck)}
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
        <ScanLanguageSheet
          visible
          language={pickingLanguage.language}
          onPick={(language) => {
            const target = pickingLanguage
            setPickingLanguage(undefined)
            editCopy(target, { language })
          }}
          onClose={() => setPickingLanguage(undefined)}
        />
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
const $readoutRow: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 86,
  paddingVertical: 8,
  paddingHorizontal: READOUT_PADDING,
}
const $readoutEmptyRow: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  minHeight: 56,
  paddingVertical: 8,
  paddingHorizontal: READOUT_PADDING,
}
const $readoutImage: ImageStyle = READOUT_IMAGE
const $readoutText: ViewStyle = { flex: 1, minWidth: 0, gap: 2 }
const $readoutPrice: TextStyle = { flexShrink: 0 }
const $hintSlot: ViewStyle = {
  alignItems: "center",
  justifyContent: "center",
  paddingHorizontal: spacing.md,
}
const $hint: TextStyle = { color: ON_CAMERA, textAlign: "center", paddingHorizontal: spacing.xs }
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
