import { normalizePrintingName } from "@/features/collection/cardPricing"
import { catalogDb } from "@/storage/catalogDb"

import { cardNameIndex } from "./cardNameMatch"
import { FULL_FOCUS, scanFocus } from "./scanFocus"
import { readScanFrame } from "./scanFrame"
import {
  holdCameraAdd,
  newScanSession,
  noteAccepted,
  planUpgrade,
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

it("a same-card frame no longer holds a card that was released", () => {
  const state = newScanSession()
  expect(scan(normal, 1_000, state).kind).toBe("accept")
  state.held = undefined
  expect(scan(sameCardFrame, 1_125, state).kind).toBe("empty")
  expect(scanFocus({ kind: "empty" }, state, 1_125)).toEqual(FULL_FOCUS)
})

it("stops trusting a previous single-finish flag when a refine moves the printing to a foil printing", () => {
  catalogDb.replacePrintings(
    "mtg",
    [
      {
        game: "mtg",
        printingId: "aaa-1",
        cardId: "oracle-sol",
        name: "Sol Ring",
        nameNormalized: normalizePrintingName("Sol Ring"),
        setCode: "aaa",
        collectorNumber: "1",
        finishes: ["nonfoil"],
      },
      {
        game: "mtg",
        printingId: "bbb-2",
        cardId: "oracle-sol",
        name: "Sol Ring",
        nameNormalized: normalizePrintingName("Sol Ring"),
        setCode: "bbb",
        collectorNumber: "2",
        finishes: ["nonfoil", "foil"],
      },
    ],
    "v2",
  )
  const state = newScanSession()
  state.lastAccepted = {
    id: 0,
    name: "Sol Ring",
    printingId: "aaa-1",
    finish: "nonfoil",
    condition: "NM",
    evidence: "artist",
    onlyPrinting: false,
    onlyFinish: true,
    language: "en",
    acceptedAt: 1_000,
  }
  const upgrade = planUpgrade(state, context, {
    name: "Sol Ring",
    bottomHint: { setCode: "bbb", collectorNumber: "2" },
    frameHasFoilStar: false,
    lockedSet: "",
    contradicted: false,
    now: 1_200,
  })
  expect(upgrade?.next.printingId).toBe("bbb-2")
  expect(upgrade?.next.onlyFinish).toBe(false)
})
