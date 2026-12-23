import type { CardScanOcrBand } from "./cardScan"

const CYRILLIC_OR_HANGUL = /[\u0400-\u04ff\uac00-\ud7af]/g
const KANA_CHARS = /[\u3041-\u3096\u30a1-\u30fa]/g
const HAS_KANA = /[\u3041-\u3096\u30a1-\u30fa]/
const HAN_CHARS = /[\u4e00-\u9fff]/g
const JA_SET_CODE = /\b(?:sv|sm|xy|bw|s|m)\d{1,2}[a-z]?\b/i
const ZH_SET_CODE = /\b(?:csm?\d+[a-z]?c?|csv\d+[a-z]?c?|cbb\d+c?|(?:sv|sm|s)\d{1,2}[a-z]?f)\b/i
const COLLECTOR_FRACTION = /\b\d{1,3}\s*\/\s*\d{2,3}\b/
const POKEMON_HP = /\bHP\s*\d{2,3}\b/i
const POKEMON_JA_TERMS =
  /たね|進化|トレーナーズ|グッズ|サポート|スタジアム|エネルギー|ワザ|弱点|抵抗力|にげる|基本/
const POKEMON_ZH_TERMS =
  /基础|基礎|进化|宝可梦|寶可夢|训练家|訓練家|物品|支援者|竞技场|競技場|能量|撤退|招式|阶段|階段|基本能量/

const MAX_CYRILLIC_OR_HANGUL = 2
const MIN_KANA_CHARS = 2
const MIN_HAN_CHARS = 2
export const LANGUAGE_MISMATCH_STREAK_THRESHOLD = 3
export const CJK_PROBE_UNMATCHED_STREAK = 2
export const CJK_PROBE_EMPTY_CLEAR_STREAK = 2
export const POKEMON_JA_OCR_LANGUAGES = ["ja-JP", "en-US"] as const
export const POKEMON_CJK_PROBE_LANGUAGES = ["ja-JP", "zh-Hans", "zh-Hant", "en-US"] as const

export interface CjkOcrProbeState {
  unmatchedStreak: number
  emptyStreak: number
  active: boolean
}

export function newCjkOcrProbeState(): CjkOcrProbeState {
  return { unmatchedStreak: 0, emptyStreak: 0, active: false }
}

export function resetCjkOcrProbe(state: CjkOcrProbeState) {
  state.unmatchedStreak = 0
  state.emptyStreak = 0
  state.active = false
}

export function stepCjkOcrProbe(
  state: CjkOcrProbeState,
  input: {
    enabled: boolean
    frame: "unmatched" | "empty" | "matched"
  },
): boolean {
  if (!input.enabled || input.frame === "matched") {
    resetCjkOcrProbe(state)
    return false
  }
  if (input.frame === "unmatched") {
    state.emptyStreak = 0
    if (state.active) return true
    state.unmatchedStreak += 1
    if (state.unmatchedStreak >= CJK_PROBE_UNMATCHED_STREAK) {
      state.active = true
    }
    return state.active
  }
  state.unmatchedStreak = 0
  if (!state.active) return false
  state.emptyStreak += 1
  if (state.emptyStreak >= CJK_PROBE_EMPTY_CLEAR_STREAK) {
    resetCjkOcrProbe(state)
  }
  return state.active
}

export function applyPokemonScanBandLanguages(
  bands: readonly CardScanOcrBand[],
  options: {
    platform: string
    pokemonLanguageMode: boolean
    supportsJaCatalog: boolean
    pokemonJaAvailable: boolean
    pokemonScanLanguage: "en" | "ja"
    probeCjk: boolean
  },
): readonly CardScanOcrBand[] {
  if (bands.length === 0) return bands
  if (options.platform === "ios" && options.pokemonLanguageMode && options.probeCjk) {
    return bands.map((band, index) => ({
      ...band,
      ...(index === 0 ? { level: "accurate" as const, fallback: false } : {}),
      languages: POKEMON_CJK_PROBE_LANGUAGES,
    }))
  }
  const includeJaLanguages =
    (options.platform === "ios" && options.pokemonLanguageMode) ||
    (options.supportsJaCatalog &&
      options.pokemonJaAvailable &&
      options.pokemonScanLanguage === "ja")
  if (includeJaLanguages) {
    return [
      {
        ...bands[0],
        ...(options.pokemonScanLanguage === "ja"
          ? { level: "accurate" as const, fallback: false }
          : {}),
        languages: POKEMON_JA_OCR_LANGUAGES,
      },
      ...bands.slice(1),
    ]
  }
  return bands
}

export interface LanguageMismatchHintState {
  streak: number
  shown: boolean
  active: boolean
}

export function newLanguageMismatchHintState(): LanguageMismatchHintState {
  return { streak: 0, shown: false, active: false }
}

export function hasStrongJapanesePokemonEvidence(lines: readonly string[]): boolean {
  if (lines.length === 0) return false
  let kanaCount = 0
  let hasStructuralCue = false
  for (const line of lines) {
    if ((line.match(CYRILLIC_OR_HANGUL)?.length ?? 0) > MAX_CYRILLIC_OR_HANGUL) {
      return false
    }
    kanaCount += line.match(KANA_CHARS)?.length ?? 0
    if (
      !hasStructuralCue &&
      (JA_SET_CODE.test(line) ||
        COLLECTOR_FRACTION.test(line) ||
        POKEMON_HP.test(line) ||
        POKEMON_JA_TERMS.test(line))
    ) {
      hasStructuralCue = true
    }
  }
  return kanaCount >= MIN_KANA_CHARS && hasStructuralCue
}

export function stepLanguageMismatchHint(
  state: LanguageMismatchHintState,
  input: {
    enabled: boolean
    unmatchedSteady: boolean
    lines: readonly string[]
  },
): boolean {
  if (!input.enabled) {
    state.streak = 0
    state.active = false
    return false
  }
  if (state.shown) return false
  if (!input.unmatchedSteady) {
    state.streak = 0
    return false
  }
  if (!hasStrongJapanesePokemonEvidence(input.lines)) {
    state.streak = 0
    return false
  }
  state.streak += 1
  if (state.streak < LANGUAGE_MISMATCH_STREAK_THRESHOLD) return false
  state.shown = true
  state.active = true
  return true
}

export function hasStrongChinesePokemonEvidence(lines: readonly string[]): boolean {
  if (lines.length === 0) return false
  let hanCount = 0
  let hasChineseSpecificCue = false
  let hasPokemonStructure = false
  for (const line of lines) {
    if ((line.match(CYRILLIC_OR_HANGUL)?.length ?? 0) > MAX_CYRILLIC_OR_HANGUL) {
      return false
    }
    if (HAS_KANA.test(line)) {
      return false
    }
    hanCount += line.match(HAN_CHARS)?.length ?? 0
    const zhTerm = POKEMON_ZH_TERMS.test(line)
    const zhSet = ZH_SET_CODE.test(line)
    if (zhTerm || zhSet) {
      hasChineseSpecificCue = true
      hasPokemonStructure = true
    } else if (!hasPokemonStructure && (COLLECTOR_FRACTION.test(line) || POKEMON_HP.test(line))) {
      hasPokemonStructure = true
    }
  }
  return hanCount >= MIN_HAN_CHARS && hasChineseSpecificCue && hasPokemonStructure
}

export function stepChineseComingSoonHint(
  state: LanguageMismatchHintState,
  input: {
    enabled: boolean
    unmatchedSteady: boolean
    lines: readonly string[]
  },
): boolean {
  if (!input.enabled) {
    state.streak = 0
    state.active = false
    return false
  }
  if (state.shown) return false
  if (!input.unmatchedSteady) {
    state.streak = 0
    return false
  }
  if (!hasStrongChinesePokemonEvidence(input.lines)) {
    state.streak = 0
    return false
  }
  state.streak += 1
  if (state.streak < LANGUAGE_MISMATCH_STREAK_THRESHOLD) return false
  state.shown = true
  state.active = true
  return true
}

export function dismissLanguageMismatchHint(state: LanguageMismatchHintState) {
  state.active = false
}
