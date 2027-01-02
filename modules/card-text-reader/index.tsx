import { Platform, Vibration, type ViewProps } from "react-native"
import { requireNativeView, requireOptionalNativeModule } from "expo"
import * as Haptics from "expo-haptics"

export type CardTextLine = {
  text: string
  x: number
  y: number
  width: number
  height: number
  angle: number
  confidence: number
  foilStar?: boolean
}

type Point = { x: number; y: number }

export type CardRectangle = {
  aspect: number
  share: number
  rejected?: "shape" | "position" | "size"
}

export type CardEnergySample = { center: string; body: string; lower: string }

// why: edges are fractions of the detected outline and may run past 0 to 1, because the outline often follows the frame inside the border.
export type CardColorRegion = {
  key: string
  left: number
  right: number
  top: number
  bottom: number
  cols: number
  rows: number
  subsamples?: number
}

export type CardScanBand = {
  top: number
  bottom: number
  level?: "fast" | "accurate"
  fallback?: boolean
  languages?: readonly string[]
}

export type CardAcquisitionStartSignal = "active" | "sceneChanged" | "outline"

export type CardAcquisitionTiming = {
  startSignal: CardAcquisitionStartSignal
  firstOutlineMs?: number
  firstBandOcrMs?: (number | null)[]
}

type SignedBytesHex = string
type RgbGridHex = string

export type CardPhotoText = {
  width: number
  height: number
  lines: CardTextLine[]
  bottomLines?: CardTextLine[]
  bandLines?: CardTextLine[][]
  artHash?: string
  signature?: string
  signatureCols?: number
  signatureRows?: number
  // why: binaries from before the Basic Energy matcher omit this, so their frames stay OCR-only.
  energy?: CardEnergySample
  // why: row-major full-range BT.601 YCbCr cells (3 bytes each, as hex) by region key; binaries from before color regions omit this.
  regionColors?: Record<string, string>
  // why: binaries from before configurable crops omit this, so a custom band is not treated as read.
  nativeScan?: number
  // why: binaries from before camera timing omit this, so processing latency has no sample there.
  processingMs?: number
  // why: binaries from before acquisition timing omit this, so acquisition latency has no sample there.
  acquisition?: CardAcquisitionTiming
  cardCorners?: Point[]
  // why: native sends this once when motion settles into a new scene, so orientation can reset per card.
  sceneChanged?: boolean
  // why: these come only while a scan model is set, and binaries from before it omit them.
  picture?: SignedBytesHex
  nearest?: { id: string; score: number }[]
  // why: older native builds omit these.
  art?: string
  sameCard?: true
  colors?: RgbGridHex
  pictureMs?: number
  capture?: CardCaptureNote
  detection?: { rectangles: CardRectangle[]; thermal?: "nominal" | "fair" | "serious" | "critical" }
}

export type CardCaptureNote = { video?: string; videoMs?: number; frame?: string }

export type CardCaptureOptions = {
  directory: string
  videoBitsPerSecond: number
  videoShortSide: number
  frameEveryMs: number
  frameQuality: number
}

export type CardCameraCapabilities = {
  minZoom: number
  maxZoom: number
  zoomPresets: number[]
  hasTorch: boolean
  nativeScan?: number
}

export type ScanModel = {
  model: string
  coreMl?: string
  cards: string
  colorColumns?: number
  colorRows?: number
}

// why: until it loads, and on binaries from before it, the phone's older card finder is used.
export type EdgeModel = {
  model: string
  reach: number
  minScore: number
}

type CardTextCameraProps = ViewProps & {
  active: boolean
  guide?: Point & { width: number; height: number }
  torch?: boolean
  torchLevel?: number
  zoom?: number
  foilLanguages?: readonly string[]
  minCardShare?: number
  accurateFallback?: boolean
  ocrBands?: readonly CardScanBand[]
  cardAspect?: number
  artBand?: CardScanBand
  faceSignatures?: boolean
  energySymbols?: boolean
  scanModel?: ScanModel
  edgeModel?: EdgeModel
  // why: binaries from before these ignore them and keep reading everything at full speed.
  readsPicture?: boolean
  readEveryMs?: number
  sameCard?: { picture?: string; art?: string }
  capture?: CardCaptureOptions
  colorRegions?: readonly CardColorRegion[]
  onText: (event: { nativeEvent: CardPhotoText }) => void
  onCapabilities?: (event: { nativeEvent: CardCameraCapabilities }) => void
}

export type JapaneseOcrStatus = "notDownloaded" | "downloading" | "ready" | "unavailable" | "failed"

type CardTextReaderModule = {
  haptic?: (kind: "added") => Promise<void>
  prepareHaptics?: () => Promise<void>
  supportsJapaneseCardText?: boolean
  canCaptureScans?: boolean
  zipDirectory?: (from: string, to: string) => Promise<void>
  getJapaneseOcrStatus?: () => Promise<JapaneseOcrStatus>
  downloadJapaneseOcr?: () => Promise<void>
  scanModelFolder?: string
  scorePrintings?: (cards: string, picture: string, ids: readonly string[]) => (number | null)[]
}
export type ScanHaptic = "added" | "rejected" | "match"

const nativeModule = requireOptionalNativeModule<CardTextReaderModule>("CardTextReader")

/** why: null on web, Jest, and binaries built before the module existed. */
export const canReadCardText = nativeModule !== null

export const scanModelFolder = nativeModule?.scanModelFolder

export const scorePrintings = (cards: string, picture: string, ids: readonly string[]) =>
  nativeModule?.scorePrintings?.(cards, picture, ids).map((score) => score ?? undefined) ?? []

/** why: updates reach binaries from before scans could be recorded. */
export const canCaptureScans = Boolean(nativeModule?.canCaptureScans)

export async function zipDirectory(from: string, to: string) {
  await nativeModule?.zipDirectory?.(from, to)
}

/** why: iOS Vision (16.4+) has scoped Japanese OCR; Android requires a binary with ML Kit Japanese + Play Services; web has no native reader. */
export function supportsJapaneseCardText(
  platform: string = Platform.OS,
  hasNativeReader: boolean = canReadCardText,
  nativeSupportsJapanese: boolean = Boolean(nativeModule?.supportsJapaneseCardText),
): boolean {
  if (!hasNativeReader) return false
  if (platform === "ios") return true
  if (platform === "android") return nativeSupportsJapanese
  return false
}

/** why: status checks must never trigger a model download; iOS uses built-in Vision OCR and old/unsupported clients fail closed. */
export async function getJapaneseOcrStatus(
  platform: string = Platform.OS,
  hasNativeReader: boolean = canReadCardText,
  moduleOverride: Pick<CardTextReaderModule, "getJapaneseOcrStatus"> | null = nativeModule,
): Promise<JapaneseOcrStatus> {
  if (!hasNativeReader) return "unavailable"
  if (platform === "ios") return "ready"
  if (platform === "android" && moduleOverride?.getJapaneseOcrStatus) {
    return moduleOverride.getJapaneseOcrStatus()
  }
  return "unavailable"
}

/** why: resolves only when Japanese OCR is ready; rejects on failure or on old/unsupported clients. */
export async function downloadJapaneseOcr(
  platform: string = Platform.OS,
  hasNativeReader: boolean = canReadCardText,
  moduleOverride: Pick<CardTextReaderModule, "downloadJapaneseOcr"> | null = nativeModule,
): Promise<void> {
  if (!hasNativeReader) {
    throw new Error("Japanese OCR is unavailable on this client")
  }
  if (platform === "ios") return
  if (platform === "android" && moduleOverride?.downloadJapaneseOcr) {
    await moduleOverride.downloadJapaneseOcr()
    return
  }
  throw new Error("Japanese OCR is unavailable on this client")
}

// why: iOS fixes a vibration at about 400ms, so Android matches it.
const LONG_BUZZ_MS = 400

/** why: binaries without the native haptic fall back to expo-haptics. */
export function scanHaptic(kind: ScanHaptic) {
  if (kind !== "added") {
    Vibration.vibrate(LONG_BUZZ_MS)
    return
  }
  const played =
    nativeModule?.haptic?.(kind) ?? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
  void played.catch(() => undefined)
}

/** why: called when a card is about to be accepted, so its haptic plays without warm-up lag. */
export function prepareScanHaptics() {
  void nativeModule?.prepareHaptics?.().catch(() => undefined)
}

const NativeCardTextCamera = canReadCardText
  ? requireNativeView<CardTextCameraProps>("CardTextReader")
  : undefined

export function CardTextCamera(props: CardTextCameraProps) {
  return NativeCardTextCamera ? <NativeCardTextCamera {...props} /> : null
}
