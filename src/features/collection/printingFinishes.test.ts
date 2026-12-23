import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import {
  copyVariant,
  finishChoicesForPrinting,
  isFoilTreatmentVariant,
  pickerFinishOptions,
} from "./printingFinishes"
import { isSystemFinishVariant } from "./systemCapabilities"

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

describe("system finish variants and printing finishes", () => {
  it("distinguishes per-game finish variants from promo/edition variants", () => {
    expect(isSystemFinishVariant("gundam", "C+")).toBe(true)
    expect(isSystemFinishVariant("gundam", "LR+")).toBe(true)
    expect(isSystemFinishVariant("gundam", "LR++")).toBe(true)
    expect(isSystemFinishVariant("gundam", "SP C+")).toBe(true)
    expect(isSystemFinishVariant("gundam", "C+ SP")).toBe(true)
    expect(isSystemFinishVariant("gundam", "R+ Link Rare")).toBe(true)
    expect(isSystemFinishVariant("gundam", "Edition Beta")).toBe(false)
    expect(isSystemFinishVariant("gundam", "Resource")).toBe(false)

    expect(isSystemFinishVariant("pokemon", "Poke Ball Pattern")).toBe(true)
    expect(isSystemFinishVariant("pokemon", "Master Ball Pattern")).toBe(true)
    expect(isSystemFinishVariant("pokemon", "Cosmos Holo")).toBe(true)
    expect(isSystemFinishVariant("pokemon", "Staff")).toBe(false)

    expect(isSystemFinishVariant("onepiece", "Pirate Foil")).toBe(true)
    expect(isSystemFinishVariant("onepiece", "Illustration Box Vol.9")).toBe(false)
    expect(isSystemFinishVariant("onepiece", "Alternate Art")).toBe(false)

    expect(isFoilTreatmentVariant("C+", "gundam")).toBe(true)
    expect(isFoilTreatmentVariant("C+", "onepiece")).toBe(false)
  })

  it("matches scanner finish choices and picker finish pills for Gundam Fatal Strike while preserving artwork", () => {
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
      artHash: "0000000000000001",
    })
    const purpleCPlus = gundamPrinting({
      printingId: "tcg:662944",
      variant: "C+",
      finishes: ["foil"],
      artHash: "fffffffffffffffe",
    })
    const spCPlus = gundamPrinting({
      printingId: "tcg:680100",
      variant: "SP C+",
      finishes: ["foil"],
      artHash: "0f0f0f0f0f0f0f0f",
    })
    const editionBeta = gundamPrinting({
      printingId: "tcg:600001",
      variant: "Edition Beta",
      finishes: ["nonfoil"],
      artHash: "aaaaaaaaaaaaaaaa",
    })
    const alternates = [
      barbatosNonfoil,
      purpleNonfoil,
      barbatosCPlus,
      purpleCPlus,
      spCPlus,
      editionBeta,
    ]

    const scannerChoices = finishChoicesForPrinting("gundam", purpleNonfoil, alternates, [
      "nonfoil",
      "foil",
    ])
    expect(scannerChoices.map((choice) => choice.variant ?? choice.finish)).toEqual([
      "nonfoil",
      "C+",
      "SP C+",
    ])
    const cPlusChoice = scannerChoices.find((choice) => choice.variant === "C+")
    expect(cPlusChoice?.printing.printingId).toBe("tcg:662944")

    const pickerOptions = pickerFinishOptions(alternates, ["nonfoil", "foil"], {
      game: "gundam",
      printing: purpleNonfoil,
    })
    expect(pickerOptions.map((option) => option.variant ?? option.finish)).toEqual([
      "nonfoil",
      "C+",
      "SP C+",
    ])

    expect(copyVariant(purpleCPlus, "foil", "gundam")).toBe("C+")
    expect(copyVariant(spCPlus, "foil", "gundam")).toBe("SP C+")
    expect(copyVariant(editionBeta, "nonfoil", "gundam")).toBeUndefined()
  })
})
