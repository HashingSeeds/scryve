const NAME_CHARACTERS = /[^\p{L}\p{N}\s'’,:!.&-]/gu
const MANA_COSTS = /\{[^}]*\}/gu
const MANA_COSTS_AND_NUMBERS = /\{[^}]*\}|(?<![\p{L}\p{N}])\p{N}+(?![\p{L}\p{N}])/gu
const TRAILING_MANA_NUMBER = /\s+\d{1,2}$/
const SET_CODE_LINE = /^(?:\p{Lu}{1,3}\s*)+$/u
// why: denominator needs 2+ digits or a leading zero (e.g. 001/001) so creature power/toughness like 2/3 or 4/4 never parses as a collector ratio.
const COLLECTOR_RATIO = /\b0*([1-9]\d{0,3}[a-z]?)\s*\/\s*(0+[1-9]\d{0,3}|[1-9]\d{1,3})\b/i
// why: Pokémon Trainer/Galarian Gallery & Shiny Vault subsets print alphanumeric ratios like TG01/TG30, GG01/GG70, SV001/SV122.
const POKEMON_SUBSET_RATIO = /\b((?:TG|GG|SV|SH|RC)\d{1,3})\s*\/\s*(?:TG|GG|SV|SH|RC)?(\d{2,3})\b/i
const POKEMON_PROMO_NUMBER = /\b((?:SWSH|SVP|SM|XY|BW|DP|HGSS)\s*\d{2,4})\b/i
const POKEMON_STAGE_PREFIX =
  /^(?:BASIC|STAGE\s*[12]|RESTORED|VMAX|VSTAR|TRAINER|ITEM|SUPPORTER|STADIUM|POK[EÉ]MON\s+TOOL|ACE\s+SPEC|TECHNICAL\s+MACHINE|SPECIAL\s+ENERGY|BASIC\s+ENERGY)\b\s*/i
const POKEMON_HP_NOISE = /\b(?:HP\s*\d{2,3}|\d{2,3}\s*HP)\b/gi
// why: Yu-Gi-Oh! set codes pair a set prefix containing at least one letter with an optional region infix and card number (e.g. RA01-EN008, LOB-001, 25TH-EN001); requiring a letter in the prefix prevents matching copyright years like 1996-2020.
const YGO_SET_CODE =
  /\b((?=[A-Z0-9]*[A-Z])[A-Z0-9]{2,5})-((?:EN|E|DE|FR|IT|PT|SP|JP|KR|AE|TC)?[A-Z]{0,2}\d{2,4}[A-Z]?)\b/
const YGO_PASSCODE = /\b(\d{8})\b/
const YGO_FIRST_EDITION = /\b1ST\s+EDITION\b/i
const TOKEN_COLLECTOR_RATIO = /\b0*[1-9]\d{0,3}\s*\/\s*(?:0+[1-9]\d{0,3}|[1-9]\d{1,3})\s+T\b/
const TOKEN_COLLECTOR_LINE = /^(?:T\s+0*\d{2,4}|0*\d{2,4}\s+T)\b/
// why: single source of truth for both JS collector-strip parsing and native foil-star detection, so new TCG languages ship via OTA without a native rebuild.
export const COLLECTOR_LANGUAGES = [
  "EN",
  "JA",
  "JP",
  "FR",
  "DE",
  "IT",
  "ES",
  "PT",
  "KO",
  "RU",
  "ZHS",
  "ZHT",
  "PH",
  "QYA",
  "GRC",
  "LA",
  "SA",
  "HE",
] as const
const LANG_PATTERN = [...COLLECTOR_LANGUAGES]
  .sort((a, b) => b.length - a.length || a.localeCompare(b))
  .join("|")
const SET_AND_LANG = new RegExp(`\\b([A-Z0-9]{3,5})\\s*[•·★*.-]?\\s*(${LANG_PATTERN})\\b`)
const SET_AND_GLUED_LANG = new RegExp(`\\b([A-Z0-9]{3,5})\\s+[•·★*.-]?(${LANG_PATTERN})(?=[A-Z])`)
const STANDALONE_SET_TOKEN = /\b([A-Z][A-Z0-9]{2,4})\b/g
const SET_AND_NUMBER = new RegExp(
  `\\b([A-Z][A-Z0-9]{2,4})\\b(?:\\s*[•·★*.-]?\\s*(?:${LANG_PATTERN}|[CURMSLTBP]))?\\s*[•·★*.#/-]?\\s*0*([1-9]\\d{0,3}[a-zA-Z]?)\\b`,
)
const COPYRIGHT_TAIL = /[©®].*$/
const STANDALONE_COLLECTOR = /\b(0\d{2,3}[a-z]?)\b/i
// why: 2020-2022 cards print an unpadded number ("505") on its own line above the set code.
const BARE_COLLECTOR_LINE = /^([1-9]\d{0,3}[a-z]?)(?:\s+[CURMSLTBP])?$/i
const FOIL_STAR = /[★☆]/
const IGNORED_SET_TOKENS = new Set<string>([
  "TM",
  "WOTC",
  "LLC",
  "INC",
  "USA",
  "CBS",
  "THE",
  "AND",
  "FOR",
  "ALL",
  ...COLLECTOR_LANGUAGES,
])
export const NAME_LINES_FROM_CARD_TOP = 2

export type CollectorHint = {
  setCode?: string
  candidateSetCodes?: string[]
  collectorNumber?: string
  collectorDenominator?: string
  passcode?: string
  language?: string
  isFoilStar?: boolean
  isFirstEdition?: boolean
  isToken?: boolean
  // why: set by scanHintForCard from the card's own printings, since only those say which artist names are real.
  artist?: string
}

export type CollectorScanProfile = "magic" | "pokemon_tcg" | "yugioh"

export function collectorHintFromCardBottom(
  blocks: readonly string[],
  profile: CollectorScanProfile = "magic",
): CollectorHint {
  const raw = blocks
    .flatMap((block) => block.split("\n"))
    .map((line) => line.trim())
    .filter(Boolean)
  if (raw.length === 0) return {}

  const joined = raw.join("\n")
  if (profile === "yugioh") {
    let setCode: string | undefined
    let collectorNumber: string | undefined
    let passcode: string | undefined
    const isFirstEdition = YGO_FIRST_EDITION.test(joined) || undefined
    for (const line of raw) {
      const cleaned = line.replace(COPYRIGHT_TAIL, "").trim()
      if (!cleaned) continue
      if (!setCode) {
        const ygoSet = YGO_SET_CODE.exec(cleaned)
        if (ygoSet) {
          setCode = ygoSet[1].toLowerCase()
          collectorNumber = ygoSet[0].toLowerCase()
        }
      }
      if (!passcode) {
        const code = YGO_PASSCODE.exec(cleaned)
        if (code) passcode = code[1].replace(/^0+/, "") || "0"
      }
    }
    return {
      ...(setCode ? { setCode } : {}),
      ...(collectorNumber ? { collectorNumber } : {}),
      ...(passcode ? { passcode } : {}),
      ...(isFirstEdition ? { isFirstEdition } : {}),
    }
  }
  let setCode: string | undefined
  const candidateSetCodes = new Set<string>()
  let collectorNumber: string | undefined
  let collectorDenominator: string | undefined
  let language: string | undefined
  const isFoilStar = profile === "magic" ? FOIL_STAR.test(joined) || undefined : undefined
  let isToken: true | undefined

  for (const line of raw) {
    if (
      profile === "magic" &&
      (TOKEN_COLLECTOR_RATIO.test(line) || TOKEN_COLLECTOR_LINE.test(line))
    ) {
      isToken = true
    }
    if (profile === "pokemon_tcg" && !collectorNumber) {
      const subset = POKEMON_SUBSET_RATIO.exec(line)
      if (subset) {
        collectorNumber = subset[1].toLowerCase()
        collectorDenominator = subset[2].replace(/^0+/, "").toLowerCase()
      } else {
        const promo = POKEMON_PROMO_NUMBER.exec(line)
        if (promo) collectorNumber = promo[1].replace(/\s+/g, "").toLowerCase()
      }
    }
    const ratio = COLLECTOR_RATIO.exec(line)
    if (ratio && !collectorNumber) {
      collectorNumber = ratio[1].toLowerCase()
      if (profile === "pokemon_tcg")
        collectorDenominator = ratio[2].replace(/^0+/, "").toLowerCase()
    }

    // why: matching original uppercase avoids treating lowercase English rules text ("will defend", "stop it", "cards from") as set/language codes.
    const setLang = SET_AND_LANG.exec(line) ?? SET_AND_GLUED_LANG.exec(line)
    if (setLang && !IGNORED_SET_TOKENS.has(setLang[1])) {
      setCode ??= setLang[1].toLowerCase()
      language ??= setLang[2].toLowerCase()
    }

    const cleanedForTokens = line.replace(COPYRIGHT_TAIL, "").trim()
    for (const tokenMatch of cleanedForTokens.matchAll(STANDALONE_SET_TOKEN)) {
      const token = tokenMatch[1]
      if (!IGNORED_SET_TOKENS.has(token)) {
        candidateSetCodes.add(token.toLowerCase())
      }
    }
  }

  if (!setCode || !collectorNumber) {
    for (const line of raw) {
      const cleaned = line.replace(COPYRIGHT_TAIL, "").trim()
      if (!cleaned) continue
      const pair = SET_AND_NUMBER.exec(cleaned)
      if (pair && !IGNORED_SET_TOKENS.has(pair[1])) {
        setCode ??= pair[1].toLowerCase()
        collectorNumber ??= pair[2].toLowerCase()
      }
      if (!collectorNumber) {
        const padded = STANDALONE_COLLECTOR.exec(cleaned)
        if (padded) collectorNumber = padded[1].replace(/^0+/, "").toLowerCase()
      }
    }
  }

  if (!collectorNumber && setCode)
    for (const line of raw) {
      const bare = BARE_COLLECTOR_LINE.exec(line.replace(COPYRIGHT_TAIL, "").trim())
      if (bare) {
        collectorNumber = bare[1].toLowerCase()
        break
      }
    }

  return {
    ...(setCode ? { setCode } : {}),
    ...(!setCode && candidateSetCodes.size > 0
      ? { candidateSetCodes: Array.from(candidateSetCodes) }
      : {}),
    ...(collectorNumber ? { collectorNumber } : {}),
    ...(collectorDenominator ? { collectorDenominator } : {}),
    ...(language ? { language } : {}),
    ...(isFoilStar ? { isFoilStar } : {}),
    ...(isToken ? { isToken } : {}),
  }
}

function cleanNameLine(line: string, pattern: RegExp) {
  return line.replace(pattern, " ").replace(NAME_CHARACTERS, " ").replace(/\s+/g, " ").trim()
}

function looksLikeTitleText(line: string, minLetterShare: number) {
  const letters = line.match(/\p{L}/gu)?.length ?? 0
  if (letters < 3 || letters / line.length < minLetterShare || line.length > 60) return false
  return !SET_CODE_LINE.test(line)
}

function stripPokemonTitleNoise(line: string): string {
  let cleaned = line.replace(POKEMON_HP_NOISE, " ").trim()
  // why: Pokémon cards print a stage/trainer badge ("BASIC", "STAGE 2", "TRAINER", "SUPPORTER") to the left of or above the card name, while keeping suffixes like "ex", "V", "VSTAR", "VMAX", "GX" inside the name.
  let previous = ""
  while (cleaned !== previous) {
    previous = cleaned
    cleaned = cleaned.replace(POKEMON_STAGE_PREFIX, "").trim()
  }
  return cleaned
}

/**
 * why: titles like "Earth, Sector 001" contain real digits that stripping mana costs would erase,
 * so matching tries the digit-preserving reading before the number-stripped fallback.
 */
export function cardTitleVariants(line: string, profile: CollectorScanProfile = "magic"): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const push = (candidate: string, minLetterShare: number) => {
    const key = candidate.toLowerCase()
    if (!looksLikeTitleText(candidate, minLetterShare) || seen.has(key)) return
    seen.add(key)
    out.push(candidate)
  }
  if (profile === "pokemon_tcg") {
    const pokemonClean = cleanNameLine(stripPokemonTitleNoise(line), MANA_COSTS)
    if (pokemonClean) {
      push(pokemonClean, 0.45)
      const withoutTrailing = pokemonClean.replace(/\s+\d{1,3}$/, "").trim()
      if (withoutTrailing !== pokemonClean) push(withoutTrailing, 0.5)
    }
  }
  const withDigits = cleanNameLine(line, MANA_COSTS)
  if (/\d/.test(withDigits)) {
    push(withDigits, 0.45)
    const withoutTrailingMana = withDigits.replace(TRAILING_MANA_NUMBER, "").trim()
    if (withoutTrailingMana !== withDigits) push(withoutTrailingMana, 0.5)
  }
  push(cleanNameLine(line, MANA_COSTS_AND_NUMBERS), 0.6)
  return out
}

export function cardTextLinesTopFirst(blocks: string[]): string[] {
  const seen = new Set<string>()
  return blocks
    .flatMap((block) => block.split("\n"))
    .map((line) => cleanNameLine(line, MANA_COSTS_AND_NUMBERS))
    .filter((line) => {
      const key = line.toLowerCase()
      if (!looksLikeTitleText(line, 0.6) || seen.has(key)) return false
      seen.add(key)
      return true
    })
}
