import { BORDER_REGIONS, type CardBorder, type CardScanColorRegion } from "./cardBorder"

const NAME_CHARACTERS = /[^\p{L}\p{N}\s'’,:!.&-]/gu
const MANA_COSTS = /\{[^}]*\}/gu
const MANA_COSTS_AND_NUMBERS = /\{[^}]*\}|(?<![\p{L}\p{N}])\p{N}+(?![\p{L}\p{N}])/gu
const TRAILING_MANA_NUMBER = /\s+\d{1,2}$/
// why: requires whitespace between short uppercase tokens ("FDN EN", "CMM") so all-caps card titles ("ELEMENTAL HERO DARKBRIGHT", "TOON DARK MAGICIAN GIRL") are not rejected.
const SET_CODE_LINE = /^\p{Lu}{1,3}(?:\s+\p{Lu}{1,3})*$/u
// why: denominator needs 2+ digits or a leading zero (e.g. 001/001) so creature power/toughness like 2/3 or 4/4 never parses as a collector ratio.
const COLLECTOR_RATIO = /\b0*([1-9]\d{0,3}[a-z]?)\s*\/\s*(0+[1-9]\d{0,3}|[1-9]\d{1,3})\b/i
// why: on dark/foil Pokémon cards Vision often reads leading "0" as "O" (e.g. "O60/189", "O25/091").
const POKEMON_COLLECTOR_RATIO =
  /\b[0oO]*([1-9]\d{0,3}[a-z]?)\s*\/\s*([0oO]+[1-9]\d{0,3}|[1-9]\d{1,3})\b/i
// why: when foil glare collapses the denominator into zeros ("112/00" for "112/114"), the 2-4 digit numerator still identifies the printing.
const POKEMON_NUMERATOR_ZERO_DENOM = /\b[0oO]*([1-9]\d{1,3}[a-z]?)\s*\/\s*[0oO]{2,3}\b/i
// why: when foil glare garbles the numerator ("Froco/189") the set total after "/" still narrows the printing.
const POKEMON_DENOMINATOR_ONLY = /\/\s*([0oO]*[1-9]\d{1,2})\b/
// why: Pokémon Trainer/Galarian Gallery & Shiny Vault subsets print alphanumeric ratios like TG01/TG30, GG01/GG70, SV001/SV122.
const POKEMON_SUBSET_RATIO = /\b((?:TG|GG|SV|SH|RC)\d{1,3})\s*\/\s*(?:TG|GG|SV|SH|RC)?(\d{2,3})\b/i
const POKEMON_PROMO_NUMBER = /\b((?:SWSH|SVP|SM|XY|BW|DP|HGSS)\s*\d{2,4})\b/i
const POKEMON_NOISY_PROMO_SET = /\b(SVP|MEP)(?=[A-Z0-9]{1,3}\b)/
const POKEMON_STAGE_PREFIX =
  /^(?:BASIC|STAGE\s*[12]|RESTORED|VMAX|VSTAR|TRAINER|ITEM|SUPPORTER|STADIUM|POK[EÉ]MON\s+TOOL|ACE\s+SPEC|TECHNICAL\s+MACHINE|SPECIAL\s+ENERGY|BASIC\s+ENERGY)\b\s*/i
const POKEMON_MEGA_PREFIX = /^MEGA\s+(?=M\s*[A-Z])/i
// why: XY Mega and EX cards tightly kern "M" and "EX"/"GX"/"V" against the Pokémon name ("MGardevoirEX"), which Vision reads without spaces.
const POKEMON_GLUED_MEGA = /^M([A-Z][a-z]{2,})/
const POKEMON_GLUED_SUFFIX = /([a-z])(VMAX|VSTAR|EX|GX|V)\b/g
const POKEMON_HP_NOISE = /\b(?:HP\s*\d{2,3}|\d{2,3}\s*HP)\b/gi
const POKEMON_GARBLED_BASIC_ENERGY = /^basic\s+\S{1,2}\s+energy(?:\s+\d{1,3})?$/i
const POKEMON_GARBLED_SINGLE_CHAR_ENERGY = /^(?!r\s)\S\s+energy(?:\s+\d{1,3})?$/i
const POKEMON_ILLUSTRATOR = /\bIllus\.?\s+([A-Za-z0-9][A-Za-z0-9 .'-]{1,40})/i
const COPYRIGHT_YEAR = /[©®]\s*((?:19|20)\d{2})\b/
// why: Vision often reads "©" as "0", "O", "C", or "B" before Pokémon's bottom copyright line ("02022 Poke", "B2022 Pokémon").
const POKEMON_COPYRIGHT_YEAR =
  /(?:[©®0oObBcC]\s*)?((?:19|20)\d{2})\s+(?:pok[eé]|nintendo|creatures|game\s+freak)/i
const POKEMON_RULE_BOX_PATTERNS: readonly [
  suffix: "ex" | "v" | "vmax" | "vstar" | "gx",
  pattern: RegExp,
][] = [
  ["vstar", /\bvstar\s+rul|\bpok[eé]mon\s+vstar\s+is\s+knocked/i],
  ["vmax", /\bvmax\s+rul|\bpok[eé]mon\s+vmax\s+is\s+knocked/i],
  ["gx", /\bpok[eé]mon[\s-]*gx\s+rul|when\s+(?:a|your)\s+pok[eé]mon[\s-]*gx\b/i],
  [
    "ex",
    /pok[eé]mon[\s.:-]*ex\s*rul|p[a-z0-9*•-]{2,8}ex\s*rul[e61l]|when\s+(?:a|your)\s+pok[eé]mon[\s.:-]*ex\b/i,
  ],
  ["v", /\bpok[eé]mon\s+v\s+rul|when\s+your\s+pok[eé]mon\s+v\s+is\s+knocked/i],
]
// why: Yu-Gi-Oh! set codes pair a set prefix containing at least one letter with an optional region infix and card number (e.g. RA01-EN008, LOB-001, 25TH-EN001); requiring a letter in the prefix prevents matching copyright years like 1996-2020.
const YGO_SET_CODE =
  /\b((?=[A-Z0-9]*[A-Z])[A-Z0-9]{2,5})-((?:EN|E|DE|FR|IT|PT|SP|JP|KR|AE|TC)?[A-Z]{0,2}\d{2,4}[A-Z]?)\b/
const YGO_PASSCODE = /\b([0-9oO]{8})\b/
const YGO_FIRST_EDITION = /\b[1lI](?:ST|\*)\s*EDITION\b/i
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
const SET_AND_LANG = new RegExp(
  `\\b([A-Z0-9]{3,5})(?:\\s+[•·★*.-]?\\s*|\\s*[•·★*.-]\\s*)(${LANG_PATTERN})\\b`,
)
const SET_AND_GLUED_LANG = new RegExp(`\\b([A-Z0-9]{3,5})\\s+[•·★*.-](${LANG_PATTERN})(?=[A-Z])`)
// why: Pokémon SV set boxes ("SVP EN", "PAF EN") can glue into "SVPEN 198" or "PAFEN 025/091" when OCR misses the 1px divider; requiring a 3-char set prefix and a following number (or standalone EN) prevents matching uppercase words like "RULES" as "RUL"+"ES".
const POKEMON_GLUED_SET_LANG = new RegExp(
  `\\b([A-Z][A-Z0-9]{2})(?:(EN)(?=\\s+\\d|$)|(${LANG_PATTERN})(?=\\s+\\d))`,
)
const POKEMON_PROMO_SET_LINE = /^(?:sve|svp|mep|swsh|sm|xy|bw|dp|hgss)$/i
const POKEMON_MERGED_SVE_EN = /\b(SVE)N(?=\s+\d|$)/
// why: Vision often reads the left border of the inverted SVE pill as "I", "(", "[", "¡", or "-", and corrupts the boxed "EN" tag into 1-2 stray glyphs ("SVEIN", "SVE IN", "SVEB", "SVEM", "SVE øN") or glues the zero-padded collector number ("SVEN002", "SVEBI002").
const POKEMON_SVE_LEADING_BORDER = /(?:^|(?<=\s))[I([¡-](?=SVE(?:$|\s|[^\s\d]|0\d{2}\b))/g
const POKEMON_NOISY_SVE_PILL =
  /\bSVE(?:\s+[^\s\d]{1,2}[:)\]|]?|[^\s\d]{1,2}[:)\]|]?)(?:\s*(?:1)?(0\d{2})\b)?(?=$|\s)/
const POKEMON_SVE_PADDED_NUMBER = /^(?:-\s*)?(?:1(0[0-2]\d)|(0\d{2}))(?:\s*[★☆*•·+.,-].*)?$/
const POKEMON_BARE_PROMO_NUMBER = /^0*([1-9]\d{0,3})(?:\s*[★☆*•·+.,-].*|\s+[CURMSLTBP])?$/i
const STANDALONE_SET_TOKEN = /\b([A-Z][A-Z0-9]{2,4})\b/g
const POKEMON_JA_SET_TOKEN = /\b((?:sv|sm|xy|bw|s|m)\d{1,2}[a-z]?)\b/gi
const SET_AND_NUMBER = new RegExp(
  `\\b([A-Z][A-Z0-9]{2,4})\\b(?:\\s*[•·★*.-]?\\s*(?:${LANG_PATTERN}|[CURMSLTBP]))?\\s*[•·★*.#/-]?\\s*0*([1-9]\\d{0,3}[a-zA-Z]?)\\b`,
)
const COPYRIGHT_TAIL = /[©®].*$/
const WOTC_COPYRIGHT_NOISE = /\b(?:[©®0oObBcC]\s*)?(?:19|20)\d{2}\s+(?:wizards|wotc)\b.*$/i
const POKEMON_COPYRIGHT_NOISE =
  /\b(?:[©®0oObBcC]?(?:19|20)\d{2}\s+)?(?:pok[eé]mon|nintendo|creatures|game\s+freak)\b.*$/i
const STANDALONE_COLLECTOR = /\b(0\d{2,3}[a-z]?)\b/i
const BARE_COLLECTOR_LINE = /^([1-9]\d{0,3}[a-z]?)(?:\s+[CURMSLTBP])?$/i
const RARITY_PREFIXED_COLLECTOR = /^[CURMSLTBP]\s+0*([1-9]\d{0,3}[a-z]?)\b/i
const FOIL_STAR = /[★☆]/
const MAGIC_UNNUMBERED_YEAR = /(199[5-8])\s*W[il1]z/i
const LAND_TAP_WORDS = /\bTap\s*to\s*add/i
const LAND_TAP_SYMBOL = /[:;]\s*Add\b/i
const LAND_ONE_LINE = /(?<!\bto\s*)\bAdd\b.*\byour\b/i
const LAND_SECOND_LINE = /^\W*your\s+ma/i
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
  "GAME",
  "FREAK",
  "ILLUS",
  ...COLLECTOR_LANGUAGES,
])
export const NAME_LINES_FROM_CARD_TOP = 2
const TOKEN_TYPE_LINE =
  /\bToken\s+(?:Legendary|Snow|Basic|Artifact|Creature|Enchantment|Land|Planeswalker)\b|^\W*Emblem\b(?!\s+[a-z])/

export function printsTokenTypeLine(lines: readonly string[]): boolean {
  return lines.some((line) => TOKEN_TYPE_LINE.test(line))
}

const MAGIC_RARITY = /\d\/\d+\s*[CURMLSP]\b|^\W*[CURMLSP]\s+\d/

export function printsMagicRarity(lines: readonly string[]): boolean {
  return lines.some((line) => MAGIC_RARITY.test(line))
}

const GUNDAM_TOKEN_SIDE = /\bUNIT\W{0,3}TOKEN\b/

export function printsGundamTokenSide(lines: readonly string[]): boolean {
  return lines.some((line) => GUNDAM_TOKEN_SIDE.test(line))
}

const GUNDAM_TOKEN_CODE = /^T-\d{3}$/i

export function isGundamTokenCode(collectorNumber: string | undefined): boolean {
  return Boolean(collectorNumber && GUNDAM_TOKEN_CODE.test(collectorNumber))
}

export type CollectorHint = {
  setCode?: string
  candidateSetCodes?: string[]
  // why: a deck or box is mostly one set, so the scan session passes the sets its earlier reads backed (most recent first) for frames that read none.
  sessionSets?: string[]
  collectorNumber?: string
  collectorDenominator?: string
  passcode?: string
  language?: string
  copyrightYear?: number
  ruleBoxSuffix?: "ex" | "v" | "vmax" | "vstar" | "gx"
  isFoilStar?: boolean
  isFirstEdition?: boolean
  isToken?: boolean
  variantHint?: string
  // why: Revised prints its tap symbol text on two lines and every later early set on one; "tapSymbol" is a read too partial to tell.
  landWording?: "tapWords" | "tapSymbol" | "tapSymbolOneLine" | "tapSymbolTwoLines"
  border?: CardBorder
  // why: set by scanHintForCard from the card's own printings (Magic) or parsed from "Illus. <name>" (Pokémon).
  artist?: string
}

export type CollectorScanProfile =
  "magic" | "pokemon_tcg" | "yugioh" | "onepiece" | "gundam" | "lorcana"

export interface CardScanOcrBand {
  readonly top: number
  readonly bottom: number
  readonly level?: "fast" | "accurate"
  readonly fallback?: boolean
  readonly languages?: readonly string[]
}

export interface CardScanSpec {
  readonly profile: CollectorScanProfile
  readonly cardAspect: number
  readonly ocrBands: readonly CardScanOcrBand[]
  readonly androidOcrBands?: readonly CardScanOcrBand[]
  readonly landTextBand?: CardScanOcrBand
  readonly artBand?: CardScanOcrBand
  readonly colorRegions?: readonly CardScanColorRegion[]
  readonly stopWords: readonly string[]
  readonly exactStopWords?: readonly string[]
  readonly stopWordMinLength: number
  readonly stopWordSimilarity: number
  readonly extractHint: (lines: readonly string[]) => CollectorHint
  readonly titleVariants: (line: string) => string[]
  readonly titleAfterTypeLine?: boolean
  readonly codeNumberLength?: number
}

function splitNonEmptyLines(blocks: readonly string[]): string[] {
  return blocks
    .flatMap((block) => block.split("\n"))
    .map((line) => line.trim())
    .filter(Boolean)
}

function cleanNameLine(line: string, pattern: RegExp) {
  return line.replace(pattern, " ").replace(NAME_CHARACTERS, " ").replace(/\s+/g, " ").trim()
}

function looksLikeTitleText(line: string, minLetterShare: number) {
  const letters = line.match(/\p{L}/gu)?.length ?? 0
  if (letters < 3 || letters / line.length < minLetterShare || line.length > 60) return false
  return !SET_CODE_LINE.test(line)
}

function defaultTitleVariants(line: string, leading?: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const push = (candidate: string, minLetterShare: number) => {
    const key = candidate.toLowerCase()
    if (!looksLikeTitleText(candidate, minLetterShare) || seen.has(key)) return
    seen.add(key)
    out.push(candidate)
  }
  if (leading) {
    for (const candidate of leading) push(candidate, 0.45)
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

function stripPokemonTitleNoise(line: string): string {
  let cleaned = line.replace(POKEMON_HP_NOISE, " ").trim()
  // why: Pokémon cards print a stage/trainer badge ("BASIC", "STAGE 2", "TRAINER", "SUPPORTER") to the left of or above the card name, while keeping suffixes like "ex", "V", "VSTAR", "VMAX", "GX" inside the name.
  let previous = ""
  while (cleaned !== previous) {
    previous = cleaned
    cleaned = cleaned.replace(POKEMON_STAGE_PREFIX, "").replace(POKEMON_MEGA_PREFIX, "").trim()
  }
  cleaned = cleaned.replace(POKEMON_GLUED_MEGA, "M $1").replace(POKEMON_GLUED_SUFFIX, "$1 $2")
  return cleaned
}

// why: the land strip overlaps the bottom strip, so one frame can hold a complete read and a cut-off copy of it.
export function landWordingRead(lines: readonly string[]): CollectorHint["landWording"] {
  const reads = lines.map((line, index): CollectorHint["landWording"] => {
    if (LAND_TAP_WORDS.test(line)) return "tapWords"
    if (LAND_ONE_LINE.test(line)) return "tapSymbolOneLine"
    if (!LAND_TAP_SYMBOL.test(line)) return undefined
    return LAND_SECOND_LINE.test(lines[index + 1] ?? "") ? "tapSymbolTwoLines" : "tapSymbol"
  })
  return reads.findLast((read) => read && read !== "tapSymbol") ?? reads.find(Boolean)
}

function extractMagicHint(raw: readonly string[]): CollectorHint {
  const joined = raw.join("\n")
  let setCode: string | undefined
  const candidateSetCodes = new Set<string>()
  let collectorNumber: string | undefined
  let language: string | undefined
  const isFoilStar = FOIL_STAR.test(joined) || undefined
  const copyrightYear = Number(MAGIC_UNNUMBERED_YEAR.exec(joined)?.[1]) || undefined
  let isToken: true | undefined

  for (const line of raw) {
    if (TOKEN_COLLECTOR_RATIO.test(line) || TOKEN_COLLECTOR_LINE.test(line)) {
      isToken = true
    }
    const ratio = COLLECTOR_RATIO.exec(line)
    if (ratio && !collectorNumber) {
      collectorNumber = ratio[1].toLowerCase()
    }
    // why: matching original uppercase avoids treating lowercase English rules text ("will defend", "stop it", "cards from") as set/language codes; stripping copyright prevents matching "©... GAME FREAK" or "©... WOTC".
    const cleanedForTokens = line.replace(COPYRIGHT_TAIL, "").trim()
    const setLang = SET_AND_LANG.exec(cleanedForTokens) ?? SET_AND_GLUED_LANG.exec(cleanedForTokens)
    if (setLang && !IGNORED_SET_TOKENS.has(setLang[1])) {
      setCode ??= setLang[1].toLowerCase()
      language ??= setLang[2].toLowerCase()
    }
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

  if (!collectorNumber && setCode) {
    for (const line of raw) {
      const cleaned = line.replace(COPYRIGHT_TAIL, "").replace(WOTC_COPYRIGHT_NOISE, "").trim()
      const bare = BARE_COLLECTOR_LINE.exec(cleaned) ?? RARITY_PREFIXED_COLLECTOR.exec(cleaned)
      if (bare) {
        collectorNumber = bare[1].toLowerCase()
        break
      }
    }
  }

  return {
    ...(setCode ? { setCode } : {}),
    ...(!setCode && candidateSetCodes.size > 0
      ? { candidateSetCodes: Array.from(candidateSetCodes) }
      : {}),
    ...(collectorNumber ? { collectorNumber } : {}),
    ...(language ? { language } : {}),
    ...(copyrightYear ? { copyrightYear } : {}),
    ...(isFoilStar ? { isFoilStar } : {}),
    ...(isToken ? { isToken } : {}),
  }
}

function extractPokemonRuleBoxSuffix(joined: string): CollectorHint["ruleBoxSuffix"] {
  for (const [suffix, pattern] of POKEMON_RULE_BOX_PATTERNS) {
    if (pattern.test(joined)) return suffix
  }
  return undefined
}

function extractPokemonHint(raw: readonly string[]): CollectorHint {
  const joined = raw.join("\n")
  let setCode: string | undefined
  let noisySveSet = false
  const candidateSetCodes = new Set<string>()
  let collectorNumber: string | undefined
  let collectorDenominator: string | undefined
  let language: string | undefined
  let artist: string | undefined
  const yearMatch = COPYRIGHT_YEAR.exec(joined) ?? POKEMON_COPYRIGHT_YEAR.exec(joined)
  const copyrightYear = yearMatch ? Number(yearMatch[1]) : undefined
  const ruleBoxSuffix = extractPokemonRuleBoxSuffix(joined)

  for (const line of raw) {
    if (!artist) {
      const illus = POKEMON_ILLUSTRATOR.exec(line)
      if (illus) artist = illus[1].trim()
    }
    const cleaned = line
      .replace(COPYRIGHT_TAIL, "")
      .replace(POKEMON_COPYRIGHT_NOISE, "")
      .replace(POKEMON_SVE_LEADING_BORDER, "")
      .trim()
    if (!cleaned) continue
    if (!collectorNumber) {
      const subset = POKEMON_SUBSET_RATIO.exec(cleaned)
      if (subset) {
        collectorNumber = subset[1].toLowerCase()
        collectorDenominator = subset[2].replace(/^0+/, "").toLowerCase()
      } else {
        const promo = POKEMON_PROMO_NUMBER.exec(cleaned)
        if (promo) collectorNumber = promo[1].replace(/\s+/g, "").toLowerCase()
      }
    }
    const ratio = POKEMON_COLLECTOR_RATIO.exec(cleaned)
    if (ratio && !collectorNumber) {
      collectorNumber = ratio[1].toLowerCase()
      collectorDenominator = ratio[2].replace(/^[0oO]+/, "").toLowerCase()
    } else if (!collectorNumber) {
      const zeroDenom = POKEMON_NUMERATOR_ZERO_DENOM.exec(cleaned)
      if (zeroDenom) {
        collectorNumber = zeroDenom[1].toLowerCase()
      } else if (!collectorDenominator) {
        const denomOnly = POKEMON_DENOMINATOR_ONLY.exec(cleaned)
        const denomValue = denomOnly?.[1].replace(/^[0oO]+/, "")
        const denomNum = denomValue ? Number(denomValue) : 0
        if (denomValue && denomNum >= 10 && denomNum <= 500) {
          collectorDenominator = denomValue.toLowerCase()
        }
      }
    }
    const setLang = SET_AND_LANG.exec(cleaned) ?? POKEMON_GLUED_SET_LANG.exec(cleaned)
    const setLangCode = setLang?.[2] ?? setLang?.[3]
    if (setLang && setLangCode && !IGNORED_SET_TOKENS.has(setLang[1])) {
      setCode ??= setLang[1].toLowerCase()
      language ??= setLangCode.toLowerCase()
    } else if (POKEMON_MERGED_SVE_EN.test(cleaned)) {
      setCode ??= "sve"
      language ??= "en"
    }
    if (!setCode) {
      const promoSet = POKEMON_PROMO_SET_LINE.exec(cleaned)
      if (promoSet) setCode = promoSet[0].toLowerCase()
    }
    if ((!setCode || (setCode === "sve" && !collectorNumber)) && !collectorDenominator) {
      const noisySve = POKEMON_NOISY_SVE_PILL.exec(cleaned)
      if (noisySve) {
        if (!setCode) {
          setCode = "sve"
          noisySveSet = true
        }
        const normalized = noisySve[1]?.replace(/^0+/, "").toLowerCase()
        if (!collectorNumber && normalized) {
          collectorNumber = normalized
        }
      }
    }
    if (!setCode) {
      const noisyPromo = POKEMON_NOISY_PROMO_SET.exec(cleaned)
      if (noisyPromo) candidateSetCodes.add(noisyPromo[1].toLowerCase())
    }
    if (!collectorNumber) {
      // why: Scarlet & Violet Black Star Promos print "SVP EN 198" (or glued "SVPEN 198") without a denominator; Basic Energy prints "SVE EN 002" (or merged "SVEN 002").
      const normalized = cleaned
        .replace(POKEMON_GLUED_SET_LANG, (_, set, en, other) => `${set} ${en ?? other}`)
        .replace(POKEMON_MERGED_SVE_EN, "$1 EN")
      const pair = SET_AND_NUMBER.exec(normalized)
      if (pair && !IGNORED_SET_TOKENS.has(pair[1])) {
        setCode ??= pair[1].toLowerCase()
        collectorNumber = pair[2].toLowerCase()
      }
    }
    for (const tokenMatch of cleaned.matchAll(STANDALONE_SET_TOKEN)) {
      const token = tokenMatch[1]
      if (!IGNORED_SET_TOKENS.has(token)) {
        candidateSetCodes.add(token.toLowerCase())
      }
    }
    for (const tokenMatch of cleaned.matchAll(POKEMON_JA_SET_TOKEN)) {
      candidateSetCodes.add(tokenMatch[1].toLowerCase())
    }
  }

  if (noisySveSet && collectorDenominator) {
    setCode = undefined
  }

  if (!collectorNumber && setCode) {
    if (setCode === "sve") {
      for (const line of raw) {
        const cleaned = line.replace(COPYRIGHT_TAIL, "").replace(POKEMON_COPYRIGHT_NOISE, "").trim()
        const padded = POKEMON_SVE_PADDED_NUMBER.exec(cleaned)
        const digits = padded?.[1] ?? padded?.[2]
        const normalized = digits?.replace(/^0+/, "").toLowerCase()
        if (normalized) {
          collectorNumber = normalized
          break
        }
      }
    }
    if (!collectorNumber) {
      for (const line of raw) {
        const cleaned = line.replace(COPYRIGHT_TAIL, "").replace(POKEMON_COPYRIGHT_NOISE, "").trim()
        const bare = BARE_COLLECTOR_LINE.exec(cleaned) ?? POKEMON_BARE_PROMO_NUMBER.exec(cleaned)
        if (bare) {
          collectorNumber = bare[1].replace(/^0+/, "").toLowerCase()
          break
        }
      }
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
    ...(copyrightYear ? { copyrightYear } : {}),
    ...(ruleBoxSuffix ? { ruleBoxSuffix } : {}),
    ...(artist ? { artist } : {}),
  }
}

const ONE_PIECE_CODE = /\b([A-Z0-9]{1,6})\s*[-–—]\s*([0-9O]{3})(?![0-9O])/gi

function onePieceIdentity(
  prefix: string,
  number: string,
): { setCode: string; collectorNumber: string } | undefined {
  let set = prefix
    .toUpperCase()
    .replace(/O/g, "0")
    .replace(/^0(?=[A-Z])/, "O")
  set = set.replace(/D(?=\d)/g, "0")
  const digits = number.toUpperCase().replace(/O/g, "0")
  if (!/^[A-Z]{1,4}\d{0,2}$/.test(set) || !/^\d{3}$/.test(digits)) return undefined
  return { setCode: set.toLowerCase(), collectorNumber: `${set}-${digits}` }
}

function extractOnePieceHint(raw: readonly string[]): CollectorHint {
  for (const line of raw) {
    for (const match of line.matchAll(ONE_PIECE_CODE)) {
      const identity = onePieceIdentity(match[1] ?? "", match[2] ?? "")
      if (!identity) continue
      return identity
    }
  }
  return {}
}

// why: Lorcana prints "78/204 • EN • 14" (the trailing number is the set) and promos print a named denominator like "13/PD1"; requiring at least two denominator characters keeps rules fractions out.
const LORCANA_COLLECTOR = /\b(\d{1,4}[a-z]?)\s*\/\s*([A-Z0-9]{2,4})\b/i
// why: only known collector languages count, so a promo denominator like "PD1" never reads as a language plus set number.
const LORCANA_LANGUAGE_AND_SET = new RegExp(
  `\\b(${LANG_PATTERN})\\s*[•·★*.—–-]?\\s*(Q?\\d{1,2})\\b`,
  "i",
)

type LorcanaCollectorRow = {
  collectorNumber?: string
  collectorDenominator?: string
  setCode?: string
  language?: string
}

function parseLorcanaCollectorRow(line: string): LorcanaCollectorRow {
  const ratio = LORCANA_COLLECTOR.exec(line)
  const setLang = LORCANA_LANGUAGE_AND_SET.exec(line)
  return {
    ...(ratio
      ? {
          collectorNumber: ratio[1].replace(/^0+(?=\d)/, "").toLowerCase(),
          collectorDenominator: ratio[2].toLowerCase(),
        }
      : {}),
    ...(setLang
      ? {
          language: (setLang[1] ?? "").toLowerCase(),
          setCode: (setLang[2] ?? "").toLowerCase(),
        }
      : {}),
  }
}

function extractLorcanaHint(raw: readonly string[]): CollectorHint {
  const rows = raw.map(parseLorcanaCollectorRow)
  let ratioRow: LorcanaCollectorRow | undefined
  let languageRow: LorcanaCollectorRow | undefined
  const completeIndex = rows.findIndex((row) => row.collectorNumber && row.language && row.setCode)
  if (completeIndex >= 0) {
    ratioRow = rows[completeIndex]
    languageRow = ratioRow
  } else {
    for (const [index, row] of rows.entries()) {
      if (!row.collectorNumber) continue
      const adjacent = [row, rows[index - 1], rows[index + 1]].find(
        (candidate) => candidate?.language && candidate.setCode,
      )
      if (!adjacent) continue
      ratioRow = row
      languageRow = adjacent
      break
    }
    ratioRow ??= rows.find((row) => row.collectorNumber)
  }
  const collectorNumber = ratioRow?.collectorNumber
  const collectorDenominator = ratioRow?.collectorDenominator
  const language = languageRow?.language
  const setCode = languageRow?.setCode
  const numericDenominator =
    collectorDenominator !== undefined && /^\d+$/.test(collectorDenominator)
  // why: a promo like "13/PD1 • EN • 14" shares set 14 number 13 with another identity in the catalog, so a set+number pair alone would resolve to the wrong card. Keep the named denominator for name-based resolution and omit the standalone set code.
  const standaloneSetCode = collectorNumber && numericDenominator ? setCode : undefined
  return {
    ...(standaloneSetCode ? { setCode: standaloneSetCode } : {}),
    ...(collectorNumber ? { collectorNumber } : {}),
    ...(collectorDenominator ? { collectorDenominator } : {}),
    ...(collectorNumber && language ? { language } : {}),
  }
}

const GUNDAM_CODE =
  /(?:(?:^|[\s[|(])(?:(SP)[\s\]|)]+)?(?:(LR|C|U|R)(\+{1,2})(?!\+)[\s\]|)]+)?)?\b((?:GD|ST|EB|SC)[0-9O]{2}|EX[BR]P?|RP?|T)\s*[-–—]\s*([0-9O]{3})(?![0-9O])(?:\s*[\[|(]?\s*(LR|C|U|R)(\+{1,2})(?!\+))?/i
const GUNDAM_STANDALONE_SP = /^[\[|(]?SP[\]|)]?$/
const GUNDAM_STANDALONE_RARITY_PLUS =
  /^(?:[\[|(]?(SP)[\]|)]?\s+)?[\[|(]?(LR|C|U|R)(\+{1,2})(?!\+)[\]|)]?(?:\s*[<([]?\d+[>)\]]?)?$/

const variantHintTokens = (value: string) => value.trim().toUpperCase().split(/\s+/).filter(Boolean)

export function matchesVariantHint(variant: string | undefined, variantHint: string): boolean {
  if (!variant) return false
  const hintTokens = variantHintTokens(variantHint)
  if (!hintTokens.length) return false
  const tokens = variantHintTokens(variant)
  if (hintTokens.includes("SP") !== tokens.includes("SP")) return false
  return hintTokens.every((token) => tokens.includes(token))
}

function extractGundamHint(raw: readonly string[]): CollectorHint {
  let hasStandaloneSp = raw.some((line) => GUNDAM_STANDALONE_SP.test(line))
  let standaloneRarityPlus: string | undefined
  for (const line of raw) {
    const rarity = GUNDAM_STANDALONE_RARITY_PLUS.exec(line)
    if (rarity) {
      if (rarity[1]) hasStandaloneSp = true
      standaloneRarityPlus = `${rarity[2]}${rarity[3]}`
      break
    }
  }
  for (const line of raw) {
    const match = GUNDAM_CODE.exec(line)
    if (!match) continue
    const hasSp = Boolean(match[1]) || hasStandaloneSp
    const leadingRarityPlus =
      match[2] && match[3] ? `${match[2].toUpperCase()}${match[3]}` : undefined
    const trailingRarityPlus =
      match[6] && match[7] ? `${match[6].toUpperCase()}${match[7]}` : undefined
    const rarityPlus = trailingRarityPlus ?? leadingRarityPlus ?? standaloneRarityPlus
    const variantHint = [hasSp ? "SP" : "", rarityPlus ?? ""].filter(Boolean).join(" ") || undefined
    const set = match[4].toUpperCase().replaceAll("O", "0")
    const number = match[5].toUpperCase().replaceAll("O", "0")
    return {
      setCode: set.toLowerCase(),
      collectorNumber: `${set}-${number}`,
      ...(variantHint ? { variantHint } : {}),
    }
  }
  return hasStandaloneSp ? { variantHint: "SP" } : {}
}

function extractYugiohHint(raw: readonly string[]): CollectorHint {
  const joined = raw.join("\n")
  let setCode: string | undefined
  let collectorNumber: string | undefined
  let passcode: string | undefined
  const isFirstEdition = YGO_FIRST_EDITION.test(joined) || undefined
  const yearMatch = COPYRIGHT_YEAR.exec(joined)
  const copyrightYear = yearMatch ? Number(yearMatch[1]) : undefined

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
      if (code && (code[1].match(/\d/g)?.length ?? 0) >= 6) {
        passcode = code[1].replace(/[oO]/g, "0").replace(/^0+/, "") || "0"
      }
    }
  }

  return {
    ...(setCode ? { setCode } : {}),
    ...(collectorNumber ? { collectorNumber } : {}),
    ...(passcode ? { passcode } : {}),
    ...(copyrightYear ? { copyrightYear } : {}),
    ...(isFirstEdition ? { isFirstEdition } : {}),
  }
}

/** why: Scryfall lists some foils as "64★" while the card prints 64, so numbers compare without the star or leading zeros. */
export const collectorKey = (collectorNumber: string) =>
  collectorNumber.toLowerCase().split("/")[0]?.replace("★", "").replace(/^0+/, "") || "0"

export const collectorDenominatorKey = (collectorNumber: string) => {
  const parts = collectorNumber.toLowerCase().split("/")
  return parts.length > 1 ? parts[1].replace(/^0+/, "") || undefined : undefined
}

export const CODE_CARD_ART_BAND = { top: 0.12, bottom: 0.45 } as const

export const CARD_SCAN_SPECS: Readonly<Record<CollectorScanProfile, CardScanSpec>> = {
  magic: {
    profile: "magic",
    cardAspect: 63 / 88,
    ocrBands: [
      { top: 0, bottom: 0.24 },
      { top: 0.69, bottom: 1 },
    ],
    androidOcrBands: [
      { top: 0, bottom: 0.3 },
      { top: 0.69, bottom: 1 },
    ],
    landTextBand: { top: 0.6, bottom: 0.8 },
    colorRegions: BORDER_REGIONS,
    stopWords: [
      "artifact",
      "battle",
      "creature",
      "enchantment",
      "instant",
      "kindred",
      "legendary",
      "planeswalker",
      "sorcery",
      "tribal",
    ],
    exactStopWords: ["land"],
    stopWordMinLength: 5,
    stopWordSimilarity: 0.75,
    extractHint: extractMagicHint,
    titleVariants: (line) => defaultTitleVariants(line),
  },
  pokemon_tcg: {
    profile: "pokemon_tcg",
    cardAspect: 63 / 88,
    ocrBands: [
      { top: 0, bottom: 0.24 },
      { top: 0.8, bottom: 1 },
    ],
    androidOcrBands: [
      { top: 0, bottom: 0.3 },
      { top: 0.78, bottom: 1 },
    ],
    stopWords: ["evolves", "weakness", "resistance", "retreat", "ability"],
    stopWordMinLength: 6,
    stopWordSimilarity: 0.8,
    extractHint: extractPokemonHint,
    titleVariants: (line) => {
      const trimmed = line.trim()
      const cleanedRaw = cleanNameLine(line, MANA_COSTS)
      if (
        POKEMON_GARBLED_BASIC_ENERGY.test(trimmed) ||
        POKEMON_GARBLED_BASIC_ENERGY.test(cleanedRaw) ||
        POKEMON_GARBLED_SINGLE_CHAR_ENERGY.test(trimmed) ||
        POKEMON_GARBLED_SINGLE_CHAR_ENERGY.test(cleanedRaw)
      ) {
        return []
      }
      const pokemonClean = cleanNameLine(stripPokemonTitleNoise(line), MANA_COSTS)
      const leading: string[] = []
      if (pokemonClean) {
        leading.push(pokemonClean)
        const withoutTrailing = pokemonClean.replace(/\s+\d{1,3}$/, "").trim()
        if (withoutTrailing !== pokemonClean) leading.push(withoutTrailing)
      }
      return defaultTitleVariants(line, leading).filter(
        (candidate) => !POKEMON_GARBLED_SINGLE_CHAR_ENERGY.test(candidate),
      )
    },
  },
  yugioh: {
    profile: "yugioh",
    cardAspect: 59 / 86,
    ocrBands: [
      { top: 0, bottom: 0.2 },
      { top: 0.6, bottom: 0.74 },
      { top: 0.8, bottom: 1 },
    ],
    stopWords: [
      "monster",
      "spell",
      "trap",
      "effect",
      "tuner",
      "synchro",
      "fusion",
      "ritual",
      "pendulum",
    ],
    stopWordMinLength: 4,
    stopWordSimilarity: 0.8,
    extractHint: extractYugiohHint,
    titleVariants: (line) => defaultTitleVariants(line),
  },
  onepiece: {
    profile: "onepiece",
    cardAspect: 63 / 88,
    ocrBands: [
      { top: 0.82, bottom: 0.93 },
      { top: 0.89, bottom: 1 },
    ],
    artBand: CODE_CARD_ART_BAND,
    codeNumberLength: 3,
    stopWords: ["character", "leader", "event", "stage", "blocker", "trigger", "rush"],
    titleAfterTypeLine: true,
    stopWordMinLength: 4,
    stopWordSimilarity: 0.8,
    extractHint: extractOnePieceHint,
    titleVariants: (line) => defaultTitleVariants(line),
  },
  gundam: {
    profile: "gundam",
    cardAspect: 63 / 88,
    ocrBands: [
      { top: 0.56, bottom: 0.8 },
      { top: 0, bottom: 0.11 },
      // why: without the "UNIT TOKEN" side strip here, a foil token whose code is lost to glare never adds, and only real recordings show it.
      { top: 0.26, bottom: 0.54 },
    ],
    artBand: CODE_CARD_ART_BAND,
    codeNumberLength: 3,
    stopWords: [],
    stopWordMinLength: 4,
    stopWordSimilarity: 0.8,
    extractHint: extractGundamHint,
    titleVariants: (line) => defaultTitleVariants(line),
  },
  lorcana: {
    profile: "lorcana",
    cardAspect: 63 / 88,
    ocrBands: [
      { top: 0.48, bottom: 0.68 },
      { top: 0.9, bottom: 1 },
    ],
    artBand: CODE_CARD_ART_BAND,
    stopWords: [
      "storyborn",
      "dreamborn",
      "floodborn",
      "character",
      "item",
      "action",
      "song",
      "location",
    ],
    stopWordMinLength: 4,
    stopWordSimilarity: 0.8,
    extractHint: extractLorcanaHint,
    titleVariants: (line) => defaultTitleVariants(line),
  },
}

export function usesCardCodes(profile: CollectorScanProfile) {
  return profile === "onepiece" || profile === "gundam"
}

export function scanFrameKey(
  profile: CollectorScanProfile,
  name: string,
  hint: CollectorHint,
): string {
  if (!usesCardCodes(profile) || !hint.collectorNumber) return name
  return `${name}\u0000${hint.collectorNumber.toLowerCase()}`
}

export function scanFrameName(frameKey: string | undefined): string | undefined {
  return frameKey?.split("\u0000")[0]
}

export function sameScanFrame(held: string | undefined, next: string): boolean {
  if (held === next) return true
  if (!held) return false
  const [heldName, heldCode] = held.split("\u0000")
  const [nextName, nextCode] = next.split("\u0000")
  return heldName === nextName && (!heldCode || !nextCode)
}

export function cardScanSpec(profile: CollectorScanProfile = "magic"): CardScanSpec {
  return CARD_SCAN_SPECS[profile]
}

const HOMOGLYPHS: Record<string, string> = {
  о: "o",
  О: "O",
  с: "c",
  С: "C",
  а: "a",
  А: "A",
  в: "b",
  В: "B",
  е: "e",
  Е: "E",
  н: "h",
  Н: "H",
  к: "k",
  К: "K",
  м: "m",
  М: "M",
  р: "p",
  Р: "P",
  т: "t",
  Т: "T",
  х: "x",
  Х: "X",
  у: "y",
  У: "Y",
}
const PREFIX_CONFUSIONS: Record<string, readonly string[]> = {
  "S": ["5"],
  "5": ["S"],
  "B": ["8"],
  "8": ["B"],
  "Z": ["2"],
  "2": ["Z"],
  "G": ["6"],
  "6": ["G"],
  "D": ["0"],
  "Q": ["0"],
  "L": ["1"],
  "I": ["1"],
}

export function foldCollectorHomoglyphs(line: string): string {
  return line
    .split("")
    .map((char) => HOMOGLYPHS[char] ?? char)
    .join("")
}

export function recoverCollectorCandidates(
  lines: readonly string[],
  profile: CollectorScanProfile = "magic",
): CollectorHint[] {
  const spec = cardScanSpec(profile)
  const identities = new Map<string, CollectorHint>()
  const record = (identity: CollectorHint) => {
    if (identity.setCode && identity.collectorNumber)
      identities.set(identity.collectorNumber.toUpperCase(), identity)
  }
  for (const raw of lines) {
    const folded = foldCollectorHomoglyphs(raw)
    for (const line of [raw, folded]) record(spec.extractHint([line]))
    for (const match of folded.matchAll(/\b([A-Z0-9]{1,6})\s*[-–—]\s*([0-9O]{3,4})(?![0-9O])/gi)) {
      const set = (match[1] ?? "").toUpperCase()
      const number = (match[2] ?? "").toUpperCase().replace(/O/g, "0")
      for (const repairedNumber of numberRepairCandidates(number, spec.codeNumberLength)) {
        record({ setCode: set.toLowerCase(), collectorNumber: `${set}-${repairedNumber}` })
        if (!/^[A-Z][A-Z0-9]*$/.test(set)) continue
        for (let index = 0; index < set.length; index++) {
          const swaps = PREFIX_CONFUSIONS[set[index] ?? ""]
          if (!swaps) continue
          for (const swap of swaps) {
            const repaired = set.slice(0, index) + swap + set.slice(index + 1)
            if (!/^[A-Z]{1,4}[0-9]{0,2}$/.test(repaired)) continue
            record({
              setCode: repaired.toLowerCase(),
              collectorNumber: `${repaired}-${repairedNumber}`,
            })
          }
        }
      }
    }
  }
  return [...identities.values()]
}

function numberRepairCandidates(number: string, codeNumberLength: number | undefined): string[] {
  if (!codeNumberLength || number.length === codeNumberLength) return [number]
  if (number.length > codeNumberLength) return [number, number.slice(0, codeNumberLength)]
  return [number]
}

export function codeInTitleBand(
  hint: CollectorHint,
  titleRows: readonly (readonly string[])[],
  profile: CollectorScanProfile,
  bottomBandRead: boolean,
): boolean {
  if (bottomBandRead) return false
  const code = hint.collectorNumber?.trim().toUpperCase()
  if (!code) return false
  const extract = cardScanSpec(profile).extractHint
  return titleRows.flat().some((line) => {
    const found = extract([line])
    return (
      found.collectorNumber?.trim().toUpperCase() === code &&
      (!hint.setCode || found.setCode?.toUpperCase() === hint.setCode.toUpperCase())
    )
  })
}

const TITLE_BAND_OCR = { level: "fast", fallback: true } as const
const SMALL_PRINT_OCR = { level: "accurate" } as const

export function scanOcrBands(
  spec: CardScanSpec,
  platform: string,
  landText = false,
): readonly CardScanOcrBand[] {
  const bands =
    platform === "android" && spec.androidOcrBands ? spec.androidOcrBands : spec.ocrBands
  // why: Android checks foil stars only in the last band, so the collector strip has to stay last.
  const read =
    landText && spec.landTextBand ? [bands[0], spec.landTextBand, ...bands.slice(1)] : bands
  return read.map((band, index) => ({
    ...(index === 0 ? TITLE_BAND_OCR : SMALL_PRINT_OCR),
    ...band,
  }))
}

/**
 * why: One Piece and Gundam identify a card by the tiny code at its edge, and that line
 * drifts between OCR bands as the card tilts, so every framed line can carry it.
 */
export function collectorHintLines(
  profile: CollectorScanProfile,
  titleRows: readonly (readonly string[])[],
  bottomLines: readonly string[],
): string[] {
  if (!usesCardCodes(profile)) return [...bottomLines]
  return [...new Set([...bottomLines, ...titleRows.flat()])]
}

/** why: bands are measured from the card's geometric top, so an upside-down card needs them mirrored. */
export function mirrorScanBands(bands: readonly CardScanOcrBand[]): CardScanOcrBand[] {
  return bands.map(({ top, bottom, ...rest }) => ({ ...rest, top: 1 - bottom, bottom: 1 - top }))
}

const NATIVE_MAX_SCAN_BANDS = 16

/**
 * why: a flipped card is read with mirrored bands, and profiles whose bands sit at one card end
 * (One Piece, Gundam) keep the other end's text only when that end is read too.
 */
export function flippedScanBands(bands: readonly CardScanOcrBand[]): CardScanOcrBand[] {
  const chosen: CardScanOcrBand[] = []
  for (const band of [...mirrorScanBands(bands), ...bands]) {
    if (chosen.length >= NATIVE_MAX_SCAN_BANDS) break
    const height = band.bottom - band.top
    const covered = chosen.some((other) => {
      const overlap = Math.min(band.bottom, other.bottom) - Math.max(band.top, other.top)
      return overlap >= height / 2
    })
    if (!covered) chosen.push(band)
  }
  return chosen
}

export function collectorHintFromCardBottom(
  blocks: readonly string[],
  profile: CollectorScanProfile = "magic",
): CollectorHint {
  const raw = splitNonEmptyLines(blocks)
  if (raw.length === 0) return {}
  return cardScanSpec(profile).extractHint(raw)
}

/**
 * why: titles like "Earth, Sector 001" contain real digits that stripping mana costs would erase,
 * so matching tries the digit-preserving reading before the number-stripped fallback.
 */
export function cardTitleVariants(line: string, profile: CollectorScanProfile = "magic"): string[] {
  return cardScanSpec(profile).titleVariants(line)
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
