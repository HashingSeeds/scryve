import { normalizePrintingName } from "@/features/collection/cardPricing"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import { ART_HASH_MATCH_DISTANCE, artHashDistance } from "./artHash"
import { matchKey, type CardNameMatch } from "./cardNameMatch"
import {
  collectorDenominatorKey,
  collectorKey,
  printsMagicRarity,
  recoverCollectorCandidates,
  type CollectorScanProfile,
} from "./cardScan"
import type { CollectorHint } from "./cardScan"
import { systemDefinition } from "../../../convex/lib/systems"
import {
  catalogSetYears,
  uniqueFuzzySetMatch,
  type ScanCatalogLookup,
} from "../collection/catalogSync"

export const PRINTING_EVIDENCE_RANK = {
  none: 0,
  artist: 1,
  setOrNumber: 2,
  setAndNumber: 3,
} as const
export type PrintingEvidence = keyof typeof PRINTING_EVIDENCE_RANK

export function printingEvidence(
  game: string,
  hint: CollectorHint,
  lockedSet: string,
  printing?: Pick<CatalogPrinting, "setCode" | "collectorNumber" | "artist">,
): PrintingEvidence {
  const setCode = (hint.setCode || lockedSet).toLowerCase()
  const number = hint.collectorNumber
  const inSet = (code: string) => !printing || printing.setCode === code
  const setRead = Boolean(hint.setCode) && inSet(setCode)
  const numberRead = Boolean(
    number && (!printing || collectorKey(printing.collectorNumber) === collectorKey(number)),
  )
  const directSetRead = Boolean(setCode) && inSet(setCode)
  const sharedNumberCatalog =
    systemDefinition(game)?.integration.capabilities.cardCatalog.provider === "scryfall"
  const garbledSetRead = !setCode && Boolean(hint.candidateSetCodes?.some(inSet))
  const fuzzySetRead = Boolean(setCode && printing && uniqueFuzzySetMatch(setCode, [printing]))
  const artistRead = Boolean(hint.artist && (!printing || printing.artist === hint.artist))
  const bareNumberCounts = sharedNumberCatalog
    ? !setCode && (Boolean(hint.sessionSets?.some(inSet)) || artistRead)
    : true
  const denominatorRead = Boolean(
    hint.collectorDenominator &&
    (!printing ||
      collectorDenominatorKey(printing.collectorNumber) ===
        hint.collectorDenominator.toLowerCase().replace(/^0+/, "")),
  )
  if (numberRead && (directSetRead || (!sharedNumberCatalog && garbledSetRead))) {
    return "setAndNumber"
  }
  if (numberRead && denominatorRead) return "setAndNumber"
  if (
    setRead ||
    denominatorRead ||
    (numberRead && (garbledSetRead || fuzzySetRead || bareNumberCounts))
  ) {
    return "setOrNumber"
  }
  if (artistRead) return "artist"
  if (
    hint.copyrightYear &&
    (!printing || catalogSetYears(game).get(printing.setCode) === hint.copyrightYear)
  ) {
    return "artist"
  }
  return "none"
}

export function fastExactGate(input: {
  similarity: number
  matchedOneFace?: boolean
  detected: boolean
  printingLevelIdentity: boolean
  usesCollectorCodes?: boolean
  confirmedCode?: boolean
  evidence: PrintingEvidence
  withinCooldown?: boolean
}): boolean {
  return (
    input.similarity === 1 &&
    !input.matchedOneFace &&
    input.detected &&
    !input.withinCooldown &&
    (!input.printingLevelIdentity ||
      PRINTING_EVIDENCE_RANK[input.evidence] >= PRINTING_EVIDENCE_RANK.setOrNumber) &&
    (!input.usesCollectorCodes || Boolean(input.confirmedCode))
  )
}

export function safeVoteAdd(input: {
  printingLevelIdentity: boolean
  usesCollectorCodes?: boolean
  collectorNumber?: string
  confirmedCode?: boolean
  artHashSelected?: boolean
  conflictingNames: number
  sublineSuspect?: boolean
  codeInTitleBand?: boolean
  artRefuted?: boolean
  ambiguousIdentity?: boolean
}): boolean {
  if (!input.printingLevelIdentity) return true
  if (!input.usesCollectorCodes) return !input.ambiguousIdentity
  if (input.codeInTitleBand || input.artRefuted) return false
  if (input.ambiguousIdentity) return Boolean(input.confirmedCode || input.artHashSelected)
  return Boolean(input.confirmedCode) || (input.conflictingNames === 0 && !input.sublineSuspect)
}

export function artRefutesCode(input: {
  artHash?: string
  printing?: Pick<CatalogPrinting, "artHash" | "collectorNumber">
  alternates: readonly Pick<CatalogPrinting, "artHash" | "collectorNumber">[]
}): boolean {
  if (!input.artHash || !input.printing?.artHash) return false
  const distance = artHashDistance(input.artHash, input.printing.artHash)
  if (distance === undefined || distance <= ART_HASH_MATCH_DISTANCE) return false
  const code = input.printing.collectorNumber.toLowerCase()
  for (const row of input.alternates) {
    if (!row.artHash || row.collectorNumber.toLowerCase() !== code) continue
    const siblingDistance = artHashDistance(input.artHash, row.artHash)
    if (siblingDistance !== undefined && siblingDistance <= ART_HASH_MATCH_DISTANCE) return false
  }
  return true
}

export function recoverCollectorRead(input: {
  game: string
  topRead?: CardNameMatch
  lines: readonly string[]
  profile?: CollectorScanProfile
}): { read: CardNameMatch; usedCollectorFallback: true; hint: CollectorHint } | undefined {
  if (!input.profile) return undefined
  const titleKey = input.topRead ? matchKey(input.topRead.name) : undefined
  if (!titleKey || titleKey.replace(/[^a-z]/g, "").length < 4) return undefined
  const candidates: CatalogPrinting[] = []
  const seen = new Set<string>()
  for (const identity of recoverCollectorCandidates(input.lines, input.profile)) {
    for (const printing of catalogDb.findPrintingsByCollectorNumber(
      input.game,
      identity.collectorNumber ?? "",
    )) {
      if (seen.has(printing.printingId)) continue
      seen.add(printing.printingId)
      candidates.push(printing)
    }
  }
  const corroborated = candidates.filter((printing) => matchKey(printing.name) === titleKey)
  const cardIds = new Set(corroborated.map((printing) => printing.cardId ?? printing.printingId))
  if (corroborated.length === 0 || cardIds.size !== 1) return undefined
  return {
    read: { name: corroborated[0].name, similarity: 0.99 },
    usedCollectorFallback: true,
    hint: {
      setCode: corroborated[0].setCode,
      collectorNumber: corroborated[0].collectorNumber,
    },
  }
}

export function reconcileReadWithHint(
  game: string,
  topRead: CardNameMatch | undefined,
  hint: CollectorHint,
  context?: {
    profile?: CollectorScanProfile
    bottomLines?: readonly string[]
    lookup?: ScanCatalogLookup
  },
): {
  read: CardNameMatch | undefined
  usedCollectorFallback: boolean
  recoveredHint?: CollectorHint
} {
  if (hint.isToken) return { read: undefined, usedCollectorFallback: false }
  const lookup = context?.lookup ?? catalogDb

  const candidatePrintings = (): CatalogPrinting[] => {
    if (hint.setCode && hint.collectorNumber) {
      const exact = catalogDb.findPrintingBySetNumber(game, hint.setCode, hint.collectorNumber)
      if (exact) return [exact]
    }
    if (hint.collectorNumber && hint.collectorDenominator) {
      const byRatio = catalogDb.findPrintingsByCollectorRatio(
        game,
        hint.collectorNumber,
        hint.collectorDenominator,
      )
      if (byRatio.length > 0) return byRatio
    }
    if (hint.passcode) {
      const byPasscode = catalogDb.findPrintingsByCardId(game, hint.passcode)
      if (byPasscode.length > 0) return byPasscode
    }
    return []
  }

  if (topRead) {
    // why: metallic suffixes ("M Gardevoir EX", "Charizard V") often drop under glare, leaving the base name ("Gardevoir") to match at 1.0; cross-checking against the collector strip corrects the card identity when the base name has no matching printing.
    const hasConcreteIdentifier = Boolean(
      (hint.setCode && hint.collectorNumber) ||
      (hint.collectorNumber && hint.collectorDenominator) ||
      hint.passcode ||
      hint.setCode,
    )
    if (hasConcreteIdentifier) {
      const printings = lookup.findPrintingsByName(game, normalizePrintingName(topRead.name))
      const topHasMatch = printings.some((printing) => {
        if (hint.passcode && printing.cardId === hint.passcode) return true
        if (
          hint.setCode &&
          hint.collectorNumber &&
          printing.setCode === hint.setCode.toLowerCase() &&
          collectorKey(printing.collectorNumber) === collectorKey(hint.collectorNumber)
        ) {
          return true
        }
        if (
          hint.collectorNumber &&
          hint.collectorDenominator &&
          collectorKey(printing.collectorNumber) === collectorKey(hint.collectorNumber) &&
          collectorDenominatorKey(printing.collectorNumber) ===
            hint.collectorDenominator.toLowerCase().replace(/^0+/, "")
        ) {
          return true
        }
        if (
          hint.setCode &&
          !hint.collectorNumber &&
          !hint.collectorDenominator &&
          printing.setCode === hint.setCode.toLowerCase()
        ) {
          return true
        }
        return false
      })
      if (!topHasMatch) {
        const directMatches = candidatePrintings()
        const matches =
          directMatches.length > 0
            ? directMatches
            : hint.setCode
              ? catalogDb.findPrintingsBySet(game, hint.setCode)
              : []
        const topKey = matchKey(topRead.name)
        const topFirstWord = topKey.split(" ")[0]
        const exactSetMatch = Boolean(hint.setCode && hint.collectorNumber)
        const nameRelated = [
          ...new Map(
            matches
              .filter((printing) => {
                const key = matchKey(printing.name)
                if (!topKey) return false
                if (key.includes(topKey) || topKey.includes(key)) return true
                // why: glare can misread "Zacian ex" as "Zacian V"; when set+number is exact (e.g. "svp 198"), sharing the leading Pokémon name confirms the right variant.
                return Boolean(
                  exactSetMatch && topFirstWord.length >= 4 && key.split(" ")[0] === topFirstWord,
                )
              })
              .map((printing) => [printing.name, printing]),
          ).values(),
        ]
        const prefixRelated =
          nameRelated.length > 1
            ? nameRelated.filter((printing) => matchKey(printing.name).startsWith(`${topKey} `))
            : nameRelated
        const narrowed = prefixRelated.length === 1 ? prefixRelated : nameRelated
        if (narrowed.length === 1) {
          return {
            read: { name: narrowed[0].name, similarity: 0.99 },
            usedCollectorFallback: true,
          }
        }
        if (context?.bottomLines?.length && context.profile) {
          const recovered = recoverCollectorRead({
            game,
            topRead,
            lines: context.bottomLines,
            profile: context.profile,
          })
          if (recovered) return { ...recovered, recoveredHint: recovered.hint }
        }
      }
    }
    if (hint.ruleBoxSuffix) {
      const suffix = hint.ruleBoxSuffix.toLowerCase()
      const topKey = matchKey(topRead.name)
      if (!topKey.endsWith(` ${suffix}`)) {
        const suffixed = lookup.findPrintingsByName(
          game,
          normalizePrintingName(`${topRead.name} ${suffix}`),
        )
        if (suffixed.length > 0) {
          return {
            read: { name: suffixed[0].name, similarity: 0.99 },
            usedCollectorFallback: true,
          }
        }
      }
    }
    if (context?.bottomLines?.length && context.profile && !hint.collectorNumber) {
      const recovered = recoverCollectorRead({
        game,
        topRead,
        lines: context.bottomLines,
        profile: context.profile,
      })
      if (recovered) return { ...recovered, recoveredHint: recovered.hint }
    }
    return { read: topRead, usedCollectorFallback: false }
  }

  if (context?.profile === "gundam" && /^(ST|EB)\d{2}-/i.test(hint.collectorNumber ?? "")) {
    return { read: undefined, usedCollectorFallback: false }
  }
  // why: a token's number repeats a card's in its parent set (Treasure and Gathering Throng are both SNC 13), and OCR often drops the T that tells them apart, so a number both carry needs a title or a rarity letter.
  if (
    context?.profile === "magic" &&
    hint.setCode &&
    hint.collectorNumber &&
    !printsMagicRarity(context.bottomLines ?? []) &&
    catalogDb.findPrintingBySetNumber(game, `t${hint.setCode}`, hint.collectorNumber)
  ) {
    return { read: undefined, usedCollectorFallback: false }
  }
  const matches = candidatePrintings()
  const uniqueNames = [...new Set(matches.map((printing) => printing.name))]
  if (uniqueNames.length === 1) {
    return { read: { name: uniqueNames[0], similarity: 0.99 }, usedCollectorFallback: true }
  }
  return { read: undefined, usedCollectorFallback: false }
}
