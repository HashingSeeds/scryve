import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import { cardNameIndex } from "./cardNameMatch"
import { printsTokenTypeLine } from "./cardScan"
import { readScanFrame } from "./scanFrame"
import { newScanSession, stepScanSession } from "./scanSession"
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
  nameNormalized: name.toLowerCase(),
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
}

function accepted(
  game: "mtg" | "gundam",
  title: string[],
  bottom: string[],
  options: ScanOptions = {},
) {
  const profile = game === "mtg" ? "magic" : "gundam"
  const frame = (titleLines: string[], bottomLines: string[], now: number) => {
    const top = titleLines.map((text, index) => line(text, 20 + index * 40))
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
      profile,
      nameIndex: cardNameIndex(
        game === "mtg" ? ["Gathering Throng", "Llanowar Elves"] : ["Red Gundam"],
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
  const state = newScanSession()
  state.readSets = options.readSets ?? []
  const ctx = {
    game,
    profile,
    hasNameIndex: true,
    lockedSet: options.lockedSet ?? "",
    finish: "nonfoil",
    finishLocked: false,
    condition: "NM",
  } as const
  const frames = [
    ...(options.bottomBefore ? [frame([], options.bottomBefore, 750)] : []),
    frame(title, bottom, 1_000),
    frame(title, bottom, 1_250),
  ]
  for (const each of frames) {
    const step = stepScanSession(state, ctx, each, () => undefined)
    if (step.kind === "accept") return step
  }
  return undefined
}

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
