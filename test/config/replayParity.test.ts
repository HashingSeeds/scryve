import { readFileSync } from "node:fs"

import { summarize } from "../../scripts/replay/score"

const moduleSource = readFileSync("modules/card-text-reader/ios/CardTextCameraView.swift", "utf8")
const artHashSource = readFileSync("modules/card-text-reader/ios/CardArtHash.swift", "utf8")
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
      const moduleValue = moduleConstant(module)
      const replayValue = replayConstant(replay)
      expect({ module, value: moduleValue }).toEqual({ module, value: expect.any(String) })
      expect({ replay, value: replayValue }).toEqual({ replay, value: expect.any(String) })
      expect(replayValue).toBe(moduleValue)
    }
  })

  it("pins the rectangle request configuration", () => {
    expect(moduleConstant("cameraFramesPerSecond")).toBeDefined()
    for (const [name, replayName] of [
      ["minimumAspectRatio", "MinimumAspectRatio"],
      ["maximumAspectRatio", "MaximumAspectRatio"],
      ["minimumSize", "MinimumSize"],
      ["quadratureTolerance", "QuadratureTolerance"],
      ["minimumConfidence", "MinimumConfidence"],
      ["maximumObservations", "MaximumObservations"],
    ] as const) {
      const moduleValue = moduleSource.match(new RegExp(`request\\.${name} = (.+)`))?.[1]?.trim()
      const replayValue = replayConstant(replayName)
      expect({ name, module: moduleValue }).toEqual({ name, module: expect.any(String) })
      expect({ name, replay: replayValue }).toEqual({ name, replay: expect.any(String) })
      expect(replayValue).toBe(moduleValue)
      // why: the value comparison alone still passes if the replay request stops assigning the pinned constant.
      expect(replaySource).toContain(`request.${name} = replay${replayName}`)
    }
  })

  it("keeps language correction off and the fast-first-band fallback in both", () => {
    expect(moduleSource).toContain("usesLanguageCorrection = false")
    expect(replaySource).toContain("usesLanguageCorrection = false")
    expect(moduleSource).toContain("fastConfidenceFloor")
    expect(replaySource).toContain("replayFastConfidenceFloor")
  })

  it("reuses the pod's band-region, art-hash, and face-signature math instead of a copy", () => {
    expect(replaySource).toContain("ocrBandRegion(")
    expect(replaySource).toContain("artHash(")
    expect(replaySource).toContain("faceSignature(")
    expect(replaySource).not.toMatch(/^func ocrBandRegion/m)
    expect(replaySource).not.toMatch(/^func artHash/m)
    expect(replaySource).not.toMatch(/^func faceSignature/m)
  })

  it("runs the camera's full-frame OCR fallback when no card rectangle is found", () => {
    const noCard = replaySource.slice(replaySource.indexOf("guard let card else"))
    expect(noCard).toContain("CGRect(x: 0, y: 0, width: 1, height: 1)")
    expect(noCard).toContain("level: .fast")
    expect(noCard).toContain("lines: fallbackLines")
    expect(noCard).toContain("cardCorners: nil")
    expect(noCard).toContain("signature: nil")
    expect(moduleSource).toContain("region: CGRect(x: 0, y: 0, width: 1, height: 1)")
    expect(moduleSource).toContain("level: accurateFallback ? .accurate : .fast")
  })

  it("hashes detected pokemon faces through the pod's 24x32 grid", () => {
    expect(artHashSource).toContain("faceSignatureCols = 24")
    expect(artHashSource).toContain("faceSignatureRows = 32")
    expect(replaySource).not.toMatch(/let (?:replay)?faceSignature(?:Cols|Rows)/)
    expect(replaySource).toMatch(
      /if spec\.profile == "pokemon_tcg", let gray \{\s+signature = faceSignature\(/,
    )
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
