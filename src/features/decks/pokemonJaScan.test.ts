import { normalizePrintingName } from "@/features/collection/cardPricing"
import { resolveScannedPrinting } from "@/features/collection/catalogSync"
import { supportsCardPricing } from "@/features/collection/systemCapabilities"
import { cardNameIndex, matchKey, namesFromCardTop } from "@/features/decks/cardNameMatch"
import { collectorHintFromCardBottom } from "@/features/decks/cardScan"
import { readScanFrame } from "@/features/decks/scanFrame"
import { catalogDb } from "@/storage/catalogDb"

import {
  decodeMtgPricesPack,
  decodeMtgPrintingsPack,
  type MtgPricesPack,
  type MtgPrintingsPack,
} from "../../../convex/lib/cardPricing"
import { localizedCatalogGame } from "../../../convex/lib/catalogManifest"
import energySamples from "../../../test/fixtures/energySamples.json"

describe("Japanese Pokémon catalog lookup and scanner matching", () => {
  it("preserves Japanese characters in normalizePrintingName and matchKey without changing English", () => {
    expect(normalizePrintingName("フシギダネ")).toBe("フシギダネ")
    expect(normalizePrintingName("ﾌｼｷﾞﾀﾞﾈ")).toBe("フシギダネ")
    expect(normalizePrintingName("リザードンｅｘ")).toBe("リザードンex")
    expect(normalizePrintingName("Poké Ball")).toBe("poke ball")

    expect(matchKey("フシギダネ")).toBe("フシギダネ")
    expect(matchKey("ﾌｼｷﾞﾀﾞﾈ")).toBe("フシギダネ")
    expect(matchKey("リザードンｅｘ")).toBe("リザードンex")
    expect(matchKey("Charizard ex")).toBe("charizard ex")
  })

  it("maps pokemon + ja to pokemon-ja and enables pricing/sync capabilities", () => {
    expect(localizedCatalogGame("pokemon", "ja")).toBe("pokemon-ja")
    expect(localizedCatalogGame("pokemon", "en")).toBe("pokemon")
    expect(supportsCardPricing("pokemon-ja")).toBe(true)
  })

  it("indexes and matches Japanese Pokémon card titles", () => {
    const index = cardNameIndex(["フシギダネ", "フシギソウ", "フシギバナex", "リザードンex"])
    const result = namesFromCardTop(index, [["フシギダネ"]], "pokemon_tcg")
    expect(result.match?.name).toBe("フシギダネ")
    expect(result.match?.similarity).toBe(1)
  })

  it("extracts mixed-case and lowercase Japanese set codes and collector ratios from bottom strips", () => {
    for (const [strip, expectedSet, expectedNum, expectedDenom] of [
      ["G SV2a 001/165 C", "sv2a", "1", "165"],
      ["G sv4a 001/190", "sv4a", "1", "190"],
      ["G SV4a 001/190", "sv4a", "1", "190"],
      ["F S12a 172/172", "s12a", "172", "172"],
      ["C SM12a 041/173", "sm12a", "41", "173"],
    ] as const) {
      const hint = collectorHintFromCardBottom([strip], "pokemon_tcg")
      expect(hint.collectorNumber).toBe(expectedNum)
      expect(hint.collectorDenominator).toBe(expectedDenom)
      expect(hint.candidateSetCodes).toContain(expectedSet)
    }
  })

  it("reads Japanese Pokémon frames on pokemon-ja while preserving #1422 protection on English pokemon", () => {
    const jaIndex = cardNameIndex(["フシギダネ", "リザードンex"])
    const line = (text: string, x: number, y: number, width: number, height: number) => ({
      text,
      x,
      y,
      width,
      height,
      angle: 0,
      confidence: 1,
    })
    const photo = {
      width: 1000,
      height: 1400,
      lines: [
        line("フシギダネ", 0.1, 0.05, 0.4, 0.05),
        line("G SV2a 001/165 C", 0.05, 0.92, 0.35, 0.04),
      ],
      bottomLines: [line("G SV2a 001/165 C", 0.05, 0.92, 0.35, 0.04)],
    }
    const framing = {
      view: { width: 1000, height: 1400 },
      frame: { x: 0, y: 0, width: 1000, height: 1400 },
    }

    const jaRead = readScanFrame({
      game: "pokemon-ja",
      profile: "pokemon_tcg",
      nameIndex: jaIndex,
      photo,
      framing,
      upsideDown: false,
    })
    expect(jaRead.read?.name).toBe("フシギダネ")
    expect(jaRead.frameHint.collectorNumber).toBe("1")
    expect(jaRead.frameHint.collectorDenominator).toBe("165")
    expect(jaRead.frameHint.candidateSetCodes).toContain("sv2a")

    const enRead = readScanFrame({
      game: "pokemon",
      profile: "pokemon_tcg",
      nameIndex: cardNameIndex(["Bulbasaur", "Raikou ex"]),
      photo,
      framing,
      upsideDown: false,
    })
    expect(enRead.bottomLines).toEqual([])
    expect(enRead.frameHint.collectorNumber).toBeUndefined()

    const koRead = readScanFrame({
      game: "pokemon-ja",
      profile: "pokemon_tcg",
      nameIndex: jaIndex,
      photo: {
        width: 1000,
        height: 1400,
        lines: [
          line("이상해씨", 0.1, 0.05, 0.4, 0.05),
          line("G SV2a 001/165 C", 0.05, 0.92, 0.35, 0.04),
        ],
        bottomLines: [line("G SV2a 001/165 C", 0.05, 0.92, 0.35, 0.04)],
      },
      framing,
      upsideDown: false,
    })
    expect(koRead.bottomLines).toEqual([])
    expect(koRead.frameHint.collectorNumber).toBeUndefined()

    const zhRead = readScanFrame({
      game: "pokemon-ja",
      profile: "pokemon_tcg",
      nameIndex: jaIndex,
      photo: {
        width: 1000,
        height: 1400,
        lines: [
          line("妙蛙种子", 0.1, 0.05, 0.4, 0.05),
          line("G SV2a 001/165 C", 0.05, 0.92, 0.35, 0.04),
        ],
        bottomLines: [line("G SV2a 001/165 C", 0.05, 0.92, 0.35, 0.04)],
      },
      framing,
      upsideDown: false,
    })
    expect(zhRead.bottomLines).toEqual([])
    expect(zhRead.frameHint.collectorNumber).toBeUndefined()

    for (const chineseTitle of ["百变怪・ex", "百變怪ー"]) {
      const zhPunctRead = readScanFrame({
        game: "pokemon-ja",
        profile: "pokemon_tcg",
        nameIndex: jaIndex,
        photo: {
          width: 1000,
          height: 1400,
          lines: [
            line(chineseTitle, 0.1, 0.05, 0.4, 0.05),
            line("G SV2a 121/103 C", 0.05, 0.92, 0.35, 0.04),
          ],
          bottomLines: [line("G SV2a 121/103 C", 0.05, 0.92, 0.35, 0.04)],
        },
        framing,
        upsideDown: false,
      })
      expect(zhPunctRead.bottomLines).toEqual([])
      expect(zhPunctRead.frameHint.collectorNumber).toBeUndefined()
    }
  })

  it("loads a Japanese pack into catalogDb and resolves scan printing and price isolated from English", () => {
    const printingsPack: MtgPrintingsPack = {
      version: "2026-12-20",
      sets: { sv2a: "ポケモンカード151" },
      setYears: { sv2a: 2023 },
      rows: [
        [
          "ja:SV2a-001",
          "ja:SV2a-001",
          "フシギダネ",
          "sv2a",
          "001/165",
          "c",
          1,
          566346,
          "https://assets.tcgdex.net/ja/SV/SV2a/001/high.webp",
          "",
        ],
      ],
    }
    const pricesPack: MtgPricesPack = {
      version: "2026-12-20",
      asOf: 1_766_188_800_000,
      prices: { "ja:SV2a-001": [20] },
    }
    const decodedPrintings = decodeMtgPrintingsPack(printingsPack)
    const decodedPrices = decodeMtgPricesPack(pricesPack)

    catalogDb.clearAll()
    catalogDb.replacePrintings(
      "pokemon-ja",
      decodedPrintings.printings.map((row) => ({
        game: "pokemon-ja",
        ...row,
        nameNormalized: normalizePrintingName(row.name),
      })),
      decodedPrintings.version,
    )
    catalogDb.replacePrices(
      "pokemon-ja",
      decodedPrices.prices.flatMap((row) =>
        row.usdCents !== undefined
          ? [
              {
                game: "pokemon-ja",
                printingId: row.printingId,
                finish: "nonfoil",
                source: "tcgplayer",
                currency: "USD" as const,
                retailCents: row.usdCents,
                updatedAt: decodedPrices.version,
              },
            ]
          : [],
      ),
    )
    catalogDb.replacePrintings(
      "pokemon",
      [
        {
          game: "pokemon",
          printingId: "sv03.5-001",
          cardId: "sv03.5-001",
          name: "Bulbasaur",
          nameNormalized: normalizePrintingName("Bulbasaur"),
          setCode: "mew",
          setName: "151",
          collectorNumber: "001/165",
          finishes: ["nonfoil"],
        },
      ],
      "2026-01-01",
    )

    const line = (text: string, x: number, y: number, width: number, height: number) => ({
      text,
      x,
      y,
      width,
      height,
      angle: 0,
      confidence: 1,
    })
    const frameRead = readScanFrame({
      game: "pokemon-ja",
      profile: "pokemon_tcg",
      nameIndex: cardNameIndex(["フシギダネ"]),
      photo: {
        width: 1000,
        height: 1400,
        lines: [
          line("フシギダネ", 0.1, 0.05, 0.4, 0.05),
          line("G SV2a 001/165 C", 0.05, 0.92, 0.35, 0.04),
        ],
        bottomLines: [line("G SV2a 001/165 C", 0.05, 0.92, 0.35, 0.04)],
      },
      framing: {
        view: { width: 1000, height: 1400 },
        frame: { x: 0, y: 0, width: 1000, height: 1400 },
      },
      upsideDown: false,
    })

    const resolved = resolveScannedPrinting(
      "pokemon-ja",
      frameRead.read?.name ?? "",
      frameRead.frameHint,
      { finish: "nonfoil", condition: "NM" },
    )
    expect(resolved.printing?.printingId).toBe("ja:SV2a-001")
    expect(resolved.printing?.cardId).toBe("ja:SV2a-001")
    expect(resolved.printing?.setCode).toBe("sv2a")
    expect(resolved.price.retailCents).toBe(20)
    expect(catalogDb.findPrintingsByName("pokemon", normalizePrintingName("フシギダネ"))).toEqual(
      [],
    )
    catalogDb.clearAll()
  })

  it("synthesizes Fire Energy on English pokemon but abstains in pokemon-ja mode", () => {
    const framing = {
      view: { width: 1000, height: 1400 },
      frame: { x: 0, y: 0, width: 1000, height: 1400 },
    }
    const photo = {
      width: 1000,
      height: 1400,
      lines: [],
      energy: energySamples.fire,
    }

    const enEnergy = readScanFrame({
      game: "pokemon",
      profile: "pokemon_tcg",
      nameIndex: cardNameIndex(["Fire Energy"]),
      photo,
      framing,
      upsideDown: false,
    })
    expect(enEnergy.energyType).toBe("Fire")
    expect(enEnergy.read?.name).toBe("Fire Energy")

    const jaEnergy = readScanFrame({
      game: "pokemon-ja",
      profile: "pokemon_tcg",
      nameIndex: cardNameIndex(["フシギダネ"]),
      photo,
      framing,
      upsideDown: false,
    })
    expect(jaEnergy.energyType).toBeUndefined()
    expect(jaEnergy.read).toBeUndefined()
  })
})
