import { normalizePrintingName } from "@/features/collection/cardPricing"
import { nameFromPicture, type CardPicture } from "@/features/collection/pictureMatch"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import { cardNameIndex } from "./cardNameMatch"
import { addPictureRead, newPictureReads } from "./pictureReads"
import { readScanFrame } from "./scanFrame"
import {
  holdCameraAdd,
  newScanSession,
  noteAccepted,
  planShineUpgrade,
  stepScanSession,
  visualPickOf,
  type ScanSessionContext,
} from "./scanSession"
import type { CardPhotoText } from "../../../modules/card-text-reader"

const printing = (
  name: string,
  setCode: string,
  collectorNumber: string,
  finishes: CatalogPrinting["finishes"] = ["nonfoil", "foil"],
): CatalogPrinting => ({
  game: "mtg",
  printingId: `${setCode}-${collectorNumber}`,
  cardId: name,
  name,
  nameNormalized: normalizePrintingName(name),
  setCode,
  collectorNumber,
  finishes,
})

const PRINTINGS = [
  printing("Sol Ring", "aaa", "1"),
  printing("Sol Ring", "bbb", "2"),
  printing("Sol Ring", "cmd", "261"),
  printing("Sol Ring", "plst", "CMD-261"),
  printing("Mind Stone", "ddd", "4"),
  printing("Mind Rock", "eee", "5"),
  printing("Eject the Warp Core", "fff", "105"),
  printing("Warp Core", "fff", "274"),
  printing("Blood Crypt", "ggg", "7"),
  printing("Blood Crypt // Blood Crypt", "sld", "8"),
  printing("Boss's Orders", "hhh", "9"),
  printing("Boss's Orders (Giovanni)", "hhh", "10"),
]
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
const looksLike = (scores: Record<string, number>): CardPicture => ({
  score: (ids) => ids.map((id) => scores[id]),
  nearest: Object.entries(scores)
    .map(([id, score]) => ({ id, score }))
    .sort((a, b) => b.score - a.score),
})

type Frame = { top?: string[]; bottom?: string[]; picture?: CardPicture }

function scan(frames: Frame[], ctx = context) {
  const state = newScanSession()
  const adds: { name: string; printingId?: string; finish: string; certainty: string }[] = []
  frames.forEach(({ top = [], bottom = [], picture }, index) => {
    const now = index * 125
    const photo: CardPhotoText = {
      width: 630,
      height: 880,
      lines: top.map((text) => line(text, 20)),
      bottomLines: bottom.map((text, row) => line(text, 800 + row * 22)),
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
      nameIndex: cardNameIndex([...new Set(PRINTINGS.map(({ name }) => name))]),
      photo,
      framing: {
        view: { width: 630, height: 880 },
        frame: { x: 0, y: 0, width: 630, height: 880 },
      },
      upsideDown: false,
      pictureName: picture && (() => nameFromPicture("mtg", picture)),
    })
    const step = stepScanSession(
      state,
      ctx,
      { read, photo, upsideDown: false, now, picture },
      (upgrade) => {
        state.lastAccepted = upgrade.next
        Object.assign(adds[upgrade.next.id], { printingId: upgrade.next.printingId })
      },
    )
    if (step.kind !== "accept") return
    const { resolved, judgment } = step
    const id = adds.length
    adds.push({
      name: step.match.name,
      printingId: resolved.printing?.printingId,
      finish: resolved.finish,
      certainty: judgment.printing,
    })
    noteAccepted(
      state,
      {
        id,
        name: step.match.name,
        printingId: resolved.printing?.printingId,
        setCode: resolved.printing?.setCode,
        collectorNumber: resolved.printing?.collectorNumber,
        finish: resolved.finish,
        condition: "NM",
        evidence: judgment.evidence,
        visualPick: visualPickOf(resolved),
        language: "en",
      },
      now,
    )
    holdCameraAdd(state, step.frameKey, id)
  })
  return { state, adds }
}

beforeEach(() => catalogDb.replacePrintings("mtg", PRINTINGS, "test"))

it("picks the printing that looks like the card when only the name was read", () => {
  const picture = looksLike({ "bbb-2": 0.8, "aaa-1": 0.6, "cmd-261": 0.5 })
  const { adds } = scan([{ top: ["Sol Ring"], picture }])
  expect(adds).toMatchObject([{ printingId: "bbb-2", certainty: "confirmed" }])
})

it("corrects a printing guessed before the card was clear", () => {
  const picture = looksLike({ "bbb-2": 0.8, "aaa-1": 0.6, "cmd-261": 0.5 })
  const { adds } = scan([{ top: ["Sol Ring"] }, { top: ["Sol Ring"], picture }])
  expect(adds).toMatchObject([{ printingId: "bbb-2" }])
})

it("leaves printings that look alike to what was read", () => {
  const picture = looksLike({ "bbb-2": 0.8, "aaa-1": 0.78 })
  const { adds } = scan([{ top: ["Sol Ring"], picture }])
  expect(adds).toMatchObject([{ printingId: "aaa-1", certainty: "ambiguous" }])
})

it("tells a copy from The List from the printing whose set and number it repeats", () => {
  const frame = { top: ["Sol Ring"], bottom: ["U 0261", "CMD • EN"] }
  const list = looksLike({ "plst-CMD-261": 0.85, "cmd-261": 0.8, "bbb-2": 0.9 })
  expect(scan([{ ...frame, picture: list }]).adds).toMatchObject([{ printingId: "plst-CMD-261" }])
  expect(scan([frame]).adds).toMatchObject([{ printingId: "cmd-261" }])
})

it("names a card whose text can't be read once two frames look like it", () => {
  const picture = looksLike({ "ddd-4": 0.7, "eee-5": 0.4 })
  expect(scan([{ picture }]).adds).toEqual([])
  expect(scan([{ picture }, { picture }]).adds).toMatchObject([{ name: "Mind Stone" }])
  const weak = looksLike({ "ddd-4": 0.5, "eee-5": 0.3 })
  expect(scan([{ picture: weak }, { picture: weak }]).adds).toEqual([])
})

it("believes a sure picture over a roughly read name", () => {
  const picture = looksLike({ "ddd-4": 0.8, "eee-5": 0.4 })
  const { adds } = scan(Array(3).fill({ top: ["Mind Rocke"], picture }))
  expect(adds).toMatchObject([{ name: "Mind Stone" }])
})

it("believes a sure picture over a title that is only part of its card's name", () => {
  const picture = looksLike({ "fff-105": 0.7, "fff-274": 0.4 })
  const whole = { top: ["Eject the Warp Core"], bottom: ["C 0105", "FFF • EN"], picture }
  const cut = { top: ["Warp Core"], bottom: ["FFF • EN"], picture }
  expect(scan([whole, cut, cut, whole]).adds).toMatchObject([{ name: "Eject the Warp Core" }])
  const shown = looksLike({ "fff-274": 0.7, "fff-105": 0.4 })
  expect(scan([{ ...cut, picture: shown }]).adds).toMatchObject([{ name: "Warp Core" }])
})

it.each([
  ["Blood Crypt", "sld-8"],
  ["Boss's Orders", "hhh-10"],
])("keeps the whole title %s when the catalog's name only adds to it", (title, id) => {
  const picture = looksLike({ [id]: 0.7, "ddd-4": 0.4 })
  const bare = { top: [title] }
  const pictured = { ...bare, picture }
  expect(scan([bare, pictured, pictured, bare]).adds).toHaveLength(1)
})

it("keeps a roughly read name that the printed code confirms", () => {
  const picture = looksLike({ "ddd-4": 0.8, "eee-5": 0.4 })
  const frame = { top: ["Mind Rocke"], bottom: ["U 0005", "EEE • EN"], picture }
  expect(scan(Array(3).fill(frame)).adds).toMatchObject([{ printingId: "eee-5" }])
})

it("believes the picture over a card only its printed code named", () => {
  const picture = looksLike({ "ddd-4": 0.8, "eee-5": 0.4 })
  const frame = { top: ["12/12"], bottom: ["U 0005", "EEE • EN"], picture }
  expect(scan(Array(3).fill(frame)).adds).toMatchObject([{ name: "Mind Stone" }])
})

it("compares the picked printing and the nearest card on the same views", () => {
  const averaged = looksLike({ "bbb-2": 0.8, "aaa-1": 0.6, "ddd-4": 0.5 })
  const picture = { ...averaged, nearest: [{ id: "ddd-4", score: 0.95 }] }
  expect(scan([{ top: ["Sol Ring"], picture }]).adds).toMatchObject([{ printingId: "bbb-2" }])
})

it("turns a held card foil after it shone, unless the finish is locked", () => {
  const { state } = scan([{ top: ["Sol Ring"] }])
  expect(planShineUpgrade(state, { ...context, finishLocked: true }, 9_000)).toBeUndefined()
  expect(planShineUpgrade(state, context, 9_000)).toMatchObject({
    fromShine: true,
    change: { finish: "foil", printing: { printingId: "aaa-1" } },
  })
})

it("averages the clearest recent views of one card", () => {
  const hex = (...values: number[]) =>
    values.map((value) => (value & 255).toString(16).padStart(2, "0")).join("")
  const reads = newPictureReads()
  for (const at of [0, 100, 200]) addPictureRead(reads, hex(100, 20), 0.9, at)
  expect(addPictureRead(reads, hex(60, 100), 0.4, 300)).toBe(hex(127, 25))
  expect(addPictureRead(reads, hex(-100, 20), 0.5, 400)).toBe(hex(-127, 25))
})
