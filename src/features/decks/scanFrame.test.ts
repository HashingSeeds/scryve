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
import { encodeFaceSignature, FACE_SIGNATURE_COLS, FACE_SIGNATURE_ROWS } from "./faceSignature"
import { judgeScanFrame, printingCertainty, readScanFrame, scanBottomHint } from "./scanFrame"
import { printingEvidence } from "./scanReconcile"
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
      card: "confirmed",
      printing: "confirmed",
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
    expect(judgment).toMatchObject({
      confirmedCode: false,
      fastEligible: false,
      voteSafe: false,
      card: "ambiguous",
    })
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
      card: "ambiguous",
    })
    const flipped = judgeFrame(refuted, { upsideDown: true })
    expect(flipped.read.artHash).toBeUndefined()
    expect(flipped.judgment).toMatchObject({ artRefuted: false, fastEligible: true })
  })

  it("blocks a name shared by distinct cards until the code confirms one", () => {
    const unconfirmed = judgeFrame(photo(["Rocks.D.Xebec"], []))
    expect(unconfirmed.judgment).toMatchObject({
      ambiguousIdentity: true,
      voteSafe: false,
      card: "ambiguous",
    })
    const confirmed = judgeFrame(photo(["Rocks.D.Xebec"], ["OP17-039"]))
    expect(confirmed.judgment).toMatchObject({
      confirmedCode: true,
      fastEligible: true,
      card: "confirmed",
      printing: "confirmed",
    })
  })

  it("does not confirm a card whose read code two card IDs share", () => {
    catalogDb.replacePrintings(
      "onepiece",
      [
        printing("tcg:a", "Rocks.D.Xebec", "OP17-039", { cardId: "A" }),
        printing("tcg:b", "Rocks.D.Xebec", "OP17-039", { cardId: "B" }),
      ],
      "v1",
    )
    expect(judgeFrame(photo(["Rocks.D.Xebec"], ["OP17-039"])).judgment).toMatchObject({
      confirmedCode: true,
      card: "ambiguous",
    })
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

  it("ignores background packaging above an off-center guide frame while keeping real cards inside it", () => {
    const lowerFraming = {
      view: { width: 500, height: 950 },
      frame: { x: 70, y: 340, width: 360, height: 500 },
    }
    const at = (text: string, x: number, y: number) => ({
      text,
      x: x - 50,
      y: y - 10,
      width: 100,
      height: 20,
      angle: 0,
      confidence: 1,
    })
    const pokemonIndex = cardNameIndex(["G Booster", "Switch"])
    const backgroundOnly = readScanFrame({
      game: "pokemon",
      profile: "pokemon_tcg",
      nameIndex: pokemonIndex,
      photo: { width: 500, height: 950, lines: [at("Y BOOSTER", 250, 250)] },
      framing: lowerFraming,
      upsideDown: false,
    })
    expect(backgroundOnly.read).toBeUndefined()

    const realGBooster = readScanFrame({
      game: "pokemon",
      profile: "pokemon_tcg",
      nameIndex: pokemonIndex,
      photo: {
        width: 500,
        height: 950,
        lines: [at("G Booster", 200, 390), at("92/101", 200, 810)],
      },
      framing: lowerFraming,
      upsideDown: false,
    })
    expect(realGBooster.read?.name).toBe("G Booster")
    expect(realGBooster.frameHint).toMatchObject({
      collectorNumber: "92",
      collectorDenominator: "101",
    })

    const magicControl = readScanFrame({
      game: "mtg",
      profile: "magic",
      nameIndex: cardNameIndex(["Lightning Bolt"]),
      photo: {
        width: 500,
        height: 950,
        lines: [at("Y BOOSTER", 250, 250), at("Lightning Bolt", 200, 380)],
      },
      framing: lowerFraming,
      upsideDown: false,
    })
    expect(magicControl.read?.name).toBe("Lightning Bolt")

    const onepieceControl = readScanFrame({
      game: "onepiece",
      profile: "onepiece",
      nameIndex: cardNameIndex(["Trafalgar Law"]),
      photo: {
        width: 500,
        height: 950,
        lines: [at("Y BOOSTER", 250, 250), at("Trafalgar Law", 200, 680), at("OP01-002", 340, 820)],
      },
      framing: lowerFraming,
      upsideDown: false,
    })
    expect(onepieceControl.read?.name).toBe("Trafalgar Law")
    expect(onepieceControl.frameHint).toMatchObject({
      setCode: "op01",
      collectorNumber: "OP01-002",
    })
  })
})

function pack(
  rows: [id: string, code: string, name: string, set: string, faceSignature?: string][],
): Record<string, unknown> {
  return {
    version: "v1",
    sets: Object.fromEntries(rows.map(([, , , set]) => [set, set.toUpperCase()])),
    rows: rows.map(([id, code, name, set, faceSignature], index) => [
      id,
      code,
      name,
      set,
      code,
      encodeRarity("c"),
      encodeFinishes(["nonfoil"]),
      index + 1,
      "",
      "",
      faceSignature ? "Parallel" : "",
      "",
      faceSignature ?? "",
    ]),
  }
}

describe("printing certainty", () => {
  const certainty = (
    hint: Parameters<typeof printingCertainty>[0]["hint"],
    alternates: CatalogPrinting[],
    options: { lockedSet?: string; signatureSelected?: boolean } = {},
  ) =>
    printingCertainty({
      game: "pokemon",
      hint,
      lockedSet: options.lockedSet ?? "",
      evidence: printingEvidence("pokemon", hint, options.lockedSet ?? "", alternates[0]),
      resolved: {
        printing: alternates[0],
        alternates,
        artHashSelected: false,
        signatureSelected: options.signatureSelected ?? false,
      },
    })
  const pikachu = (printingId: string, setCode: string, collectorNumber: string) =>
    printing(printingId, "Pikachu", collectorNumber, { game: "pokemon", setCode })

  it("keeps a bare number and denominator ambiguous when two sets share the ratio", () => {
    const rows = [pikachu("base", "base1", "58/102"), pikachu("legend", "base4", "58/102")]
    const hint = { collectorNumber: "58", collectorDenominator: "102" }
    expect(certainty(hint, rows)).toEqual({
      printing: "ambiguous",
      viablePrintings: ["base", "legend"],
    })
    expect(certainty(hint, rows.slice(0, 1)).printing).toBe("confirmed")
    expect(certainty(hint, rows, { lockedSet: "BASE1" }).printing).toBe("confirmed")
  })

  it("leaves stamped siblings ambiguous until a face signature picks one", () => {
    const rows = [
      pikachu("plain", "sv1", "58/198"),
      pikachu("stamped", "sv1", "58/198"),
      pikachu("other", "sv2", "12/193"),
    ]
    const hint = { setCode: "sv1", collectorNumber: "58" }
    expect(certainty(hint, rows)).toEqual({
      printing: "ambiguous",
      viablePrintings: ["plain", "stamped"],
    })
    expect(certainty(hint, rows, { signatureSelected: true }).printing).toBe("confirmed")
  })

  it("does not confirm a Pokémon name that two sets print as different cards until one is read", () => {
    catalogDb.replacePrintings(
      "pokemon",
      [
        printing("sv1-58", "Pikachu", "58/198", {
          game: "pokemon",
          setCode: "sv1",
          cardId: "sv1-58",
        }),
        printing("sv2-12", "Pikachu", "12/193", {
          game: "pokemon",
          setCode: "sv2",
          cardId: "sv2-12",
        }),
      ],
      "v1",
    )
    const judge = (hint: Parameters<typeof judgeScanFrame>[0]["bottomHint"]) =>
      judgeScanFrame({
        game: "pokemon",
        profile: "pokemon_tcg",
        frame: {
          frameHint: hint,
          rowsFromCardTop: [["Pikachu"]],
          hasBottomLines: true,
          artHash: undefined,
          peeking: [],
          sublineSuspect: false,
        },
        match: { similarity: 1 },
        bottomHint: hint,
        lockedSet: "",
        resolved: catalogSync.resolveScannedPrinting("pokemon", "Pikachu", hint),
        detected: true,
      })
    expect(judge({}).card).toBe("ambiguous")
    expect(judge({ collectorNumber: "58", collectorDenominator: "198" }).card).toBe("confirmed")
  })

  it("adds a Pokémon name only once the read leaves one printed number, stamped variants included", () => {
    const pokemon = (printingId: string, setCode: string, collectorNumber: string) =>
      printing(printingId, "Pikachu", collectorNumber, {
        game: "pokemon",
        setCode,
        cardId: printingId,
      })
    catalogDb.replacePrintings(
      "pokemon",
      [
        pokemon("sv1-58", "sv1", "058/198"),
        pokemon("sv1-99", "sv1", "099/198"),
        pokemon("sv1-58-stamped", "sv1", "058/198"),
        pokemon("sv2-12", "sv2", "012/193"),
        pokemon("twm-12", "twm", "012/167"),
      ],
      "v1",
    )
    const judge = (hint: Parameters<typeof judgeScanFrame>[0]["bottomHint"], lockedSet = "") => {
      const { fastEligible, voteSafe } = judgeScanFrame({
        game: "pokemon",
        profile: "pokemon_tcg",
        frame: {
          frameHint: hint,
          rowsFromCardTop: [["Pikachu"]],
          hasBottomLines: true,
          artHash: undefined,
          peeking: [],
          sublineSuspect: false,
        },
        match: { similarity: 1 },
        bottomHint: hint,
        lockedSet,
        resolved: catalogSync.resolveScannedPrinting("pokemon", "Pikachu", hint, {
          setLock: lockedSet || undefined,
        }),
        detected: true,
      })
      return { fastEligible, voteSafe }
    }
    const blocked = { fastEligible: false, voteSafe: false }
    expect(judge({})).toEqual(blocked)
    expect(judge({ setCode: "sv1" })).toEqual(blocked)
    expect(judge({ setCode: "sv1", collectorNumber: "58" })).toEqual({
      fastEligible: true,
      voteSafe: true,
    })
    expect(judge({ collectorNumber: "12", collectorDenominator: "193" })).toEqual({
      fastEligible: true,
      voteSafe: true,
    })
    expect(judge({ collectorNumber: "12" })).toEqual(blocked)
    expect(judge({ setCode: "twv", collectorNumber: "12" })).toEqual({
      fastEligible: true,
      voteSafe: true,
    })
    expect(judge({ setCode: "twv" }, "sv1")).toEqual(blocked)
  })

  it("confirms the card but not the printing when stamped variants with their own card IDs share its name, set and number", () => {
    const pokemon = (printingId: string, setCode: string, collectorNumber: string) =>
      printing(printingId, "Pikachu", collectorNumber, {
        game: "pokemon",
        setCode,
        cardId: printingId,
      })
    catalogDb.replacePrintings(
      "pokemon",
      [
        pokemon("sv1-58", "sv1", "058/198"),
        pokemon("sv1-58-stamped", "sv1", "58/198"),
        pokemon("sv1-99", "sv1", "099/198"),
        pokemon("sv2-58", "sv2", "058/193"),
      ],
      "v1",
    )
    const judge = (hint: Parameters<typeof judgeScanFrame>[0]["bottomHint"]) => {
      const resolved = catalogSync.resolveScannedPrinting("pokemon", "Pikachu", hint)
      const { card, printing, viablePrintings } = judgeScanFrame({
        game: "pokemon",
        profile: "pokemon_tcg",
        frame: {
          frameHint: hint,
          rowsFromCardTop: [["Pikachu"]],
          hasBottomLines: true,
          artHash: undefined,
          peeking: [],
          sublineSuspect: false,
        },
        match: { similarity: 1 },
        bottomHint: hint,
        lockedSet: "",
        resolved,
        detected: true,
      })
      return { card, printing, viablePrintings: [...viablePrintings].sort() }
    }
    expect(judge({ setCode: "sv1", collectorNumber: "58", collectorDenominator: "198" })).toEqual({
      card: "confirmed",
      printing: "ambiguous",
      viablePrintings: ["sv1-58", "sv1-58-stamped"],
    })
    expect(judge({ setCode: "sv1" }).card).toBe("ambiguous")
    expect(judge({ collectorNumber: "58" }).card).toBe("ambiguous")
  })

  it("calls a catalog pick default only when no other printing is known", () => {
    const rows = [pikachu("plain", "sv1", "58/198"), pikachu("other", "sv2", "12/193")]
    expect(certainty({}, rows).printing).toBe("ambiguous")
    expect(certainty({}, rows.slice(0, 1)).printing).toBe("default")
    expect(certainty({ setCode: "sv9", collectorNumber: "1" }, rows).printing).toBe("ambiguous")
  })
})

describe("frame-scoped catalog lookup", () => {
  it("reuses a recognized frame's name lookups while keeping suffixed and corrected names separate", () => {
    catalogDb.clearAll()
    catalogDb.replacePrintings(
      "pokemon",
      [
        printing("zacian-0", "Zacian", "001/100", { game: "pokemon", setCode: "sv1" }),
        printing("zacian-ex-0", "Zacian ex", "100/225", { game: "pokemon", setCode: "sv2" }),
        printing("zacian-ex-1", "Zacian ex", "101/225", { game: "pokemon", setCode: "sv3" }),
        printing("hops-zacian-0", "Hop's Zacian ex", "200/225", {
          game: "pokemon",
          setCode: "svp",
        }),
      ],
      "v1",
    )
    const framePhoto = photo(
      ["Zacian"],
      ["Pokémon ex rule: when your Pokémon ex is Knocked Out, your opponent takes 2 Prize cards."],
    )
    const read = (lookup?: ReturnType<typeof catalogSync.createScanCatalogLookup>) =>
      readScanFrame({
        game: "pokemon",
        profile: "pokemon_tcg",
        nameIndex: cardNameIndex(catalogDb.listPrintingNames("pokemon")),
        photo: framePhoto,
        framing,
        upsideDown: false,
        ...(lookup ? { lookup } : {}),
      })
    const uncachedFrame = read()
    expect(uncachedFrame.read?.name).toBe("Zacian ex")
    const uncachedHint = scanBottomHint(
      "pokemon",
      "pokemon_tcg",
      uncachedFrame.read!.name,
      uncachedFrame.bottomLines,
      uncachedFrame,
    )
    const uncachedFirst = catalogSync.resolveScannedPrinting(
      "pokemon",
      uncachedFrame.read!.name,
      uncachedHint,
    )
    const uncachedRepeat = catalogSync.resolveScannedPrinting(
      "pokemon",
      uncachedFrame.read!.name,
      uncachedHint,
      { finish: "foil" },
    )
    const uncachedCorrectedHint = scanBottomHint(
      "pokemon",
      "pokemon_tcg",
      "Hop's Zacian ex",
      uncachedFrame.bottomLines,
      uncachedFrame,
    )
    const uncachedCorrected = catalogSync.resolveScannedPrinting(
      "pokemon",
      "Hop's Zacian ex",
      uncachedCorrectedHint,
    )

    const byName = jest.spyOn(catalogDb, "findPrintingsByName")
    try {
      const lookup = catalogSync.createScanCatalogLookup()
      const frame = read(lookup)
      const hint = scanBottomHint(
        "pokemon",
        "pokemon_tcg",
        frame.read!.name,
        frame.bottomLines,
        frame,
        lookup,
      )
      const first = catalogSync.resolveScannedPrinting(
        "pokemon",
        frame.read!.name,
        hint,
        {},
        lookup,
      )
      const repeat = catalogSync.resolveScannedPrinting(
        "pokemon",
        frame.read!.name,
        hint,
        { finish: "foil" },
        lookup,
      )
      expect(frame).toEqual(uncachedFrame)
      expect(hint).toEqual(uncachedHint)
      expect(first).toEqual(uncachedFirst)
      expect(repeat).toEqual(uncachedRepeat)
      expect(byName).toHaveBeenCalledTimes(1)

      const correctedHint = scanBottomHint(
        "pokemon",
        "pokemon_tcg",
        "Hop's Zacian ex",
        frame.bottomLines,
        frame,
        lookup,
      )
      const corrected = catalogSync.resolveScannedPrinting(
        "pokemon",
        "Hop's Zacian ex",
        correctedHint,
        {},
        lookup,
      )
      const correctedRepeat = catalogSync.resolveScannedPrinting(
        "pokemon",
        "Hop's Zacian ex",
        correctedHint,
        { finish: "foil" },
        lookup,
      )
      expect(correctedHint).toEqual(uncachedCorrectedHint)
      expect(corrected).toEqual(uncachedCorrected)
      expect(correctedRepeat.printing?.printingId).toBe(corrected.printing?.printingId)
      expect(byName).toHaveBeenCalledTimes(2)

      catalogSync.resolveScannedPrinting(
        "pokemon",
        "Zacian ex",
        hint,
        {},
        catalogSync.createScanCatalogLookup(),
      )
      expect(byName).toHaveBeenCalledTimes(3)
    } finally {
      byName.mockRestore()
    }
  })
})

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
      [
        "onepiece",
        pack([
          ["tcg:1", "OP01-002", "Trafalgar Law", "op01"],
          [
            "tcg:2",
            "OP01-024",
            "Monkey.D.Luffy",
            "op01",
            encodeFaceSignature([0, 1, 2, 3], [15, 15, 15, 15]),
          ],
          [
            "tcg:3",
            "OP01-024",
            "Monkey.D.Luffy",
            "op01",
            encodeFaceSignature([0, 1, 2, 3], [8, 8, 8, 8]),
          ],
        ]),
      ],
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

  it("picks the parallel whose face signature matches the record", async () => {
    jest.spyOn(capabilities, "systemCommerceCapabilities").mockImplementation((game) => ({
      ...capabilities.SYSTEM_COMMERCE_CAPABILITIES[game as capabilities.CollectionGame],
      faceSignatures: true,
    }))
    const luffy = { lines: [line("Monkey.D.Luffy", 900)], bottomLines: [line("OP01-024", 1150)] }
    const signature = Array.from({ length: FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS }, () => "64")
    expect(await run(luffy)).toMatchObject({ printingId: "tcg:2" })
    expect(await run({ ...luffy, signature: signature.join("") })).toMatchObject({
      printingId: "tcg:3",
    })
  })

  it("keeps a flip rescue's upright art hash but drops a raw upside-down one", async () => {
    const resolve = jest.spyOn(catalogSync, "resolveScannedPrinting")
    const flipped = (text: string, y: number) => ({ ...line(text, y), angle: 180 })
    const upsideDown = {
      lines: [flipped("Trafalgar Law", 900)],
      bottomLines: [flipped("OP01-002", 1150)],
      artHash: "0000000000000000",
    }
    await run({ ...upsideDown, rescue: "flip" })
    expect(resolve.mock.lastCall?.[3]?.artHash).toBe("0000000000000000")
    await run(upsideDown)
    expect(resolve.mock.lastCall?.[3]?.artHash).toBeUndefined()
  })

  it("uses one catalog name lookup per replay frame", async () => {
    const byName = jest.spyOn(catalogDb, "findPrintingsByName")
    expect(await run({})).toMatchObject({ decision: "accept", printingId: "tcg:1" })
    expect(byName).toHaveBeenCalledTimes(1)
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
