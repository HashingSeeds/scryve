import type { CardAcquisitionTiming } from "../../../modules/card-text-reader"

const HEAT_ORDER = ["nominal", "fair", "serious", "critical"] as const
export type ScanHeat = (typeof HEAT_ORDER)[number]

type GapBucket = "under1" | "1to3" | "3to6" | "over6"

function gapBucket(gapMs: number): GapBucket {
  if (gapMs < 1_000) return "under1"
  if (gapMs < 3_000) return "1to3"
  if (gapMs < 6_000) return "3to6"
  return "over6"
}

export type ScanDiagnosticsSummary = {
  processing_latency_ms?: number
  processing_sample_count: number
  first_outline_latency_ms?: number
  first_outline_sample_count: number
  first_band0_ocr_latency_ms?: number
  first_band0_ocr_sample_count: number
  first_band1_ocr_latency_ms?: number
  first_band1_ocr_sample_count: number
  accept_latency_ms?: number
  accept_latency_sample_count: number
  peak_heat?: ScanHeat
  heat_change_count?: number
  same_card_readd_after_blank_count: number
  same_card_readd_after_blank_explicit_count: number
  same_card_repeat_tap_count: number
  same_card_readd_under_1s_count: number
  same_card_readd_1_to_3s_count: number
  same_card_readd_3_to_6s_count: number
  same_card_readd_over_6s_count: number
}

export class ScanDiagnostics {
  private processingTotalMs = 0
  private processingSamples = 0
  private firstOutlineTotalMs = 0
  private firstOutlineSamples = 0
  private firstBand0OcrTotalMs = 0
  private firstBand0OcrSamples = 0
  private firstBand1OcrTotalMs = 0
  private firstBand1OcrSamples = 0
  private acceptLatencyTotalMs = 0
  private acceptLatencySamples = 0
  private lastHeat: ScanHeat | undefined
  private peakHeat: ScanHeat | undefined
  private heatChanges = 0
  private lastAdd: { name: string; at: number } | undefined
  private blankResetSinceLastAdd = false
  private repeatTapPending = false
  private repeatTapCount = 0
  private afterBlankCount = 0
  private afterBlankExplicitCount = 0
  private afterBlankBuckets: Record<GapBucket, number> = {
    "under1": 0,
    "1to3": 0,
    "3to6": 0,
    "over6": 0,
  }

  // why: binaries from before camera timing omit it, so those frames add no sample.
  recordProcessing(durationMs: number | undefined) {
    if (durationMs === undefined || !Number.isFinite(durationMs) || durationMs < 0) return
    this.processingTotalMs += durationMs
    this.processingSamples += 1
  }

  // why: binaries from before acquisition timing omit it, so those frames add no sample.
  recordAcquisition(acquisition: CardAcquisitionTiming | undefined) {
    if (!acquisition) return
    const { firstOutlineMs, firstBandOcrMs } = acquisition
    if (firstOutlineMs !== undefined && Number.isFinite(firstOutlineMs) && firstOutlineMs >= 0) {
      this.firstOutlineTotalMs += firstOutlineMs
      this.firstOutlineSamples += 1
    }
    if (!firstBandOcrMs) return
    const band0 = firstBandOcrMs[0]
    if (band0 !== undefined && band0 !== null && Number.isFinite(band0) && band0 >= 0) {
      this.firstBand0OcrTotalMs += band0
      this.firstBand0OcrSamples += 1
    }
    const band1 = firstBandOcrMs[1]
    if (band1 !== undefined && band1 !== null && Number.isFinite(band1) && band1 >= 0) {
      this.firstBand1OcrTotalMs += band1
      this.firstBand1OcrSamples += 1
    }
  }

  observeHeat(heat: ScanHeat | undefined) {
    if (!heat || !HEAT_ORDER.includes(heat)) return
    if (this.lastHeat !== undefined && this.lastHeat !== heat) this.heatChanges += 1
    this.lastHeat = heat
    if (!this.peakHeat || HEAT_ORDER.indexOf(heat) > HEAT_ORDER.indexOf(this.peakHeat))
      this.peakHeat = heat
  }

  noteBlankReset() {
    this.blankResetSinceLastAdd = true
  }

  noteRepeatTap() {
    this.repeatTapPending = true
  }

  recordAccept({
    name,
    at,
    explicitRepeat = false,
    acceptLatencyMs,
  }: {
    name: string
    at: number
    explicitRepeat?: boolean
    acceptLatencyMs?: number
  }) {
    if (acceptLatencyMs !== undefined && Number.isFinite(acceptLatencyMs) && acceptLatencyMs >= 0) {
      this.acceptLatencyTotalMs += acceptLatencyMs
      this.acceptLatencySamples += 1
    }
    const explicit = explicitRepeat || this.repeatTapPending
    this.repeatTapPending = false
    const previous = this.lastAdd
    if (previous?.name === name) {
      if (explicit) {
        this.repeatTapCount += 1
        if (this.blankResetSinceLastAdd) this.afterBlankExplicitCount += 1
      } else if (this.blankResetSinceLastAdd) {
        this.afterBlankCount += 1
        this.afterBlankBuckets[gapBucket(Math.max(0, at - previous.at))] += 1
      }
    }
    this.blankResetSinceLastAdd = false
    this.lastAdd = { name, at }
  }

  summary(): ScanDiagnosticsSummary {
    const {
      processingSamples,
      firstOutlineSamples,
      firstBand0OcrSamples,
      firstBand1OcrSamples,
      acceptLatencySamples,
      peakHeat,
    } = this
    return {
      ...(processingSamples > 0 && {
        processing_latency_ms: Math.round(this.processingTotalMs / processingSamples),
      }),
      processing_sample_count: processingSamples,
      ...(firstOutlineSamples > 0 && {
        first_outline_latency_ms: Math.round(this.firstOutlineTotalMs / firstOutlineSamples),
      }),
      first_outline_sample_count: firstOutlineSamples,
      ...(firstBand0OcrSamples > 0 && {
        first_band0_ocr_latency_ms: Math.round(this.firstBand0OcrTotalMs / firstBand0OcrSamples),
      }),
      first_band0_ocr_sample_count: firstBand0OcrSamples,
      ...(firstBand1OcrSamples > 0 && {
        first_band1_ocr_latency_ms: Math.round(this.firstBand1OcrTotalMs / firstBand1OcrSamples),
      }),
      first_band1_ocr_sample_count: firstBand1OcrSamples,
      ...(acceptLatencySamples > 0 && {
        accept_latency_ms: Math.round(this.acceptLatencyTotalMs / acceptLatencySamples),
      }),
      accept_latency_sample_count: acceptLatencySamples,
      ...(peakHeat !== undefined && {
        peak_heat: peakHeat,
        heat_change_count: this.heatChanges,
      }),
      same_card_readd_after_blank_count: this.afterBlankCount,
      same_card_readd_after_blank_explicit_count: this.afterBlankExplicitCount,
      same_card_repeat_tap_count: this.repeatTapCount,
      same_card_readd_under_1s_count: this.afterBlankBuckets.under1,
      same_card_readd_1_to_3s_count: this.afterBlankBuckets["1to3"],
      same_card_readd_3_to_6s_count: this.afterBlankBuckets["3to6"],
      same_card_readd_over_6s_count: this.afterBlankBuckets.over6,
    }
  }
}

export function createScanDiagnostics() {
  return new ScanDiagnostics()
}
