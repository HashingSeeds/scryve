import {
  interpretPokemonCues,
  MAX_WASHED_SHARE,
  MIN_CARD_PX,
  MIN_LUMA_CONTRAST,
  type RawPokemonCues,
} from "../../scripts/replay/pokemonCues"

const raw = (overrides: Partial<RawPokemonCues> = {}): RawPokemonCues => ({
  image: "hash",
  profile: "pokemon_tcg",
  width: 1000,
  height: 1400,
  orientation: "up",
  outlined: true,
  cardWidthPx: 600,
  cardHeightPx: 840,
  text: { confidentLines: 2, meanAngleDegrees: 0, rotation: "upright" },
  upperRight: {
    u: [0.6, 0.86],
    v: [0.04, 0.13],
    redInkShare: 0.12,
    redInkComponents: 2,
    redInkLargestComponentShare: 0.54,
    redInkLargestComponentSamples: 224,
    redInkLargestComponentSourcePixels: 40,
    washedShare: 0,
    lumaContrast: 180,
  },
  center: {
    u: [0.28, 0.72],
    v: [0.4, 0.72],
    saturatedShare: 0.36,
    meanHueDegrees: 347,
    hueConcentration: 0.99,
    darkShare: 0.28,
    edgeShare: 0.06,
    washedShare: 0,
    lumaContrast: 160,
  },
  ...overrides,
})

describe("pokemonCues", () => {
  it("passes outlined region measurements through without a card, era, or type verdict", () => {
    const result = interpretPokemonCues(raw())
    expect(result).toEqual({
      image: "hash",
      profile: "pokemon_tcg",
      version: 1,
      outlined: true,
      rotation: "upright",
      upperRight: { status: "measured", ...raw().upperRight },
      center: { status: "measured", ...raw().center },
    })
    expect(result).not.toHaveProperty("era")
    expect(result).not.toHaveProperty("type")
    expect(result).not.toHaveProperty("decision")
  })

  it("abstains without outlined corners or for a non-Pokémon record", () => {
    expect(interpretPokemonCues(raw({ outlined: false }))).toMatchObject({
      upperRight: { status: "abstained", reason: "missing_corners" },
      center: { status: "abstained", reason: "missing_corners" },
    })
    expect(interpretPokemonCues(raw({ profile: "magic" }))).toMatchObject({
      upperRight: { status: "abstained", reason: "wrong_profile" },
      center: { status: "abstained", reason: "wrong_profile" },
    })
    expect(interpretPokemonCues(raw({ error: "photo_not_found" }))).toMatchObject({
      upperRight: { status: "abstained", reason: "photo_not_found" },
      center: { status: "abstained", reason: "photo_not_found" },
    })
    expect(interpretPokemonCues(raw({ error: "bitmap_unreadable" }))).toMatchObject({
      upperRight: { status: "abstained", reason: "measurement_failed" },
      center: { status: "abstained", reason: "measurement_failed" },
    })
  })

  it("abstains when OCR cannot choose an upright or upside-down card", () => {
    expect(
      interpretPokemonCues(
        raw({ text: { confidentLines: 0, meanAngleDegrees: null, rotation: "unknown" } }),
      ),
    ).toMatchObject({
      upperRight: { status: "abstained", reason: "orientation_unknown" },
      center: { status: "abstained", reason: "orientation_unknown" },
    })
    expect(
      interpretPokemonCues(
        raw({ text: { confidentLines: 2, meanAngleDegrees: 90, rotation: "sideways" } }),
      ),
    ).toMatchObject({
      upperRight: { status: "abstained", reason: "sideways_not_supported" },
      center: { status: "abstained", reason: "sideways_not_supported" },
    })
  })

  it("abstains when the outline is too small or a region is mostly washed out", () => {
    expect(
      interpretPokemonCues(raw({ cardWidthPx: MIN_CARD_PX - 1, cardHeightPx: 840 })),
    ).toMatchObject({
      upperRight: { status: "abstained", reason: "card_too_small" },
      center: { status: "abstained", reason: "card_too_small" },
    })
    const washed = interpretPokemonCues(
      raw({
        upperRight: {
          ...raw().upperRight!,
          washedShare: MAX_WASHED_SHARE + 0.01,
          lumaContrast: MIN_LUMA_CONTRAST - 1,
          redInkShare: 0,
          redInkComponents: 0,
          redInkLargestComponentShare: 0,
          redInkLargestComponentSamples: 0,
          redInkLargestComponentSourcePixels: 0,
        },
        center: {
          ...raw().center!,
          washedShare: MAX_WASHED_SHARE + 0.01,
          lumaContrast: MIN_LUMA_CONTRAST - 1,
        },
      }),
    )
    expect(washed).toMatchObject({
      upperRight: { status: "abstained", reason: "overexposed" },
      center: { status: "abstained", reason: "overexposed" },
    })
    const oneRegion = interpretPokemonCues(
      raw({
        upperRight: {
          ...raw().upperRight!,
          washedShare: MAX_WASHED_SHARE + 0.01,
          lumaContrast: MIN_LUMA_CONTRAST - 1,
          redInkShare: 0,
          redInkComponents: 0,
          redInkLargestComponentShare: 0,
          redInkLargestComponentSamples: 0,
          redInkLargestComponentSourcePixels: 0,
        },
      }),
    )
    expect(oneRegion.upperRight).toMatchObject({ status: "abstained", reason: "overexposed" })
    expect(oneRegion.center.status).toBe("measured")
  })

  it("keeps sparse red glyphs on white measurable even when luma percentiles see only white", () => {
    const sparseGlyphs = interpretPokemonCues(
      raw({
        upperRight: {
          ...raw().upperRight!,
          washedShare: 0.96,
          lumaContrast: 0,
          redInkShare: 0.04,
          redInkComponents: 1,
          redInkLargestComponentShare: 1,
          redInkLargestComponentSamples: 69,
          redInkLargestComponentSourcePixels: 12,
        },
      }),
    )
    expect(sparseGlyphs.upperRight).toMatchObject({
      status: "measured",
      washedShare: 0.96,
      redInkShare: 0.04,
    })
  })

  it("keeps a three-pixel red stroke measurable on a washed-out band", () => {
    const stroke = interpretPokemonCues(
      raw({
        upperRight: {
          ...raw().upperRight!,
          washedShare: 0.99,
          lumaContrast: 0,
          redInkShare: 0.001,
          redInkComponents: 1,
          redInkLargestComponentShare: 1,
          redInkLargestComponentSamples: 5,
          redInkLargestComponentSourcePixels: 3,
        },
      }),
    )
    expect(stroke.upperRight).toMatchObject({ status: "measured", redInkShare: 0.001 })
  })

  it("abstains when one red source pixel bleeds into several samples on a washed-out band", () => {
    const isolated = interpretPokemonCues(
      raw({
        upperRight: {
          ...raw().upperRight!,
          washedShare: 0.96,
          lumaContrast: 0,
          redInkShare: 0.0009,
          redInkComponents: 1,
          redInkLargestComponentShare: 1,
          redInkLargestComponentSamples: 3,
          redInkLargestComponentSourcePixels: 1,
        },
      }),
    )
    expect(isolated.upperRight).toMatchObject({ status: "abstained", reason: "overexposed" })
  })
})
