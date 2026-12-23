import { catalogDb } from "@/storage/catalogDb"

import { cardNameIndex } from "./cardNameMatch"
import { cardScanSpec, scanOcrBands } from "./cardScan"
import {
  applyPokemonScanBandLanguages,
  CJK_PROBE_EMPTY_CLEAR_STREAK,
  CJK_PROBE_UNMATCHED_STREAK,
  dismissLanguageMismatchHint,
  hasStrongChinesePokemonEvidence,
  hasStrongJapanesePokemonEvidence,
  LANGUAGE_MISMATCH_STREAK_THRESHOLD,
  newCjkOcrProbeState,
  newLanguageMismatchHintState,
  POKEMON_CJK_PROBE_LANGUAGES,
  POKEMON_JA_OCR_LANGUAGES,
  resetCjkOcrProbe,
  stepChineseComingSoonHint,
  stepCjkOcrProbe,
  stepLanguageMismatchHint,
} from "./languageMismatchHint"
import { readScanFrame } from "./scanFrame"

describe("languageMismatchHint", () => {
  it("recognizes Japanese and Chinese Pokémon evidence without conflating them", () => {
    expect(hasStrongJapanesePokemonEvidence(["たね", "ピカチュウ", "HP 60", "SV2a 025/165"])).toBe(
      true,
    )
    expect(hasStrongJapanesePokemonEvidence(["基础", "百变怪", "HP 60", "csv1C 121/103"])).toBe(
      false,
    )

    expect(hasStrongChinesePokemonEvidence(["基础", "百变怪", "HP 60", "121/103"])).toBe(true)
    expect(hasStrongChinesePokemonEvidence(["基礎", "百變怪", "HP 60", "121/103"])).toBe(true)
    expect(hasStrongChinesePokemonEvidence(["1阶进化", "喷火龙", "HP 180"])).toBe(true)
    expect(hasStrongChinesePokemonEvidence(["训练家", "物品", "超级球"])).toBe(true)
    expect(hasStrongChinesePokemonEvidence(["百变怪", "HP 60", "csv1C 121/103"])).toBe(true)
    expect(hasStrongChinesePokemonEvidence(["进化", "HP 60"])).toBe(true)

    expect(hasStrongChinesePokemonEvidence(["ピカチュウ", "基礎", "HP 60"])).toBe(false)
    expect(hasStrongChinesePokemonEvidence(["ピ基礎", "HP 60"])).toBe(false)
    expect(hasStrongChinesePokemonEvidence(["Пикачу", "基础", "HP 60"])).toBe(false)
    expect(hasStrongChinesePokemonEvidence(["進化", "HP 60", "025/165"])).toBe(false)
  })

  it("triggers Japanese and Chinese hints once per session after sustained unmatched frames", () => {
    const jaState = newLanguageMismatchHintState()
    const jaLines = ["たね", "ピカチュウ", "HP 60", "SV2a 025/165"]
    for (let i = 1; i < LANGUAGE_MISMATCH_STREAK_THRESHOLD; i += 1) {
      expect(
        stepLanguageMismatchHint(jaState, { enabled: true, unmatchedSteady: true, lines: jaLines }),
      ).toBe(false)
    }
    expect(
      stepLanguageMismatchHint(jaState, { enabled: true, unmatchedSteady: true, lines: jaLines }),
    ).toBe(true)
    expect(jaState.active).toBe(true)
    expect(jaState.shown).toBe(true)
    dismissLanguageMismatchHint(jaState)
    expect(jaState.active).toBe(false)
    expect(
      stepLanguageMismatchHint(jaState, { enabled: true, unmatchedSteady: true, lines: jaLines }),
    ).toBe(false)

    const zhState = newLanguageMismatchHintState()
    const zhLines = ["基础", "百变怪", "HP 60", "csv1C 121/103"]
    for (let i = 1; i < LANGUAGE_MISMATCH_STREAK_THRESHOLD; i += 1) {
      expect(
        stepChineseComingSoonHint(zhState, {
          enabled: true,
          unmatchedSteady: true,
          lines: zhLines,
        }),
      ).toBe(false)
    }
    expect(
      stepChineseComingSoonHint(zhState, { enabled: true, unmatchedSteady: true, lines: zhLines }),
    ).toBe(true)
    expect(zhState.active).toBe(true)
    expect(zhState.shown).toBe(true)
  })

  it("activates CJK OCR probe after unmatched streak and clears on match or sustained empty", () => {
    const probe = newCjkOcrProbeState()
    for (let i = 1; i < CJK_PROBE_UNMATCHED_STREAK; i += 1) {
      expect(stepCjkOcrProbe(probe, { enabled: true, frame: "unmatched" })).toBe(false)
    }
    expect(stepCjkOcrProbe(probe, { enabled: true, frame: "unmatched" })).toBe(true)

    expect(stepCjkOcrProbe(probe, { enabled: true, frame: "empty" })).toBe(true)
    expect(stepCjkOcrProbe(probe, { enabled: true, frame: "unmatched" })).toBe(true)

    for (let i = 1; i < CJK_PROBE_EMPTY_CLEAR_STREAK; i += 1) {
      expect(stepCjkOcrProbe(probe, { enabled: true, frame: "empty" })).toBe(true)
    }
    expect(stepCjkOcrProbe(probe, { enabled: true, frame: "empty" })).toBe(false)

    for (let i = 0; i < CJK_PROBE_UNMATCHED_STREAK; i += 1) {
      stepCjkOcrProbe(probe, { enabled: true, frame: "unmatched" })
    }
    expect(probe.active).toBe(true)
    expect(stepCjkOcrProbe(probe, { enabled: true, frame: "matched" })).toBe(false)
    expect(probe.unmatchedStreak).toBe(0)

    for (let i = 0; i < CJK_PROBE_UNMATCHED_STREAK + 1; i += 1) {
      expect(stepCjkOcrProbe(probe, { enabled: false, frame: "unmatched" })).toBe(false)
    }
    resetCjkOcrProbe(probe)
    expect(probe.active).toBe(false)
  })

  it("runs accurate CJK languages across all bands on iOS Pokémon probe and leaves normal and non-Pokémon bands untouched", () => {
    const pokemonIosBands = scanOcrBands(cardScanSpec("pokemon_tcg"), "ios")
    const pokemonAndroidBands = scanOcrBands(cardScanSpec("pokemon_tcg"), "android")
    const gundamIosBands = scanOcrBands(cardScanSpec("gundam"), "ios")

    const iosEnNormal = applyPokemonScanBandLanguages(pokemonIosBands, {
      platform: "ios",
      pokemonLanguageMode: true,
      supportsJaCatalog: true,
      pokemonJaAvailable: true,
      pokemonScanLanguage: "en",
      probeCjk: false,
    })
    expect(iosEnNormal[0].level).toBe("fast")
    expect(iosEnNormal[0].fallback).toBe(true)
    expect(iosEnNormal[0].languages).toEqual(POKEMON_JA_OCR_LANGUAGES)
    expect(iosEnNormal[1].languages).toBeUndefined()

    const iosEnProbe = applyPokemonScanBandLanguages(pokemonIosBands, {
      platform: "ios",
      pokemonLanguageMode: true,
      supportsJaCatalog: true,
      pokemonJaAvailable: false,
      pokemonScanLanguage: "en",
      probeCjk: true,
    })
    expect(iosEnProbe[0].level).toBe("accurate")
    expect(iosEnProbe[0].fallback).toBe(false)
    expect(iosEnProbe[0].languages).toEqual(POKEMON_CJK_PROBE_LANGUAGES)
    expect(iosEnProbe[1].level).toBe("accurate")
    expect(iosEnProbe[1].languages).toEqual(POKEMON_CJK_PROBE_LANGUAGES)

    const iosJaNormal = applyPokemonScanBandLanguages(pokemonIosBands, {
      platform: "ios",
      pokemonLanguageMode: true,
      supportsJaCatalog: true,
      pokemonJaAvailable: true,
      pokemonScanLanguage: "ja",
      probeCjk: false,
    })
    expect(iosJaNormal[0].level).toBe("accurate")
    expect(iosJaNormal[0].fallback).toBe(false)
    expect(iosJaNormal[0].languages).toEqual(POKEMON_JA_OCR_LANGUAGES)
    expect(iosJaNormal[1].languages).toBeUndefined()

    const iosJaProbe = applyPokemonScanBandLanguages(pokemonIosBands, {
      platform: "ios",
      pokemonLanguageMode: true,
      supportsJaCatalog: true,
      pokemonJaAvailable: true,
      pokemonScanLanguage: "ja",
      probeCjk: true,
    })
    expect(iosJaProbe[0].languages).toEqual(POKEMON_CJK_PROBE_LANGUAGES)
    expect(iosJaProbe[1].languages).toEqual(POKEMON_CJK_PROBE_LANGUAGES)

    const androidEnProbe = applyPokemonScanBandLanguages(pokemonAndroidBands, {
      platform: "android",
      pokemonLanguageMode: true,
      supportsJaCatalog: true,
      pokemonJaAvailable: true,
      pokemonScanLanguage: "en",
      probeCjk: true,
    })
    expect(androidEnProbe).toBe(pokemonAndroidBands)

    const androidJa = applyPokemonScanBandLanguages(pokemonAndroidBands, {
      platform: "android",
      pokemonLanguageMode: true,
      supportsJaCatalog: true,
      pokemonJaAvailable: true,
      pokemonScanLanguage: "ja",
      probeCjk: false,
    })
    expect(androidJa[0].languages).toEqual(POKEMON_JA_OCR_LANGUAGES)

    const gundamProbe = applyPokemonScanBandLanguages(gundamIosBands, {
      platform: "ios",
      pokemonLanguageMode: false,
      supportsJaCatalog: false,
      pokemonJaAvailable: false,
      pokemonScanLanguage: "en",
      probeCjk: true,
    })
    expect(gundamProbe).toBe(gundamIosBands)
  })

  it("keeps a Chinese Pokémon card with a colliding collector number unmatched when CJK fallback reads Han", () => {
    catalogDb.replacePrintings(
      "pokemon",
      [
        {
          game: "pokemon",
          printingId: "tcg:raikou-121",
          cardId: "raikou-ex",
          name: "Raikou ex",
          nameNormalized: "raikou ex",
          setCode: "sv1",
          collectorNumber: "121/103",
          finishes: ["foil"],
        },
      ],
      "v1",
    )
    try {
      const nameIndex = cardNameIndex(["Raikou ex"])
      const frame = readScanFrame({
        game: "pokemon",
        profile: "pokemon_tcg",
        nameIndex,
        upsideDown: false,
        framing: {
          view: { width: 400, height: 800 },
          frame: { x: 40, y: 120, width: 320, height: 448 },
        },
        photo: {
          width: 400,
          height: 800,
          cardCorners: [
            { x: 40, y: 120 },
            { x: 360, y: 120 },
            { x: 360, y: 568 },
            { x: 40, y: 568 },
          ],
          lines: [
            {
              text: "基础 喷火龙ex HP 330",
              x: 60,
              y: 140,
              width: 260,
              height: 24,
              angle: 0,
              confidence: 0.9,
            },
          ],
          bottomLines: [
            {
              text: "csv1C 121/103",
              x: 60,
              y: 530,
              width: 140,
              height: 18,
              angle: 0,
              confidence: 0.9,
            },
          ],
        },
      })
      expect(frame.read).toBeUndefined()
    } finally {
      catalogDb.replacePrintings("pokemon", [], "v0")
    }
  })
})
