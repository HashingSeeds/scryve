import { resolveConfidenceAfterEdit, type ScanConfidence } from "./scanConfidence"

describe("resolveConfidenceAfterEdit", () => {
  it("resolves card and printing confidence to green on set confirmation without waiting on finish", () => {
    const initial: ScanConfidence = { card: "red", printing: "red", finish: "amber" }

    expect(resolveConfidenceAfterEdit(initial, { card: true, printing: true })).toEqual({
      card: "green",
      printing: "green",
      finish: "amber",
    })
  })

  it("clears red card confidence even when printing was already green", () => {
    const initial: ScanConfidence = { card: "red", printing: "green", finish: "green" }

    expect(resolveConfidenceAfterEdit(initial, { card: true, printing: true })).toEqual({
      card: "green",
      printing: "green",
      finish: "green",
    })
  })

  it("keeps card and printing confidence unchanged on finish-only confirmation", () => {
    const initial: ScanConfidence = { card: "red", printing: "amber", finish: "amber" }

    expect(resolveConfidenceAfterEdit(initial, { finish: true })).toEqual({
      card: "red",
      printing: "amber",
      finish: "green",
    })
  })
})
