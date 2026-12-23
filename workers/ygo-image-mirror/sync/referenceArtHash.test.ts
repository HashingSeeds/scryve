import { execFileSync } from "node:child_process"

import { referenceArtHash } from "./referenceArtHash"
import { artHashDistance } from "../../../src/features/decks/artHash"
import { CODE_CARD_ART_BAND } from "../../../src/features/decks/cardScan"

function makeSyntheticCardImage(format: "png:" | "jpg:"): Buffer {
  return execFileSync(
    "convert",
    [
      "-size",
      "200x279",
      "gradient:#142840-#d8e4f2",
      "-fill",
      "#dd8833",
      "-draw",
      "rectangle 16,32 108,140",
      "-fill",
      "#226655",
      "-draw",
      "circle 140,105 178,105",
      "-fill",
      "#eeeeff",
      "-draw",
      "rectangle 20,165 180,255",
      `${format}-`,
    ],
    { stdio: ["pipe", "pipe", "pipe"], timeout: 10_000 },
  )
}

function makeSquarePillarboxedImage(cardImage: Buffer, format: "png:" | "jpg:"): Buffer {
  return execFileSync(
    "convert",
    [
      "-",
      "-resize",
      "143x200!",
      "-background",
      "white",
      "-gravity",
      "center",
      "-extent",
      "200x200",
      `${format}-`,
    ],
    { input: cardImage, stdio: ["pipe", "pipe", "pipe"], timeout: 10_000 },
  )
}

describe("referenceArtHash", () => {
  it("trims white pillarbox bars on square 200x200 card thumbnails so their artHash matches the unpadded card", () => {
    const unpaddedPng = makeSyntheticCardImage("png:")
    const pillarboxedPng = makeSquarePillarboxedImage(unpaddedPng, "png:")
    const unpaddedJpg = makeSyntheticCardImage("jpg:")
    const pillarboxedJpg = makeSquarePillarboxedImage(unpaddedJpg, "jpg:")

    const expectedPng = referenceArtHash(unpaddedPng, CODE_CARD_ART_BAND)
    const trimmedPng = referenceArtHash(pillarboxedPng, CODE_CARD_ART_BAND)
    expect(artHashDistance(expectedPng, trimmedPng)).toBeLessThanOrEqual(4)

    const expectedJpg = referenceArtHash(unpaddedJpg, CODE_CARD_ART_BAND)
    const trimmedJpg = referenceArtHash(pillarboxedJpg, CODE_CARD_ART_BAND)
    expect(artHashDistance(expectedJpg, trimmedJpg)).toBeLessThanOrEqual(4)
  })
})
