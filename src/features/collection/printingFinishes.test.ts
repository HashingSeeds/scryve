import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import {
  copyVariant,
  finishChoicesForPrinting,
  groupPrintingsByFinish,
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
    expect(isFoilTreatmentVariant("Poké Ball Pattern")).toBe(true)
    expect(isFoilTreatmentVariant("Master Ball Pattern")).toBe(true)
    expect(isFoilTreatmentVariant("Great Ball Pattern")).toBe(true)
    expect(isFoilTreatmentVariant("Ultra Ball Pattern")).toBe(true)
    expect(isFoilTreatmentVariant("Dusk Ball")).toBe(true)
    expect(isFoilTreatmentVariant("Love Ball")).toBe(true)
    expect(isFoilTreatmentVariant("Friend Ball")).toBe(true)
    expect(isFoilTreatmentVariant("Quick Ball")).toBe(true)
    expect(isFoilTreatmentVariant("Energy Symbol Pattern")).toBe(true)
    expect(isFoilTreatmentVariant("Mirage Holo")).toBe(true)
    expect(isFoilTreatmentVariant("Sparkle Holo")).toBe(true)
    expect(isFoilTreatmentVariant("Pixel Holo")).toBe(true)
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
      ["variant:cosmos holo · gamestop exclusive", "tcg:685555", "foil"],
      ["variant:cosmos holo", "tcg:709697", "foil"],
    ])

    expect(
      finishChoicesForPrinting("pokemon", gengarCosmos, all, [
        "nonfoil",
        "foil",
        "reverse_holo",
      ]).map((c) => c.key),
    ).toEqual([
      "foil",
      "reverse_holo",
      "variant:cosmos holo",
      "variant:cosmos holo · gamestop exclusive",
    ])

    expect(
      finishChoicesForPrinting("pokemon", gengarGamestop, all, [
        "nonfoil",
        "foil",
        "reverse_holo",
      ]).map((c) => [c.key, c.printing.printingId]),
    ).toEqual([
      ["foil", "me03-050"],
      ["reverse_holo", "me03-050"],
      ["variant:cosmos holo · gamestop exclusive", "tcg:685555"],
      ["variant:cosmos holo", "tcg:709697"],
    ])

    expect(sortPrintingsForPicker("pokemon", all, "me03-050").map((p) => p.printingId)).toEqual([
      "me03-050",
      "tcg:709697",
      "tcg:685555",
      "base3-5",
    ])
  })

  it("cycles stamped and pattern Pokémon siblings alongside the base finishes", () => {
    const base = pokemonRow({
      printingId: "sv06-12",
      name: "Phantump",
      setCode: "twm",
      collectorNumber: "012/167",
      finishes: ["nonfoil", "reverse_holo"],
    })
    const trickOrTrade = pokemonRow({
      printingId: "tcg:570363",
      name: "Phantump",
      setCode: "twm",
      collectorNumber: "012/167",
      finishes: ["nonfoil"],
      variant: "Trick or Trade 2024",
    })
    const ballPattern = pokemonRow({
      printingId: "tcg:999",
      name: "Phantump",
      setCode: "twm",
      collectorNumber: "012/167",
      finishes: ["foil"],
      variant: "Poké Ball Pattern",
    })
    const otherPrinting = pokemonRow({
      printingId: "sv01-12",
      name: "Phantump",
      setCode: "sv01",
      collectorNumber: "012/198",
      finishes: ["nonfoil"],
    })
    const all = [base, trickOrTrade, ballPattern, otherPrinting]

    expect(
      finishChoicesForPrinting("pokemon", base, all, ["nonfoil", "foil", "reverse_holo"]).map(
        (c) => [c.key, c.printing.printingId, c.finish],
      ),
    ).toEqual([
      ["nonfoil", "sv06-12", "nonfoil"],
      ["reverse_holo", "sv06-12", "reverse_holo"],
      ["variant:trick or trade 2024", "tcg:570363", "nonfoil"],
      ["variant:poké ball pattern", "tcg:999", "foil"],
    ])
    expect(
      finishChoicesForPrinting("pokemon", trickOrTrade, all, [
        "nonfoil",
        "foil",
        "reverse_holo",
      ]).map((c) => c.key),
    ).toEqual([
      "nonfoil",
      "reverse_holo",
      "variant:trick or trade 2024",
      "variant:poké ball pattern",
    ])
  })

  it("keeps the current non-variant printing as the base when another same-set printing exists", () => {
    const main = mtgRow({
      printingId: "woe-278",
      name: "Llanowar Elves",
      setCode: "woe",
      collectorNumber: "278",
      finishes: ["nonfoil", "foil"],
    })
    const other = mtgRow({
      printingId: "woe-277",
      name: "Llanowar Elves",
      setCode: "woe",
      collectorNumber: "277",
      finishes: ["nonfoil", "foil"],
    })
    const serialized = mtgRow({
      printingId: "woe-400",
      name: "Llanowar Elves",
      setCode: "woe",
      collectorNumber: "400",
      finishes: ["foil"],
      variant: "Serialized",
    })

    expect(
      finishChoicesForPrinting("mtg", main, [other, main, serialized], ["nonfoil", "foil"]).map(
        (c) => [c.key, c.printing.printingId, c.finish],
      ),
    ).toEqual([
      ["nonfoil", "woe-278", "nonfoil"],
      ["foil", "woe-278", "foil"],
      ["variant:serialized", "woe-400", "foil"],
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

  it("cycles a printing sold nonfoil and in Surge Foil between Nonfoil and Surge Foil on that printing", () => {
    const orchard = mtgRow({
      printingId: "tmc-66",
      name: "Exotic Orchard",
      setCode: "tmc",
      collectorNumber: "66",
      finishes: ["nonfoil", "foil"],
      variant: "Surge Foil",
    })

    expect(
      finishChoicesForPrinting("mtg", orchard, [orchard], ["nonfoil", "foil", "etched"]).map(
        (c) => [c.key, c.printing.printingId, c.finish, c.variant],
      ),
    ).toEqual([
      ["nonfoil", "tmc-66", "nonfoil", undefined],
      ["variant:surge foil", "tmc-66", "foil", "Surge Foil"],
    ])
    expect(copyVariant(orchard, "nonfoil")).toBeUndefined()
    expect(copyVariant(orchard, "foil")).toBe("Surge Foil")
    expect(copyVariant({ variant: "Trick or Trade 2024", finishes: ["nonfoil"] }, "nonfoil")).toBe(
      "Trick or Trade 2024",
    )
    expect(copyVariant({ variant: "Cosmos Holo", finishes: ["nonfoil"] }, "nonfoil")).toBe(
      "Cosmos Holo",
    )
  })

  it("groups printings with the active finish first and separates foil-only and foil-treatment printings below", () => {
    const dom = mtgRow({
      printingId: "dom-168",
      name: "Llanowar Elves",
      setCode: "dom",
      collectorNumber: "168",
      finishes: ["nonfoil", "foil"],
    })
    const pdmu = mtgRow({
      printingId: "pdmu-1star",
      name: "Llanowar Elves",
      setCode: "pdmu",
      collectorNumber: "1★",
      finishes: ["foil"],
    })
    const surge = mtgRow({
      printingId: "ltr-774",
      name: "Delighted Halfling",
      setCode: "ltr",
      collectorNumber: "774",
      finishes: ["foil"],
      variant: "Surge Foil",
    })
    const regular = mtgRow({
      printingId: "ltr-158",
      name: "Delighted Halfling",
      setCode: "ltr",
      collectorNumber: "158",
      finishes: ["nonfoil", "foil"],
    })
    const nonfoilOnly = mtgRow({
      printingId: "ltr-363",
      name: "Delighted Halfling",
      setCode: "ltr",
      collectorNumber: "363",
      finishes: ["nonfoil"],
    })

    expect(
      groupPrintingsByFinish([dom, pdmu], "nonfoil", undefined, ["nonfoil", "foil", "etched"]).map(
        (g) => [g.key, g.isActive, g.printings.map((p) => p.printingId)],
      ),
    ).toEqual([
      ["nonfoil", true, ["dom-168"]],
      ["foil", false, ["pdmu-1star"]],
    ])

    expect(
      groupPrintingsByFinish([regular, nonfoilOnly, surge], "nonfoil", undefined, [
        "nonfoil",
        "foil",
        "etched",
      ]).map((g) => [g.key, g.isActive, g.variant, g.printings.map((p) => p.printingId)]),
    ).toEqual([
      ["nonfoil", true, undefined, ["ltr-158", "ltr-363"]],
      ["variant:surge foil", false, "Surge Foil", ["ltr-774"]],
    ])

    expect(
      groupPrintingsByFinish([regular, nonfoilOnly, surge], "foil", undefined, [
        "nonfoil",
        "foil",
        "etched",
      ]).map((g) => [g.key, g.isActive, g.printings.map((p) => p.printingId)]),
    ).toEqual([
      ["foil", true, ["ltr-158"]],
      ["nonfoil", false, ["ltr-363"]],
      ["variant:surge foil", false, ["ltr-774"]],
    ])

    expect(
      groupPrintingsByFinish([regular, nonfoilOnly, surge], "foil", "Surge Foil", [
        "nonfoil",
        "foil",
        "etched",
      ]).map((g) => [g.key, g.isActive, g.printings.map((p) => p.printingId)]),
    ).toEqual([
      ["variant:surge foil", true, ["ltr-774"]],
      ["nonfoil", false, ["ltr-363"]],
      ["foil", false, ["ltr-158"]],
    ])
  })

  it("prioritizes finishes present in the scanned printing's set without hiding card-wide finishes", () => {
    const tmcRegular = mtgRow({
      printingId: "sol-tmc-59",
      name: "Sol Ring",
      setCode: "tmc",
      collectorNumber: "59",
      finishes: ["nonfoil", "foil"],
    })
    const cmmEtched = mtgRow({
      printingId: "sol-cmm-410",
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "410",
      finishes: ["nonfoil", "etched"],
    })
    const tmcSurge = mtgRow({
      printingId: "sol-tmc-95",
      name: "Sol Ring",
      setCode: "tmc",
      collectorNumber: "95",
      finishes: ["foil"],
      variant: "Surge Foil",
    })
    const sldGalaxy = mtgRow({
      printingId: "sol-sld-1495",
      name: "Sol Ring",
      setCode: "sld",
      collectorNumber: "1495",
      finishes: ["foil"],
      variant: "Galaxy Foil",
    })

    expect(
      pickerFinishOptions(
        [tmcRegular, cmmEtched, tmcSurge, sldGalaxy],
        ["nonfoil", "foil", "etched"],
        { game: "mtg", printing: tmcRegular },
      ).map((option) => option.key),
    ).toEqual(["nonfoil", "foil", "variant:surge foil", "etched", "variant:galaxy foil"])
  })
})
