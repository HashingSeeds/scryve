import { useEffect, useMemo, useRef, useState } from "react"
import {
  FlatList,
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
import { Screen } from "@/components/Screen"
import { Sheet } from "@/components/Sheet"
import { $sizeStyles, Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import {
  listCardPrintings,
  lookupPrintingPrice,
  normalizePrintingName,
  preferredFinish,
} from "@/features/collection/cardPricing"
import {
  catalogSetYears,
  resolveScannedPrinting,
  scanHintForCard,
  useCatalogSync,
} from "@/features/collection/catalogSync"
import {
  finishChoicesForPrinting,
  isFoilTreatmentVariant,
} from "@/features/collection/printingFinishes"
import { PrintingPickerSheet } from "@/features/collection/PrintingPickerSheet"
import {
  supportsCardScanning,
  systemCommerceCapabilities,
} from "@/features/collection/systemCapabilities"
import { LOCAL_KEYS, syncStatsEnabled } from "@/features/game/localPersistence"
import { playSystemShortLabel, type PlaySystemId } from "@/features/game/playSystems"
import { VISIBLE_SYSTEM_IDS } from "@/features/game/systemVisibility"
import { prereleaseBuild } from "@/features/updates/appUpdate"
import { formatCurrency, joinParts, separator } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"
import { useAppTheme } from "@/theme/context"
import { radius } from "@/theme/radius"
import type { ThemedStyle } from "@/theme/types"
import { captureAnalytics } from "@/utils/analytics"
import { storage } from "@/utils/storage"
import { useReducedMotion } from "@/utils/useReducedMotion"

import {
  closestNamesFromCardTop,
  matchKey,
  namesFromCardTop,
  nameFromYugiohEffect,
  type CardNameIndex,
  type CardNameMatch,
} from "./cardNameMatch"
import {
  COLLECTOR_LANGUAGES,
  cardScanSpec,
  collectorHintFromCardBottom,
  sameScanFrame,
  scanFrameKey,
  scanFrameName,
  scanOcrBands,
  type CollectorHint,
} from "./cardScan"
import { CardScanStats } from "./CardScanStats"
import {
  framedLineObjectsFromCardBottom,
  framedRowsFromCardTop,
  outlinedCardInView,
  type ScanFraming,
} from "./cardTextLayout"
import type { DeckScanSlot } from "./deckScanSlot"
import {
  CAMERA_BACKING,
  CAMERA_WARN,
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

const PRINTING_EVIDENCE_RANK = { none: 0, artist: 1, setOrNumber: 2, setAndNumber: 3 } as const
type PrintingEvidence = keyof typeof PRINTING_EVIDENCE_RANK

const collectorKey = (collectorNumber: string) =>
  collectorNumber.toLowerCase().split("/")[0]?.replace("★", "").replace(/^0+/, "") || "0"

const collectorDenominatorKey = (collectorNumber: string) => {
  const parts = collectorNumber.toLowerCase().split("/")
  return parts.length > 1 ? parts[1].replace(/^0+/, "") || undefined : undefined
}

// why: a misread can fall back to another printing, so a read only counts once the resolved printing carries it; until then later frames can still refine.
function printingEvidence(
  game: string,
  hint: CollectorHint,
  lockedSet: string,
  printing?: Pick<CatalogPrinting, "setCode" | "collectorNumber" | "artist">,
): PrintingEvidence {
  const setCode = (hint.setCode || lockedSet).toLowerCase()
  const number = hint.collectorNumber
  const setRead = Boolean(hint.setCode) && (!printing || printing.setCode === setCode)
  const numberRead = Boolean(
    number && (!printing || collectorKey(printing.collectorNumber) === collectorKey(number)),
  )
  const denominatorRead = Boolean(
    hint.collectorDenominator &&
    (!printing ||
      collectorDenominatorKey(printing.collectorNumber) ===
        hint.collectorDenominator.toLowerCase().replace(/^0+/, "")),
  )
  // why: a set lock alone reads nothing off the card, so a later artist read can still refine it.
  if (numberRead && setCode && (!printing || printing.setCode === setCode)) return "setAndNumber"
  if (numberRead && denominatorRead) return "setAndNumber"
  if (setRead || numberRead || denominatorRead) return "setOrNumber"
  if (hint.artist && (!printing || printing.artist === hint.artist)) return "artist"
  if (
    hint.copyrightYear &&
    (!printing || catalogSetYears(game).get(printing.setCode) === hint.copyrightYear)
  ) {
    return "artist"
  }
  return "none"
}

export function reconcileReadWithHint(
  game: string,
  topRead: CardNameMatch | undefined,
  hint: CollectorHint,
): { read: CardNameMatch | undefined; usedCollectorFallback: boolean } {
  if (hint.isToken) return { read: undefined, usedCollectorFallback: false }

  const candidatePrintings = (): CatalogPrinting[] => {
    if (hint.setCode && hint.collectorNumber) {
      const exact = catalogDb.findPrintingBySetNumber(game, hint.setCode, hint.collectorNumber)
      if (exact) return [exact]
    }
    if (hint.collectorNumber && hint.collectorDenominator) {
      const byRatio = catalogDb.findPrintingsByCollectorRatio(
        game,
        hint.collectorNumber,
        hint.collectorDenominator,
      )
      if (byRatio.length > 0) return byRatio
    }
    if (hint.passcode) {
      const byPasscode = catalogDb.findPrintingsByCardId(game, hint.passcode)
      if (byPasscode.length > 0) return byPasscode
    }
    return []
  }

  if (topRead) {
    // why: metallic suffixes ("M Gardevoir EX", "Charizard V") often drop under glare, leaving the base name ("Gardevoir") to match at 1.0; cross-checking against the collector strip corrects the card identity when the base name has no matching printing.
    const hasConcreteIdentifier = Boolean(
      (hint.setCode && hint.collectorNumber) ||
      (hint.collectorNumber && hint.collectorDenominator) ||
      hint.passcode ||
      hint.setCode,
    )
    if (hasConcreteIdentifier) {
      const printings = catalogDb.findPrintingsByName(game, normalizePrintingName(topRead.name))
      const topHasMatch = printings.some((printing) => {
        if (hint.passcode && printing.cardId === hint.passcode) return true
        if (
          hint.setCode &&
          hint.collectorNumber &&
          printing.setCode === hint.setCode.toLowerCase() &&
          collectorKey(printing.collectorNumber) === collectorKey(hint.collectorNumber)
        ) {
          return true
        }
        if (
          hint.collectorNumber &&
          hint.collectorDenominator &&
          collectorKey(printing.collectorNumber) === collectorKey(hint.collectorNumber) &&
          collectorDenominatorKey(printing.collectorNumber) ===
            hint.collectorDenominator.toLowerCase().replace(/^0+/, "")
        ) {
          return true
        }
        if (
          hint.setCode &&
          !hint.collectorNumber &&
          !hint.collectorDenominator &&
          printing.setCode === hint.setCode.toLowerCase()
        ) {
          return true
        }
        return false
      })
      if (!topHasMatch) {
        const directMatches = candidatePrintings()
        const matches =
          directMatches.length > 0
            ? directMatches
            : hint.setCode
              ? catalogDb.findPrintingsBySet(game, hint.setCode)
              : []
        const topKey = matchKey(topRead.name)
        const topFirstWord = topKey.split(" ")[0]
        const exactSetMatch = Boolean(hint.setCode && hint.collectorNumber)
        const nameRelated = [
          ...new Map(
            matches
              .filter((printing) => {
                const key = matchKey(printing.name)
                if (!topKey) return false
                if (key.includes(topKey) || topKey.includes(key)) return true
                // why: glare can misread "Zacian ex" as "Zacian V"; when set+number is exact (e.g. "svp 198"), sharing the leading Pokémon name confirms the right variant.
                return Boolean(
                  exactSetMatch && topFirstWord.length >= 4 && key.split(" ")[0] === topFirstWord,
                )
              })
              .map((printing) => [printing.name, printing]),
          ).values(),
        ]
        const prefixRelated =
          nameRelated.length > 1
            ? nameRelated.filter((printing) => matchKey(printing.name).startsWith(`${topKey} `))
            : nameRelated
        const narrowed = prefixRelated.length === 1 ? prefixRelated : nameRelated
        if (narrowed.length === 1) {
          return {
            read: { name: narrowed[0].name, similarity: 0.99 },
            usedCollectorFallback: true,
          }
        }
      }
    }
    if (hint.ruleBoxSuffix) {
      const suffix = hint.ruleBoxSuffix.toLowerCase()
      const topKey = matchKey(topRead.name)
      if (!topKey.endsWith(` ${suffix}`)) {
        const suffixed = catalogDb.findPrintingsByName(
          game,
          normalizePrintingName(`${topRead.name} ${suffix}`),
        )
        if (suffixed.length > 0) {
          return {
            read: { name: suffixed[0].name, similarity: 0.99 },
            usedCollectorFallback: true,
          }
        }
      }
    }
    return { read: topRead, usedCollectorFallback: false }
  }

  const matches = candidatePrintings()
  const uniqueNames = [...new Set(matches.map((printing) => printing.name))]
  // why: similarity below 1 keeps collector-strip fallback behind the 2-frame vote so a single OCR typo never false-scans.
  if (uniqueNames.length === 1) {
    return { read: { name: uniqueNames[0], similarity: 0.99 }, usedCollectorFallback: true }
  }
  return { read: undefined, usedCollectorFallback: false }
}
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
const READOUT_IMAGE = { width: 32, height: 44 }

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

export function CardScanner({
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
}: {
  game: string
  onGameChange?: (game: PlaySystemId) => void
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
}) {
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
  const [pickingPrinting, setPickingPrinting] = useState<ScannedCard>()
  const [reviewing, setReviewing] = useState(false)
  const [torchLevel, setTorchLevel] = useState(0)
  const [zoom, setZoom] = useState(1)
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
  const pendingGame = useRef<PlaySystemId>(undefined)
  const afterSheet = useRef<() => void>(undefined)
  const systemLabel = playSystemShortLabel(game)
  const scannableSystems = useMemo(
    () => VISIBLE_SYSTEM_IDS.filter((id) => supportsCardScanning(id)),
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
  const correctedInFrame = useRef<{ misread: string; name: string }>(undefined)
  // why: a +1 copy adds a row without changing the card in view, so the held card is tracked by scan ID.
  const heldScanId = useRef<number>(undefined)
  // why: a card back in frame is its camera scan, not a newer +1 copy of it.
  const cameraScanIdByName = useRef(new Map<string, number>())
  const lastFrameName = useRef<string>(undefined)
  const frameArtHash = useRef<string>(undefined)
  const recentSeenAtByName = useRef(new Map<string, number>())
  const lastAcceptedCard = useRef<{
    id: number
    name: string
    printingId?: string
    setCode?: string
    collectorNumber?: string
    finish: CardFinish
    condition: CardCondition
    evidence: PrintingEvidence
    artSelected: boolean
    acceptedAt: number
  }>(undefined)
  const rejectedBySetLock = useRef(new Set<string>())
  const waiting = useRef<ScannedCard[]>([])
  const batchTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const lookups = useRef(new Map<number, Promise<ScannedCardAdd>>())
  const settleLookup = useRef(new Map<number, (result: ScannedCardAdd) => void>())
  const retries = useRef(new Map<number, number>())
  const retryTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>())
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
  const baseFrameBorder = pausedOnSame ? "rgba(255,255,255,0.42)" : "#FFFFFF"
  const flashingFrame = useAnimatedStyle(() => ({
    borderColor: interpolateColor(flash.value, [0, 1], [baseFrameBorder, tint]),
  }))

  useEffect(() => {
    addedRef.current = added
  }, [added])

  useEffect(() => {
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(
      () => undefined,
    )
    const timers = retryTimers.current
    return () => {
      clearTimeout(batchTimer.current)
      for (const timer of timers.values()) clearTimeout(timer)
      void ScreenOrientation.unlockAsync().catch(() => undefined)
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
    recentSeenAtByName.current.delete(card.name)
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
    evidence: PrintingEvidence = "setAndNumber",
    bottomLines?: readonly string[],
    artSelected = false,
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
      const ms = Date.now() - lastAcceptedAt.current
      const bottom = bottomLines?.length ? [...new Set(bottomLines)].slice(-6) : undefined
      console.log(
        `SCANACCEPT ${JSON.stringify({
          game,
          name: card.name,
          ms,
          set: card.setCode,
          num: card.collectorNumber,
          finish: card.finish,
          lang: card.language,
          retailCents: card.retailCents,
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
      artSelected,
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
    const wantsArtRefine = Boolean(frameArtHash.current && last.printingId)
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
    })
    const nextPrinting = refined.printing
    const printingChanged = Boolean(
      nextPrinting?.printingId &&
      nextPrinting.printingId !== last.printingId &&
      (wantsPrintingRefine || refined.artHashSelected),
    )
    // why: an art-confirmed row already knows which parallel it is, so a different art means a different card is in view, not a better read of this one.
    if (last.artSelected && refined.artHashSelected && printingChanged) return
    // why: a tied hash resolves the default printing, which may not support the finish the accepted one does.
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
    if (!finishChanged && !printingChanged) {
      lastAcceptedCard.current = { ...last, evidence: nextEvidence }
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
    lastAcceptedCard.current = {
      ...last,
      finish: nextFinish,
      printingId: committed?.printingId ?? last.printingId,
      setCode: committed?.setCode ?? last.setCode,
      collectorNumber: committed?.collectorNumber ?? last.collectorNumber,
      evidence: nextEvidence,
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
    printingEditRevision.current.set(last.id, revision)
    const queued = waiting.current.find((item) => item.id === last.id)
    if (queued) {
      Object.assign(queued, scannerUpdate)
      updateCard(last.id, scannerUpdate)
      return
    }
    if (!onUpdatePrinting || !committed) return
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
      if (accepted !== false) return updateCard(last.id, scannerUpdate)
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
    if (closingRef.current || !view.current || !frame) return
    frameArtHash.current = photo.artHash
    const framing = { view: view.current, frame }
    outlinedCard.current = outlinedCardInView(photo, view.current)
    const rowsFromCardTop = framedRowsFromCardTop(photo, framing)
    const frameBottomLineObjects =
      photo.bottomLines && photo.bottomLines.length > 0
        ? photo.bottomLines
        : framedLineObjectsFromCardBottom(photo, framing)
    const frameBottomLines = frameBottomLineObjects.map((line) => line.text)
    const frameBottomHint = collectorHintFromCardBottom(frameBottomLines, scanProfile)
    const { match: topRead, peeking } = nameIndex
      ? namesFromCardTop(nameIndex, rowsFromCardTop, scanProfile)
      : { match: undefined, peeking: [] }
    const now = Date.now()
    for (const peekingName of peeking) {
      for (const key of recentSeenAtByName.current.keys()) {
        // why: One Piece keys recent sightings by name plus code, so a peeking card refreshes by its name part.
        if (scanFrameName(key) === peekingName)
          recentSeenAtByName.current.set(key, now)
      }
    }
    if (frameBottomHint.isToken) session.current.tokenSkipped += 1
    const { read: identified, usedCollectorFallback } = reconcileReadWithHint(
      game,
      topRead,
      frameBottomHint,
    )
    const read =
      identified ??
      (scanProfile === "yugioh" && nameIndex
        ? nameFromYugiohEffect(nameIndex, frameBottomLines)
        : undefined)
    const corrected = correctedInFrame.current
    const match =
      read && corrected?.misread === read.name
        ? { ...read, name: corrected.name, printedName: undefined }
        : read
    const readLastFrame = lastFrameName.current
    lastFrameName.current = match && scanFrameKey(scanProfile, match.name, frameBottomHint)
    const frameHasFoilStar = primaryFoilStar(frameBottomLineObjects)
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
          recentSeenAtByName.current.delete(correctedInFrame.current.misread)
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
    const sameCandidate = sameScanFrame(scanProfile, candidateName.current, observedKey)
    const combinedBottomLines = sameCandidate
      ? [...candidateBottomLines.current, ...frameBottomLines]
      : frameBottomLines
    const bottomHint = scanHintForCard(game, match.name, combinedBottomLines)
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
    })
    const starredJustBefore =
      !finishLocked && effectiveFinish !== "foil" && starMatches(firstResolved.printing)
    const resolved = starredJustBefore
      ? resolveScannedPrinting(game, match.name, bottomHint, {
          setLock: lockedSet || undefined,
          finish: "foil",
          condition,
          artHash: frameArtHash.current,
        })
      : firstResolved
    const evidence = printingEvidence(game, bottomHint, lockedSet, resolved.printing)
    // why: an OCR misread of the code must not split the frame into a second card, so only a code the catalog confirms keys the frame.
    const confirmedCode =
      Boolean(resolved.printing) &&
      bottomHint.collectorNumber?.trim().toUpperCase() ===
        resolved.printing?.collectorNumber?.trim().toUpperCase()
    const frameKey = scanFrameKey(scanProfile, match.name, confirmedCode ? bottomHint : {})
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
      maybeUpgradeLastAccepted(match.name, bottomHint, frameHasFoilStar, lockedSet)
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
      maybeUpgradeLastAccepted(match.name, bottomHint, frameHasFoilStar, lockedSet)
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
    // why: one face of a split card is often a common word ("Start"), a repeat within cooldown needs 2 steady frames, and games where many distinct cards share a base name (Pokémon) wait for 2 frames when no collector evidence is read yet so the bottom strip can lock in first.
    const fastExact =
      match.similarity === 1 &&
      !match.matchedOneFace &&
      Boolean(photo.cardCorners) &&
      !withinCooldown &&
      (!printingLevelIdentity ||
        PRINTING_EVIDENCE_RANK[evidence] >= PRINTING_EVIDENCE_RANK.setOrNumber)
    if (!fastExact) {
      recentVotes.current = [...recentVotes.current.slice(-2), frameKey]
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
      evidence,
      combinedBottomLines,
      resolved.artHashSelected,
    )
    heldScanId.current = scanId
    if (scanId !== undefined) cameraScanIdByName.current.set(frameKey, scanId)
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
    const name = nameInFrame.current
    if (!name || Date.now() - lastAcceptedAt.current < ADD_ANOTHER_DEBOUNCE_MS) return
    recentSeenAtByName.current.delete(name)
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
    if (printing.printingId !== target.printingId) session.current.printingEdited += 1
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

  function accept(
    card: Omit<ScannedCard, "id" | "state">,
    evidence: PrintingEvidence = "setAndNumber",
    bottomLines?: readonly string[],
    artSelected = false,
  ) {
    if (inDeckAlready(card.name)) {
      skip(card.name)
      return undefined
    }
    return add(card, evidence, bottomLines, artSelected)
  }

  function correct(wrong: ScannedCard, name?: string) {
    session.current.fixed += 1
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
    const correction = held && name ? { misread: wrong.name, name } : undefined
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

  async function close() {
    if (closingRef.current) return
    closingRef.current = true
    setClosing(true)
    await Promise.all(corrections.current)
    await addWaitingCards()
    const results = await Promise.all(lookups.current.values())
    const failed = results.filter((result) => "error" in result).length
    captureAnalytics("card_scan_completed", {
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
      used_zoom: session.current.usedZoom,
      used_torch: session.current.usedTorch,
      ...(session.current.peakHeat && { peak_heat: session.current.peakHeat }),
    })
    onClose()
  }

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
    const activeFoilVariant =
      lastPrinting?.variant && isFoilTreatmentVariant(lastPrinting.variant)
        ? lastPrinting.variant
        : undefined
    const items: ScanBarItem[] = []
    if (editsCopy && lastPrinting) {
      const currentChoiceIndex = lastFinishChoices.findIndex(
        (choice) =>
          choice.printing.printingId === lastPrinting.printingId && choice.finish === card.finish,
      )
      items.push({
        key: "finish",
        label: activeFoilVariant ?? translate(`decks:cardScan.finish.${card.finish}`),
        tone: card.finish === "nonfoil" && !activeFoilVariant ? "dim" : "tint",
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
        onPress: () => setPickingPrinting(card),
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
    <Modal visible animationType="slide" onRequestClose={() => void close()}>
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
                ocrBands={scanOcrBands(scanSpec, Platform.OS)}
                cardAspect={scanSpec.cardAspect}
                artBand={scanSpec.artBand}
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
                    afterSheet.current = () => setPickingPrinting(target)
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
            <FlatList
              testID="card-scan-review-list"
              style={$screen}
              data={added}
              keyExtractor={(card) => `${card.id}`}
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
          cardName={pickingPrinting.name}
          cardId={pickingPrinting.cardId}
          selectedPrintingId={pickingPrinting.printingId}
          initialFinish={pickingPrinting.finish}
          initialCondition={pickingPrinting.condition}
          onPick={(pick) => {
            const target = pickingPrinting
            setPickingPrinting(undefined)
            editCard(target, { ...pick, language: target.language })
          }}
          onClose={() => setPickingPrinting(undefined)}
        />
      ) : null}
      {onGameChange && scannableSystems.length > 1 ? (
        <DeckActionsSheet
          testID="card-scan-system-sheet"
          visible={choosingGame}
          actions={scannableSystems.map((id) => ({
            id: `scan-system-${id}`,
            label: playSystemShortLabel(id),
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
            if (next) onGameChange(next)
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
    </Modal>
  )
}

const $screen: ViewStyle = { flex: 1 }
const $onCamera: TextStyle = { color: "#FFFFFF" }
const $onCameraDim: TextStyle = { color: "rgba(255,255,255,0.72)" }
const $onCameraWarn: TextStyle = { color: CAMERA_WARN }
const $overlay: ViewStyle = { ...StyleSheet.absoluteFill, gap: 8 }
const $spacer: ViewStyle = { flex: 1 }
const $systemBadgeSlot: ViewStyle = { alignItems: "center" }
const $systemPill: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: 4,
  paddingHorizontal: 12,
  paddingVertical: 5,
  borderRadius: radius.full,
  backgroundColor: CAMERA_BACKING,
}
const $readout: ViewStyle = {
  marginHorizontal: 12,
  borderRadius: radius.lg,
  overflow: "hidden",
  backgroundColor: CAMERA_BACKING,
}
const $readoutRow: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: 8,
  minHeight: 56,
  paddingVertical: 6,
  paddingHorizontal: READOUT_PADDING,
}
const $readoutCardButton: ViewStyle = {
  flex: 1,
  flexDirection: "row",
  alignItems: "center",
  gap: 8,
  minWidth: 0,
}
const $logPill: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: 4,
  paddingHorizontal: 10,
  paddingVertical: 6,
  borderRadius: radius.full,
  backgroundColor: "rgba(255,255,255,0.14)",
  flexShrink: 0,
}
const $readoutImage: ImageStyle = READOUT_IMAGE
const $readoutText: ViewStyle = { flex: 1, minWidth: 0 }
const $hintSlot: ViewStyle = {
  alignItems: "center",
  justifyContent: "center",
  paddingHorizontal: 16,
}
const $hint: TextStyle = { color: "#FFFFFF", textAlign: "center", paddingHorizontal: 8 }
const $samePill: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: 6,
  paddingHorizontal: 12,
  paddingVertical: 6,
  borderRadius: radius.full,
  borderWidth: 1,
  backgroundColor: CAMERA_BACKING,
}
const $frameSlot: ViewStyle = { flexShrink: 1, alignItems: "center", justifyContent: "center" }
const $frame: ViewStyle = { borderWidth: 2, borderColor: "#FFFFFF", borderRadius: radius.xl }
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
  gap: 8,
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
  gap: 4,
}
const $previewActions: ViewStyle = {
  width: "100%",
  gap: 8,
}
const $addedName: ViewStyle = { flex: 1, minWidth: 0 }
const $alternates: ViewStyle = { gap: 8 }
