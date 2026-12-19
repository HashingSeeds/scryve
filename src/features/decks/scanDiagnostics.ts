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
  }: {
    name: string
    at: number
    explicitRepeat?: boolean
  }) {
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
    const { processingSamples, peakHeat } = this
    return {
      ...(processingSamples > 0 && {
        processing_latency_ms: Math.round(this.processingTotalMs / processingSamples),
      }),
      processing_sample_count: processingSamples,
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
