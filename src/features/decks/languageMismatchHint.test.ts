import {
  dismissLanguageMismatchHint,
  hasStrongJapanesePokemonEvidence,
  LANGUAGE_MISMATCH_STREAK_THRESHOLD,
  newLanguageMismatchHintState,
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
})
