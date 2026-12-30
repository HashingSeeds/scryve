import { readFileSync } from "node:fs"

import { summarize } from "../../scripts/replay/score"
import { ENERGY_GRIDS } from "../../src/features/decks/energySymbol"

const moduleSource = readFileSync("modules/card-text-reader/ios/CardTextCameraView.swift", "utf8")
const artHashSource = readFileSync("modules/card-text-reader/ios/CardArtHash.swift", "utf8")
const replaySource = readFileSync("scripts/replay/main.swift", "utf8")
const cueSource = readFileSync("scripts/replay/pokemonCues.swift", "utf8")
const foilSource = readFileSync("scripts/replay/foilStar.swift", "utf8")
const energySwift = readFileSync("modules/card-text-reader/ios/CardEnergySample.swift", "utf8")
const energyKotlin = readFileSync(
  "modules/card-text-reader/android/src/main/java/expo/modules/cardtextreader/CardEnergySample.kt",
  "utf8",
)

function trimmedLines(source: string, from: string, to: string) {
  const start = source.indexOf(from)
  const end = source.indexOf(to, start)
  expect(start).toBeGreaterThan(-1)
  expect(end).toBeGreaterThan(start)
  return source
    .slice(start, end + to.length)
    .split("\n")
    .map((line) => line.trim())
}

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
    expect(moduleSource).toContain("request.recognitionLanguages = languages")
    expect(replaySource).toContain("request.recognitionLanguages = languages")
  })

  it("reuses the pod's band-region, art-hash, and face-signature math instead of a copy", () => {
    expect(replaySource).toContain("ocrBandRegion(")
    expect(replaySource).toContain("artHash(")
    expect(replaySource).toContain("faceSignature(")
    expect(replaySource).toContain("colorRegionCells(")
    expect(replaySource).not.toMatch(/^func ocrBandRegion/m)
    expect(replaySource).not.toMatch(/^func artHash/m)
    expect(replaySource).not.toMatch(/^func faceSignature/m)
    expect(replaySource).not.toMatch(/^func colorRegionCells/m)
  })

  it("samples the Basic Energy grids the matcher reads, on both platforms", () => {
    for (const [name, grid] of Object.entries(ENERGY_GRIDS)) {
      const swift = energySwift.match(
        new RegExp(
          `let energy${name[0].toUpperCase()}${name.slice(1)}Grid = EnergyGrid\\(([^)]*)\\)`,
        ),
      )?.[1]
      const kotlin = energyKotlin.match(
        new RegExp(`ENERGY_${name.toUpperCase()}_GRID = EnergyGrid\\(([^)]*)\\)`),
      )?.[1]
      const swiftValues = swift?.split(",").map((part) => Number(part.split(":")[1]))
      const kotlinValues = kotlin?.split(",").map(Number)
      const { left, right, top, bottom, cols, rows } = grid
      expect({ name, swift: swiftValues?.slice(0, 6) }).toEqual({
        name,
        swift: [left, right, top, bottom, cols, rows],
      })
      expect({ name, kotlin: kotlinValues }).toEqual({ name, kotlin: swiftValues })
    }
    expect(replaySource).toContain("energySample(")
    expect(replaySource).not.toMatch(/^func energySample\(/m)
    const rawMode = replaySource.slice(replaySource.indexOf("// why: a stored photo is upright"))
    expect(rawMode).toContain("energy = energyImageSample(")
    expect(rawMode).toContain("energy: energy")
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

  it("rectifies recording preview cards upright before reading full-card bands", () => {
    const start = replaySource.indexOf('if spec.mode == "rectify"')
    const end = replaySource.indexOf("// why: a stored photo is upright")
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const branch = replaySource.slice(start, end)
    expect(branch).toContain("detectCard(image, orientation: .up, aspect: aspect)")
    expect(branch).toContain("rectifyCard(image, found)")
    expect(branch).toContain("readFullCardBands(rectified, spec: spec)")
    expect(branch).toContain("rotate180(rectified)")
    expect(branch).toContain('orientation: "crop"')
    expect(branch).toContain("acceptedDetections: 1")
    expect(branch).toContain("cardCorners: fullFrameCorners(rectified)")
    expect(replaySource).toContain('applyingFilter("CIPerspectiveCorrection"')
    expect(replaySource).toContain("func fullFrameCorners(")
  })

  it("keeps the rectify no-card fallback unresolved so blank frames can reset a held card", () => {
    const start = replaySource.indexOf('if spec.mode == "rectify"')
    const end = replaySource.indexOf("// why: a stored photo is upright")
    const branch = replaySource.slice(start, end)
    const fallback = branch.slice(branch.indexOf("guard let found"))
    expect(fallback).toContain("level: .fast")
    expect(fallback).toContain("cardCorners: nil")
    expect(fallback).toContain("lines: fallbackLines")
    expect(fallback).toContain("bottomLines: []")
    expect(fallback).toContain("artHash: nil")
    expect(fallback).toContain("signature: nil")
  })

  it("keeps rectified records sampleable by the Pokémon cue diagnostic from source corners", () => {
    expect(replaySource).toContain(
      "let sourceCardCorners = [found.topLeft, found.topRight, found.bottomRight, found.bottomLeft].map",
    )
    expect(replaySource).toContain("sourceCorners: sourceCardCorners")
    expect(cueSource).toContain("let sourceCorners: [CuePoint]?")
    expect(cueSource).toContain("let corners = record.sourceCorners ?? record.cardCorners")
    expect(cueSource).toContain("sampledWidth = Double(working.width)")
  })

  it("runs a verbatim copy of the camera's foil-star check", () => {
    for (const [from, to] of [
      [
        "var refSamples: [Int] = []",
        "return !hasBlob || gapW <= 5 || (hRatio >= 0.30 && areaRatio >= 0.06)",
      ],
      ["let text = candidate.string", "let langBox = toFull(langRel)"],
      [
        "let capH = Double(setBox.height) * Double(bufW)",
        "guard langBox.minX > setBox.maxX else { return true }",
      ],
      ["let defaultFoilLanguages = [", "]"],
      ["let baseIgnoredSetTokens: Set<String> = [", "]"],
      ["struct FoilMatcher {", "\n}"],
    ]) {
      expect(trimmedLines(foilSource, from, to)).toEqual(trimmedLines(moduleSource, from, to))
    }
    expect(replaySource).toContain("accurate: level == .accurate")
    expect(moduleSource).toContain("accurate: level == .accurate")
  })

  it("hashes detected pokemon faces through the pod's 24x32 grid", () => {
    expect(artHashSource).toContain("faceSignatureCols = 24")
    expect(artHashSource).toContain("faceSignatureRows = 32")
    expect(replaySource).not.toMatch(/let (?:replay)?faceSignature(?:Cols|Rows)/)
    expect(replaySource).toMatch(
      /if spec\.profile == "pokemon_tcg" \{\s+if let gray \{\s+signature = faceSignature\(/,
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
