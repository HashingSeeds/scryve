import { readFileSync } from "node:fs"

import { summarize } from "../../scripts/replay/score"

// why: a drift between the replay CLI and the camera module makes replay evidence silently misrepresent live scanning.
const moduleSource = readFileSync("modules/card-text-reader/ios/CardTextCameraView.swift", "utf8")
const replaySource = readFileSync("scripts/replay/main.swift", "utf8")

function moduleConstant(name: string) {
  const match = moduleSource.match(new RegExp(`(?:private )?let ${name}(?::[^=]*)? = ([^\\n]+)`))
  return match?.[1]?.trim()
}

function replayConstant(name: string) {
  const match = replaySource.match(new RegExp(`let replay${name}(?::[^=]*)? = ([^\\n]+)`))
  return match?.[1]?.trim()
}

const PINNED: [module: string, replay: string][] = [
  ["cardAspectTolerance", "CardAspectTolerance"],
  ["fastConfidenceFloor", "FastConfidenceFloor"],
  ["readMargin", "ReadMargin"],
]

describe("replay parity with the camera module", () => {
  it("pins the shared detection and OCR constants", () => {
    for (const [module, replay] of PINNED) {
      expect(replayConstant(replay)).toBe(moduleConstant(module))
    }
  })

  it("pins the rectangle request configuration", () => {
    expect(moduleConstant("cameraFramesPerSecond")).toBeDefined()
    for (const name of [
      "minimumAspectRatio",
      "maximumAspectRatio",
      "minimumSize",
      "quadratureTolerance",
      "minimumConfidence",
      "maximumObservations",
    ]) {
      const inModule = moduleSource.includes(`request.${name} =`)
      const inReplay = replaySource.includes(`request.${name} =`)
      expect({ name, inModule, inReplay }).toEqual({ name, inModule: true, inReplay: true })
    }
  })

  it("keeps language correction off and the fast-first-band fallback in both", () => {
    expect(moduleSource).toContain("usesLanguageCorrection = false")
    expect(replaySource).toContain("usesLanguageCorrection = false")
    expect(moduleSource).toContain("fastConfidenceFloor")
    expect(replaySource).toContain("replayFastConfidenceFloor")
  })

  it("reuses the pod's band-region and art-hash math instead of a copy", () => {
    expect(replaySource).toContain("ocrBandRegion(")
    expect(replaySource).toContain("artHash(")
    expect(replaySource).not.toMatch(/^func ocrBandRegion/m)
    expect(replaySource).not.toMatch(/^func artHash/m)
  })
})

it.each([
  ["magic", "mtg"],
  ["pokemon_tcg", "pokemon"],
  ["yugioh", "ygo"],
] as const)("scores %s by catalog game and SHA even with a filename", (profile, game) => {
  const result = summarize(
    [
      {
        image: "hash",
        profile,
        mode: "raw",
        catalog: "present",
        decision: "accept",
        identity: "confirmed",
        printing: "confirmed",
        name: "Test card",
      },
    ],
    { hash: { game, name: "Test card" } },
    new Map([["hash", "photo.jpg"]]),
  )
  expect(result.perGame.get(game)?.accepted).toBe(1)
})
