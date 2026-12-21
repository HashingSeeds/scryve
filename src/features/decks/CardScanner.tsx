import { type RefObject, useEffect, useMemo, useRef, useState } from "react"
import {
  AppState,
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
  CAMERA_WARN,
  ON_CAMERA,
  ON_CAMERA_DIM,
  ON_CAMERA_FILL,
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
const READOUT_PADDING = 8
const PILL_HIT_SLOP = { top: spacing.xs, bottom: spacing.xs }
const READOUT_IMAGE = { width: 32, height: 44 }
const REVIEW_ROW_HEIGHT = 72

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
  const [reviewing, setReviewing] = useState(false)
  const [flagged, setFlagged] = useState<ReadonlySet<number>>(new Set())
  const [openSwipeId, setOpenSwipeId] = useState<number>()
  const [reviewMenuCard, setReviewMenuCard] = useState<ScannedCard>()
  type PendingUndo = {
    card: ScannedCard
    index: number
    wasFlagged: boolean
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
  const afterSheet = useRef<() => void>(undefined)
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
  const [readoutRowHeight, setReadoutRowHeight] = useState(0)
  const [flight, setFlight] = useState<{
    id: number
    name: string
    imageUrl?: string
    from?: ReturnType<typeof outlinedCardInView>
  }>()
  const outlinedCard = useRef<ReturnType<typeof outlinedCardInView>>(undefined)
  const pausedOnSame = status === "same"
  const flash = useSharedValue(0)
  const tint = theme.colors.tint
  const baseFrameBorder = pausedOnSame ? "rgba(255,255,255,0.42)" : ON_CAMERA
  const flashingFrame = useAnimatedStyle(() => ({
    borderColor: interpolateColor(flash.value, [0, 1], [baseFrameBorder, tint]),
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
    if (reducedMotion !== false) return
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
    kind: "flag" | "wrong_card" | "printing" | "finish" | "language"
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

  function toggleFlag(card: ScannedCard) {
    const flag = !flagged.has(card.id)
    setFlagged((current) => {
      const next = new Set(current)
      if (flag) next.add(card.id)
      else next.delete(card.id)
      return next
    })
    if (flag) reportScanError({ card, kind: "flag" })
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
    setReviewMenuCard(undefined)
    const currentCard = addedRef.current.find((entry) => entry.id === card.id) ?? card
    const index = Math.max(
      0,
      addedRef.current.findIndex((entry) => entry.id === currentCard.id),
    )
    const wasFlagged = flagged.has(currentCard.id)
    const cameraTally = cameraAdds.current.get(currentCard.id)
    cameraAdds.current.delete(currentCard.id)
    removedIds.current.add(currentCard.id)
    setAdded((current) => current.filter((entry) => entry.id !== currentCard.id))
    if (wasFlagged) {
      setFlagged((current) => {
        const next = new Set(current)
        next.delete(currentCard.id)
        return next
      })
    }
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
      wasFlagged,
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
    if (pending.wasFlagged) {
      setFlagged((current) => new Set([...current, pending.card.id]))
    }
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
    setReviewMenuCard(undefined)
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
  const addedSummary = joinParts([
    translate("decks:cardScan.addedCount", { count: added.length - failedCount - retryingCount }),
    retryingCount ? translate("decks:cardScan.retryingCount", { count: retryingCount }) : "",
    failedCount ? translate("decks:cardScan.failedCount", { count: failedCount }) : "",
    sessionTotalCents !== undefined
      ? translate("decks:cardScan.sessionTotal", {
          total: formatCurrency(sessionTotalCents, "USD"),
        })
      : "",
  ])
  const scanning =
    Boolean(permission?.granted) &&
    !fixing &&
    !previewing &&
    !pickingPrinting &&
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

  const lastPrinting = useMemo(
    () =>
      showPrereleaseHud && last?.printingId
        ? catalogDb.getPrinting(catalogGame, last.printingId)
        : undefined,
    [showPrereleaseHud, catalogGame, last?.printingId],
  )
  const lastFinishChoices = useMemo(() => {
    if (!lastPrinting) return []
    const siblings = listCardPrintings(
      catalogGame,
      printingLevelIdentity
        ? { name: lastPrinting.name }
        : { name: lastPrinting.name, cardId: lastPrinting.cardId },
      { cardIdMayBePrinting: true },
    )
    return finishChoicesForPrinting(catalogGame, lastPrinting, siblings, gameFinishes)
  }, [catalogGame, lastPrinting, printingLevelIdentity, gameFinishes])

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
      const currentChoiceIndex = lastFinishChoices.findIndex((choice) =>
        activeVariant
          ? choice.variant?.toLowerCase() === activeVariant.toLowerCase()
          : choice.printing.printingId === lastPrinting.printingId &&
            !choice.variant &&
            choice.finish === card.finish,
      )
      items.push({
        key: "finish",
        label: activeVariant ?? translate(`decks:cardScan.finish.${card.finish}`),
        tone: card.finish === "nonfoil" && !activeVariant ? "dim" : "tint",
        onPress:
          lastFinishChoices.length > 1
            ? () => {
                const next =
                  lastFinishChoices[
                    ((currentChoiceIndex >= 0 ? currentChoiceIndex : 0) + 1) %
                      lastFinishChoices.length
                  ]
                const price = lookupPrintingPrice(
                  catalogGame,
                  next.printing.printingId,
                  next.finish,
                  card.condition,
                )
                editCard(card, {
                  printing: next.printing,
                  finish: next.finish,
                  condition: card.condition,
                  language: card.language,
                  retailCents: price.retailCents,
                  buylistCents: price.buylistCents,
                })
              }
            : undefined,
      })
    }
    if (showPrereleaseHud && (onUpdatePrinting || card.state !== "added"))
      items.push({
        key: "printing",
        label: card.collectorNumber
          ? `#${card.collectorNumber}`
          : translate("decks:cardScan.changePrinting"),
        accessibilityLabel: translate("decks:cardScan.changePrinting"),
        onPress: () => setPickingPrinting({ card }),
      })
    if (editsCopy && editsLanguage)
      items.push({
        key: "language",
        label: card.language.toUpperCase(),
        accessibilityLabel: `${translate("decks:cardScan.language")} ${card.language.toUpperCase()}`,
        tone: card.language === "en" ? "dim" : "tint",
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

  const lastSlot = last?.slot
  const lastDetails = last
    ? joinParts([
        last.setCode ? last.setCode.toUpperCase() : "",
        last.collectorNumber ? `#${last.collectorNumber}` : "",
        last.retailCents !== undefined && !lastSlot ? formatCurrency(last.retailCents, "USD") : "",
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

  return (
    <>
      <GestureHandlerRootView style={$screen}>
        <Screen
          preset="fixed"
          safeAreaEdges={["bottom"]}
          backgroundColor={theme.colors.background}
          contentContainerStyle={$screen}
        >
          <Header
            title={into?.title}
            titleTx={into ? undefined : "decks:cardScan.title"}
            titleAccessory={
              into ? <Icon icon="chevronDown" size={16} color={theme.colors.textDim} /> : undefined
            }
            onTitlePress={into ? () => setChoosingInto(true) : undefined}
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
                  <View style={$spacer} />
                  <View style={$systemBadgeSlot} onStartShouldSetResponder={() => true}>
                    {onGameChange && scannableSystems.length > 1 ? (
                      <TouchableOpacity
                        testID="card-scan-system"
                        accessibilityRole="button"
                        accessibilityLabel={joinParts([
                          translate("decks:shelf.system"),
                          systemLabel,
                        ])}
                        style={$systemPill}
                        hitSlop={PILL_HIT_SLOP}
                        onPress={() => setChoosingGame(true)}
                      >
                        <Text size="xs" weight="medium" style={$onCamera} text={systemLabel} />
                        <Icon icon="chevronDown" size={14} color={theme.colors.tint} />
                      </TouchableOpacity>
                    ) : (
                      <View testID="card-scan-system" style={$systemPill}>
                        <Text size="xs" weight="medium" style={$onCamera} text={systemLabel} />
                      </View>
                    )}
                    {hasPokemonLanguagePicker ? (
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
                        style={[
                          $systemPill,
                          pokemonScanLanguage === "ja" && [
                            $systemPillActive,
                            { borderColor: theme.colors.tint },
                          ],
                        ]}
                        hitSlop={PILL_HIT_SLOP}
                        onPress={() => setChoosingCatalogLanguage(true)}
                      >
                        <Text
                          size="xs"
                          weight="medium"
                          style={
                            pokemonScanLanguage === "ja" ? { color: theme.colors.tint } : $onCamera
                          }
                          tx={
                            pokemonScanLanguage === "ja"
                              ? "decks:cardScan.catalogLanguageJa"
                              : "decks:cardScan.catalogLanguageEn"
                          }
                        />
                        <Icon icon="chevronDown" size={14} color={theme.colors.tint} />
                      </TouchableOpacity>
                    ) : null}
                  </View>
                  {/* why: a tap on a disabled bar segment must not fall through and add another copy. */}
                  <View
                    style={$readout}
                    onStartShouldSetResponder={() => true}
                    onLayout={(event) => setReadoutRect(event.nativeEvent.layout)}
                  >
                    {last ? (
                      <View
                        style={$readoutRow}
                        onLayout={(event) => setReadoutRowHeight(event.nativeEvent.layout.height)}
                      >
                        <TouchableOpacity
                          testID="card-scan-preview"
                          accessibilityRole="button"
                          accessibilityLabel={cardLabel(last)}
                          style={$readoutCardButton}
                          onPress={() => setPreviewing(last)}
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
                              weight="medium"
                              numberOfLines={1}
                              style={$onCamera}
                              text={cardLabel(last)}
                            />
                            <Text size="xs" numberOfLines={1} style={{ color: theme.colors.tint }}>
                              {joinParts([lastDetails, slotStatus])}
                              {lastSlot?.kind === "extra" ? (
                                <>
                                  {lastDetails ? separator("common:separator") : null}
                                  <Text size="xs" style={$onCameraWarn} tx="decks:cardScan.extra" />
                                </>
                              ) : null}
                            </Text>
                          </View>
                        </TouchableOpacity>
                        <TouchableOpacity
                          testID="card-scan-review"
                          accessibilityRole="button"
                          accessibilityLabel={translate("decks:cardScan.review")}
                          style={$logPill}
                          hitSlop={PILL_HIT_SLOP}
                          onPress={() => setReviewing(true)}
                        >
                          <Icon icon="list" size={14} color={theme.colors.tint} />
                          <Text size="xs" weight="medium" style={$onCamera} text={addedSummary} />
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <View
                        style={$readoutRow}
                        onLayout={(event) => setReadoutRowHeight(event.nativeEvent.layout.height)}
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
                    (view.current?.height ?? frame.y + frame.height + 68) - 52,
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
                    y: readoutRect.y + (readoutRowHeight - READOUT_IMAGE.height) / 2,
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
      </GestureHandlerRootView>
      {previewing ? (
        <Sheet
          visible
          testID="card-scan-preview-sheet"
          onClose={() => setPreviewing(undefined)}
          onDismissed={() => {
            const then = afterSheet.current
            afterSheet.current = undefined
            then?.()
          }}
        >
          <View style={themed($previewSheet)}>
            <CardImage
              game={game}
              source={
                (previewing.printingId
                  ? catalogDb.getPrinting(catalogGame, previewing.printingId)?.imageUrl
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
                  translate(`decks:cardScan.finish.${previewing.finish}`),
                  previewing.condition,
                  previewing.language.toUpperCase(),
                  previewing.retailCents !== undefined
                    ? formatCurrency(previewing.retailCents, "USD")
                    : "",
                ])}
              />
            </View>
            <View style={$previewActions}>
              {showPrereleaseHud && (onUpdatePrinting || previewing.state !== "added") ? (
                <Button
                  testID="card-scan-preview-change-printing"
                  tx="decks:cardScan.changePrinting"
                  onPress={() => {
                    const target = previewing
                    afterSheet.current = () => setPickingPrinting({ card: target })
                    setPreviewing(undefined)
                  }}
                />
              ) : null}
              <Button
                preset="primary"
                tx="decks:cardScan.keepScanning"
                onPress={() => setPreviewing(undefined)}
              />
            </View>
          </View>
        </Sheet>
      ) : null}
      {reviewing ? (
        <Sheet
          visible
          size="full"
          testID="card-scan-review-sheet"
          onClose={() => {
            setOpenSwipeId(undefined)
            setReviewMenuCard(undefined)
            setReviewing(false)
          }}
          onDismissed={() => {
            const then = afterSheet.current
            afterSheet.current = undefined
            then?.()
          }}
        >
          <View style={themed($reviewSheet)}>
            <View style={$reviewHeader}>
              <Text preset="subheading" tx="decks:cardScan.review" />
              <Text size="sm" tone="dim" text={addedSummary} />
            </View>
            <List
              testID="card-scan-review-list"
              style={$screen}
              data={added}
              extraData={{ flagged, openSwipeId }}
              keyExtractor={(card) => `${card.id}`}
              estimatedItemSize={REVIEW_ROW_HEIGHT}
              renderItem={({ item }) => (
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
                  onAction={() => removeFromReview(item)}
                  testID={`card-scan-review-row-${item.id}`}
                >
                  <View style={themed($reviewRow)}>
                    <TouchableOpacity
                      style={$reviewCardTap}
                      accessibilityRole="button"
                      accessibilityLabel={cardLabel(item)}
                      accessibilityActions={
                        removeCard
                          ? [
                              {
                                name: "delete",
                                label: translate("decks:cardScan.removeCard", { card: item.name }),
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
                        afterSheet.current = () => setPreviewing(item)
                        setReviewing(false)
                      }}
                      onLongPress={() => {
                        setOpenSwipeId(undefined)
                        setReviewMenuCard(item)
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
                        <Text weight="medium" numberOfLines={1} text={cardLabel(item)} />
                        <Text
                          size="xs"
                          tone="dim"
                          numberOfLines={1}
                          text={joinParts([
                            item.setCode ? item.setCode.toUpperCase() : "",
                            item.collectorNumber ? `#${item.collectorNumber}` : "",
                            translate(`decks:cardScan.finish.${item.finish}`),
                            editsLanguage ? item.language.toUpperCase() : "",
                          ])}
                        />
                        {item.state !== "added" ? (
                          <Text size="xs" tone="dim" tx={`decks:cardScan.state.${item.state}`} />
                        ) : null}
                      </View>
                      {item.retailCents !== undefined ? (
                        <Text
                          size="sm"
                          weight="medium"
                          text={formatCurrency(item.retailCents, "USD")}
                        />
                      ) : null}
                    </TouchableOpacity>
                    <Pressable
                      testID={`card-scan-flag-${item.id}`}
                      accessibilityRole="button"
                      accessibilityLabel={translate(
                        flagged.has(item.id) ? "decks:cardScan.unflag" : "decks:cardScan.flag",
                      )}
                      accessibilityState={{ selected: flagged.has(item.id) }}
                      style={$flagButton}
                      onPress={() => toggleFlag(item)}
                    >
                      <Icon
                        icon="flag"
                        size={18}
                        color={flagged.has(item.id) ? theme.colors.tint : theme.colors.textDim}
                      />
                    </Pressable>
                    {removeCard ? (
                      <Button tx="decks:cardScan.wrongCard" onPress={() => setFixing(item)} />
                    ) : null}
                  </View>
                </SwipeActionRow>
              )}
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
            <Button
              testID="card-scan-keep-scanning"
              preset="primary"
              tx="decks:cardScan.keepScanning"
              onPress={() => {
                setOpenSwipeId(undefined)
                setReviewMenuCard(undefined)
                setReviewing(false)
              }}
            />
          </View>
        </Sheet>
      ) : null}
      {reviewMenuCard ? (
        <DeckActionsSheet
          testID="card-scan-review-menu"
          visible
          header={<Text preset="subheading" text={cardLabel(reviewMenuCard)} />}
          actions={[
            ...(showPrereleaseHud && (onUpdatePrinting || reviewMenuCard.state !== "added")
              ? [
                  {
                    id: "review-edit-printing",
                    label: translate("decks:cardScan.editPrinting"),
                    onPress: () => {
                      const target = reviewMenuCard
                      setReviewMenuCard(undefined)
                      afterSheet.current = () => setPickingPrinting({ card: target })
                      setReviewing(false)
                    },
                  },
                ]
              : []),
            ...(removeCard
              ? [
                  {
                    id: "review-wrong-card",
                    label: translate("decks:cardScan.wrongCard"),
                    onPress: () => {
                      const target = reviewMenuCard
                      setReviewMenuCard(undefined)
                      setFixing(target)
                    },
                  },
                  {
                    id: "review-remove",
                    label: translate("decks:cardScan.remove"),
                    destructive: true,
                    onPress: () => {
                      const target = reviewMenuCard
                      setReviewMenuCard(undefined)
                      removeFromReview(target)
                    },
                  },
                ]
              : []),
          ]}
          onClose={() => setReviewMenuCard(undefined)}
        />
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
const $overlay: ViewStyle = { ...StyleSheet.absoluteFill, gap: spacing.xs }
const $spacer: ViewStyle = { flex: 1 }
const $systemBadgeSlot: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "center",
  gap: spacing.xs,
}
const $systemPill: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xxs,
  paddingHorizontal: spacing.sm,
  paddingVertical: 5,
  borderRadius: radius.full,
  backgroundColor: CAMERA_BACKING,
}
const $systemPillActive: ViewStyle = { borderWidth: 1 }
const $readout: ViewStyle = {
  marginHorizontal: spacing.sm,
  borderRadius: radius.lg,
  overflow: "hidden",
  backgroundColor: CAMERA_BACKING,
}
const $readoutRow: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  minHeight: 56,
  paddingVertical: 6,
  paddingHorizontal: READOUT_PADDING,
}
const $readoutCardButton: ViewStyle = {
  flex: 1,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  minWidth: 0,
}
const $logPill: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xxs,
  paddingHorizontal: 10,
  paddingVertical: 6,
  borderRadius: radius.full,
  backgroundColor: ON_CAMERA_FILL,
  flexShrink: 0,
}
const $readoutImage: ImageStyle = READOUT_IMAGE
const $readoutText: ViewStyle = { flex: 1, minWidth: 0 }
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
const $reviewSheet: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  gap: spacing.sm,
})
const $reviewHeader: ViewStyle = {
  flexDirection: "row",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: spacing.xs,
}
const $reviewRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingVertical: spacing.xs,
})
const $reviewCardTap: ViewStyle = {
  flex: 1,
  flexDirection: "row",
  alignItems: "center",
  gap: 10,
  minWidth: 0,
}
const $flagButton: ViewStyle = {
  width: 44,
  height: 44,
  alignItems: "center",
  justifyContent: "center",
}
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
const $addedName: ViewStyle = { flex: 1, minWidth: 0 }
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
