import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import { cardNameIndex } from "./cardNameMatch"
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

function scan(
  game: "mtg" | "gundam",
  title: string[],
  bottom: string[],
  options: { scanTokens?: boolean; artHash?: string; lockedSet?: string; readSets?: string[] } = {},
) {
  const corners = [
    { x: 0, y: 0 },
    { x: 630, y: 0 },
    { x: 630, y: 880 },
    { x: 0, y: 880 },
  ]
  const photo: CardPhotoText = {
    width: 630,
    height: 880,
    lines: title.map((text, index) => line(text, 20 + index * 40)),
    bottomLines: bottom.map((text, index) => line(text, 760 + index * 30)),
    cardCorners: corners,
    artHash: options.artHash,
  }
  const profile = game === "mtg" ? "magic" : "gundam"
  const nameIndex = cardNameIndex(
    game === "mtg" ? ["Gathering Throng", "Llanowar Elves"] : ["Red Gundam"],
  )
  const read = readScanFrame({
    game,
    profile,
    nameIndex,
    tokenIndex: game === "mtg" ? cardNameIndex(catalogDb.listTokenNames(game)) : undefined,
    scanTokens: options.scanTokens ?? true,
    photo,
    framing: {
      view: { width: 630, height: 880 },
      frame: { x: 0, y: 0, width: 630, height: 880 },
    },
    upsideDown: false,
  })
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
  for (const now of [1_000, 1_250]) {
    const step = stepScanSession(
      state,
      ctx,
      { read, photo, upsideDown: false, now },
      () => undefined,
    )
    if (step.kind === "accept") return step.resolved.printing?.printingId
  }
  return undefined
}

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
