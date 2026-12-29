import { normalizePrintingName } from "@/features/collection/cardPricing"
import { catalogDb } from "@/storage/catalogDb"

import { cardNameIndex } from "./cardNameMatch"
import { readScanFrame } from "./scanFrame"
import { newScanSession, noteAccepted, stepScanSession } from "./scanSession"
import type { CardPhotoText } from "../../../modules/card-text-reader"

type Line = [text: string, y: number]

const line = ([text, y]: Line) => ({
  text,
  x: 20,
  y,
  width: 200,
  height: 20,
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

/** Shows Energize at 0 ms and 125 ms to add it, then each later read, and returns the saved finish. */
function savedFinish(later: { at: number; bottom: Line[] }[]) {
  const state = newScanSession()
  let finish: string | undefined
  for (const { at, bottom } of [
    { at: 0, bottom: NONFOIL },
    { at: 125, bottom: NONFOIL },
    ...later,
  ]) {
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
        finish = next.finish
      },
    )
    if (step.kind !== "accept") continue
    finish = step.resolved.finish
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
  }
  return finish
}

describe("a foil star read long after the card was added", () => {
  beforeEach(() =>
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "energize",
          cardId: "energize",
          name: "Energize",
          nameNormalized: normalizePrintingName("Energize"),
          setCode: "trk",
          collectorNumber: "56",
          finishes: ["nonfoil", "foil"],
        },
      ],
      "v1",
    ),
  )
  afterEach(() => catalogDb.replacePrintings("mtg", [], "v0"))

  it("makes the card in view a foil", () => {
    expect(
      savedFinish([
        { at: 4_000, bottom: NONFOIL },
        { at: 10_000, bottom: FOIL },
        { at: 10_125, bottom: FOIL },
      ]),
    ).toBe("foil")
  })

  it.each([
    ["one read, which can be a misread dot", [{ at: 10_000, bottom: FOIL }]],
    [
      "a star on a foil underneath",
      [
        { at: 10_000, bottom: FOIL_UNDERNEATH },
        { at: 10_125, bottom: FOIL_UNDERNEATH },
      ],
    ],
  ])("ignores %s", (_, later) => {
    expect(savedFinish([{ at: 4_000, bottom: NONFOIL }, ...later])).toBe("nonfoil")
  })
})
