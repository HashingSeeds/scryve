import { readFileSync, writeFileSync } from "node:fs"

export type CueRegionBox = { u: number[]; v: number[] }
export type CueRotation = "upright" | "upsideDown" | "sideways" | "unknown"
export type CueTextOrientation = {
  confidentLines: number
  meanAngleDegrees?: number | null
  rotation: CueRotation
}
export type RawUpperRight = CueRegionBox & {
  redInkShare: number
  redInkComponents: number
  redInkLargestComponentShare: number
  redInkLargestComponentSamples: number
  redInkLargestComponentSourcePixels: number
  washedShare: number
  lumaContrast: number
}
export type RawCenter = CueRegionBox & {
  saturatedShare: number
  meanHueDegrees?: number | null
  hueConcentration: number
  darkShare: number
  edgeShare: number
  washedShare: number
  lumaContrast: number
}
export type RawPokemonCues = {
  image: string
  profile?: string
  width: number
  height: number
  orientation: string
  outlined: boolean
  cardWidthPx?: number | null
  cardHeightPx?: number | null
  text: CueTextOrientation
  upperRight?: RawUpperRight | null
  center?: RawCenter | null
  error?: string
}

export type CueAbstainReason =
  | "missing_corners"
  | "wrong_profile"
  | "orientation_unknown"
  | "sideways_not_supported"
  | "card_too_small"
  | "overexposed"
  | "photo_not_found"
  | "measurement_failed"

export type UpperRightCue =
  ({ status: "measured" } & RawUpperRight) | { status: "abstained"; reason: CueAbstainReason }

export type CenterCue =
  ({ status: "measured" } & RawCenter) | { status: "abstained"; reason: CueAbstainReason }

export type PokemonCues = {
  image: string
  profile?: string
  version: 1
  outlined: boolean
  rotation: CueRotation
  upperRight: UpperRightCue
  center: CenterCue
}

export const MIN_CARD_PX = 160
export const MAX_WASHED_SHARE = 0.5
export const MIN_LUMA_CONTRAST = 30

const isOverexposed = (
  region: { washedShare: number; lumaContrast: number },
  retainedDetail = false,
) =>
  region.washedShare > MAX_WASHED_SHARE &&
  region.lumaContrast < MIN_LUMA_CONTRAST &&
  !retainedDetail

const abstainedUpperRight = (reason: CueAbstainReason): UpperRightCue => ({
  status: "abstained",
  reason,
})
const abstainedCenter = (reason: CueAbstainReason): CenterCue => ({
  status: "abstained",
  reason,
})

export function interpretPokemonCues(raw: RawPokemonCues): PokemonCues {
  const base = {
    image: raw.image,
    ...(raw.profile ? { profile: raw.profile } : {}),
    version: 1 as const,
    outlined: raw.outlined,
    rotation: raw.text.rotation,
  }
  const both = (reason: CueAbstainReason): PokemonCues => ({
    ...base,
    upperRight: abstainedUpperRight(reason),
    center: abstainedCenter(reason),
  })
  if (raw.profile && raw.profile !== "pokemon_tcg") return both("wrong_profile")
  if (raw.error) {
    return both(raw.error === "photo_not_found" ? "photo_not_found" : "measurement_failed")
  }
  if (!raw.outlined) return both("missing_corners")
  if (raw.text.rotation === "unknown") return both("orientation_unknown")
  if (raw.text.rotation === "sideways") return both("sideways_not_supported")
  const minSide = Math.min(raw.cardWidthPx ?? 0, raw.cardHeightPx ?? 0)
  if (!raw.cardWidthPx || !raw.cardHeightPx || minSide < MIN_CARD_PX) {
    return both("card_too_small")
  }
  const upperRight: UpperRightCue = !raw.upperRight
    ? abstainedUpperRight("measurement_failed")
    : isOverexposed(raw.upperRight, raw.upperRight.redInkLargestComponentSourcePixels > 1)
      ? abstainedUpperRight("overexposed")
      : { status: "measured", ...raw.upperRight }
  const center: CenterCue = !raw.center
    ? abstainedCenter("measurement_failed")
    : isOverexposed(raw.center)
      ? abstainedCenter("overexposed")
      : { status: "measured", ...raw.center }
  return { ...base, upperRight, center }
}

function main() {
  const args = process.argv.slice(2)
  const take = (name: string) => {
    const index = args.indexOf(name)
    return index >= 0 ? args[index + 1] : undefined
  }
  const rawPath = take("--raw")
  const outPath = take("--out")
  if (!rawPath || !outPath) {
    console.error("usage: pokemonCues.ts --raw <cues-raw.jsonl> --out <pokemon-cues.jsonl>")
    process.exit(2)
  }
  const records = readFileSync(rawPath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as RawPokemonCues)
  const lines = records.map((record) => JSON.stringify(interpretPokemonCues(record)))
  writeFileSync(outPath, lines.join("\n") + (lines.length ? "\n" : ""))
  console.log(`interpreted ${records.length} cue records -> ${outPath}`)
}

if (process.env.JEST_WORKER_ID === undefined) main()
