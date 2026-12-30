import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import zlib from "node:zlib"

import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"

import { catalogGame } from "./game"
import {
  decodeMtgPricesPack,
  decodeMtgPrintingsPack,
  tokenPrintedName,
} from "../../convex/lib/cardPricing"
import type { CardEnergySample, CardPhotoText } from "../../modules/card-text-reader"
import { normalizePrintingName } from "../../src/features/collection/cardPricing"
import {
  createScanCatalogLookup,
  resolveScannedPrinting,
  storeCatalogSetBorders,
  storeCatalogSetYears,
  syncCatalogPrintingsAndPrices,
} from "../../src/features/collection/catalogSync"
import { cardNameIndex, type CardNameIndex } from "../../src/features/decks/cardNameMatch"
import { CARD_SCAN_SPECS, type CollectorScanProfile } from "../../src/features/decks/cardScan"
import { cardIsUpsideDown } from "../../src/features/decks/cardTextLayout"
import { judgeScanFrame, readScanFrame, scanBottomHint } from "../../src/features/decks/scanFrame"
import { decideScan, type ScanDecision } from "../../src/features/decks/scanReplayDecision"

type ReplayPoint = { x: number; y: number }
type ReplayLine = {
  text: string
  x: number
  y: number
  width: number
  height: number
  angle: number
  confidence: number
  foilStar?: boolean
}
export type ReplayRecord = {
  profile?: string
  image: string
  rescue?: string
  width: number
  height: number
  orientation: string
  detections: { corners: ReplayPoint[]; aspect: number }[]
  acceptedDetections?: number
  cardCorners?: ReplayPoint[]
  sourceCorners?: ReplayPoint[]
  lines: ReplayLine[]
  bottomLines: ReplayLine[]
  artHash?: string
  signature?: string
  energy?: CardEnergySample
  regionColors?: Record<string, string>
}

export type PhotoDecision = ScanDecision & {
  image: string
  profile: CollectorScanProfile
  mode: "raw" | "crop"
  catalog: "present" | "missing"
  page?: boolean
  rescue?: string
  setCode?: string
  collectorNumber?: string
  outlined?: boolean
  durationMs?: number
}

const PROFILES = Object.keys(CARD_SCAN_SPECS) as CollectorScanProfile[]

const indexes = new Map<string, CardNameIndex>()
const tokenIndexes = new Map<string, CardNameIndex>()
const catalogReady = new Set<string>()
const catalogFailed = new Set<string>()

function gunzipIfPacked(bytes: Buffer) {
  return bytes[0] === 0x1f && bytes[1] === 0x8b ? zlib.gunzipSync(bytes) : bytes
}

function hydrateFromDir(game: string, dir: string) {
  const pack = decodeMtgPrintingsPack(
    JSON.parse(gunzipIfPacked(readFileSync(join(dir, "printings.json"))).toString("utf8")),
  )
  const rows: CatalogPrinting[] = pack.printings.map((item) => ({
    game,
    printingId: item.printingId,
    cardId: item.cardId,
    name: item.name,
    nameNormalized: normalizePrintingName(item.name),
    setCode: item.setCode,
    setName: item.setName,
    collectorNumber: item.collectorNumber,
    rarity: item.rarity,
    finishes: item.finishes,
    tcgplayerId: item.tcgplayerId,
    imageUrl: item.imageUrl,
    smallImageUrl: item.smallImageUrl,
    artist: item.artist,
    variant: item.variant,
    artHash: item.artHash,
    faceSignature: item.faceSignature,
  }))
  pack.printings.length = 0
  catalogDb.replacePrintings(game, rows, pack.version)
  rows.length = 0
  storeCatalogSetYears(game, pack.setYears)
  storeCatalogSetBorders(game, pack.setBorders)
  const pricePack = decodeMtgPricesPack(
    JSON.parse(gunzipIfPacked(readFileSync(join(dir, "prices.json"))).toString("utf8")),
  )
  const priceRows: CatalogPrice[] = []
  const updatedAt = new Date(pricePack.asOf).toISOString()
  for (const entry of pricePack.prices) {
    if (entry.usdCents !== undefined)
      priceRows.push({
        game,
        printingId: entry.printingId,
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: entry.usdCents,
        updatedAt,
      })
    if (entry.usdFoilCents !== undefined)
      priceRows.push({
        game,
        printingId: entry.printingId,
        finish: "foil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: entry.usdFoilCents,
        updatedAt,
      })
  }
  catalogDb.replacePrices(game, priceRows)
}

export const catalogIndex = (game: string) => indexes.get(game)
export const tokenNameIndex = (game: string) => tokenIndexes.get(game)

export async function hydrateCatalog(game: string, catalogDir?: string) {
  if (catalogReady.has(game) || catalogFailed.has(game)) return
  try {
    if (catalogDir) {
      hydrateFromDir(game, join(catalogDir, game))
    } else {
      await syncCatalogPrintingsAndPrices(game, { force: true, now: Date.now() })
    }
    const names = catalogDb.listPrintingNames(game)
    if (names.length === 0) throw new Error("no printings")
    // why: live Magic names come from Scryfall's card list, which leaves tokens out.
    const cardNames = names.filter((name) => tokenPrintedName(name) === undefined)
    const tokenNames = catalogDb.listTokenNames(game)
    indexes.set(game, cardNameIndex(cardNames))
    if (tokenNames.length > 0) tokenIndexes.set(game, cardNameIndex(tokenNames))
    catalogReady.add(game)
  } catch (error) {
    console.error(`catalog ${game}: ${error instanceof Error ? error.message : error}`)
    catalogFailed.add(game)
  }
}

export function toPhoto(record: ReplayRecord): CardPhotoText {
  return {
    width: record.width,
    height: record.height,
    lines: record.lines,
    bottomLines: record.bottomLines,
    cardCorners: record.cardCorners,
    artHash: record.artHash,
    signature: record.signature,
    energy: record.energy,
    regionColors: record.regionColors,
    nativeScan: 2,
  } as unknown as CardPhotoText
}

export async function decide(
  record: ReplayRecord,
  profile: CollectorScanProfile,
): Promise<PhotoDecision | undefined> {
  // why: a record's bands belong to the profile that produced them, so a magic-band record must not be matched under onepiece.
  if (record.profile && record.profile !== profile) return undefined
  const mode = record.orientation === "crop" ? "crop" : "raw"
  const startedAt = performance.now()
  const game = catalogGame(profile)
  if (!catalogReady.has(game)) {
    return {
      image: record.image,
      profile,
      mode,
      catalog: "missing",
      page: (record.acceptedDetections ?? 1) >= 2,
      decision: "candidate",
      identity: "none",
      printing: "none",
      reason: "no catalog pack for this game",
    }
  }
  const index = indexes.get(game)
  if (!index) {
    return {
      image: record.image,
      profile,
      mode,
      catalog: "missing",
      decision: "candidate",
      identity: "none",
      printing: "none",
      reason: "no name index for this game",
    }
  }
  const photo = toPhoto(record)
  const outlined = Boolean(record.cardCorners)
  // why: a flip rescue hashes the rotated, upright image but turns its OCR angles back upside down.
  const upsideDown = record.rescue !== "flip" && (cardIsUpsideDown(photo) ?? false)
  const lookup = createScanCatalogLookup()
  const frame = readScanFrame({
    game,
    profile,
    nameIndex: index,
    tokenIndex: tokenNameIndex(game),
    scanTokens: true,
    photo,
    framing: {
      view: { width: record.width, height: record.height },
      frame: { x: 0, y: 0, width: record.width, height: record.height },
    },
    upsideDown,
    lookup,
  })
  const { read } = frame
  const bottomHint = scanBottomHint(
    game,
    profile,
    read?.name ?? "",
    frame.bottomLines,
    frame,
    lookup,
  )
  const resolved = read
    ? resolveScannedPrinting(
        game,
        read.name,
        bottomHint,
        {
          finish: frame.frameHint.isFoilStar && !upsideDown ? "foil" : "nonfoil",
          condition: "NM",
          artHash: frame.artHash,
          faceSignature: frame.faceSignature,
        },
        lookup,
      )
    : undefined
  const judgment =
    read && resolved
      ? judgeScanFrame({
          game,
          profile,
          frame,
          match: read,
          bottomHint,
          lockedSet: "",
          resolved,
          detected: outlined,
        })
      : undefined
  const sameCode =
    read && resolved?.printing
      ? lookup
          .findPrintingsByName(game, normalizePrintingName(read.name))
          .filter(
            (row) =>
              row.setCode === resolved.printing?.setCode &&
              row.collectorNumber.toLowerCase() ===
                resolved.printing?.collectorNumber?.toLowerCase(),
          )
          .map((row) => ({ printingId: row.printingId, cardId: row.cardId }))
      : undefined
  const decision = decideScan({
    detected: outlined,
    read,
    usedCollectorFallback: frame.usedCollectorFallback,
    hintCollectorNumber: bottomHint.collectorNumber,
    conflictingNames: frame.peeking.length,
    sublineSuspect: frame.sublineSuspect,
    resolved,
    judgment,
    sameCodePrintings: sameCode,
  })
  return {
    image: record.image,
    profile,
    mode,
    catalog: "present",
    page: (record.acceptedDetections ?? 1) >= 2,
    rescue: record.rescue,
    setCode: resolved?.printing?.setCode,
    collectorNumber: resolved?.printing?.collectorNumber,
    outlined,
    durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
    ...decision,
  }
}

async function main() {
  const args = process.argv.slice(2)
  const take = (name: string) => {
    const index = args.indexOf(name)
    return index >= 0 ? args[index + 1] : undefined
  }
  const replayPath = take("--replay")
  const outPath = take("--decisions")
  const catalogDir = take("--catalog")
  const profiles = (take("--profiles") ?? PROFILES.join(",")).split(",") as CollectorScanProfile[]
  if (!replayPath || !outPath) {
    console.error(
      "usage: match.ts --replay <jsonl> --decisions <jsonl> [--catalog <dir>] [--profiles a,b]",
    )
    process.exit(2)
  }
  const records = readFileSync(replayPath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as ReplayRecord)
  for (const profile of profiles) await hydrateCatalog(catalogGame(profile), catalogDir)
  const lines: string[] = []
  for (const record of records) {
    for (const profile of profiles) {
      const decision = await decide(record, profile)
      if (decision) lines.push(JSON.stringify(decision))
    }
  }
  writeFileSync(outPath, lines.join("\n") + "\n")
  console.log(
    `matched ${records.length} photos across ${profiles.length} profiles; catalogs present: ${[...catalogReady].join(", ") || "none"}; missing: ${[...catalogFailed].join(", ") || "none"}`,
  )
}

if (process.argv[1]?.endsWith("match.ts")) void main()
