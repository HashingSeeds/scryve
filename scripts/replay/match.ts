import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import zlib from "node:zlib"

import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"

import { catalogGame } from "./game"
import { decodeMtgPricesPack, decodeMtgPrintingsPack } from "../../convex/lib/cardPricing"
import type { CardPhotoText } from "../../modules/card-text-reader"
import { normalizePrintingName } from "../../src/features/collection/cardPricing"
import {
  resolveScannedPrinting,
  scanHintForCard,
  syncCatalogPrintingsAndPrices,
} from "../../src/features/collection/catalogSync"
import { systemCommerceCapabilities } from "../../src/features/collection/systemCapabilities"
import {
  cardNameIndex,
  namesFromCardTop,
  type CardNameIndex,
} from "../../src/features/decks/cardNameMatch"
import {
  CARD_SCAN_SPECS,
  usesCardCodes,
  codeInTitleBand,
  collectorHintFromCardBottom,
  collectorHintLines,
  type CollectorScanProfile,
} from "../../src/features/decks/cardScan"
import {
  framedLineObjectsFromCardBottom,
  framedRowsFromCardTop,
  type ScanFraming,
} from "../../src/features/decks/cardTextLayout"
import {
  artRefutesCode,
  printingEvidence,
  reconcileReadWithHint,
} from "../../src/features/decks/scanReconcile"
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
}
type ReplayRecord = {
  profile?: string
  image: string
  rescue?: string
  width: number
  height: number
  orientation: string
  detections: { corners: ReplayPoint[]; aspect: number }[]
  acceptedDetections?: number
  cardCorners?: ReplayPoint[]
  lines: ReplayLine[]
  bottomLines: ReplayLine[]
  artHash?: string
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
}

const PROFILES = Object.keys(CARD_SCAN_SPECS) as CollectorScanProfile[]

const indexes = new Map<string, CardNameIndex>()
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
  }))
  pack.printings.length = 0
  catalogDb.replacePrintings(game, rows, pack.version)
  rows.length = 0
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

async function hydrateCatalog(game: string, catalogDir?: string) {
  if (catalogReady.has(game) || catalogFailed.has(game)) return
  try {
    if (catalogDir) {
      hydrateFromDir(game, join(catalogDir, game))
    } else {
      await syncCatalogPrintingsAndPrices(game, { force: true, now: Date.now() })
    }
    const names = catalogDb.listPrintingNames(game)
    if (names.length === 0) throw new Error("no printings")
    indexes.set(game, cardNameIndex(names))
    catalogReady.add(game)
  } catch (error) {
    console.error(`catalog ${game}: ${error instanceof Error ? error.message : error}`)
    catalogFailed.add(game)
  }
}

function toPhoto(record: ReplayRecord): CardPhotoText {
  return {
    width: record.width,
    height: record.height,
    lines: record.lines,
    bottomLines: record.bottomLines,
    cardCorners: record.cardCorners,
    artHash: record.artHash,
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
  const framing: ScanFraming = {
    view: { width: record.width, height: record.height },
    frame: { x: 0, y: 0, width: record.width, height: record.height },
  }
  const detected = Boolean(record.cardCorners)
  const rowsFromCardTop = framedRowsFromCardTop(photo, framing)
  const frameBottomLineObjects =
    record.bottomLines.length > 0
      ? record.bottomLines
      : framedLineObjectsFromCardBottom(photo, framing)
  const frameBottomLines = frameBottomLineObjects.map((line) => line.text)
  const hintLines = collectorHintLines(profile, rowsFromCardTop, frameBottomLines)
  const frameBottomHint = collectorHintFromCardBottom(hintLines, profile)
  const {
    match: topRead,
    peeking,
    sublineSuspect,
  } = namesFromCardTop(index, rowsFromCardTop, profile)
  const { read, usedCollectorFallback, recoveredHint } = reconcileReadWithHint(
    game,
    topRead,
    frameBottomHint,
    {
      profile,
      bottomLines: usesCardCodes(profile) || record.bottomLines.length ? hintLines : undefined,
    },
  )
  const bottomHint = {
    ...scanHintForCard(game, read?.name ?? "", frameBottomLines),
    ...(usesCardCodes(profile) ? frameBottomHint : {}),
    ...recoveredHint,
  }
  const resolved = read
    ? resolveScannedPrinting(game, read.name, bottomHint, {
        finish: frameBottomHint.isFoilStar ? "foil" : "nonfoil",
        condition: "NM",
        artHash: record.artHash,
      })
    : undefined
  const evidence = printingEvidence(game, bottomHint, "", resolved?.printing)
  const sameCode =
    read && resolved?.printing
      ? catalogDb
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
    detected,
    printingLevelIdentity: Boolean(systemCommerceCapabilities(game).printingLevelIdentity),
    usesCollectorCodes: usesCardCodes(profile),
    read,
    usedCollectorFallback,
    hintCollectorNumber: bottomHint.collectorNumber,
    hintSetCode: bottomHint.setCode,
    conflictingNames: peeking.length,
    sublineSuspect,
    codeInTitleBand: codeInTitleBand(
      frameBottomHint,
      rowsFromCardTop,
      profile,
      usesCardCodes(profile) ||
        Boolean(record.bottomLines.length && frameBottomHint.collectorNumber),
    ),
    artRefuted: artRefutesCode({
      artHash: record.artHash,
      printing: resolved?.printing,
      alternates: resolved?.alternates ?? [],
    }),
    ambiguousIdentity:
      usesCardCodes(profile) &&
      new Set(resolved?.alternates.map((row) => row.cardId ?? row.printingId)).size > 1,
    confirmedCode:
      Boolean(resolved?.printing) &&
      bottomHint.collectorNumber?.trim().toUpperCase() ===
        resolved?.printing?.collectorNumber?.trim().toUpperCase(),
    resolved: resolved
      ? { printing: resolved.printing, artHashSelected: resolved.artHashSelected }
      : undefined,
    evidence,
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

if (process.env.JEST_WORKER_ID === undefined) void main()
