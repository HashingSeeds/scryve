import { normalizePrintingName } from "@/features/collection/cardPricing"
import { catalogDb } from "@/storage/catalogDb"

import { cardNameIndex } from "./cardNameMatch"
import { FULL_FOCUS, scanFocus } from "./scanFocus"
import { readScanFrame } from "./scanFrame"
import {
  holdCameraAdd,
  newScanSession,
  noteAccepted,
  stepScanSession,
  type ScanSessionContext,
} from "./scanSession"
import type { CardPhotoText } from "../../../modules/card-text-reader"

const context: ScanSessionContext = {
  game: "mtg",
  profile: "magic",
  hasNameIndex: true,
  lockedSet: "",
  finish: "nonfoil",
  finishLocked: false,
  condition: "NM",
}
const line = (text: string, y: number) => ({
  text,
  x: 20,
  y,
  width: 200,
  height: 20,
  angle: 0,
  confidence: 1,
})
const corners = [
  { x: 0, y: 0 },
  { x: 630, y: 0 },
  { x: 630, y: 880 },
  { x: 0, y: 880 },
]

function scan(photo: CardPhotoText, now: number, state = newScanSession()) {
  const read = readScanFrame({
    game: "mtg",
    profile: "magic",
    nameIndex: cardNameIndex(["Sol Ring", "Mind Stone"]),
    photo,
    framing: {
      view: { width: 630, height: 880 },
      frame: { x: 0, y: 0, width: 630, height: 880 },
    },
    upsideDown: false,
  })
  const step = stepScanSession(
    state,
    context,
    { read, photo, upsideDown: false, now },
    (upgrade) => {
      state.lastAccepted = upgrade.next
    },
  )
  if (step.kind === "accept") {
    noteAccepted(
      state,
      {
        id: 0,
        name: step.match.name,
        setCode: "fdn",
        collectorNumber: "259",
        finish: step.resolved.finish,
        condition: "NM",
        evidence: step.judgment.evidence,
        language: "en",
      },
      now,
    )
    holdCameraAdd(state, step.frameKey, 0)
  }
  return step
}

beforeEach(() => {
  catalogDb.replacePrintings(
    "mtg",
    [
      {
        game: "mtg",
        printingId: "fdn-sol",
        cardId: "oracle-sol",
        name: "Sol Ring",
        nameNormalized: normalizePrintingName("Sol Ring"),
        setCode: "fdn",
        collectorNumber: "259",
        finishes: ["nonfoil", "foil"],
      },
    ],
    "v1",
  )
})

const normal: CardPhotoText = {
  width: 630,
  height: 880,
  lines: [line("Sol Ring", 20), line("C 0259", 800), line("FDN • EN", 822)],
  bottomLines: [line("C 0259", 800), line("FDN • EN", 822)],
  cardCorners: corners,
}
const noSeparator: CardPhotoText = {
  ...normal,
  lines: [line("Sol Ring", 20), line("C 0259", 800), line("FDN EN", 822)],
  bottomLines: [line("C 0259", 800), line("FDN EN", 822)],
}
const sameCardFrame: CardPhotoText = {
  ...normal,
  lines: [],
  bottomLines: [],
  sameCard: true,
}

it("keeps a settled card held without reading a name, so it never adds twice", () => {
  const state = newScanSession()
  expect(scan(normal, 1_000, state).kind).toBe("accept")
  expect(scan(normal, 1_125, state).kind).toBe("held")
  const accepted = state.lastAccepted
  const held = state.held
  expect(held).toBe("Sol Ring")
  for (let at = 1_500; at <= 4_500; at += 375) {
    expect(scan(sameCardFrame, at, state)).toMatchObject({
      kind: "held",
      name: "Sol Ring",
    })
    expect(state.seenAt.get(held!)).toBe(at)
    expect(state.lastAccepted).toBe(accepted)
  }
  expect(scan(normal, 4_625, state).kind).toBe("held")
})

it("only counts nonfoil reads whose collector strip shows a non-star separator", () => {
  const state = newScanSession()
  expect(scan(normal, 1_000, state).kind).toBe("accept")
  for (let at = 1_125; at <= 2_000; at += 125) scan(noSeparator, at, state)
  expect(state.agreeingReads).toBeUndefined()
  for (let at = 2_125; at <= 2_500; at += 125) scan(normal, at, state)
  expect(state.agreeingReads?.count).toBe(4)
})

it("a same-card frame no longer holds a card that was released", () => {
  const state = newScanSession()
  expect(scan(normal, 1_000, state).kind).toBe("accept")
  state.held = undefined
  expect(scan(sameCardFrame, 1_125, state).kind).toBe("empty")
  expect(scanFocus({ kind: "empty" }, state, 1_125)).toEqual(FULL_FOCUS)
})
