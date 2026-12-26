import { resolveScannedPrinting, storeCatalogSetBorders } from "@/features/collection/catalogSync"
import { catalogDb } from "@/storage/catalogDb"

import { borderSamples } from "./cardBorder.fixture"
import { cardNameIndex } from "./cardNameMatch"
import { printingCertainty, readScanFrame } from "./scanFrame"
import { newScanSession, noteAccepted, stepScanSession } from "./scanSession"
import type { CardPhotoText } from "../../../modules/card-text-reader"

const line = (text: string, y: number) => ({
  text,
  x: 20,
  y,
  width: 200,
  height: 20,
  angle: 0,
  confidence: 1,
})

function setsShownWhileHoldingPlains(
  frames: string[][],
  regionColors: (Record<string, string> | undefined)[] = [],
) {
  const state = newScanSession()
  const ctx = {
    game: "mtg",
    profile: "magic",
    hasNameIndex: true,
    lockedSet: "",
    finish: "nonfoil",
    finishLocked: false,
    condition: "NM",
  } as const
  return frames.map((bottom, index) => {
    const now = 1_000 + index * 250
    const photo: CardPhotoText = {
      width: 630,
      height: 880,
      lines: [line("Plains", 20)],
      bottomLines: bottom.map((text, row) => line(text, 600 + row * 40)),
      regionColors: regionColors[index],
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
      nameIndex: cardNameIndex(["Plains"]),
      photo,
      framing: {
        view: { width: 630, height: 880 },
        frame: { x: 0, y: 0, width: 630, height: 880 },
      },
      upsideDown: false,
    })
    const step = stepScanSession(state, ctx, { read, photo, upsideDown: false, now }, (upgrade) => {
      state.lastAccepted = upgrade.next
    })
    if (step.kind === "accept") {
      const { printing, finish } = step.resolved
      noteAccepted(
        state,
        {
          id: 1,
          name: "Plains",
          printingId: printing?.printingId,
          setCode: printing?.setCode,
          collectorNumber: printing?.collectorNumber,
          finish,
          condition: "NM",
          evidence: step.judgment.evidence,
          language: "en",
        },
        now,
      )
    }
    return state.lastAccepted?.setCode
  })
}

describe("early basic lands", () => {
  beforeEach(() => {
    catalogDb.replacePrintings(
      "mtg",
      ["2ed", "3ed", "lea"].map((setCode) => ({
        game: "mtg",
        printingId: setCode,
        cardId: "ora-plains",
        name: "Plains",
        nameNormalized: "plains",
        setCode,
        collectorNumber: "1",
        finishes: ["nonfoil"],
        artist: "Jesper Myrfors",
      })),
      "v1",
    )
  })

  const artist = "Illus. © Jesper Myrfors"

  it("fix the set when the rules text reads after the card was added", () => {
    const sets = setsShownWhileHoldingPlains([
      [artist],
      [artist],
      [artist, "2: Add * to"],
      [artist],
    ])
    expect(sets.slice(1)).toEqual(["2ed", "3ed", "3ed"])
  })

  it("keep the added card when the next copy slides in with other wording", () => {
    const sets = setsShownWhileHoldingPlains([
      [artist, "Tap to add * to"],
      [artist, "Tap to add * to"],
      [artist, "2: Add * to"],
    ])
    expect(sets.at(-1)).toBe("2ed")
  })

  describe("with a border read", () => {
    const mat = [120, 78, 40] as const
    const black = borderSamples({ border: [22, 20, 21], mat })
    const white = borderSamples({ border: [226, 224, 218], mat })
    const tapWords = [artist, "Tap to add * to"]
    const tapSymbol = [artist, "2: Add * to"]

    beforeEach(() => {
      storeCatalogSetBorders("mtg", { "2ed": ["white"], "3ed": ["white"], "lea": ["black"] })
    })

    it("tell Alpha from Unlimited, whose text is the same", () => {
      expect(setsShownWhileHoldingPlains([tapWords, tapWords], [black, black])[1]).toBe("lea")
      expect(setsShownWhileHoldingPlains([tapWords, tapWords], [white, white])[1]).toBe("2ed")
    })

    it("fix the set when the border reads after the card was added", () => {
      const sets = setsShownWhileHoldingPlains(
        [tapWords, tapWords, tapWords, tapWords],
        [undefined, undefined, black, undefined],
      )
      expect(sets.slice(1)).toEqual(["2ed", "lea", "lea"])
    })

    it("believe the rules text over a misread border", () => {
      const sets = setsShownWhileHoldingPlains([[artist], [artist], tapSymbol], [black, black])
      expect(sets.slice(1)).toEqual(["lea", "3ed"])
    })

    it("leave a printing the border picked unconfirmed", () => {
      const hint = { artist: "Jesper Myrfors", landWording: "tapWords", border: "white" } as const
      const resolved = resolveScannedPrinting("mtg", "Plains", hint)
      const certainty = printingCertainty({
        game: "mtg",
        hint,
        lockedSet: "",
        evidence: "artist",
        resolved,
      })
      expect(resolved.printing?.setCode).toBe("2ed")
      expect(certainty.printing).toBe("ambiguous")
    })

    it("keep a card whose border no printing carries", () => {
      expect(setsShownWhileHoldingPlains([tapSymbol, tapSymbol], [black, black])[1]).toBe("3ed")
    })
  })
})
