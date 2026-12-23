import { analyticsProperties } from "@/utils/analytics"

import { FACE_SIGNATURE_COLS, FACE_SIGNATURE_ROWS } from "./faceSignature"
import {
  MAX_FOIL_SAMPLE_FRAMES,
  newFoilFeatureAccumulator,
  observeFoilFrame,
  resolveAutoFinishLabel,
  summarizeFoilFeatures,
} from "./foilFeatures"

const COLS = FACE_SIGNATURE_COLS
const ROWS = FACE_SIGNATURE_ROWS

function encodeGrid(pixelAt: (row: number, col: number) => number): string {
  let hex = ""
  for (let row = 0; row < ROWS; row += 1) {
    for (let col = 0; col < COLS; col += 1) {
      const value = Math.max(0, Math.min(255, Math.round(pixelAt(row, col))))
      hex += value.toString(16).padStart(2, "0")
    }
  }
  return hex
}

const CORNERS_BASE = [
  { x: 100, y: 100 },
  { x: 300, y: 100 },
  { x: 300, y: 380 },
  { x: 100, y: 380 },
] as const

const CORNERS_TILTED = [
  { x: 104, y: 102 },
  { x: 304, y: 102 },
  { x: 304, y: 382 },
  { x: 104, y: 382 },
] as const

describe("foilFeatures and card_scan_finish_sample analytics", () => {
  it("separates art-box holo flicker from matte exposure shifts and rotates upside-down cards", () => {
    const matte = newFoilFeatureAccumulator()
    observeFoilFrame(matte, {
      signature: encodeGrid(() => 100),
      upsideDown: false,
      cardCorners: CORNERS_BASE,
    })
    observeFoilFrame(matte, {
      signature: encodeGrid(() => 130),
      upsideDown: false,
      cardCorners: CORNERS_TILTED,
    })
    const matteSummary = summarizeFoilFeatures(matte)!
    expect(matteSummary.sample_frames).toBe(2)
    expect(matteSummary.art_flicker_x10).toBe(0)
    expect(matteSummary.body_flicker_x10).toBe(0)
    expect(matteSummary.card_tilt_x10).toBeGreaterThan(0)

    const holo = newFoilFeatureAccumulator()
    observeFoilFrame(holo, {
      signature: encodeGrid((row, col) =>
        row >= 4 && row <= 15 && col >= 2 && col <= 21 ? (col < 12 ? 245 : 80) : 110,
      ),
      upsideDown: false,
      cardCorners: CORNERS_BASE,
    })
    observeFoilFrame(holo, {
      signature: encodeGrid((row, col) =>
        row >= 4 && row <= 15 && col >= 2 && col <= 21 ? (col >= 12 ? 245 : 80) : 110,
      ),
      upsideDown: false,
      cardCorners: CORNERS_TILTED,
    })
    const holoSummary = summarizeFoilFeatures(holo)!
    expect(holoSummary.art_glare_permille).toBeGreaterThan(400)
    expect(holoSummary.body_glare_permille).toBe(0)
    expect(holoSummary.art_flicker_x10).toBeGreaterThan(1000)
    expect(holoSummary.body_flicker_x10).toBe(0)

    const upsideDown = newFoilFeatureAccumulator()
    observeFoilFrame(upsideDown, {
      signature: encodeGrid((row, col) =>
        row >= 1 && row <= 2 && col >= 19 && col <= 22 ? 240 : 40,
      ),
      upsideDown: true,
    })
    const badgeSummary = summarizeFoilFeatures(upsideDown)!
    expect(badgeSummary.badge_luma).toBe(240)
    expect(badgeSummary.badge_ref_luma).toBe(40)
  })

  it("caps accumulated frames and skips huge card-jump motion artifacts from flicker", () => {
    const acc = newFoilFeatureAccumulator()
    const jumpedCorners = [
      { x: 300, y: 100 },
      { x: 500, y: 100 },
      { x: 500, y: 380 },
      { x: 300, y: 380 },
    ] as const
    observeFoilFrame(acc, {
      signature: encodeGrid((row) => (row < 16 ? 240 : 40)),
      upsideDown: false,
      cardCorners: CORNERS_BASE,
    })
    observeFoilFrame(acc, {
      signature: encodeGrid((row) => (row < 16 ? 40 : 240)),
      upsideDown: false,
      cardCorners: jumpedCorners,
    })
    expect(summarizeFoilFeatures(acc)?.art_flicker_x10).toBe(0)

    for (let i = 0; i < MAX_FOIL_SAMPLE_FRAMES + 5; i += 1) {
      observeFoilFrame(acc, { signature: encodeGrid(() => 100), upsideDown: false })
    }
    expect(summarizeFoilFeatures(acc)?.sample_frames).toBe(MAX_FOIL_SAMPLE_FRAMES)
  })

  it("passes card_scan_finish_sample numeric and enum properties through the analytics allowlist", () => {
    const acc = newFoilFeatureAccumulator()
    observeFoilFrame(acc, {
      signature: encodeGrid((row, col) => (row < 16 ? 180 + (col % 4) * 15 : 90)),
      upsideDown: false,
      usedTorch: true,
    })
    const summary = summarizeFoilFeatures(acc)!
    const sanitized = analyticsProperties("card_scan_finish_sample", {
      system: "pokemon",
      scanned_printing_id: "tcg:123456",
      predicted_finish: "nonfoil",
      final_finish: "reverse_holo",
      label_source: "changed",
      has_variant: false,
      ...summary,
    })

    expect(sanitized).toMatchObject({
      system: "pokemon",
      scanned_printing_id: "tcg:123456",
      predicted_finish: "nonfoil",
      final_finish: "reverse_holo",
      label_source: "changed",
      used_torch: true,
      has_variant: false,
      sample_frames: 1,
      art_luma_mean: summary.art_luma_mean,
      body_luma_mean: summary.body_luma_mean,
      badge_luma: summary.badge_luma,
      badge_ref_luma: summary.badge_ref_luma,
    })

    for (const labelSource of ["foil_star", "variant_tag", "single_finish"] as const) {
      const autoSample = analyticsProperties("card_scan_finish_sample", {
        system: "gundam",
        scanned_printing_id: "tcg:662944",
        predicted_finish: "foil",
        final_finish: "foil",
        label_source: labelSource,
        has_variant: labelSource === "variant_tag",
        ...summary,
      })
      expect(autoSample?.label_source).toBe(labelSource)
    }
  })

  it("derives deterministic auto finish labels and clears stale labels on multi-finish changes", () => {
    expect(
      resolveAutoFinishLabel({
        printing: { printingId: "mtg:1", finishes: ["nonfoil", "foil"] },
        finish: "foil",
        hasVariant: false,
        foilStarSeen: true,
        finishChoiceCount: 2,
        printingConfirmed: true,
      }),
    ).toEqual({
      source: "foil_star",
      printingId: "mtg:1",
      finish: "foil",
      hasVariant: false,
    })

    expect(
      resolveAutoFinishLabel({
        printing: { printingId: "tcg:662944", finishes: ["foil"], variant: "C+" },
        finish: "foil",
        hasVariant: true,
        foilStarSeen: false,
        variantHint: "C+",
        finishChoiceCount: 3,
        printingConfirmed: true,
      }),
    ).toEqual({
      source: "variant_tag",
      printingId: "tcg:662944",
      finish: "foil",
      hasVariant: true,
    })

    expect(
      resolveAutoFinishLabel({
        printing: { printingId: "tcg:9001", finishes: ["foil"] },
        finish: "foil",
        hasVariant: false,
        foilStarSeen: false,
        finishChoiceCount: 1,
        printingConfirmed: true,
      }),
    ).toEqual({
      source: "single_finish",
      printingId: "tcg:9001",
      finish: "foil",
      hasVariant: false,
    })

    expect(
      resolveAutoFinishLabel({
        printing: { printingId: "tcg:9002", finishes: ["nonfoil", "foil"] },
        finish: "foil",
        hasVariant: false,
        foilStarSeen: false,
        finishChoiceCount: 2,
        printingConfirmed: true,
      }),
    ).toBeUndefined()
  })
})
