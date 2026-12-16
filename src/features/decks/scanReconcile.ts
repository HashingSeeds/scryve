import { normalizePrintingName } from "@/features/collection/cardPricing"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import { ART_HASH_MATCH_DISTANCE, artHashDistance } from "./artHash"
import { matchKey, type CardNameMatch } from "./cardNameMatch"
import { recoverCollectorCandidates, type CollectorScanProfile } from "./cardScan"
import type { CollectorHint } from "./cardScan"
import { catalogSetYears } from "../collection/catalogSync"

export const PRINTING_EVIDENCE_RANK = {
  none: 0,
  artist: 1,
  setOrNumber: 2,
  setAndNumber: 3,
} as const
export type PrintingEvidence = keyof typeof PRINTING_EVIDENCE_RANK

export const collectorKey = (collectorNumber: string) =>
  collectorNumber.toLowerCase().split("/")[0]?.replace("★", "").replace(/^0+/, "") || "0"

export const collectorDenominatorKey = (collectorNumber: string) => {
  const parts = collectorNumber.toLowerCase().split("/")
  return parts.length > 1 ? parts[1].replace(/^0+/, "") || undefined : undefined
}

// why: a misread can fall back to another printing, so a read only counts once the resolved printing carries it; until then later frames can still refine.
export function printingEvidence(
  game: string,
  hint: CollectorHint,
  lockedSet: string,
  printing?: Pick<CatalogPrinting, "setCode" | "collectorNumber" | "artist">,
): PrintingEvidence {
  const setCode = (hint.setCode || lockedSet).toLowerCase()
  const number = hint.collectorNumber
  const setRead = Boolean(hint.setCode) && (!printing || printing.setCode === setCode)
  const numberRead = Boolean(
    number && (!printing || collectorKey(printing.collectorNumber) === collectorKey(number)),
  )
  const denominatorRead = Boolean(
    hint.collectorDenominator &&
    (!printing ||
      collectorDenominatorKey(printing.collectorNumber) ===
        hint.collectorDenominator.toLowerCase().replace(/^0+/, "")),
  )
  // why: a set lock alone reads nothing off the card, so a later artist read can still refine it.
  if (numberRead && setCode && (!printing || printing.setCode === setCode)) return "setAndNumber"
  if (numberRead && denominatorRead) return "setAndNumber"
  if (setRead || numberRead || denominatorRead) return "setOrNumber"
  if (hint.artist && (!printing || printing.artist === hint.artist)) return "artist"
  if (
    hint.copyrightYear &&
    (!printing || catalogSetYears(game).get(printing.setCode) === hint.copyrightYear)
  ) {
    return "artist"
  }
  return "none"
}

// why: the single-frame fast path skips the two-frame vote only for an exact, detected, freshly read name whose evidence carries set-or-number for games with printing-level identity.
export function fastExactGate(input: {
  similarity: number
  matchedOneFace?: boolean
  detected: boolean
  printingLevelIdentity: boolean
  evidence: PrintingEvidence
  withinCooldown?: boolean
}): boolean {
  return (
    input.similarity === 1 &&
    !input.matchedOneFace &&
    input.detected &&
    !input.withinCooldown &&
    (!input.printingLevelIdentity ||
      PRINTING_EVIDENCE_RANK[input.evidence] >= PRINTING_EVIDENCE_RANK.setOrNumber)
  )
}

// why: two steady frames of the same misleading read can still add the wrong card; the checks apply only to stacked-title profiles, and there a collector read is necessary but never sufficient because a wrong-layout code, refuted art, a name spanning several distinct cards, or a code the catalog cannot confirm still names the wrong card.
export function safeVoteAdd(input: {
  printingLevelIdentity: boolean
  stackedTitleLayout?: boolean
  collectorNumber?: string
  conflictingNames: number
  sublineSuspect?: boolean
  codeInTitleBand?: boolean
  artRefuted?: boolean
  ambiguousIdentity?: boolean
  confirmedCode?: boolean
}): boolean {
  if (!input.printingLevelIdentity) return true
  if (!input.stackedTitleLayout) return true
  if (input.codeInTitleBand || input.artRefuted) return false
  if (input.ambiguousIdentity) return Boolean(input.confirmedCode)
  return Boolean(input.collectorNumber) || (input.conflictingNames === 0 && !input.sublineSuspect)
}

// why: a shared code namespace (One Piece and Gundam both print STxx-xxx) makes a code-only read ambiguous across games; the frame's own art hash refutes the code's card when no reference is within the same tolerance art selection uses.
export function artRefutesCode(input: {
  artHash?: string
  printing?: Pick<{ artHash?: string }, "artHash">
}): boolean {
  if (!input.artHash || !input.printing?.artHash) return false
  const distance = artHashDistance(input.artHash, input.printing.artHash)
  return distance !== undefined && distance > ART_HASH_MATCH_DISTANCE
}

// why: confusable-code lines fail strict parsing while still carrying the real code; recovery proposes class-level repairs and accepts only what the catalog confirms and the frame's independent name read corroborates, keeping the two-frame vote and confirmed-code guards intact.
export function recoverCollectorRead(input: {
  game: string
  topRead?: CardNameMatch
  lines: readonly string[]
  profile?: CollectorScanProfile
}): { read: CardNameMatch; usedCollectorFallback: true; hint: CollectorHint } | undefined {
  if (!input.profile) return undefined
  const titleKeys = new Set<string>()
  if (input.topRead) titleKeys.add(matchKey(input.topRead.name))
  for (const line of input.lines) {
    const key = matchKey(line)
    if (key) titleKeys.add(key)
  }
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
  const corroborated = candidates.filter((printing) => {
    const key = matchKey(printing.name)
    if (!key) return false
    for (const titleKey of titleKeys) {
      if (titleKey && (key.includes(titleKey) || titleKey.includes(key))) return true
    }
    return false
  })
  const byName = new Map(corroborated.map((printing) => [printing.name, printing]))
  let narrowed = [...byName.values()]
  // why: the frame's own name read is the independent corroboration, so an exact name match outranks longer names that merely contain it.
  const exact = narrowed.filter((printing) => titleKeys.has(matchKey(printing.name)))
  if (exact.length > 0) narrowed = exact
  if (narrowed.length !== 1) return undefined
  return {
    read: { name: narrowed[0].name, similarity: 0.99 },
    usedCollectorFallback: true,
    // why: the catalog row's own identity is authoritative, so resolution uses the confirmed code instead of the OCR guess.
    hint: {
      setCode: narrowed[0].setCode,
      collectorNumber: narrowed[0].collectorNumber,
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
  },
): {
  read: CardNameMatch | undefined
  usedCollectorFallback: boolean
  recoveredHint?: CollectorHint
} {
  if (hint.isToken) return { read: undefined, usedCollectorFallback: false }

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
      const printings = catalogDb.findPrintingsByName(game, normalizePrintingName(topRead.name))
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
      }
    }
    if (hint.ruleBoxSuffix) {
      const suffix = hint.ruleBoxSuffix.toLowerCase()
      const topKey = matchKey(topRead.name)
      if (!topKey.endsWith(` ${suffix}`)) {
        const suffixed = catalogDb.findPrintingsByName(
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
    // why: a confusable-code line fails strict parsing entirely, so a recovered code that the catalog confirms and the frame's own name read corroborates upgrades a name-only read before it resolves to a default printing.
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

  const matches = candidatePrintings()
  const uniqueNames = [...new Set(matches.map((printing) => printing.name))]
  // why: similarity below 1 keeps collector-strip fallback behind the 2-frame vote so a single OCR typo never false-scans.
  if (uniqueNames.length === 1) {
    return { read: { name: uniqueNames[0], similarity: 0.99 }, usedCollectorFallback: true }
  }
  // why: a confusable-code line fails strict parsing entirely, so a recovered code that the catalog confirms and the frame's own name read corroborates produces a read even when the title window missed the name.
  if (context?.bottomLines?.length && context.profile && !hint.collectorNumber) {
    const recovered = recoverCollectorRead({
      game,
      topRead,
      lines: context.bottomLines,
      profile: context.profile,
    })
    if (recovered) return { ...recovered, recoveredHint: recovered.hint }
  }
  return { read: undefined, usedCollectorFallback: false }
}
