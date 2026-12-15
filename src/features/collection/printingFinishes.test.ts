import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import {
  finishChoicesForPrinting,
  isFoilTreatmentVariant,
  pickerFinishOptions,
  sortPrintingsForPicker,
} from "./printingFinishes"

function pokemonRow(
  overrides: Partial<CatalogPrinting> &
    Pick<CatalogPrinting, "printingId" | "name" | "setCode" | "collectorNumber" | "finishes">,
): CatalogPrinting {
  return {
    game: "pokemon",
    cardId: overrides.printingId,
    nameNormalized: overrides.name.toLowerCase(),
    ...overrides,
  }
}

function mtgRow(
  overrides: Partial<CatalogPrinting> &
    Pick<CatalogPrinting, "printingId" | "name" | "setCode" | "collectorNumber" | "finishes">,
): CatalogPrinting {
  return {
    game: "mtg",
    cardId: `ora-${overrides.name.toLowerCase()}`,
    nameNormalized: overrides.name.toLowerCase(),
    ...overrides,
  }
}

describe("printingFinishes", () => {
  it("distinguishes pure foil treatments from retailer stamps and championship decks", () => {
    expect(isFoilTreatmentVariant("Cosmos Holo")).toBe(true)
    expect(isFoilTreatmentVariant("Galaxy Foil")).toBe(true)
    expect(isFoilTreatmentVariant("Surge Foil")).toBe(true)
    expect(isFoilTreatmentVariant("Cracked Ice Holo")).toBe(true)
    expect(isFoilTreatmentVariant("Cosmos Holo · Gamestop Exclusive")).toBe(false)
    expect(isFoilTreatmentVariant("Prize Pack · Cosmos Holo")).toBe(false)
    expect(isFoilTreatmentVariant("2022 · Ondrej Skubal")).toBe(false)
    expect(isFoilTreatmentVariant("Serialized")).toBe(false)
  })

  it("cycles Pokémon Foil -> Reverse Holo -> Cosmos Holo only when a matching-number Cosmos Holo exists", () => {
    const gengarMain = pokemonRow({
      printingId: "me03-050",
      name: "Gengar",
      setCode: "por",
      collectorNumber: "050/88",
      finishes: ["foil", "reverse_holo"],
    })
    const gengarCosmos = pokemonRow({
      printingId: "tcg:709697",
      name: "Gengar",
      setCode: "ble",
      collectorNumber: "050/088",
      finishes: ["foil"],
      variant: "Cosmos Holo",
    })
    const gengarGamestop = pokemonRow({
      printingId: "tcg:685555",
      name: "Gengar",
      setCode: "mcap",
      collectorNumber: "050/088",
      finishes: ["foil"],
      variant: "Cosmos Holo · Gamestop Exclusive",
    })
    const gengarOther = pokemonRow({
      printingId: "base3-5",
      name: "Gengar",
      setCode: "fo",
      collectorNumber: "5/62",
      finishes: ["foil"],
    })
    const all = [gengarOther, gengarMain, gengarGamestop, gengarCosmos]

    expect(
      finishChoicesForPrinting("pokemon", gengarMain, all, ["nonfoil", "foil", "reverse_holo"]).map(
        (c) => [c.key, c.printing.printingId, c.finish],
      ),
    ).toEqual([
      ["foil", "me03-050", "foil"],
      ["reverse_holo", "me03-050", "reverse_holo"],
      ["variant:cosmos holo", "tcg:709697", "foil"],
    ])

    expect(
      finishChoicesForPrinting("pokemon", gengarCosmos, all, [
        "nonfoil",
        "foil",
        "reverse_holo",
      ]).map((c) => c.key),
    ).toEqual(["foil", "reverse_holo", "variant:cosmos holo"])

    expect(
      finishChoicesForPrinting("pokemon", gengarGamestop, all, [
        "nonfoil",
        "foil",
        "reverse_holo",
      ]).map((c) => [c.key, c.printing.printingId]),
    ).toEqual([["foil", "tcg:685555"]])

    expect(sortPrintingsForPicker("pokemon", all, "me03-050").map((p) => p.printingId)).toEqual([
      "me03-050",
      "tcg:709697",
      "tcg:685555",
      "base3-5",
    ])
  })

  it("cycles Magic Nonfoil -> Foil -> Galaxy Foil on Unfinity printings and omits unsupported finishes", () => {
    const steamMain = mtgRow({
      printingId: "unf-283",
      name: "Steam Vents",
      setCode: "unf",
      collectorNumber: "283",
      finishes: ["nonfoil", "foil"],
    })
    const steamGalaxy = mtgRow({
      printingId: "unf-533",
      name: "Steam Vents",
      setCode: "unf",
      collectorNumber: "533",
      finishes: ["foil"],
      variant: "Galaxy Foil",
    })
    const steamRtr = mtgRow({
      printingId: "rtr-247",
      name: "Steam Vents",
      setCode: "rtr",
      collectorNumber: "247",
      finishes: ["nonfoil", "foil"],
    })
    const all = [steamRtr, steamMain, steamGalaxy]

    expect(
      finishChoicesForPrinting("mtg", steamMain, all, ["nonfoil", "foil", "etched"]).map((c) => [
        c.key,
        c.printing.printingId,
      ]),
    ).toEqual([
      ["nonfoil", "unf-283"],
      ["foil", "unf-283"],
      ["variant:galaxy foil", "unf-533"],
    ])
    expect(
      finishChoicesForPrinting("mtg", steamRtr, all, ["nonfoil", "foil", "etched"]).map(
        (c) => c.key,
      ),
    ).toEqual(["nonfoil", "foil"])
    expect(pickerFinishOptions(all, ["nonfoil", "foil", "etched"]).map((o) => o.key)).toEqual([
      "nonfoil",
      "foil",
      "variant:galaxy foil",
    ])
  })
})
