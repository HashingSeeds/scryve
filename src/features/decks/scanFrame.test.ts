import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { normalizePrintingName } from "@/features/collection/cardPricing"
import * as catalogSync from "@/features/collection/catalogSync"
import * as capabilities from "@/features/collection/systemCapabilities"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import { cardNameIndex } from "./cardNameMatch"
import type { CollectorScanProfile } from "./cardScan"
import { judgeScanFrame, readScanFrame, scanBottomHint } from "./scanFrame"
import { encodeFinishes, encodeRarity } from "../../../convex/lib/cardPricing"
import type { CardPhotoText } from "../../../modules/card-text-reader"
import { decide, hydrateCatalog } from "../../../scripts/replay/match"

jest.mock("../../../modules/card-text-reader", () => ({}))

const WIDTH = 960
const HEIGHT = 1280
const CORNERS = [
  { x: 0, y: 0 },
  { x: WIDTH, y: 0 },
  { x: WIDTH, y: HEIGHT },
  { x: 0, y: HEIGHT },
]

function line(text: string, y: number) {
  return { text, x: 380, y, width: 200, height: 24, angle: 0, confidence: 1 }
}

function photo(
  title: readonly string[],
  bottom: readonly string[],
  extra: Partial<CardPhotoText> = {},
): CardPhotoText {
  return {
    width: WIDTH,
    height: HEIGHT,
    lines: title.map((text, index) => line(text, 900 + index * 40)),
    bottomLines: bottom.map((text, index) => line(text, 1150 + index * 30)),
    cardCorners: CORNERS,
    ...extra,
  }
}

function printing(
  printingId: string,
  name: string,
  collectorNumber: string,
  extra: Partial<CatalogPrinting> = {},
): CatalogPrinting {
  return {
    game: "onepiece",
    printingId,
    cardId: collectorNumber,
    name,
    nameNormalized: normalizePrintingName(name),
    setCode: collectorNumber.slice(0, 4).toLowerCase(),
    setName: collectorNumber.slice(0, 4),
    collectorNumber,
    rarity: "L",
    finishes: ["nonfoil"],
    ...extra,
  }
}

const framing = {
  view: { width: WIDTH, height: HEIGHT },
  frame: { x: 0, y: 0, width: WIDTH, height: HEIGHT },
}

// why: drives one frame through the same read, hint and judgment the live scanner runs.
function judgeFrame(frame: CardPhotoText, options: { upsideDown?: boolean } = {}) {
  const game = "onepiece"
  const read = readScanFrame({
    game,
    profile: "onepiece",
    nameIndex: cardNameIndex(catalogDb.listPrintingNames(game)),
    photo: frame,
    framing,
    upsideDown: options.upsideDown ?? false,
  })
  if (!read.read) return { read, judgment: undefined }
  const bottomHint = scanBottomHint(game, "onepiece", read.read.name, read.bottomLines, read)
  const resolved = catalogSync.resolveScannedPrinting(game, read.read.name, bottomHint, {
    artHash: read.artHash,
  })
  const judgment = judgeScanFrame({
    game,
    profile: "onepiece",
    frame: read,
    match: read.read,
    bottomHint,
    lockedSet: "",
    resolved,
    detected: Boolean(frame.cardCorners),
  })
  return { read, judgment }
}

afterEach(() => jest.restoreAllMocks())

describe("shared frame judgment", () => {
  beforeEach(() => {
    catalogDb.clearAll()
    catalogDb.replacePrintings(
      "onepiece",
      [
        printing("tcg:law", "Trafalgar Law", "OP01-002", { artHash: "0000000000000000" }),
        printing("tcg:luffy", "Monkey.D.Luffy", "OP01-024"),
        printing("tcg:x118", "Rocks.D.Xebec", "OP17-118"),
        printing("tcg:x039", "Rocks.D.Xebec", "OP17-039"),
      ],
      "v1",
    )
  })

  it("lets an exact name with a confirmed bottom code add alone", () => {
    const { read, judgment } = judgeFrame(photo(["Trafalgar Law"], ["OP01-002"]))
    expect(read.read?.name).toBe("Trafalgar Law")
    expect(judgment).toMatchObject({
      confirmedCode: true,
      evidence: "setAndNumber",
      fastEligible: true,
      voteSafe: true,
    })
  })

  it("keeps an outline-less frame to the vote", () => {
    const { judgment } = judgeFrame(
      photo(["Trafalgar Law"], ["OP01-002"], { cardCorners: undefined }),
    )
    expect(judgment).toMatchObject({ fastEligible: false, voteSafe: true })
  })

  it("blocks a name-only read while another name also matched", () => {
    const { read, judgment } = judgeFrame(photo(["Trafalgar Law", "Monkey.D.Luffy"], []))
    expect(read.peeking.length).toBeGreaterThan(0)
    expect(judgment).toMatchObject({ confirmedCode: false, fastEligible: false, voteSafe: false })
  })

  it("blocks a code read only in the title band", () => {
    const { judgment } = judgeFrame(photo(["Trafalgar Law", "OP01-002"], []))
    expect(judgment).toMatchObject({ codeInTitleBand: true, fastEligible: false, voteSafe: false })
  })

  it("blocks a confirmed code whose art refutes it, unless the card is upside down", () => {
    const refuted = photo(["Trafalgar Law"], ["OP01-002"], { artHash: "ffffffffffffffff" })
    expect(judgeFrame(refuted).judgment).toMatchObject({
      artRefuted: true,
      fastEligible: false,
      voteSafe: false,
    })
    // why: an upside-down card hashes the wrong end, so its art is no evidence either way.
    const flipped = judgeFrame(refuted, { upsideDown: true })
    expect(flipped.read.artHash).toBeUndefined()
    expect(flipped.judgment).toMatchObject({ artRefuted: false, fastEligible: true })
  })

  it("blocks a name shared by distinct cards until the code confirms one", () => {
    const unconfirmed = judgeFrame(photo(["Rocks.D.Xebec"], []))
    expect(unconfirmed.judgment).toMatchObject({ ambiguousIdentity: true, voteSafe: false })
    const confirmed = judgeFrame(photo(["Rocks.D.Xebec"], ["OP17-039"]))
    expect(confirmed.judgment).toMatchObject({ confirmedCode: true, fastEligible: true })
  })

  it("passes a face signature only for games that match by it", () => {
    const signed = photo(["Trafalgar Law"], ["OP01-002"], { signature: "ab" })
    expect(judgeFrame(signed).read.faceSignature).toBeUndefined()
    jest.spyOn(capabilities, "systemCommerceCapabilities").mockImplementation((game) => ({
      ...capabilities.SYSTEM_COMMERCE_CAPABILITIES[game as capabilities.CollectionGame],
      faceSignatures: true,
    }))
    expect(judgeFrame(signed).read.faceSignature).toBe("ab")
  })

  it("reads a Yu-Gi-Oh name from its effect limit when the title misses", () => {
    const name = "Yummyusment☆Mignon"
    const frame = readScanFrame({
      game: "ygo",
      profile: "yugioh",
      nameIndex: cardNameIndex([name]),
      photo: photo(
        [],
        [
          "monster on the field. You can only use each of the following effects",
          'of "Yummyusment * Mignon" once per turn.',
        ],
      ),
      framing,
      upsideDown: false,
    })
    expect(frame.read?.name).toBe(name)
  })
})

function pack(
  rows: [id: string, code: string, name: string, set: string][],
): Record<string, unknown> {
  return {
    version: "v1",
    sets: Object.fromEntries(rows.map(([, , , set]) => [set, set.toUpperCase()])),
    rows: rows.map(([id, code, name, set], index) => [
      id,
      code,
      name,
      set,
      code,
      encodeRarity("c"),
      encodeFinishes(["nonfoil"]),
      index + 1,
      "",
    ]),
  }
}

describe("replay decide", () => {
  const record = (extra: Record<string, unknown> = {}) => ({
    image: "sha",
    width: WIDTH,
    height: HEIGHT,
    orientation: "raw",
    detections: [],
    cardCorners: CORNERS,
    lines: [line("Trafalgar Law", 900)],
    bottomLines: [line("OP01-002", 1150)],
    ...extra,
  })

  beforeAll(async () => {
    catalogDb.clearAll()
    const dir = mkdtempSync(join(tmpdir(), "replay-catalog-"))
    const games: [string, Record<string, unknown>][] = [
      ["onepiece", pack([["tcg:1", "OP01-002", "Trafalgar Law", "op01"]])],
      ["ygo", pack([["ygo:1", "LEDE-EN001", "Yummyusment☆Mignon", "lede"]])],
    ]
    for (const [game, printings] of games) {
      mkdirSync(join(dir, game))
      writeFileSync(join(dir, game, "printings.json"), JSON.stringify(printings))
      writeFileSync(
        join(dir, game, "prices.json"),
        JSON.stringify({ version: "v1", asOf: 1000, prices: {} }),
      )
      await hydrateCatalog(game, dir)
    }
  })

  const run = (extra: Record<string, unknown>, profile: CollectorScanProfile = "onepiece") =>
    decide(record(extra) as Parameters<typeof decide>[0], profile)

  it("accepts an outlined exact read and keeps an outline-less one to the vote", async () => {
    expect(await run({})).toMatchObject({ decision: "accept", printingId: "tcg:1" })
    expect(await run({ cardCorners: undefined })).toMatchObject({
      decision: "candidate",
      vote: "eligible",
      printingId: "tcg:1",
    })
    expect(await run({ cardCorners: undefined, lines: [], bottomLines: [] })).toMatchObject({
      decision: "no_detection",
    })
  })

  it("resolves with the record's face signature when the game matches by it", async () => {
    jest.spyOn(capabilities, "systemCommerceCapabilities").mockImplementation((game) => ({
      ...capabilities.SYSTEM_COMMERCE_CAPABILITIES[game as capabilities.CollectionGame],
      faceSignatures: true,
    }))
    const resolve = jest.spyOn(catalogSync, "resolveScannedPrinting")
    await run({ signature: "ab" })
    expect(resolve).toHaveBeenCalledWith(
      "onepiece",
      "Trafalgar Law",
      expect.anything(),
      expect.objectContaining({ faceSignature: "ab" }),
    )
  })

  it("reads a Yu-Gi-Oh effect limit like the live scanner", async () => {
    const decision = await run(
      {
        lines: [],
        bottomLines: [
          line("monster on the field. You can only use each of the following effects", 1150),
          line('of "Yummyusment * Mignon" once per turn.', 1180),
        ],
      },
      "yugioh",
    )
    expect(decision).toMatchObject({ name: "Yummyusment☆Mignon", identity: "confirmed" })
  })
})
