import { resolveScannedPrinting } from "@/features/collection/catalogSync"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import { collectorHintFromCardBottom, type CollectorHint } from "./cardScan"
import { printingEvidence } from "./scanReconcile"
import { newScanSession, planUpgrade, type ScanSessionContext } from "./scanSession"

jest.mock("../../../modules/card-text-reader", () => ({}))

// why: real Scryfall printings behind the Turtle Power benchmark misses.
const printings: [string, string, string, CatalogPrinting["finishes"]][] = [
  ["Arcane Signet", "40k", "227", ["nonfoil"]],
  ["Arcane Signet", "tmc", "57", ["nonfoil", "foil"]],
  ["Arcane Signet", "drc", "51", ["nonfoil", "foil"]],
  ["Arcane Signet", "cmr", "297", ["nonfoil", "foil"]],
  ["Arcane Signet", "c21", "234", ["nonfoil"]],
  ["Chromatic Lantern", "40k", "232", ["nonfoil"]],
  ["Chromatic Lantern", "tmc", "58", ["nonfoil", "foil"]],
  ["Chromatic Lantern", "plg25", "1", ["foil"]],
  ["Sol Ring", "slp", "59", ["foil"]],
  ["Sol Ring", "tmc", "59", ["nonfoil", "foil"]],
]

const ctx: ScanSessionContext = {
  game: "mtg",
  profile: "magic",
  hasNameIndex: true,
  lockedSet: "",
  finish: "nonfoil",
  finishLocked: false,
  condition: "NM",
}

beforeEach(() => {
  catalogDb.replacePrintings(
    "mtg",
    printings.map(([name, setCode, collectorNumber, finishes]) => ({
      game: "mtg",
      printingId: `${setCode}-${collectorNumber}`,
      cardId: name,
      name,
      nameNormalized: name.toLowerCase(),
      setCode,
      setName: setCode,
      collectorNumber,
      rarity: "rare",
      finishes,
      tcgplayerId: 1,
      artist: `${setCode} artist`,
    })),
    "v1",
  )
})

function refine(
  name: string,
  from: string,
  bottom: string[],
  options: { sessionSets?: string[]; star?: boolean; visualPick?: "art" } = {},
) {
  const [setCode, collectorNumber] = from.split("-")
  const finishes = printings.find((row) => row[1] === setCode && row[2] === collectorNumber)![3]
  const finish = finishes.includes("nonfoil") ? "nonfoil" : "foil"
  const state = newScanSession()
  state.lastAccepted = {
    id: 1,
    name,
    printingId: from,
    setCode,
    collectorNumber,
    finish,
    condition: "NM",
    language: "en",
    evidence: "none",
    visualPick: options.visualPick,
    acceptedAt: 0,
  }
  const bottomHint: CollectorHint = {
    ...collectorHintFromCardBottom(bottom, "magic"),
    ...(options.sessionSets ? { sessionSets: options.sessionSets } : {}),
  }
  const next = planUpgrade(state, ctx, {
    name,
    bottomHint,
    frameHasFoilStar: Boolean(options.star),
    lockedSet: "",
    contradicted: false,
    now: 500,
  })?.next
  return `${next?.printingId ?? from} ${next?.finish ?? finish}`
}

describe("late Magic printing refinement", () => {
  it("keeps the accepted printing when a bare number falls outside the sets the session read", () => {
    expect(refine("Arcane Signet", "40k-227", ["U 0051"], { sessionSets: ["tmc"] })).toBe(
      "40k-227 nonfoil",
    )
    expect(refine("Chromatic Lantern", "40k-232", ["0001"], { sessionSets: ["tmc"] })).toBe(
      "40k-232 nonfoil",
    )
    expect(refine("Arcane Signet", "40k-227", ["U 0057"], { sessionSets: ["tmc"] })).toBe(
      "tmc-57 nonfoil",
    )
    expect(
      resolveScannedPrinting("mtg", "Arcane Signet", {
        collectorNumber: "57",
        sessionSets: ["40k", "tmc"],
      }).printing?.printingId,
    ).toBe("tmc-57")
  })

  it("keeps an artist read ahead of the session's sets", () => {
    expect(
      resolveScannedPrinting("mtg", "Arcane Signet", {
        artist: "cmr artist",
        sessionSets: ["tmc"],
      }).printing?.printingId,
    ).toBe("cmr-297")
  })

  it("ranks a number backed only by a session set below a direct set read", () => {
    const sessionHint = { collectorNumber: "59", sessionSets: ["tmc"] }
    const tmc = { setCode: "tmc", collectorNumber: "59", artist: "" }
    expect(printingEvidence("mtg", sessionHint, "", tmc)).toBe("setOrNumber")
    expect(printingEvidence("mtg", { setCode: "TMC", collectorNumber: "59" }, "", tmc)).toBe(
      "setAndNumber",
    )
  })

  it("refines on a number backed by a garbled set token", () => {
    expect(refine("Arcane Signet", "40k-227", ["U 0057", "TMC.CAl"])).toBe("tmc-57 nonfoil")
  })

  it("lets a clean set and number correct an art-hash pick", () => {
    expect(refine("Arcane Signet", "cmr-297", ["C21 • EN 0234"], { visualPick: "art" })).toBe(
      "c21-234 nonfoil",
    )
  })

  it("re-picks the finish when a foil-only printing is corrected", () => {
    expect(refine("Sol Ring", "slp-59", ["TMC • EN 0059"])).toBe("tmc-59 nonfoil")
    expect(refine("Sol Ring", "slp-59", ["TMC • EN 0059"], { star: true })).toBe("tmc-59 foil")
  })
})
