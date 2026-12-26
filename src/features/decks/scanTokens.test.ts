import { normalizePrintingName } from "@/features/collection/cardPricing"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import { cardNameIndex } from "./cardNameMatch"
import { CARD_SCAN_SPECS, printsTokenTypeLine } from "./cardScan"
import { readScanFrame } from "./scanFrame"
import { newScanSession, noteAccepted, stepScanSession, type ScanUpgrade } from "./scanSession"
import type { CardPhotoText } from "../../../modules/card-text-reader"

const printing = (
  game: string,
  printingId: string,
  name: string,
  setCode: string,
  collectorNumber: string,
  extra: Partial<CatalogPrinting> = {},
): CatalogPrinting => ({
  game,
  printingId,
  cardId: collectorNumber.includes("-") ? collectorNumber : printingId,
  name,
  nameNormalized: normalizePrintingName(name),
  setCode,
  collectorNumber,
  finishes: ["nonfoil"],
  ...extra,
})

const line = (text: string, y: number) => ({
  text,
  x: 20,
  y,
  width: 200,
  height: 20,
  angle: 0,
  confidence: 1,
})

type ScanOptions = {
  scanTokens?: boolean
  artHash?: string
  lockedSet?: string
  readSets?: string[]
  wholeFrame?: boolean
  bottomBefore?: string[]
  titlePieces?: boolean
}

type Game = "mtg" | "gundam"

const profileOf = (game: Game) => (game === "mtg" ? "magic" : "gundam")

function frame(
  game: Game,
  titleLines: string[],
  bottomLines: string[],
  now: number,
  options: ScanOptions = {},
) {
  const top = options.titlePieces
    ? [
        { ...line("Emblem", 20), width: 80 },
        { ...line("of the Warmind", 20), x: 110 },
      ]
    : titleLines.map((text, index) => line(text, 20 + index * 40))
  const strip = bottomLines.map((text, index) => line(text, 800 + index * 30))
  const photo: CardPhotoText = {
    width: 630,
    height: 880,
    lines: options.wholeFrame ? [...top, ...strip] : top,
    bottomLines: options.wholeFrame ? undefined : strip,
    cardCorners: [
      { x: 0, y: 0 },
      { x: 630, y: 0 },
      { x: 630, y: 880 },
      { x: 0, y: 880 },
    ],
    artHash: options.artHash,
  }
  const read = readScanFrame({
    game,
    profile: profileOf(game),
    nameIndex: cardNameIndex(
      game === "mtg"
        ? ["Gathering Throng", "Llanowar Elves", "_____ Goblin", "Koth, Fire of Resistance"]
        : ["Red Gundam"],
    ),
    tokenIndex: game === "mtg" ? cardNameIndex(catalogDb.listTokenNames(game)) : undefined,
    scanTokens: options.scanTokens ?? true,
    photo,
    framing: {
      view: { width: 630, height: 880 },
      frame: { x: 0, y: 0, width: 630, height: 880 },
    },
    upsideDown: false,
  })
  return { read, photo, upsideDown: false, now }
}

const context = (game: Game, lockedSet = "") =>
  ({
    game,
    profile: profileOf(game),
    hasNameIndex: true,
    lockedSet,
    finish: "nonfoil",
    finishLocked: false,
    condition: "NM",
  }) as const

function accepted(game: Game, title: string[], bottom: string[], options: ScanOptions = {}) {
  const state = newScanSession()
  state.readSets = options.readSets ?? []
  const frames = [
    ...(options.bottomBefore ? [frame(game, [], options.bottomBefore, 750, options)] : []),
    frame(game, title, bottom, 1_000, options),
    frame(game, title, bottom, 1_250, options),
  ]
  for (const each of frames) {
    const step = stepScanSession(state, context(game, options.lockedSet), each, () => undefined)
    if (step.kind === "accept") return step
  }
  return undefined
}

type MagicRead = [title: string, ...bottom: string[]]

function magicSession(...reads: MagicRead[]) {
  const state = newScanSession()
  const upgrades: ScanUpgrade[] = []
  const adds = reads.flatMap(([title, ...bottom], index) => {
    const each = frame("mtg", [title], bottom, 1_000 + index * 125)
    const step = stepScanSession(state, context("mtg"), each, (upgrade) => upgrades.push(upgrade))
    if (step.kind !== "accept") return []
    const { printing: added, finish } = step.resolved
    noteAccepted(
      state,
      {
        id: index,
        name: step.match.name,
        printingId: added?.printingId,
        setCode: added?.setCode,
        collectorNumber: added?.collectorNumber,
        finish,
        condition: "NM",
        evidence: step.judgment.evidence,
        language: "en",
      },
      each.now,
    )
    return [added?.printingId]
  })
  return { adds, held: state.held, upgrades }
}

const magicAdds = (...reads: MagicRead[]) => magicSession(...reads).adds

const scan = (...input: Parameters<typeof accepted>) =>
  accepted(...input)?.resolved.printing?.printingId

describe("Magic tokens", () => {
  beforeEach(() => {
    catalogDb.replacePrintings(
      "mtg",
      [
        printing("mtg", "throng", "Gathering Throng", "snc", "13"),
        printing("mtg", "treasure", "Treasure Token", "tsnc", "13"),
        printing("mtg", "elves", "Llanowar Elves", "dom", "168"),
        printing("mtg", "elves-token", "Llanowar Elves Token", "tdom", "11"),
      ],
      "v1",
    )
  })
  afterEach(() => catalogDb.replacePrintings("mtg", [], "v0"))

  it.each([
    ["the printed T", ["013/017 T", "SNC • EN"]],
    ["a T misread as a digit", ["013/017 1", "SNC • EN"]],
    ["the type line", ["Token Artifact - Treasure", "SNC • EN"]],
  ])("adds the token, not the card sharing its number, from %s", (_, bottom) => {
    expect(scan("mtg", ["TREASURE"], bottom)).toBe("treasure")
  })

  it.each(["EN", "DE"])(
    "adds nothing when the title is unread and a token shares the number (%s)",
    (language) => {
      expect(scan("mtg", [], ["013/017 1", `SNC • ${language}`])).toBeUndefined()
    },
  )

  it.each([
    ["013/281 C", "SNC • EN"],
    ["C 0013", "SNC • DE"],
  ])("still adds a card with an unread title by its rarity letter from %s", (...bottom) => {
    expect(scan("mtg", [], bottom)).toBe("throng")
  })

  it("reads the rarity letter when the reader gives no separate bottom strip", () => {
    expect(scan("mtg", [], ["013/281 C", "SNC • EN"], { wholeFrame: true })).toBe("throng")
  })

  it("leaves the printing uncertain when a locked set holds several and no number is read", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        printing("mtg", "treasure", "Treasure Token", "tsnc", "13"),
        printing("mtg", "treasure-2", "Treasure Token", "tsnc", "14"),
      ],
      "v2",
    )
    const step = accepted("mtg", ["TREASURE"], ["Token Artifact - Treasure"], { lockedSet: "SNC" })
    expect(step?.judgment.printing).toBe("ambiguous")
  })

  it.each([
    ["its own star", "013/017 T", "foil"],
    ["not the star of a card sharing its number", "013/281 C", "nonfoil"],
    ["not that card's star when its rarity letter is unread", "013/281", "nonfoil"],
  ])("takes its finish from a star seen just before its title: %s", (_, numberBefore, finish) => {
    catalogDb.replacePrintings(
      "mtg",
      [
        printing("mtg", "treasure", "Treasure Token", "tsnc", "13", {
          finishes: ["nonfoil", "foil"],
        }),
      ],
      "v2",
    )
    const step = accepted("mtg", ["TREASURE"], ["013/017 T", "SNC • EN"], {
      bottomBefore: [numberBefore, "SNC ★ EN"],
    })
    expect(step?.resolved.finish).toBe(finish)
  })

  it("reads the strip of the card where an emblem prints its type line", () => {
    const { ocrBands, androidOcrBands } = CARD_SCAN_SPECS.magic
    for (const bands of [ocrBands, androidOcrBands ?? []])
      expect(bands.some(({ top, bottom }) => top <= 0.7 && bottom >= 0.75)).toBe(true)
  })

  it("does not take part of a split card title for an emblem's type line", () => {
    const split = frame("mtg", [], ["155/249 U", "M15 • EN"], 0, { titlePieces: true })
    expect(split.read.rowsFromCardTop[0]).toEqual(["Emblem of the Warmind", "Emblem"])
    expect(split.read.frameHint.isToken).toBeUndefined()
  })

  it("does not take wrapped rules text for a type line", () => {
    expect(printsTokenTypeLine(["Token with flying."])).toBe(false)
  })

  it("adds a token under its parent set's lock only", () => {
    const bottom = ["013/017 T", "SNC • EN"]
    expect(scan("mtg", ["TREASURE"], bottom, { lockedSet: "SNC" })).toBe("treasure")
    expect(scan("mtg", ["TREASURE"], bottom, { lockedSet: "DOM" })).toBeUndefined()
  })

  it("picks the token of a set already scanned when its own set is unread", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        printing("mtg", "other", "Treasure Token", "tfra", "13"),
        printing("mtg", "treasure", "Treasure Token", "tsnc", "13"),
      ],
      "v2",
    )
    expect(scan("mtg", ["TREASURE"], ["013/017 T"], { readSets: ["snc"] })).toBe("treasure")
  })

  it("keeps cards and tokens of one name apart", () => {
    expect(scan("mtg", ["Llanowar Elves"], ["168/269 C", "DOM • EN"])).toBe("elves")
    expect(scan("mtg", ["Llanowar Elves"], ["011/016 T", "DOM • EN"])).toBe("elves-token")
  })

  it("reads a three-letter title", () => {
    catalogDb.replacePrintings("mtg", [printing("mtg", "cat", "Cat Token", "tm19", "3")], "v2")
    expect(magicAdds(["CAT", "003/017 T", "M19 • EN"])).toEqual(["cat"])
  })

  it("takes the set and number printed on this token over those of the card behind it", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        printing("mtg", "behind", "Treasure Token", "tmh2", "20"),
        printing("mtg", "treasure", "Treasure Token", "tfin", "23"),
      ],
      "v2",
    )
    const bottom = ["003/021 T", "MH2 • EN", "T 0023", "FIN • EN"]
    expect(scan("mtg", ["TREASURE"], bottom)).toBe("treasure")
  })

  it("never adds the card a token or emblem shares its title with", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        printing("mtg", "helm", "Goldwarden's Helm", "one", "13"),
        printing("mtg", "koth", "Koth, Fire of Resistance", "one", "138"),
        printing("mtg", "blank-goblin", "_____ Goblin", "unf", "107"),
        printing("mtg", "goblin", "Goblin Token", "tdmr", "7"),
      ],
      "v2",
    )
    const koth = "KOTH, FIRE OF RESISTANCE"
    expect(
      magicAdds(["NCE", "013", "ONE • EN"], [koth, "013", "ONE • EN"], [koth, "Emblem"], [koth]),
    ).toEqual([])
    expect(magicAdds([koth, "138/271 M", "ONE • EN"])).toEqual(["koth"])
    expect(
      magicAdds(
        ["GOBLIN"],
        ["GOBLIN"],
        ["GOBLIN", "007/014 T", "DMR • EN"],
        ["GOBLIN"],
        ["GOBLIN"],
      ),
    ).toEqual(["goblin"])
    expect(magicAdds(["GOBLIN", "107/244 C", "UNF • EN"])).toEqual(["blank-goblin"])
    expect(magicAdds(["_____ GOBLIN"], ["_____ GOBLIN"])).toEqual(["blank-goblin"])
  })

  it("adds the next token of the same name, but not on one misread digit", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        printing("mtg", "m19", "Zombie Token", "tm19", "8"),
        printing("mtg", "m20", "Zombie Token", "tm20", "6"),
        printing("mtg", "m20-other", "Zombie Token", "tm20", "5"),
      ],
      "v2",
    )
    const m19: MagicRead = ["ZOMBIE", "008/017 T", "M19 • EN"]
    const m20: MagicRead = ["ZOMBIE", "006/012 T", "M20 • EN"]
    const misread: MagicRead = ["ZOMBIE", "005/012 T", "M20 • EN"]
    expect(magicAdds(m19, m19, m20, m20, misread, m20, m20)).toEqual(["m19", "m20"])
    const returned = magicSession(m20, m19, m19, m20, m20)
    expect(returned.adds).toEqual(["m20", "m19"])
    expect(returned.held).toContain("m20")
  })

  it("keeps another token's foil star and language off the one just added", () => {
    const finishes: CatalogPrinting["finishes"] = ["nonfoil", "foil"]
    catalogDb.replacePrintings(
      "mtg",
      [
        printing("mtg", "m19", "Zombie Token", "tm19", "8", { finishes }),
        printing("mtg", "m20", "Zombie Token", "tm20", "6", { finishes }),
      ],
      "v2",
    )
    const m19: MagicRead = ["ZOMBIE", "008/017 T", "M19 • EN"]
    const m20: MagicRead = ["ZOMBIE", "006/012 T", "M20 • EN"]
    const m19Foil: MagicRead = ["ZOMBIE", "008/017 T", "M19 ★ DE"]
    const { adds, upgrades } = magicSession(m19, m20, m20, m19Foil, m19Foil, m19Foil)
    expect(adds).toEqual(["m19", "m20"])
    expect(upgrades.filter(({ change, language }) => change || language)).toEqual([])
  })

  it("adds no token to a deck", () => {
    expect(
      scan("mtg", ["TREASURE"], ["013/017 1", "SNC • EN"], { scanTokens: false }),
    ).toBeUndefined()
  })
})

describe("Gundam tokens", () => {
  beforeEach(() => {
    catalogDb.replacePrintings(
      "gundam",
      [
        printing("gundam", "card", "Red Gundam", "st06", "ST06-005", {
          artHash: "0000000000000000",
        }),
        printing("gundam", "token", "Red Gundam", "t", "T-018", { artHash: "0000000000000000" }),
      ],
      "v1",
    )
  })
  afterEach(() => catalogDb.replacePrintings("gundam", [], "v0"))

  it.each([
    ["its code when foil glare changes the art", ["T-018 C"]],
    ["its side strip when the code is unreadable", ["UNIT•TOKEN"]],
  ])("adds the token from %s", (_, bottom) => {
    expect(scan("gundam", ["Red Gundam"], bottom, { artHash: "ffffffffffffffff" })).toBe("token")
  })

  it("adds nothing from a name that cards share", () => {
    expect(scan("gundam", ["Red Gundam"], [])).toBeUndefined()
  })

  it("adds no token to a deck", () => {
    expect(scan("gundam", ["Red Gundam"], ["T-018 C"], { scanTokens: false })).toBeUndefined()
  })
})
