import { resolveScannedPrinting } from "@/features/collection/catalogSync"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import { CARD_SCAN_SPECS, collectorHintFromCardBottom, matchesVariantHint } from "./cardScan"
import { assessScanConfidence } from "./scanConfidence"
import { safeVoteAdd } from "./scanReconcile"
import { newScanSession, planUpgrade, type ScanSessionContext } from "./scanSession"

const gundamPrinting = (overrides: Partial<CatalogPrinting>): CatalogPrinting => ({
  game: "gundam",
  printingId: "tcg:1",
  cardId: "ST05-014",
  name: "Fatal Strike",
  nameNormalized: "fatal strike",
  setCode: "st05",
  collectorNumber: "ST05-014",
  finishes: ["nonfoil"],
  ...overrides,
})

describe("Gundam and One Piece scanner parsing and resolution", () => {
  afterEach(() => {
    catalogDb.replacePrintings("gundam", [], "v0")
  })

  it("parses Gundam top-right parallel and SP tags without flagging normal nonfoils", () => {
    expect(collectorHintFromCardBottom(["ST05-014 C 1"], "gundam")).toEqual({
      setCode: "st05",
      collectorNumber: "ST05-014",
    })
    expect(collectorHintFromCardBottom(["ST05-014 C+ 1"], "gundam")).toEqual({
      setCode: "st05",
      collectorNumber: "ST05-014",
      variantHint: "C+",
    })
    expect(collectorHintFromCardBottom(["ST06-005 [LR+] <1>"], "gundam")).toEqual({
      setCode: "st06",
      collectorNumber: "ST06-005",
      variantHint: "LR+",
    })
    expect(collectorHintFromCardBottom(["GD01-001 LR++"], "gundam")).toEqual({
      setCode: "gd01",
      collectorNumber: "GD01-001",
      variantHint: "LR++",
    })
    expect(collectorHintFromCardBottom(["SP ST05-014 C+ 1"], "gundam")).toEqual({
      setCode: "st05",
      collectorNumber: "ST05-014",
      variantHint: "SP C+",
    })
    expect(collectorHintFromCardBottom(["[SP]", "GD03-039 [R+] <1>"], "gundam")).toEqual({
      setCode: "gd03",
      collectorNumber: "GD03-039",
      variantHint: "SP R+",
    })
    expect(collectorHintFromCardBottom(["ST05-014", "C+ 1"], "gundam")).toEqual({
      setCode: "st05",
      collectorNumber: "ST05-014",
      variantHint: "C+",
    })
  })

  it("matches variant hints regardless of SP token order without confusing SP and non-SP", () => {
    expect(matchesVariantHint("C+", "C+")).toBe(true)
    expect(matchesVariantHint("C+ Link Rare", "C+")).toBe(true)
    expect(matchesVariantHint("SP C+", "C+")).toBe(false)
    expect(matchesVariantHint("C+ SP", "C+")).toBe(false)
    expect(matchesVariantHint("SP C+", "SP C+")).toBe(true)
    expect(matchesVariantHint("C+ SP", "SP C+")).toBe(true)
    expect(matchesVariantHint("SP R+", "SP")).toBe(true)
    expect(matchesVariantHint("LR++", "LR+")).toBe(false)
    expect(matchesVariantHint(undefined, "C+")).toBe(false)
  })

  it("widens One Piece and Gundam code bands to capture sleeved cards", () => {
    expect(CARD_SCAN_SPECS.onepiece.ocrBands[1]).toEqual({ top: 0.89, bottom: 1 })
    expect(CARD_SCAN_SPECS.gundam.ocrBands[1]).toEqual({ top: 0, bottom: 0.11 })
  })

  it("resolves Gundam C+ siblings with matching artHash and falls back to guarded artHash when code is unread", () => {
    const barbatosNonfoil = gundamPrinting({
      printingId: "tcg:646524",
      finishes: ["nonfoil"],
      artHash: "0000000000000000",
    })
    const purpleNonfoil = gundamPrinting({
      printingId: "tcg:662943",
      finishes: ["nonfoil"],
      artHash: "ffffffffffffffff",
    })
    const barbatosCPlus = gundamPrinting({
      printingId: "tcg:646525",
      variant: "C+",
      finishes: ["foil"],
      artHash: "0000000000000000",
    })
    const purpleCPlus = gundamPrinting({
      printingId: "tcg:662944",
      variant: "C+",
      finishes: ["foil"],
      artHash: "ffffffffffffffff",
    })
    const lookup = {
      findPrintingsByName: () => [barbatosNonfoil, purpleNonfoil, barbatosCPlus, purpleCPlus],
    }

    const resolvedCPlus = resolveScannedPrinting(
      "gundam",
      "Fatal Strike",
      { setCode: "st05", collectorNumber: "ST05-014", variantHint: "C+" },
      { finish: "foil", artHash: "fffffffffffffffe" },
      lookup,
    )
    expect(resolvedCPlus.printing?.printingId).toBe("tcg:662944")
    expect(resolvedCPlus.finish).toBe("foil")
    expect(resolvedCPlus.artHashSelected).toBe(true)

    const redGundamBase = gundamPrinting({
      printingId: "tcg:691970",
      cardId: "GD03-039",
      name: "Red Gundam",
      nameNormalized: "red gundam",
      setCode: "gd03",
      collectorNumber: "GD03-039",
      finishes: ["nonfoil"],
      artHash: "0000000000000000",
    })
    const redGundamSpRPlus = gundamPrinting({
      printingId: "tcg:691975",
      cardId: "GD03-039",
      name: "Red Gundam",
      nameNormalized: "red gundam",
      setCode: "gd03",
      collectorNumber: "GD03-039",
      variant: "SP R+",
      finishes: ["foil"],
      artHash: "ea6a526a5c7c5a5a",
    })
    const redLookup = {
      findPrintingsByName: () => [redGundamBase, redGundamSpRPlus],
    }

    const byArtOnly = resolveScannedPrinting(
      "gundam",
      "Red Gundam",
      {},
      { finish: "nonfoil", artHash: "ea6a526a5c7c5a5b" },
      redLookup,
    )
    expect(byArtOnly.printing?.printingId).toBe("tcg:691975")
    expect(byArtOnly.artHashSelected).toBe(true)
    expect(byArtOnly.finish).toBe("foil")

    expect(
      safeVoteAdd({
        printingLevelIdentity: true,
        usesCollectorCodes: true,
        ambiguousIdentity: true,
        confirmedCode: false,
        artHashSelected: true,
        conflictingNames: 0,
      }),
    ).toBe(true)
    expect(
      safeVoteAdd({
        printingLevelIdentity: true,
        usesCollectorCodes: true,
        ambiguousIdentity: true,
        confirmedCode: false,
        artHashSelected: false,
        conflictingNames: 0,
      }),
    ).toBe(false)
  })

  it("upgrades a held Gundam scan from Nonfoil to C+ to SP C+ without downgrading SP C+ back to C+", () => {
    const nonfoil = gundamPrinting({
      printingId: "tcg:662943",
      finishes: ["nonfoil"],
      artHash: "ffffffffffffffff",
    })
    const cPlus = gundamPrinting({
      printingId: "tcg:662944",
      variant: "C+",
      finishes: ["foil"],
      artHash: "ffffffffffffffff",
    })
    const spCPlus = gundamPrinting({
      printingId: "tcg:680100",
      variant: "SP C+",
      finishes: ["foil"],
      artHash: "0f0f0f0f0f0f0f0f",
    })
    catalogDb.replacePrintings("gundam", [nonfoil, cPlus, spCPlus], "v1")
    const lookup = { findPrintingsByName: () => [nonfoil, cPlus, spCPlus] }

    const ctx: ScanSessionContext = {
      game: "gundam",
      profile: "gundam",
      lockedSet: "",
      finish: "nonfoil",
      finishLocked: false,
      condition: "NM",
      hasNameIndex: true,
    }
    const state = newScanSession()
    state.lastAccepted = {
      id: 1,
      name: "Fatal Strike",
      printingId: "tcg:662943",
      setCode: "st05",
      collectorNumber: "ST05-014",
      finish: "nonfoil",
      condition: "NM",
      language: "en",
      evidence: "setAndNumber",
      acceptedAt: 1000,
    }

    const toCPlus = planUpgrade(state, ctx, {
      name: "Fatal Strike",
      bottomHint: { setCode: "st05", collectorNumber: "ST05-014", variantHint: "C+" },
      frameHasFoilStar: false,
      lockedSet: "",
      contradicted: false,
      artHash: "fffffffffffffffe",
      now: 1200,
      lookup,
    })
    expect(toCPlus?.change?.printing?.printingId).toBe("tcg:662944")
    expect(toCPlus?.change?.finish).toBe("foil")

    state.lastAccepted = toCPlus!.next
    const toSpCPlus = planUpgrade(state, ctx, {
      name: "Fatal Strike",
      bottomHint: { setCode: "st05", collectorNumber: "ST05-014", variantHint: "SP C+" },
      frameHasFoilStar: false,
      lockedSet: "",
      contradicted: false,
      now: 1400,
      lookup,
    })
    expect(toSpCPlus?.change?.printing?.printingId).toBe("tcg:680100")

    state.lastAccepted = toSpCPlus!.next
    const noDowngrade = planUpgrade(state, ctx, {
      name: "Fatal Strike",
      bottomHint: { setCode: "st05", collectorNumber: "ST05-014", variantHint: "C+" },
      frameHasFoilStar: false,
      lockedSet: "",
      contradicted: false,
      now: 1600,
      lookup,
    })
    expect(noDowngrade?.change).toBeUndefined()
  })

  it("prevents art-hash downgrade of tag-selected variants and LR++ to LR+ downgrade", () => {
    const base = gundamPrinting({
      printingId: "tcg:700001",
      cardId: "GD05-001",
      name: "Wing Zero",
      nameNormalized: "wing zero",
      setCode: "gd05",
      collectorNumber: "GD05-001",
      finishes: ["nonfoil"],
      artHash: "0000000000000000",
    })
    const lrPlus = gundamPrinting({
      printingId: "tcg:700002",
      cardId: "GD05-001",
      name: "Wing Zero",
      nameNormalized: "wing zero",
      setCode: "gd05",
      collectorNumber: "GD05-001",
      variant: "LR+",
      finishes: ["foil"],
      artHash: "000000000000000f",
    })
    const lrPlusPlus = gundamPrinting({
      printingId: "tcg:700003",
      cardId: "GD05-001",
      name: "Wing Zero",
      nameNormalized: "wing zero",
      setCode: "gd05",
      collectorNumber: "GD05-001",
      variant: "LR++",
      finishes: ["foil"],
      artHash: "ffffffffffffffff",
    })
    const spLrPlus = gundamPrinting({
      printingId: "tcg:700004",
      cardId: "GD05-001",
      name: "Wing Zero",
      nameNormalized: "wing zero",
      setCode: "gd05",
      collectorNumber: "GD05-001",
      variant: "SP LR+",
      finishes: ["foil"],
      artHash: "f0f0f0f0f0f0f0f0",
    })
    catalogDb.replacePrintings("gundam", [base, lrPlus, lrPlusPlus, spLrPlus], "v1")
    const ctx: ScanSessionContext = {
      game: "gundam",
      profile: "gundam",
      hasNameIndex: true,
      lockedSet: "",
      finish: "nonfoil",
      finishLocked: false,
      condition: "NM",
    }

    const state = newScanSession()
    state.lastAccepted = {
      id: 2,
      name: "Wing Zero",
      printingId: lrPlus.printingId,
      setCode: "gd05",
      collectorNumber: "GD05-001",
      finish: "foil",
      condition: "NM",
      evidence: "setAndNumber",
      language: "en",
      acceptedAt: 1000,
    }
    const withTag = planUpgrade(state, ctx, {
      name: "Wing Zero",
      bottomHint: { setCode: "gd05", collectorNumber: "GD05-001", variantHint: "LR+" },
      frameHasFoilStar: false,
      lockedSet: "",
      contradicted: false,
      artHash: "0000000000000001",
      now: 1200,
    })
    expect(withTag?.change).toBeUndefined()

    const withoutTag = planUpgrade(state, ctx, {
      name: "Wing Zero",
      bottomHint: { setCode: "gd05", collectorNumber: "GD05-001" },
      frameHasFoilStar: false,
      lockedSet: "",
      contradicted: false,
      artHash: "0000000000000001",
      now: 1300,
    })
    expect(withoutTag?.change).toBeUndefined()

    state.lastAccepted = {
      ...state.lastAccepted,
      printingId: lrPlusPlus.printingId,
      evidence: "none",
      visualPick: "art",
    }
    const droppedPlus = planUpgrade(state, ctx, {
      name: "Wing Zero",
      bottomHint: { setCode: "gd05", collectorNumber: "GD05-001", variantHint: "LR+" },
      frameHasFoilStar: false,
      lockedSet: "",
      contradicted: false,
      now: 1400,
    })
    expect(droppedPlus?.change).toBeUndefined()
    expect(droppedPlus?.next.printingId).toBe(lrPlusPlus.printingId)
    expect(droppedPlus?.next.evidence).toBe("setAndNumber")

    const codeOnlyRefine = planUpgrade(state, ctx, {
      name: "Wing Zero",
      bottomHint: { setCode: "gd05", collectorNumber: "GD05-001" },
      frameHasFoilStar: false,
      lockedSet: "",
      contradicted: false,
      now: 1500,
    })
    expect(codeOnlyRefine?.change).toBeUndefined()
    expect(codeOnlyRefine?.next.printingId).toBe(lrPlusPlus.printingId)
    expect(codeOnlyRefine?.next.evidence).toBe("setAndNumber")

    state.lastAccepted = {
      ...state.lastAccepted,
      printingId: spLrPlus.printingId,
      evidence: "setAndNumber",
      visualPick: undefined,
    }
    const artDowngradesSp = planUpgrade(state, ctx, {
      name: "Wing Zero",
      bottomHint: { setCode: "gd05", collectorNumber: "GD05-001" },
      frameHasFoilStar: false,
      lockedSet: "",
      contradicted: false,
      artHash: "000000000000000e",
      now: 1600,
    })
    expect(artDowngradesSp?.change).toBeUndefined()

    state.lastAccepted = {
      ...state.lastAccepted,
      printingId: lrPlus.printingId,
      evidence: "none",
      visualPick: undefined,
    }
    const lockedUpgrade = planUpgrade(
      state,
      { ...ctx, finish: "foil", finishLocked: true },
      {
        name: "Wing Zero",
        bottomHint: { setCode: "gd05", collectorNumber: "GD05-001", variantHint: "LR++" },
        frameHasFoilStar: false,
        lockedSet: "",
        contradicted: false,
        now: 1700,
      },
    )
    expect(lockedUpgrade?.change?.printing?.printingId).toBe(lrPlusPlus.printingId)
    expect(lockedUpgrade?.next.evidence).toBe("setAndNumber")

    catalogDb.replacePrintings("gundam", [lrPlusPlus, lrPlus], "v2")
    state.lastAccepted = {
      ...state.lastAccepted,
      printingId: lrPlus.printingId,
      evidence: "none",
      visualPick: "art",
    }
    const noBaseSiblingSwap = planUpgrade(state, ctx, {
      name: "Wing Zero",
      bottomHint: { setCode: "gd05", collectorNumber: "GD05-001" },
      frameHasFoilStar: false,
      lockedSet: "",
      contradicted: false,
      now: 1800,
    })
    expect(noBaseSiblingSwap?.change).toBeUndefined()
    expect(noBaseSiblingSwap?.next.printingId).toBe(lrPlus.printingId)
    expect(noBaseSiblingSwap?.next.evidence).toBe("setAndNumber")

    expect(collectorHintFromCardBottom(["SP C+", "GD01-001"], "gundam").variantHint).toBe("SP C+")
    expect(collectorHintFromCardBottom(["LR+ GD01-001"], "gundam").variantHint).toBe("LR+")
  })

  it("marks Gundam finish green when variantHint matches and amber when absent across multiple choices", () => {
    const baseJudgment = {
      card: "confirmed" as const,
      printing: "confirmed" as const,
      viablePrintings: ["tcg:662944"],
      artRefuted: false,
      codeInTitleBand: false,
      voteSafe: true,
      typeOnly: false,
    }

    const matched = assessScanConfidence({
      judgment: baseJudgment,
      bottomHint: { setCode: "st05", collectorNumber: "ST05-014", variantHint: "SP C+" },
      printing: {
        printingId: "tcg:680100",
        setCode: "st05",
        collectorNumber: "ST05-014",
        finishes: ["foil"],
        variant: "C+ SP",
      },
      alternateCount: 6,
      finish: "foil",
      finishLocked: false,
      finishChoiceCount: 3,
    })
    expect(matched.finish).toBe("green")

    const unhinted = assessScanConfidence({
      judgment: baseJudgment,
      bottomHint: { setCode: "st05", collectorNumber: "ST05-014" },
      printing: {
        printingId: "tcg:662943",
        setCode: "st05",
        collectorNumber: "ST05-014",
        finishes: ["nonfoil"],
      },
      alternateCount: 6,
      finish: "nonfoil",
      finishLocked: false,
      finishChoiceCount: 3,
    })
    expect(unhinted.finish).toBe("amber")
  })
})
