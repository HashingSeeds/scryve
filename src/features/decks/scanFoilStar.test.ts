import { normalizePrintingName } from "@/features/collection/cardPricing"
import { catalogDb } from "@/storage/catalogDb"

import { cardNameIndex } from "./cardNameMatch"
import { readScanFrame } from "./scanFrame"
import { holdCameraAdd, newScanSession, noteAccepted, stepScanSession } from "./scanSession"
import type { CardPhotoText } from "../../../modules/card-text-reader"

type Line = [text: string, y: number, box?: { x?: number; height?: number }]

const line = ([text, y, { x = 20, height = 20 } = {}]: Line) => ({
  text,
  x,
  y,
  width: 200,
  height,
  angle: 0,
  confidence: 1,
})

const NONFOIL: Line[] = [
  ["C 0056", 800],
  ["TRK • EN", 822],
]
const FOIL: Line[] = [
  ["C 0056", 800],
  ["TRK ★ EN", 822],
]
const FOIL_UNDERNEATH: Line[] = [
  ["C 0056", 740],
  ["TRK ★ EN", 822],
]

const OTHER_SET_FOIL_CLOSE_UNDERNEATH: Line[] = [...NONFOIL, ["TST ★ EN", 838]]
const ONE_LINE_FOIL: Line[] = [["56/280 TRK ★ EN", 822]]
const ARTIST_SYMBOL_READ_AS_NUMBER: Line[] = [
  ["C 0056", 800],
  ["TRK ★ EN 1 CARLOS D", 822],
]
const FOIL_OVERLAPPING_OWN_LINE: Line[] = [...NONFOIL, ["TRK ★ EN", 830]]
const SAME_SET_FOIL_CLOSE_UNDERNEATH: Line[] = [...NONFOIL, ["TRK ★ EN", 838]]

type Later = { at: number; bottom: Line[] }

const energize = (printingId: string, setCode: string, collectorNumber: string) => ({
  game: "mtg",
  printingId,
  cardId: "energize",
  name: "Energize",
  nameNormalized: normalizePrintingName("Energize"),
  setCode,
  collectorNumber,
  finishes: ["nonfoil" as const, "foil" as const],
})

function cardAfterAddingNonfoilThen(
  later: Later[],
  beforeLater?: (state: ReturnType<typeof newScanSession>) => void,
) {
  const state = newScanSession()
  for (const { at, bottom } of [
    { at: 0, bottom: NONFOIL },
    { at: 125, bottom: NONFOIL },
    ...later,
  ]) {
    if (at === later[0]?.at) beforeLater?.(state)
    const photo: CardPhotoText = {
      width: 630,
      height: 880,
      lines: [line(["Energize", 20])],
      bottomLines: bottom.map(line),
      cardCorners: [
        { x: 0, y: 0 },
        { x: 630, y: 0 },
        { x: 630, y: 880 },
        { x: 0, y: 880 },
      ],
    }
    const read = readScanFrame({
      game: "mtg",
      profile: "magic",
      nameIndex: cardNameIndex(["Energize"]),
      photo,
      framing: {
        view: { width: 630, height: 880 },
        frame: { x: 0, y: 0, width: 630, height: 880 },
      },
      upsideDown: false,
    })
    const step = stepScanSession(
      state,
      {
        game: "mtg",
        profile: "magic",
        hasNameIndex: true,
        lockedSet: "",
        finish: "nonfoil",
        finishLocked: false,
        condition: "NM",
      },
      { read, photo, upsideDown: false, now: 1_000 + at },
      ({ next }) => {
        state.lastAccepted = next
      },
    )
    if (step.kind !== "accept") continue
    noteAccepted(
      state,
      {
        id: 1,
        name: step.match.name,
        printingId: step.resolved.printing?.printingId,
        setCode: step.resolved.printing?.setCode,
        collectorNumber: step.resolved.printing?.collectorNumber,
        finish: step.resolved.finish,
        condition: "NM",
        evidence: step.judgment.evidence,
        language: "en",
      },
      1_000 + at,
    )
    holdCameraAdd(state, step.frameKey, 1)
  }
  return state.lastAccepted
}

describe("a foil star read long after the card was added", () => {
  beforeEach(() => catalogDb.replacePrintings("mtg", [energize("energize", "trk", "56")], "v1"))
  afterEach(() => {
    catalogDb.replacePrintings("mtg", [], "v0")
    catalogDb.setMeta("mtg:set_years", "{}")
  })

  it("makes the card in view a foil", () => {
    expect(
      cardAfterAddingNonfoilThen([
        { at: 4_000, bottom: NONFOIL },
        { at: 10_000, bottom: FOIL },
        { at: 10_125, bottom: FOIL },
      ]),
    ).toMatchObject({ finish: "foil", printingId: "energize" })
  })

  it.each([
    ["a set and number read as one line", ONE_LINE_FOIL],
    ["an artist symbol misread as a number", ARTIST_SYMBOL_READ_AS_NUMBER],
  ])("counts %s", (_, bottom) => {
    expect(
      cardAfterAddingNonfoilThen([
        { at: 10_000, bottom },
        { at: 10_125, bottom },
      ])?.finish,
    ).toBe("foil")
  })

  it.each([
    [
      "one read after a foil underneath showed its star",
      [
        { at: 10_000, bottom: OTHER_SET_FOIL_CLOSE_UNDERNEATH },
        { at: 10_125, bottom: FOIL },
      ],
    ],
    ["one read, which can be a misread dot", [{ at: 10_000, bottom: FOIL }]],
    [
      "a star on a foil underneath",
      [
        { at: 10_000, bottom: FOIL_UNDERNEATH },
        { at: 10_125, bottom: FOIL_UNDERNEATH },
      ],
    ],
    [
      "a star on a foil from another set just underneath",
      [
        { at: 10_000, bottom: OTHER_SET_FOIL_CLOSE_UNDERNEATH },
        { at: 10_125, bottom: OTHER_SET_FOIL_CLOSE_UNDERNEATH },
      ],
    ],
    [
      "a star that overlaps the card's own set line",
      [
        { at: 10_000, bottom: FOIL_OVERLAPPING_OWN_LINE },
        { at: 10_125, bottom: FOIL_OVERLAPPING_OWN_LINE },
      ],
    ],
    [
      "a star on a foil from the same set just underneath",
      [
        { at: 10_000, bottom: SAME_SET_FOIL_CLOSE_UNDERNEATH },
        { at: 10_125, bottom: SAME_SET_FOIL_CLOSE_UNDERNEATH },
      ],
    ],
  ])("ignores %s", (_, later) => {
    expect(cardAfterAddingNonfoilThen([{ at: 4_000, bottom: NONFOIL }, ...later])?.finish).toBe(
      "nonfoil",
    )
  })

  const tilted: Later[] = [
    { at: 10_000, bottom: FOIL },
    { at: 10_125, bottom: FOIL },
  ]

  it("leaves a copy added from search alone", () => {
    const card = cardAfterAddingNonfoilThen(tilted, (state) => {
      if (state.lastAccepted) state.lastAccepted = { ...state.lastAccepted, id: 2 }
    })
    expect(card).toMatchObject({ id: 2, finish: "nonfoil" })
  })

  it("keeps the printing when an earlier frame misread the year", () => {
    catalogDb.replacePrintings(
      "mtg",
      [energize("energize", "trk", "56"), energize("reprint", "old", "9")],
      "v2",
    )
    catalogDb.setMeta("mtg:set_years", JSON.stringify({ trk: 2026, old: 2015 }))
    const card = cardAfterAddingNonfoilThen(tilted, (state) => {
      if (state.lastAccepted)
        state.lastAccepted = {
          ...state.lastAccepted,
          evidence: "none",
          printed: { copyrightYear: 2015 },
        }
    })
    expect(card).toMatchObject({ finish: "foil", printingId: "energize" })
  })
})

describe("a foil underneath while the card is being added", () => {
  beforeEach(() => catalogDb.replacePrintings("mtg", [energize("energize", "trk", "56")], "v1"))
  afterEach(() => catalogDb.replacePrintings("mtg", [], "v0"))

  it.each([
    ["another set", OTHER_SET_FOIL_CLOSE_UNDERNEATH],
    ["the same set", SAME_SET_FOIL_CLOSE_UNDERNEATH],
    [
      "under a number and set read as one line",
      [
        ["56/280 TRK • EN", 822],
        ["TRK ★ EN", 845],
      ] satisfies Line[],
    ],
    [
      "the only set line read",
      [
        ["C 0056", 740],
        ["TRK ★ EN", 845],
      ] satisfies Line[],
    ],
    [
      "the only set line read, two lines under this card's number",
      [
        ["C 0056", 800],
        ["TRK ★ EN", 838],
      ] satisfies Line[],
    ],
    [
      "under a number and set read as one line without the language",
      [
        ["U 0056 TRK", 822],
        ["TRK ★ EN", 845],
      ] satisfies Line[],
    ],
    [
      "under a number, set and artist read as one line",
      [
        ["C 0056 TRK • EN 1 CARLOS D", 822],
        ["TRK ★ EN", 845],
      ] satisfies Line[],
    ],
    [
      "a card showing its number too",
      [...NONFOIL, ["U 0033", 855], ["TRK ★ EN", 877]] satisfies Line[],
    ],
  ])("ignores its star from %s", (_, bottom) => {
    expect(
      cardAfterAddingNonfoilThen([
        { at: 500, bottom },
        { at: 1_000, bottom },
      ])?.finish,
    ).toBe("nonfoil")
  })

  it.each([
    ["over a nonfoil underneath", [...FOIL, ["TST • EN", 850]] satisfies Line[]],
    [
      "on a tilted card, where the number reads level with it",
      [
        ["C 0056", 823],
        ["TRK ★ EN", 822],
      ] satisfies Line[],
    ],
    [
      "on a steeply tilted card",
      [
        ["C 0056", 825, { height: 42 }],
        ["TRK ★ EN", 801, { height: 42 }],
      ] satisfies Line[],
    ],
    [
      "when its set line reads shorter than its number",
      [
        ["C 0056", 800],
        ["TRK ★ EN", 830.5, { height: 12 }],
      ] satisfies Line[],
    ],
    [
      "beside an artist's name that reads like a set line",
      [
        ["C 0056", 800],
        ["→ DAN FRAZIER", 812, { x: 200 }],
        ["TRK ★ EN", 822],
      ] satisfies Line[],
    ],
    [
      "when its number, read into the same line, has no leading zeros",
      [
        ["C 0033", 740],
        ["C 56 TRK ★ EN", 822],
      ] satisfies Line[],
    ],
    [
      "between another set line and its own number on a tilted card",
      [
        ["TRK • EN", 800],
        ["TRK ★ EN", 810],
        ["C 0056", 818],
      ] satisfies Line[],
    ],
    [
      "beside an artist's name level with it",
      [
        ["C 0056", 1610, { x: 325, height: 19 }],
        ["TRK ★ EN", 1626, { x: 298, height: 30 }],
        ["WDAN FRAZIER,", 1607, { x: 419, height: 35 }],
      ] satisfies Line[],
    ],
    [
      "over a copyright line that reads like a number and set",
      [...FOIL, ["C 2026 CBS", 824, { x: 420 }]] satisfies Line[],
    ],
    [
      "when power and toughness is the only number read",
      [
        ["16/16", 800, { x: 520 }],
        ["TRK ★ EN", 822],
      ] satisfies Line[],
    ],
    [
      "when the copyright year is the only number read",
      [
        ["2026", 818, { x: 400 }],
        ["TRK ★ EN", 822],
      ] satisfies Line[],
    ],
    [
      "when the artist symbol is the only number read",
      [
        ["1", 820, { x: 120 }],
        ["TRK ★ EN", 822],
      ] satisfies Line[],
    ],
  ])("still counts this card's own star %s", (_, bottom) => {
    expect(cardAfterAddingNonfoilThen([{ at: 500, bottom }])?.finish).toBe("foil")
  })
})

describe("a foil star on another card in view", () => {
  beforeEach(() => catalogDb.replacePrintings("mtg", [energize("energize", "trk", "56")], "v1"))
  afterEach(() => catalogDb.replacePrintings("mtg", [], "v0"))

  it("does not turn the front card foil from a peeking card's star", () => {
    const peeking = [
      ["C 0056", 800],
      ["NCC ★ EN", 822],
    ] satisfies Line[]
    expect(
      cardAfterAddingNonfoilThen([
        { at: 4_000, bottom: peeking },
        { at: 4_125, bottom: peeking },
      ])?.finish,
    ).toBe("nonfoil")
  })

  it("does not turn the front card foil from another card's numbered star", () => {
    const peeking = [
      ["C 0111", 800],
      ["TRK ★ EN", 822],
    ] satisfies Line[]
    expect(
      cardAfterAddingNonfoilThen([
        { at: 4_000, bottom: peeking },
        { at: 4_125, bottom: peeking },
      ])?.finish,
    ).toBe("nonfoil")
  })
})

it("keeps this card's foil star when OCR misreads the set code", () => {
  catalogDb.replacePrintings("mtg", [energize("energize", "trk", "56")], "v1")
  const bottom = [
    ["C 0056", 800],
    ["FRR ★ EN", 822],
  ] satisfies Line[]
  expect(
    cardAfterAddingNonfoilThen([
      { at: 500, bottom },
      { at: 1_000, bottom },
    ])?.finish,
  ).toBe("foil")
  catalogDb.replacePrintings("mtg", [], "v0")
})
