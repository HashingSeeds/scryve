import { type RefObject, useEffect, useMemo, useRef, useState } from "react"
import {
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
import { $sizeStyles, Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import {
  listCardPrintings,
  lookupPrintingPrice,
  preferredFinish,
} from "@/features/collection/cardPricing"
import { resolveScannedPrinting, useCatalogSync } from "@/features/collection/catalogSync"
import { COLLECTION_GAMES, collectionGameLabel } from "@/features/collection/collectionGames"
import { finishChoicesForPrinting } from "@/features/collection/printingFinishes"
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

import { closestNamesFromCardTop, type CardNameIndex, type CardNameMatch } from "./cardNameMatch"
import {
  COLLECTOR_LANGUAGES,
  cardScanSpec,
  collectorHintFromCardBottom,
  collectorKey,
  flippedScanBands,
  sameScanFrame,
  scanFrameKey,
  scanFrameName,
  scanOcrBands,
  type CollectorHint,
} from "./cardScan"
import { CardScanStats } from "./CardScanStats"
import { cardIsUpsideDown, outlinedCardInView, type ScanFraming } from "./cardTextLayout"
import type { DeckScanSlot } from "./deckScanSlot"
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
import { SCAN_FLIGHT_MS, ScanFlight } from "./ScanFlight"
import {
  judgeScanFrame,
  printingCertainty,
  readScanFrame,
  scanBottomHint,
  type CardCertainty,
  type PrintingCertainty,
} from "./scanFrame"
import { printingEvidence, PRINTING_EVIDENCE_RANK, type PrintingEvidence } from "./scanReconcile"
import type { CardCondition, CardFinish } from "../../../convex/lib/cardPricing"
import {
  CardTextCamera,
  prepareScanHaptics,
  scanHaptic,
  type CardCameraCapabilities,
  type CardPhotoText,
  type CardTextLine,
} from "../../../modules/card-text-reader"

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
  state: "adding" | "retrying" | "added" | "failed"
}
type ScanStatus =
  | "looking"
  | "loading"
  | "steady"
  | "unsure"
  | "same"
  | { error: string }
  | { alreadyInDeck: string }

type VisualPick = "art" | "signature"
type AcceptOptions = {
  evidence?: PrintingEvidence
  bottomLines?: readonly string[]
  visualPick?: VisualPick
}

const visualPickOf = (resolved: {
  artHashSelected: boolean
  signatureSelected: boolean
}): VisualPick | undefined =>
  resolved.signatureSelected ? "signature" : resolved.artHashSelected ? "art" : undefined

const ALTERNATE_COUNT = 5
const ADD_BATCH_SIZE = 10
const ADD_BATCH_WAIT_MS = 1500
const HIT_THRESHOLD_CENTS = 500
const BIG_HIT_THRESHOLD_CENTS = 2000
const REACCEPT_COOLDOWN_MS = 4_500
const IN_FRAME_UPGRADE_WINDOW_MS = 2_500
// why: a hand sweeping over a stack to slide a card off blanks 2-3 frames; 4 frames (~480ms) keeps quick hand passes from wiping the cooldown.
const BLANK_FRAMES_TO_RESET = 4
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

const HEAT = ["nominal", "fair", "serious", "critical"] as const

function offersPrintingReview() {
  return __DEV__ && process.env.EXPO_PUBLIC_SCAN_PRINTING_REVIEW !== "off"
}

function statusText(status: ScanStatus) {
  if (typeof status === "object")
    return "error" in status
      ? status.error
      : translate("decks:cardScan.alreadyInDeck", { card: status.alreadyInDeck })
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
  onRead?: (scan: CardScan, match: string | undefined) => void
  onScanPrinting?: (scan: ScannedPrintingPayload) => void
  onUpdatePrinting?: (id: number, update: ScannedPrintingUpdate) => boolean | void
  editsLanguage?: boolean
  instantLocalLookup?: boolean
  sessionTotalCents?: number
  initialSetLock?: string
  into?: { title: string; options: readonly DeckAction[] }
  deck?: ScanDeck
  onClose: () => void
}

// why: a game switch remounts only the session inside, so the Modal stays presented instead of sliding away and back.
export function CardScanner(props: CardScannerProps) {
  const requestCloseRef = useRef<() => void>(undefined)
  useEffect(() => {
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(
      () => undefined,
    )
    return () => void ScreenOrientation.unlockAsync().catch(() => undefined)
  }, [])
  return (
    <Modal visible animationType="slide" onRequestClose={() => requestCloseRef.current?.()}>
      <ScanSession key={props.game} {...props} requestCloseRef={requestCloseRef} />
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
  onRead,
  onScanPrinting,
  onUpdatePrinting,
  editsLanguage = false,
  instantLocalLookup = false,
  sessionTotalCents,
  initialSetLock,
  into,
  deck,
  onClose,
  requestCloseRef,
}: CardScannerProps & { requestCloseRef: RefObject<(() => void) | undefined> }) {
  const [permission, requestPermission] = useCameraPermissions()
  const [settings] = useMMKVString(LOCAL_KEYS.settings, storage)
  const showStats = syncStatsEnabled(settings)
  const showPrereleaseHud = prereleaseBuild()
  const systemCaps = systemCommerceCapabilities(game)
  const gameFinishes = systemCaps.finishes
  const scanProfile = systemCaps.scanProfile ?? "magic"
  const scanSpec = cardScanSpec(scanProfile)
  const usesMtgFoilStar = Boolean(systemCaps.foilStarDetection)
  const printingLevelIdentity = Boolean(systemCaps.printingLevelIdentity)
  useCatalogSync(game, showPrereleaseHud)
  const [lastPhoto, setLastPhoto] = useState<CardPhotoText>()
  const view = useRef<LayoutRectangle>(undefined)
  const [frame, setFrame] = useState<LayoutRectangle>()
  const [added, setAdded] = useState<ScannedCard[]>([])
  const addedRef = useRef(added)
  const [status, setStatus] = useState<ScanStatus>("looking")
  const [fixing, setFixing] = useState<ScannedCard>()
  const [previewing, setPreviewing] = useState<ScannedCard>()
  const [pickingPrinting, setPickingPrinting] = useState<{
    card: ScannedCard
    likely?: string[]
  }>()
  const [reviewing, setReviewing] = useState(false)
  const [torchLevel, setTorchLevel] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [cardUpsideDown, setCardUpsideDown] = useState(false)
  const scanBands = useMemo(() => {
    const bands = scanOcrBands(scanSpec, Platform.OS)
    return cardUpsideDown ? flippedScanBands(bands) : bands
  }, [scanSpec, cardUpsideDown])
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
  const [choosingGame, setChoosingGame] = useState(false)
  const pendingGame = useRef<CollectionGame>(undefined)
  const afterSheet = useRef<() => void>(undefined)
  const systemLabel = collectionGameLabel(game)
  const scannableSystems = useMemo(
    () => COLLECTION_GAMES.filter((id) => supportsCardScanning(id)),
    [],
  )
  const [setLockDraft, setSetLockDraft] = useState(initialSetLock?.toUpperCase() ?? "")
  const candidateName = useRef<string>(undefined)
  const candidateBottomLines = useRef<string[]>([])
  const candidateFoilStar = useRef(false)
  const recentVotes = useRef<(string | undefined)[]>([])
  const emptyFrames = useRef(0)
  const blankFrames = useRef(0)
  const starSeen = useRef<{ setCode: string; collectorNumber: string; at: number }>(undefined)
  const nameInFrame = useRef<string>(undefined)
  // why: a held card fixed with Wrong card can still be misread the old way, and both reads mean the card already added.
  const correctedInFrame = useRef<{ misread: string; originalKey: string; name: string }>(undefined)
  // why: a +1 copy adds a row without changing the card in view, so the held card is tracked by scan ID.
  const heldScanId = useRef<number>(undefined)
  // why: a card back in frame is its camera scan, not a newer +1 copy of it.
  const cameraScanIdByName = useRef(new Map<string, number>())
  const lastFrameName = useRef<string>(undefined)
  const frameArtHash = useRef<string>(undefined)
  const frameSignature = useRef<string>(undefined)
  const recentSeenAtByName = useRef(new Map<string, number>())
  // why: dev-only scan timing, so a card that reads slowly is told apart from one that votes slowly.
  const cardRead = useRef<{ name: string; firstAt: number; reads: number }>(undefined)
  const lastAcceptedCard = useRef<{
    id: number
    name: string
    printingId?: string
    setCode?: string
    collectorNumber?: string
    finish: CardFinish
    condition: CardCondition
    evidence: PrintingEvidence
    visualPick?: VisualPick
    acceptedAt: number
  }>(undefined)
  const rejectedBySetLock = useRef(new Set<string>())
  const waiting = useRef<ScannedCard[]>([])
  const batchTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const lookups = useRef(new Map<number, Promise<ScannedCardAdd>>())
  const settleLookup = useRef(new Map<number, (result: ScannedCardAdd) => void>())
  const retries = useRef(new Map<number, number>())
  const retryTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>())
  // why: one entry per camera add, so the held card's repeat frames update it instead of counting again.
  const cameraAdds = useRef(
    new Map<
      number,
      {
        card: CardCertainty
        printing: PrintingCertainty
        viablePrintings: readonly string[]
        ambiguousAtAdd: boolean
        printingEdited: boolean
      }
    >(),
  )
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
    tokenSkipped: number
    sizeRejected: number
    usedZoom: boolean
    usedTorch: boolean
    peakHeat?: NonNullable<NonNullable<CardPhotoText["detection"]>["thermal"]>
  }>({
    startedAt: Date.now(),
    reads: 0,
    outlinedReads: 0,
    skipped: 0,
    fixed: 0,
    printingEdited: 0,
    finishEdited: 0,
    collectorFallbacks: 0,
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
    if (!("error" in result)) return updateCard(card.id, { ...result, state: "added" })
    for (const [key, scanId] of cameraScanIdByName.current) {
      if (scanId === card.id) {
        recentSeenAtByName.current.delete(key)
        cameraScanIdByName.current.delete(key)
      }
    }
    updateCard(card.id, { state: "failed" })
    if (scanFrameName(nameInFrame.current) === card.name) keepErrorOr("same")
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
      if (!("error" in result) || !result.retryable || delay === undefined)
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
    { evidence = "setAndNumber", bottomLines, visualPick }: AcceptOptions = {},
  ) {
    const id = nextId.current++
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
    if (__DEV__) {
      const at = Date.now()
      const named = cardRead.current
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
    }
    const acceptedAt = Date.now()
    lastAcceptedAt.current = acceptedAt
    lastAcceptedCard.current = {
      id,
      name: card.name,
      printingId: card.printingId,
      setCode: card.setCode,
      collectorNumber: card.collectorNumber,
      finish: card.finish,
      condition: card.condition,
      evidence,
      visualPick,
      acceptedAt,
    }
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

  function count({ cardCorners, detection }: CardPhotoText) {
    const scan = session.current
    scan.reads += 1
    if (cardCorners) scan.outlinedReads += 1
    else if (detection?.rectangles.some((rect) => rect.rejected === "size")) scan.sizeRejected += 1
    const heat = detection?.thermal
    if (heat && HEAT.indexOf(heat) > (scan.peakHeat ? HEAT.indexOf(scan.peakHeat) : -1))
      scan.peakHeat = heat
  }

  function primaryFoilStar(lines: readonly CardTextLine[]): boolean {
    if (!usesMtgFoilStar) return false
    const collectorLines = lines.filter((line) => {
      const parsed = collectorHintFromCardBottom([line.text], scanProfile)
      return Boolean(parsed.setCode || parsed.language || parsed.isFoilStar || line.foilStar)
    })
    if (collectorLines.length === 0) return false
    // why: pick the lowest line in the frame so a foil card peeking above cannot override this card's collector strip; the parsed set hint can come from that card, so it must not steer the pick.
    let primary = collectorLines[0]
    for (let i = 1; i < collectorLines.length; i += 1) {
      if (collectorLines[i].y > primary.y) primary = collectorLines[i]
    }
    return Boolean(
      primary.foilStar || collectorHintFromCardBottom([primary.text], scanProfile).isFoilStar,
    )
  }

  function maybeUpgradeLastAccepted(
    matchName: string,
    bottomHint: CollectorHint,
    frameHasFoilStar: boolean,
    lockedSet: string,
    frameContradicted = false,
  ) {
    const last = lastAcceptedCard.current
    if (!last || last.name !== matchName) return
    if (Date.now() - last.acceptedAt > IN_FRAME_UPGRADE_WINDOW_MS) return
    const wantsFoilUpgrade = last.finish === "nonfoil" && !finishLocked && frameHasFoilStar
    const wantsFirstEdUpgrade =
      last.finish === "nonfoil" &&
      !finishLocked &&
      Boolean(bottomHint.isFirstEdition) &&
      gameFinishes.includes("first_ed")
    const evidence = printingEvidence(game, bottomHint, lockedSet)
    const wantsPrintingRefine =
      PRINTING_EVIDENCE_RANK[evidence] > PRINTING_EVIDENCE_RANK[last.evidence]
    // why: set and number already count as the top evidence rank, so a hash that arrives on the next frame would never replace the first stored printing.
    const wantsArtRefine = Boolean(
      (frameArtHash.current || frameSignature.current) && last.printingId,
    )
    if (!wantsFoilUpgrade && !wantsFirstEdUpgrade && !wantsPrintingRefine && !wantsArtRefine) return
    const targetFinish: CardFinish = wantsFoilUpgrade
      ? "foil"
      : wantsFirstEdUpgrade
        ? "first_ed"
        : last.finish
    // why: a foil star alone says nothing about the printing, so keep the accepted one and only reprice it.
    // why: a later frame that reads only the number still holds the card whose artist an earlier frame read.
    const earlierArtist =
      last.evidence === "artist" && last.printingId
        ? catalogDb.getPrinting(game, last.printingId)?.artist
        : undefined
    const hint = wantsPrintingRefine
      ? { artist: earlierArtist, ...bottomHint }
      : { setCode: last.setCode, collectorNumber: last.collectorNumber }
    const refined = resolveScannedPrinting(game, matchName, hint, {
      setLock: lockedSet || undefined,
      finish: targetFinish,
      condition: last.condition,
      artHash: frameArtHash.current,
      faceSignature: frameSignature.current,
    })
    const pick = visualPickOf(refined)
    const nextPrinting = refined.printing
    const printingChanged = Boolean(
      nextPrinting?.printingId &&
      nextPrinting.printingId !== last.printingId &&
      (wantsPrintingRefine || pick),
    )
    if (
      last.visualPick &&
      pick &&
      printingChanged &&
      (pick === "art" || last.visualPick === "signature")
    ) {
      return
    }
    const committed = printingChanged
      ? nextPrinting
      : last.printingId
        ? catalogDb.getPrinting(game, last.printingId)
        : undefined
    const nextFinish = preferredFinish(committed, targetFinish)
    const finishChanged = nextFinish !== last.finish
    const nextEvidence =
      wantsPrintingRefine && nextPrinting
        ? printingEvidence(game, hint, lockedSet, nextPrinting)
        : last.evidence
    const visualPick = pick === "signature" ? pick : (last.visualPick ?? pick)
    const refinedCertainty =
      wantsPrintingRefine && !frameContradicted
        ? printingCertainty({ game, hint, lockedSet, evidence: nextEvidence, resolved: refined })
        : undefined
    const printingConfirmed = Boolean(pick) || refinedCertainty?.printing === "confirmed"
    const noteRefined = () => {
      const tally = cameraAdds.current.get(last.id)
      if (!tally) return
      if (printingConfirmed) tally.printing = "confirmed"
      else if (refinedCertainty?.printing === "ambiguous")
        tally.viablePrintings = refinedCertainty.viablePrintings
    }
    if (!finishChanged && !printingChanged) {
      lastAcceptedCard.current = { ...last, visualPick, evidence: nextEvidence }
      noteRefined()
      return
    }
    const committedPrice = committed
      ? lookupPrintingPrice(game, committed.printingId, nextFinish, last.condition)
      : refined.price
    if (__DEV__) {
      console.log(
        `SCANUPGRADE ${JSON.stringify({
          game,
          name: matchName,
          set: committed?.setCode ?? last.setCode,
          num: committed?.collectorNumber ?? last.collectorNumber,
          finish: nextFinish,
          evidence: nextEvidence,
        })}`,
      )
    }
    const scannerUpdate = {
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
      retailCents: committedPrice.retailCents,
      buylistCents: committedPrice.buylistCents,
    }
    const revision = (printingEditRevision.current.get(last.id) ?? 0) + 1
    const next = {
      ...last,
      finish: nextFinish,
      printingId: committed?.printingId ?? last.printingId,
      setCode: committed?.setCode ?? last.setCode,
      collectorNumber: committed?.collectorNumber ?? last.collectorNumber,
      visualPick,
      evidence: nextEvidence,
    }
    const queued = waiting.current.find((item) => item.id === last.id)
    if (queued) {
      printingEditRevision.current.set(last.id, revision)
      Object.assign(queued, scannerUpdate)
      updateCard(last.id, scannerUpdate)
      lastAcceptedCard.current = next
      noteRefined()
      return
    }
    if (!onUpdatePrinting || !committed) return
    printingEditRevision.current.set(last.id, revision)
    lastAcceptedCard.current = next
    // why: an add already sent to the deck has no scan ID there until it settles, so wait for it like a manual correction does.
    const apply = async () => {
      await lookups.current.get(last.id)
      if (printingEditRevision.current.get(last.id) !== revision) return
      const accepted = onUpdatePrinting(last.id, {
        name: matchName,
        printingId: committed.printingId,
        setCode: committed.setCode,
        collectorNumber: committed.collectorNumber,
        finish: nextFinish,
        condition: last.condition,
        imageUrl: committed.imageUrl,
        smallImageUrl: committed.smallImageUrl,
        retailCents: committedPrice.retailCents,
        buylistCents: committedPrice.buylistCents,
      })
      if (accepted !== false) {
        noteRefined()
        return updateCard(last.id, scannerUpdate)
      }
      if (lastAcceptedCard.current?.id !== last.id) return
      // why: the row only changes once the deck accepts, so it holds what the deck has; reset evidence so a later frame can retry.
      const shown = addedRef.current.find((card) => card.id === last.id)
      lastAcceptedCard.current = {
        ...last,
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

  function starMatches(printing?: { setCode?: string; collectorNumber?: string }) {
    const star = starSeen.current
    return Boolean(
      star &&
      printing?.setCode &&
      printing.collectorNumber &&
      Date.now() - star.at <= IN_FRAME_UPGRADE_WINDOW_MS &&
      printing.setCode.toLowerCase() === star.setCode &&
      collectorKey(printing.collectorNumber) === star.collectorNumber,
    )
  }

  // why: the star often shows only when the card tilts and its name leaves the frame, so the set and collector number on the starred strip identify the card instead.
  function noteFoilStar(lines: readonly CardTextLine[], lockedSet: string) {
    if (!usesMtgFoilStar) return
    const hint = collectorHintFromCardBottom(
      lines.map((line) => line.text),
      scanProfile,
    )
    const setCode = (hint.setCode || lockedSet).toLowerCase()
    if (!setCode || !hint.collectorNumber) return
    starSeen.current = {
      setCode,
      collectorNumber: collectorKey(hint.collectorNumber),
      at: Date.now(),
    }
    const last = lastAcceptedCard.current
    if (last?.finish === "nonfoil" && !finishLocked && starMatches(last))
      maybeUpgradeLastAccepted(last.name, {}, true, "")
  }

  function readText(photo: CardPhotoText) {
    if (closingRef.current || !scanningRef.current || !view.current || !frame) return
    const upsideDown = cardIsUpsideDown(photo)
    // why: a scene change resets an unreadable frame to upright, but a confident reading on that frame still describes the new card's orientation.
    const nextUpsideDown = photo.sceneChanged
      ? (upsideDown ?? false)
      : (upsideDown ?? cardUpsideDown)
    if (nextUpsideDown !== cardUpsideDown) setCardUpsideDown(nextUpsideDown)
    const framing = { view: view.current, frame }
    const frameRead = readScanFrame({
      game,
      profile: scanProfile,
      nameIndex,
      photo,
      framing,
      upsideDown: nextUpsideDown,
    })
    const {
      rowsFromCardTop,
      bottomLineObjects: frameBottomLineObjects,
      bottomLines: frameBottomLines,
      frameHint: frameBottomHint,
      read,
      usedCollectorFallback,
    } = frameRead
    frameArtHash.current = frameRead.artHash
    frameSignature.current = frameRead.faceSignature
    outlinedCard.current = outlinedCardInView(photo, view.current)
    const now = Date.now()
    for (const peekingName of frameRead.peeking) {
      for (const key of recentSeenAtByName.current.keys()) {
        if (scanFrameName(key) === peekingName) recentSeenAtByName.current.set(key, now)
      }
    }
    if (frameBottomHint.isToken) session.current.tokenSkipped += 1
    const corrected = correctedInFrame.current
    const match =
      read && corrected?.misread === read.name
        ? { ...read, name: corrected.name, printedName: undefined }
        : read
    const readLastFrame = lastFrameName.current
    lastFrameName.current = match && scanFrameKey(scanProfile, match.name, frameBottomHint)
    const frameHasFoilStar = !nextUpsideDown && primaryFoilStar(frameBottomLineObjects)
    const lockedSet = setLock.trim().toUpperCase()
    if (frameHasFoilStar) noteFoilStar(frameBottomLineObjects, lockedSet)
    if (rowsFromCardTop.length) onRead?.({ rowsFromCardTop, photo, framing }, match?.name)
    if (!rowsFromCardTop.length && !read) {
      emptyFrames.current += 1
      const fullyEmpty = photo.lines.length === 0 && (photo.bottomLines?.length ?? 0) === 0
      // why: glare can blank the text while the card is still in view, so only frames with no text and no outlined card unlock immediate repeat scans.
      blankFrames.current = fullyEmpty && !photo.cardCorners ? blankFrames.current + 1 : 0
      if (blankFrames.current >= BLANK_FRAMES_TO_RESET) {
        if (nameInFrame.current) recentSeenAtByName.current.delete(nameInFrame.current)
        if (correctedInFrame.current)
          recentSeenAtByName.current.delete(correctedInFrame.current.originalKey)
        correctedInFrame.current = undefined
        candidateName.current = undefined
        candidateBottomLines.current = []
        candidateFoilStar.current = false
        nameInFrame.current = undefined
        recentVotes.current = []
      } else if (emptyFrames.current >= 3) {
        candidateName.current = undefined
        candidateBottomLines.current = []
        candidateFoilStar.current = false
        recentVotes.current = []
      }
      if (!nameInFrame.current) setStatus("looking")
      return
    }
    emptyFrames.current = 0
    blankFrames.current = 0
    if ((!nameIndex && !read) || !match) {
      recentVotes.current = [...recentVotes.current.slice(-2), undefined]
      // why: glare can hide the name of a card that was already read, and that card is still the one in view.
      if (!nameInFrame.current) setStatus(nameIndex ? "unsure" : "loading")
      return
    }
    const observedKey = scanFrameKey(scanProfile, match.name, frameBottomHint)
    const sameCandidate = candidateName.current === observedKey
    const combinedBottomLines = sameCandidate
      ? [...candidateBottomLines.current, ...frameBottomLines]
      : frameBottomLines
    const bottomHint = scanBottomHint(game, scanProfile, match.name, combinedBottomLines, frameRead)
    const detectedFoilStar = frameHasFoilStar || (sameCandidate && candidateFoilStar.current)
    const effectiveFinish: CardFinish = finishLocked
      ? finish
      : detectedFoilStar
        ? "foil"
        : bottomHint.isFirstEdition && finish === "nonfoil" && gameFinishes.includes("first_ed")
          ? "first_ed"
          : finish
    const firstResolved = resolveScannedPrinting(game, match.name, bottomHint, {
      setLock: lockedSet || undefined,
      finish: effectiveFinish,
      condition,
      artHash: frameArtHash.current,
      faceSignature: frameSignature.current,
    })
    const starredJustBefore =
      !finishLocked && effectiveFinish !== "foil" && starMatches(firstResolved.printing)
    const resolved = starredJustBefore
      ? resolveScannedPrinting(game, match.name, bottomHint, {
          setLock: lockedSet || undefined,
          finish: "foil",
          condition,
          artHash: frameArtHash.current,
          faceSignature: frameSignature.current,
        })
      : firstResolved
    const judgment = judgeScanFrame({
      game,
      profile: scanProfile,
      frame: frameRead,
      match,
      bottomHint,
      lockedSet,
      resolved,
      detected: Boolean(photo.cardCorners),
    })
    const { evidence, confirmedCode } = judgment
    const frameKey = scanFrameKey(scanProfile, match.name, confirmedCode ? bottomHint : {})
    if (__DEV__) {
      const named = cardRead.current
      cardRead.current =
        named?.name === match.name
          ? { ...named, reads: named.reads + 1 }
          : { name: match.name, firstAt: now, reads: 1 }
    }
    const held = nameInFrame.current
    if (held && sameScanFrame(scanProfile, held, frameKey)) {
      const refinedFrameKey = frameKey === match.name ? held : frameKey
      if (held !== refinedFrameKey) {
        recentSeenAtByName.current.delete(held)
        const scanId = cameraScanIdByName.current.get(held)
        if (scanId !== undefined) {
          cameraScanIdByName.current.delete(held)
          cameraScanIdByName.current.set(refinedFrameKey, scanId)
        }
        nameInFrame.current = refinedFrameKey
      }
      // why: the cooldown counts from the last sighting, so a card that stays peeking behind the next one never re-adds.
      recentSeenAtByName.current.set(refinedFrameKey, Date.now())
      maybeUpgradeLastAccepted(
        match.name,
        bottomHint,
        frameHasFoilStar,
        lockedSet,
        judgment.artRefuted || judgment.codeInTitleBand,
      )
      candidateName.current = undefined
      candidateBottomLines.current = []
      candidateFoilStar.current = false
      recentVotes.current = []
      showSameCard(match.name)
      return
    }
    const lastSeenAt = recentSeenAtByName.current.get(frameKey)
    const withinCooldown =
      lastSeenAt !== undefined && Date.now() - lastSeenAt < REACCEPT_COOLDOWN_MS
    // why: a green outline isolates the front card from peeking cards behind the stack, so once another card was scanned, a steady outlined copy can pass the 2-frame vote without waiting out the peeking cooldown.
    const outlinedNewCard =
      Boolean(photo.cardCorners) &&
      nameInFrame.current !== undefined &&
      nameInFrame.current !== frameKey
    if (withinCooldown && !outlinedNewCard) {
      recentSeenAtByName.current.set(frameKey, Date.now())
      maybeUpgradeLastAccepted(
        match.name,
        bottomHint,
        frameHasFoilStar,
        lockedSet,
        judgment.artRefuted || judgment.codeInTitleBand,
      )
      candidateName.current = undefined
      candidateBottomLines.current = []
      candidateFoilStar.current = false
      recentVotes.current = []
      // why: one frame of a card peeking behind the front one must not move the tap target to it.
      if (readLastFrame === frameKey) {
        const cardChanged = nameInFrame.current !== frameKey
        if (cardChanged && correctedInFrame.current?.name !== match.name)
          correctedInFrame.current = undefined
        if (cardChanged) heldScanId.current = cameraScanIdByName.current.get(frameKey)
        nameInFrame.current = frameKey
        if (cardChanged) setStatus(heldCardStatus(match.name))
        else showSameCard(match.name)
      }
      return
    }
    const fastExact = judgment.fastEligible && !withinCooldown
    if (!fastExact) {
      recentVotes.current = judgment.artRefuted ? [] : [...recentVotes.current.slice(-2), frameKey]
      const votes = recentVotes.current.filter((entry) => entry === frameKey).length
      if (votes < 2) {
        candidateName.current = frameKey
        candidateBottomLines.current = combinedBottomLines.slice(-12)
        candidateFoilStar.current = detectedFoilStar
        prepareScanHaptics()
        // why: glare can let one frame read a card behind the held one, and the held card's prompt still applies.
        if (!nameInFrame.current) setStatus("steady")
        return
      }
      if (!judgment.voteSafe) {
        candidateName.current = frameKey
        candidateBottomLines.current = combinedBottomLines.slice(-12)
        candidateFoilStar.current = detectedFoilStar
        recentVotes.current = []
        if (!nameInFrame.current) setStatus("steady")
        return
      }
    }
    candidateName.current = undefined
    candidateBottomLines.current = []
    candidateFoilStar.current = false
    recentVotes.current = []
    if (correctedInFrame.current?.name !== match.name) correctedInFrame.current = undefined
    nameInFrame.current = frameKey
    recentSeenAtByName.current.set(frameKey, Date.now())
    // why: the card counts as in the deck from here, before add() puts it in addedRef.
    setStatus(singleton && !BASIC_LANDS.has(match.name) ? { alreadyInDeck: match.name } : "same")
    const alternates = nameIndex
      ? closestNamesFromCardTop(nameIndex, rowsFromCardTop, ALTERNATE_COUNT + 1, scanProfile)
          .filter((name) => name !== match.name)
          .slice(0, ALTERNATE_COUNT)
      : []
    if (lockedSet && !resolved.printing) {
      rejectedBySetLock.current.add(match.name)
      session.current.skipped += 1
      scanHaptic("skipped")
      setStatus({
        error: translate("decks:cardScan.notInLockedSet", { card: match.name, set: lockedSet }),
      })
      return
    }
    rejectedBySetLock.current.delete(match.name)
    if (usedCollectorFallback) session.current.collectorFallbacks += 1
    const scanId = accept(
      {
        ...match,
        alternates,
        cardId: resolved.printing?.cardId,
        printingId: resolved.printing?.printingId,
        setCode: resolved.printing?.setCode ?? bottomHint.setCode,
        collectorNumber: resolved.printing?.collectorNumber ?? bottomHint.collectorNumber,
        finish: resolved.finish,
        condition,
        language: bottomHint.language ?? "en",
        imageUrl: resolved.printing?.smallImageUrl ?? resolved.printing?.imageUrl,
        retailCents: resolved.price.retailCents,
        buylistCents: resolved.price.buylistCents,
      },
      { evidence, bottomLines: combinedBottomLines, visualPick: visualPickOf(resolved) },
    )
    heldScanId.current = scanId
    if (scanId === undefined) return
    cameraScanIdByName.current.set(frameKey, scanId)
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
    const last = lastAcceptedCard.current
    if (last?.id !== id || !last.printingId) return
    if (tally.card !== "confirmed" || tally.printing !== "ambiguous" || tally.printingEdited) return
    // why: addedRef catches up in an effect, so a refinement just before the deadline is only in lastAcceptedCard yet.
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

  // why: a warning like a set-lock rejection is about the card still in view, so its repeat frames keep it.
  function keepErrorOr(next: ScanStatus) {
    setStatus((current) => (typeof current === "object" && "error" in current ? current : next))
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
    const name = scanFrameName(nameInFrame.current)
    const heldKey = nameInFrame.current
    if (!heldKey || !name || Date.now() - lastAcceptedAt.current < ADD_ANOTHER_DEBOUNCE_MS) return
    recentSeenAtByName.current.delete(heldKey)
    nameInFrame.current = undefined
    candidateName.current = undefined
    candidateBottomLines.current = []
    candidateFoilStar.current = false
    recentVotes.current = []
    setStatus("looking")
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
    if (printing.printingId !== target.printingId) {
      session.current.printingEdited += 1
      const tally = cameraAdds.current.get(target.id)
      if (tally) tally.printingEdited = true
    }
    if (edit.finish !== target.finish) session.current.finishEdited += 1
    if (lastAcceptedCard.current?.id === target.id) lastAcceptedCard.current = undefined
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
    const printing = target.printingId ? catalogDb.getPrinting(game, target.printingId) : undefined
    if (!printing) return
    const finish = copy.finish ?? target.finish
    const price = lookupPrintingPrice(game, printing.printingId, finish, target.condition)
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
    const { id, state: _state, ...copy } = card
    // why: an edit still waiting on the first add is the printing the player chose, so the copy takes it.
    accept({ ...copy, ...pendingEdits.current.get(id) })
    // why: the copy repeats a card already confirmed, so later frames must not refine its finish or printing.
    lastAcceptedCard.current = undefined
  }

  function applySetLock(next: string) {
    setSetLock(next)
    setSetLockDraft(next)
    const heldName = scanFrameName(nameInFrame.current)
    if (heldName && rejectedBySetLock.current.has(heldName)) {
      if (nameInFrame.current) recentSeenAtByName.current.delete(nameInFrame.current)
      nameInFrame.current = undefined
      candidateName.current = undefined
      recentVotes.current = []
    }
    rejectedBySetLock.current.clear()
    // why: refining under the new lock could move the card just added to another printing.
    lastAcceptedCard.current = undefined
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
    cameraAdds.current.delete(wrong.id)
    const correction = replace(wrong, name).finally(() => corrections.current.delete(correction))
    corrections.current.add(correction)
  }

  async function replace(wrong: ScannedCard, name?: string) {
    setFixing(undefined)
    const held =
      wrong.id === heldScanId.current && wrong.name === scanFrameName(nameInFrame.current)
    const lockedSet = setLock.trim().toUpperCase()
    const replacement = name
      ? resolveScannedPrinting(
          game,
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
    const originalKey = nameInFrame.current
    const correction =
      held && name && originalKey ? { misread: wrong.name, originalKey, name } : undefined
    // why: set before the removal awaits, so a right read of the held card meanwhile counts as the replacement.
    if (correction) {
      correctedInFrame.current = correction
      nameInFrame.current = name
      recentSeenAtByName.current.set(correction.name, Date.now())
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
      if (correction && id !== undefined && correctedInFrame.current === correction) {
        heldScanId.current = id
        cameraScanIdByName.current.set(name, id)
      }
    }
  }

  function switchGame(next: CollectionGame) {
    if (closingRef.current) return
    closingRef.current = true
    onGameChange?.(next)
  }

  async function close() {
    if (closingRef.current) return
    closingRef.current = true
    clearTimeout(reviewTimer.current)
    setClosing(true)
    await Promise.all(corrections.current)
    await addWaitingCards()
    const results = await Promise.all(lookups.current.values())
    const failed = results.filter((result) => "error" in result).length
    const cameraTallies = [...cameraAdds.current.values()]
    const confirmedCards = cameraTallies.filter((tally) => tally.card === "confirmed")
    const prompts = confirmedCards.filter((tally) => tally.printing === "ambiguous")
    captureAnalytics("card_scan_completed", {
      system: game,
      duration_ms: Date.now() - session.current.startedAt,
      added_count: results.length - failed,
      failed_count: failed,
      skipped_count: session.current.skipped,
      fixed_count: session.current.fixed,
      read_count: session.current.reads,
      outlined_read_count: session.current.outlinedReads,
      printing_edited_count: session.current.printingEdited,
      finish_edited_count: session.current.finishEdited,
      collector_fallback_count: session.current.collectorFallbacks,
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
      ...(session.current.peakHeat && { peak_heat: session.current.peakHeat }),
    })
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
    !closing &&
    !reviewing
  useEffect(() => {
    scanningRef.current = scanning
  }, [scanning])

  const lastPrinting = useMemo(
    () =>
      showPrereleaseHud && last?.printingId
        ? catalogDb.getPrinting(game, last.printingId)
        : undefined,
    [showPrereleaseHud, game, last?.printingId],
  )
  const lastFinishChoices = useMemo(() => {
    if (!lastPrinting) return []
    const siblings = listCardPrintings(
      game,
      printingLevelIdentity
        ? { name: lastPrinting.name }
        : { name: lastPrinting.name, cardId: lastPrinting.cardId },
      { cardIdMayBePrinting: true },
    )
    return finishChoicesForPrinting(game, lastPrinting, siblings, gameFinishes)
  }, [game, lastPrinting, printingLevelIdentity, gameFinishes])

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
              const heldName = scanFrameName(nameInFrame.current)
              setStatus(heldName ? heldCardStatus(heldName) : "looking")
            }
          : undefined,
    }
  }

  function barItems(card: ScannedCard): ScanBarItem[] {
    const editsCopy = Boolean((onScanPrinting || deck) && onUpdatePrinting && lastPrinting)
    const activeVariant = lastPrinting?.variant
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
                  game,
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
                            onScanPrinting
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
                    {pausedOnSame ? (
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
                  ? catalogDb.getPrinting(game, previewing.printingId)?.imageUrl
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
          onClose={() => setReviewing(false)}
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
              keyExtractor={(card) => `${card.id}`}
              estimatedItemSize={REVIEW_ROW_HEIGHT}
              renderItem={({ item }) => (
                <View style={themed($reviewRow)}>
                  <TouchableOpacity
                    style={$reviewCardTap}
                    accessibilityRole="button"
                    accessibilityLabel={cardLabel(item)}
                    onPress={() => {
                      afterSheet.current = () => setPreviewing(item)
                      setReviewing(false)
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
                  {removeCard ? (
                    <Button tx="decks:cardScan.wrongCard" onPress={() => setFixing(item)} />
                  ) : null}
                </View>
              )}
            />
            <Button
              testID="card-scan-keep-scanning"
              preset="primary"
              tx="decks:cardScan.keepScanning"
              onPress={() => setReviewing(false)}
            />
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
      {pickingPrinting ? (
        <PrintingPickerSheet
          visible
          game={game}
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
            },
          }))}
          onClose={() => setChoosingGame(false)}
          onDismissed={() => {
            const next = pendingGame.current
            pendingGame.current = undefined
            if (next) switchGame(next)
          }}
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
const $systemBadgeSlot: ViewStyle = { alignItems: "center" }
const $systemPill: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xxs,
  paddingHorizontal: spacing.sm,
  paddingVertical: 5,
  borderRadius: radius.full,
  backgroundColor: CAMERA_BACKING,
}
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
const $alternates: ViewStyle = { gap: 8 }
