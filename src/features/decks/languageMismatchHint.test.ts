import {
  dismissLanguageMismatchHint,
  hasStrongChinesePokemonEvidence,
  hasStrongJapanesePokemonEvidence,
  LANGUAGE_MISMATCH_STREAK_THRESHOLD,
  newLanguageMismatchHintState,
  stepChineseComingSoonHint,
  stepLanguageMismatchHint,
} from "./languageMismatchHint"

describe("languageMismatchHint", () => {
  it("requires kana plus structural Japanese Pokémon evidence, never script alone", () => {
    expect(hasStrongJapanesePokemonEvidence(["ピカチュウ"])).toBe(false)
    expect(hasStrongJapanesePokemonEvidence(["ピカチュウ", "HP 60"])).toBe(true)
    expect(hasStrongJapanesePokemonEvidence(["ピカチュウ", "SV2a 025/165"])).toBe(true)
    expect(hasStrongJapanesePokemonEvidence(["たね", "ピカチュウ"])).toBe(true)
  })

  it("rejects Chinese cards (including Chinese Ditto 121/103), glare, and Cyrillic OCR", () => {
    expect(hasStrongJapanesePokemonEvidence(["百變怪", "HP 60", "121/103"])).toBe(false)
    expect(hasStrongJapanesePokemonEvidence(["Пикачу", "ピカチュウ", "HP 60"])).toBe(false)
    expect(hasStrongJapanesePokemonEvidence(["Pikachu", "HP 60", "025/165"])).toBe(false)
    expect(hasStrongJapanesePokemonEvidence(["SV2a", "025/165"])).toBe(false)
  })

  it("triggers at most once per session after repeated steady unmatched frames", () => {
    const state = newLanguageMismatchHintState()
    const jaLines = ["ピカチュウ", "HP 60", "SV2a 025/165"]

    for (let i = 1; i < LANGUAGE_MISMATCH_STREAK_THRESHOLD; i += 1) {
      expect(
        stepLanguageMismatchHint(state, { enabled: true, unmatchedSteady: true, lines: jaLines }),
      ).toBe(false)
      expect(state.active).toBe(false)
    }

    expect(
      stepLanguageMismatchHint(state, { enabled: true, unmatchedSteady: true, lines: jaLines }),
    ).toBe(true)
    expect(state.active).toBe(true)
    expect(state.shown).toBe(true)

    dismissLanguageMismatchHint(state)
    expect(state.active).toBe(false)

    for (let i = 0; i < LANGUAGE_MISMATCH_STREAK_THRESHOLD + 2; i += 1) {
      expect(
        stepLanguageMismatchHint(state, { enabled: true, unmatchedSteady: true, lines: jaLines }),
      ).toBe(false)
    }
    expect(state.active).toBe(false)
  })

  it("resets streak on non-steady frames or when disabled", () => {
    const state = newLanguageMismatchHintState()
    const jaLines = ["ピカチュウ", "HP 60"]

    expect(
      stepLanguageMismatchHint(state, { enabled: true, unmatchedSteady: true, lines: jaLines }),
    ).toBe(false)
    expect(
      stepLanguageMismatchHint(state, { enabled: true, unmatchedSteady: true, lines: jaLines }),
    ).toBe(false)
    expect(
      stepLanguageMismatchHint(state, { enabled: true, unmatchedSteady: false, lines: jaLines }),
    ).toBe(false)
    expect(state.streak).toBe(0)

    expect(
      stepLanguageMismatchHint(state, { enabled: true, unmatchedSteady: true, lines: jaLines }),
    ).toBe(false)
    expect(
      stepLanguageMismatchHint(state, { enabled: true, unmatchedSteady: true, lines: jaLines }),
    ).toBe(false)
    expect(
      stepLanguageMismatchHint(state, { enabled: false, unmatchedSteady: true, lines: jaLines }),
    ).toBe(false)
    expect(state.streak).toBe(0)
  })

  it("requires strong Chinese-specific Pokémon evidence and abstains on ambiguous negatives", () => {
    expect(hasStrongChinesePokemonEvidence(["基礎", "百變怪", "HP 60", "121/103"])).toBe(true)
    expect(hasStrongChinesePokemonEvidence(["基础", "百变怪", "HP 60", "121/103"])).toBe(true)
    expect(hasStrongChinesePokemonEvidence(["百變怪", "HP 60", "SV4aF 121/103"])).toBe(true)
    expect(hasStrongChinesePokemonEvidence(["百变怪", "HP 60", "CS4aC 121/103"])).toBe(true)
    expect(hasStrongChinesePokemonEvidence(["寶可夢", "訓練家"])).toBe(true)
    expect(hasStrongChinesePokemonEvidence(["宝可梦", "支援者"])).toBe(true)

    expect(hasStrongChinesePokemonEvidence(["百變怪", "HP 60", "121/103"])).toBe(false)
    expect(hasStrongChinesePokemonEvidence(["Пикачу", "121/103"])).toBe(false)
    expect(hasStrongChinesePokemonEvidence(["Пикачу", "基础", "HP 60"])).toBe(false)

    expect(hasStrongChinesePokemonEvidence(["百變怪"])).toBe(false)
    expect(hasStrongChinesePokemonEvidence(["121/103"])).toBe(false)
    expect(hasStrongChinesePokemonEvidence(["SV4aF 121/103"])).toBe(false)
    expect(hasStrongChinesePokemonEvidence(["進化", "HP 60", "025/165"])).toBe(false)
    expect(hasStrongChinesePokemonEvidence(["基本", "弱点", "HP 60"])).toBe(false)
    expect(hasStrongChinesePokemonEvidence(["ピカチュウ", "HP 60", "SV2a 025/165"])).toBe(false)
    expect(hasStrongChinesePokemonEvidence(["ピカチュウ", "基礎", "HP 60"])).toBe(false)
    expect(hasStrongChinesePokemonEvidence(["ピ基礎", "HP 60"])).toBe(false)
    expect(hasStrongChinesePokemonEvidence(["ピ基礎", "HP 60"])).toBe(false)
    expect(hasStrongChinesePokemonEvidence(["Ditto", "HP 60", "121/103"])).toBe(false)
    expect(hasStrongChinesePokemonEvidence(["Pikachu", "HP 60", "025/165"])).toBe(false)
  })

  it("triggers Chinese coming-soon hint at most once per session after repeated steady unmatched frames", () => {
    const state = newLanguageMismatchHintState()
    const zhLines = ["基礎", "百變怪", "HP 60", "SV4aF 121/103"]

    for (let i = 1; i < LANGUAGE_MISMATCH_STREAK_THRESHOLD; i += 1) {
      expect(
        stepChineseComingSoonHint(state, { enabled: true, unmatchedSteady: true, lines: zhLines }),
      ).toBe(false)
      expect(state.active).toBe(false)
    }

    expect(
      stepChineseComingSoonHint(state, { enabled: true, unmatchedSteady: true, lines: zhLines }),
    ).toBe(true)
    expect(state.active).toBe(true)
    expect(state.shown).toBe(true)

    dismissLanguageMismatchHint(state)
    expect(state.active).toBe(false)

    for (let i = 0; i < LANGUAGE_MISMATCH_STREAK_THRESHOLD + 2; i += 1) {
      expect(
        stepChineseComingSoonHint(state, { enabled: true, unmatchedSteady: true, lines: zhLines }),
      ).toBe(false)
    }
    expect(state.active).toBe(false)
  })

  it("resets Chinese hint streak on non-steady frames, ambiguous frames, or when disabled", () => {
    const state = newLanguageMismatchHintState()
    const zhLines = ["基礎", "百變怪", "HP 60", "121/103"]

    expect(
      stepChineseComingSoonHint(state, { enabled: true, unmatchedSteady: true, lines: zhLines }),
    ).toBe(false)
    expect(
      stepChineseComingSoonHint(state, {
        enabled: true,
        unmatchedSteady: true,
        lines: ["百變怪", "HP 60", "121/103"],
      }),
    ).toBe(false)
    expect(state.streak).toBe(0)

    expect(
      stepChineseComingSoonHint(state, { enabled: true, unmatchedSteady: true, lines: zhLines }),
    ).toBe(false)
    expect(
      stepChineseComingSoonHint(state, { enabled: true, unmatchedSteady: false, lines: zhLines }),
    ).toBe(false)
    expect(state.streak).toBe(0)

    expect(
      stepChineseComingSoonHint(state, { enabled: true, unmatchedSteady: true, lines: zhLines }),
    ).toBe(false)
    expect(
      stepChineseComingSoonHint(state, { enabled: false, unmatchedSteady: true, lines: zhLines }),
    ).toBe(false)
    expect(state.streak).toBe(0)
  })
})
