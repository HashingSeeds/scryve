import {
  assessScanConfidence,
  overallConfidence,
  refineScanConfidence,
  resolveConfidenceAfterEdit,
  targetedReviewDimension,
  uncertainDimensions,
} from "./scanConfidence"

const baseJudgment = {
  card: "confirmed" as const,
  printing: "confirmed" as const,
  viablePrintings: ["p1"],
  artRefuted: false,
  codeInTitleBand: false,
  voteSafe: true,
  typeOnly: false,
}

const basePrinting = {
  printingId: "p1",
  setCode: "fdn",
  collectorNumber: "100",
  finishes: ["nonfoil", "foil"] as ("nonfoil" | "foil")[],
}

describe("scanConfidence", () => {
  it("marks confirmed card, printing, and single/locked finish as green", () => {
    const confidence = assessScanConfidence({
      judgment: baseJudgment,
      printing: basePrinting,
      alternateCount: 2,
      finish: "nonfoil",
      finishLocked: true,
      finishChoiceCount: 2,
    })
    expect(confidence).toEqual({ card: "green", printing: "green", finish: "green" })
    expect(overallConfidence(confidence)).toBe("green")
    expect(
      targetedReviewDimension(confidence, {
        canFixCard: true,
        canPickPrinting: true,
        canPickFinish: true,
      }),
    ).toBeUndefined()
  })

  it("keeps multiple plausible printings and missing foil evidence amber without prompting", () => {
    const confidence = assessScanConfidence({
      judgment: {
        ...baseJudgment,
        printing: "ambiguous",
        viablePrintings: ["p1", "p2"],
      },
      printing: basePrinting,
      alternateCount: 2,
      finish: "nonfoil",
      finishLocked: false,
      finishChoiceCount: 2,
    })
    expect(confidence).toEqual({ card: "green", printing: "amber", finish: "amber" })
    expect(overallConfidence(confidence)).toBe("amber")
    expect(uncertainDimensions(confidence, "amber")).toEqual(["printing", "finish"])
    expect(
      targetedReviewDimension(confidence, {
        canFixCard: true,
        canPickPrinting: true,
        canPickFinish: true,
      }),
    ).toBeUndefined()
  })

  it("targets finish review when only finish has conflicting evidence", () => {
    const confidence = assessScanConfidence({
      judgment: baseJudgment,
      printing: basePrinting,
      alternateCount: 1,
      finish: "nonfoil",
      finishLocked: false,
      finishChoiceCount: 2,
      foilStarSeen: true,
    })
    expect(confidence).toEqual({ card: "green", printing: "green", finish: "red" })
    expect(overallConfidence(confidence)).toBe("red")
    expect(
      targetedReviewDimension(confidence, {
        canFixCard: true,
        canPickPrinting: true,
        canPickFinish: true,
      }),
    ).toBe("finish")
    expect(
      targetedReviewDimension(confidence, {
        canFixCard: true,
        canPickPrinting: true,
        canPickFinish: false,
      }),
    ).toBeUndefined()
  })

  it("targets printing review when collector hint conflicts with resolved printing", () => {
    const confidence = assessScanConfidence({
      judgment: {
        ...baseJudgment,
        printing: "ambiguous",
        viablePrintings: ["p1", "p2"],
      },
      bottomHint: { setCode: "cmm", collectorNumber: "200" },
      printing: basePrinting,
      alternateCount: 2,
      finish: "nonfoil",
      finishLocked: true,
      finishChoiceCount: 2,
    })
    expect(confidence).toEqual({ card: "green", printing: "red", finish: "green" })
    expect(
      targetedReviewDimension(confidence, {
        canFixCard: true,
        canPickPrinting: true,
        canPickFinish: true,
      }),
    ).toBe("printing")
  })

  it("targets card identity review when card evidence is refuted or conflicting", () => {
    const confidence = assessScanConfidence({
      judgment: {
        ...baseJudgment,
        card: "ambiguous",
        artRefuted: true,
      },
      printing: basePrinting,
      alternateCount: 2,
      finish: "nonfoil",
      finishLocked: true,
      finishChoiceCount: 2,
    })
    expect(confidence.card).toBe("red")
    expect(
      targetedReviewDimension(confidence, {
        canFixCard: true,
        canPickPrinting: true,
        canPickFinish: true,
      }),
    ).toBe("card")
  })

  it("updates confidence on late refinement and manual edits", () => {
    const initial = { card: "green" as const, printing: "red" as const, finish: "amber" as const }
    const refined = refineScanConfidence(initial, {
      printingConfirmed: true,
      finishConfirmed: true,
    })
    expect(refined).toEqual({ card: "green", printing: "green", finish: "green" })

    const edited = resolveConfidenceAfterEdit(initial, { printing: true, finish: false })
    expect(edited).toEqual({ card: "green", printing: "green", finish: "amber" })
  })

  it("keeps explicit finishLocked green even with contrary foil or 1st-ed marks", () => {
    const confidence = assessScanConfidence({
      judgment: baseJudgment,
      printing: { ...basePrinting, finishes: ["nonfoil", "etched"] },
      alternateCount: 1,
      finish: "nonfoil",
      finishLocked: true,
      finishChoiceCount: 2,
      foilStarSeen: true,
      firstEditionSeen: true,
    })
    expect(confidence.finish).toBe("green")
  })

  it("does not treat missing catalog or zero finish choices as confirmed", () => {
    const confidence = assessScanConfidence({
      judgment: {
        ...baseJudgment,
        printing: "none",
        viablePrintings: [],
      },
      printing: undefined,
      alternateCount: 0,
      finish: "nonfoil",
      finishLocked: false,
      finishChoiceCount: 0,
    })
    expect(confidence).toEqual({ card: "green", printing: "amber", finish: "amber" })
  })
})
