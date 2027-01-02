import { normalizePrintingName } from "@/features/collection/cardPricing"
import {
  catalogSetYears,
  createScanCatalogLookup,
  landWordingFits,
  printsSetNumber,
  scanHintForCard,
  uniqueFuzzySetMatch,
  type ResolvedScanPrinting,
  type ScanCatalogLookup,
} from "@/features/collection/catalogSync"
import { systemCommerceCapabilities } from "@/features/collection/systemCapabilities"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import { readCardBorder } from "./cardBorder"
import {
  matchKey,
  nameFromYugiohEffect,
  namesFromCardTop,
  type CardNameIndex,
  type CardNameMatch,
} from "./cardNameMatch"
import {
  codeInTitleBand,
  collectorDenominatorKey,
  collectorHintFromCardBottom,
  collectorHintLines,
  collectorKey,
  isGundamTokenCode,
  NAME_LINES_FROM_CARD_TOP,
  printsGundamTokenSide,
  printsMagicRarity,
  printsTokenTypeLine,
  usesCardCodes,
  type CollectorHint,
  type CollectorScanProfile,
} from "./cardScan"
import {
  framedLineObjectsFromCardBottom,
  framedRowsFromCardTop,
  type ScanFraming,
} from "./cardTextLayout"
import { basicEnergyType } from "./energySymbol"
import {
  artRefutesCode,
  fastExactGate,
  PRINTING_EVIDENCE_RANK,
  printingEvidence,
  reconcileReadWithHint,
  safeVoteAdd,
  type PrintingEvidence,
} from "./scanReconcile"
import { tokenPrintedName, tokenPrintingName } from "../../../convex/lib/cardPricing"
import type { CardPhotoText } from "../../../modules/card-text-reader"

export type ScanFrameRead = ReturnType<typeof readScanFrame>
export type ScanFrameJudgment = ReturnType<typeof judgeScanFrame>
export type CardCertainty = ScanFrameJudgment["card"]
export type PrintingCertainty = ReturnType<typeof printingCertainty>["printing"]

const CYRILLIC_KANA_CJK_OR_HANGUL = /[\u0400-\u04ff\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/g
const CYRILLIC_OR_HANGUL = /[\u0400-\u04ff\uac00-\ud7af]/g
const HAN_SCRIPT = /[\u4e00-\u9fff]/g
const KANA_SCRIPT = /[\u3041-\u3096\u30a1-\u30fa\uff66-\uff6f\uff71-\uff9d]/
const HOMOGLYPHS_PER_ENGLISH_LINE = 2

// why: Chinese and Japanese Pokémon sets number cards apart from English ones, and iOS OCR reads their text as Cyrillic runs, so without this a Chinese 121/103 adds the English card the catalog numbers 121/103.
function printedOutsideCatalog(
  game: string,
  profile: CollectorScanProfile,
  lines: readonly string[],
) {
  if (profile !== "pokemon_tcg") return false
  if (game === "pokemon-ja") {
    if (
      lines.some(
        (line) => (line.match(CYRILLIC_OR_HANGUL)?.length ?? 0) > HOMOGLYPHS_PER_ENGLISH_LINE,
      )
    ) {
      return true
    }
    const hasHanRun = lines.some(
      (line) => (line.match(HAN_SCRIPT)?.length ?? 0) > HOMOGLYPHS_PER_ENGLISH_LINE,
    )
    const hasKana = lines.some((line) => KANA_SCRIPT.test(line))
    return hasHanRun && !hasKana
  }
  return lines.some(
    (line) => (line.match(CYRILLIC_KANA_CJK_OR_HANGUL)?.length ?? 0) > HOMOGLYPHS_PER_ENGLISH_LINE,
  )
}

function shortTokenTitle(index: CardNameIndex, rows: string[][]): CardNameMatch | undefined {
  for (const text of rows.slice(0, NAME_LINES_FROM_CARD_TOP).flat().reverse()) {
    const key = matchKey(text)
    const face = key.length <= 3 ? index.faces[index.exactByKey?.get(key) ?? -1] : undefined
    if (face?.wholeName) return { name: index.names[face.nameIndex], similarity: 1 }
  }
  return undefined
}

function readMagicToken(input: {
  game: string
  tokenIndex: CardNameIndex
  rowsFromCardTop: string[][]
  hint: CollectorHint
  cardRead: CardNameMatch | undefined
  lookup: ScanCatalogLookup
}): { token?: CardNameMatch; sharedTitle?: true } {
  const { game, hint, cardRead, lookup } = input
  const title =
    namesFromCardTop(input.tokenIndex, input.rowsFromCardTop).match ??
    shortTokenTitle(input.tokenIndex, input.rowsFromCardTop)
  if (!title) return {}
  const token = { ...title, name: tokenPrintingName(title.name) }
  if (hint.isToken) return { token }
  const { setCode, collectorNumber } = hint
  const sharedTitle =
    cardRead && matchKey(cardRead.name) === matchKey(title.name)
      ? { sharedTitle: true as const }
      : {}
  if (!setCode || !collectorNumber) return sharedTitle
  const carriesNumber = (name: string) =>
    printsSetNumber(lookup.findPrintingsByName(game, normalizePrintingName(name)), hint)
  if (cardRead && carriesNumber(cardRead.name)) return {}
  return carriesNumber(token.name) ? { token } : sharedTitle
}

function gundamTokenHint(
  game: string,
  name: string,
  lookup: ScanCatalogLookup,
): CollectorHint | undefined {
  const tokens = lookup
    .findPrintingsByName(game, normalizePrintingName(name))
    .filter((row) => isGundamTokenCode(row.collectorNumber))
  const [token] = tokens
  if (!token || tokens.some((row) => row.collectorNumber !== token.collectorNumber))
    return undefined
  return { setCode: token.setCode, collectorNumber: token.collectorNumber }
}

function printsCode(printing: CatalogPrinting, hint: CollectorHint) {
  if (hint.passcode && printing.cardId === hint.passcode) return true
  if (!hint.collectorNumber) return false
  if (collectorKey(printing.collectorNumber) !== collectorKey(hint.collectorNumber)) return false
  const denominator = hint.collectorDenominator?.toLowerCase().replace(/^0+/, "")
  return (
    printing.setCode === hint.setCode?.toLowerCase() ||
    Boolean(denominator && collectorDenominatorKey(printing.collectorNumber) === denominator)
  )
}

function isPartOfName(name: string, longer: string) {
  // why: the catalog adds these to the printed title, as in "Blood Crypt // Blood Crypt", "Boss's Orders [Ghetsis]" and "Boss's Orders (Giovanni)".
  if (/\/\/|[[(]/.test(longer)) return false
  const [part, whole] = [normalizePrintingName(name), normalizePrintingName(longer)]
  return part !== whole && ` ${whole} `.includes(` ${part} `)
}

export function readScanFrame(input: {
  game: string
  profile: CollectorScanProfile
  nameIndex?: CardNameIndex
  tokenIndex?: CardNameIndex
  scanTokens?: boolean
  photo: CardPhotoText
  framing: ScanFraming
  upsideDown: boolean
  pictureName?: () => string | undefined
  lookup?: ScanCatalogLookup
}) {
  const { game, profile, nameIndex, tokenIndex, photo, framing } = input
  const lookup = input.lookup ?? createScanCatalogLookup()
  const rowsFromCardTop = framedRowsFromCardTop(photo, framing)
  const framedBottomLines = photo.bottomLines?.length
    ? photo.bottomLines
    : framedLineObjectsFromCardBottom(photo, framing)
  const allLines = [...rowsFromCardTop.flat(), ...framedBottomLines.map((line) => line.text)]
  const outsideCatalog = printedOutsideCatalog(game, profile, allLines)
  const hasBottomLines = !outsideCatalog && Boolean(photo.bottomLines?.length)
  const bottomLineObjects = outsideCatalog ? [] : framedBottomLines
  const bottomLines = bottomLineObjects.map((line) => line.text)
  const hintLines = collectorHintLines(profile, rowsFromCardTop, bottomLines)
  const printedHint = collectorHintFromCardBottom(hintLines, profile)
  const {
    match: topRead,
    peeking,
    sublineSuspect,
  } = nameIndex
    ? namesFromCardTop(nameIndex, rowsFromCardTop, profile)
    : { match: undefined, peeking: [], sublineSuspect: false }
  const wholeRows = rowsFromCardTop.map((row) => row[0] ?? "")
  const tokenTyped =
    profile === "magic" &&
    (printedHint.isToken ||
      printsTokenTypeLine([...wholeRows, ...framedBottomLines.map((line) => line.text)]))
  const { token: magicToken, sharedTitle } = tokenIndex
    ? readMagicToken({
        game,
        tokenIndex,
        rowsFromCardTop,
        hint: tokenTyped ? { ...printedHint, isToken: true } : printedHint,
        cardRead: topRead,
        lookup,
      })
    : {}
  const rarityRead = printsMagicRarity(hintLines)
  const wrongNumber =
    profile === "magic" &&
    topRead &&
    !rarityRead &&
    printedHint.setCode &&
    printedHint.collectorNumber &&
    !printsSetNumber(
      lookup.findPrintingsByName(game, normalizePrintingName(topRead.name)),
      printedHint,
    )
  const sideHint =
    profile === "gundam" &&
    topRead &&
    !printedHint.collectorNumber &&
    printsGundamTokenSide(allLines)
      ? gundamTokenHint(game, topRead.name, lookup)
      : undefined
  const gundamToken = isGundamTokenCode((sideHint ?? printedHint).collectorNumber)
  const isToken =
    tokenTyped || Boolean(magicToken) || (profile === "gundam" && gundamToken && !input.scanTokens)
  const frameHint: CollectorHint = {
    ...printedHint,
    ...sideHint,
    ...(isToken ? { isToken } : {}),
  }
  const allowCollectorFallback =
    game !== "pokemon-ja" || Boolean(topRead) || allLines.some((line) => KANA_SCRIPT.test(line))
  const { read, usedCollectorFallback, recoveredHint } = reconcileReadWithHint(
    game,
    sharedTitle && topRead?.name.startsWith("_") && !wholeRows.some((row) => row.includes("_"))
      ? undefined
      : topRead && (sharedTitle || wrongNumber)
        ? { ...topRead, similarity: Math.min(topRead.similarity, 0.99) }
        : topRead,
    allowCollectorFallback ? frameHint : { isToken: frameHint.isToken },
    {
      profile,
      bottomLines: hasBottomLines ? hintLines : undefined,
      rarityRead,
      lookup,
    },
  )
  const textRead =
    read ??
    (input.scanTokens ? magicToken : undefined) ??
    (profile === "yugioh" && nameIndex ? nameFromYugiohEffect(nameIndex, bottomLines) : undefined)
  const printedCode = { ...frameHint, ...recoveredHint }
  // why: with no name read, the code supplied it, and a power and toughness of 12/12 can pass for number 12.
  const codeConfirmsName =
    textRead !== undefined &&
    topRead !== undefined &&
    lookup
      .findPrintingsByName(game, normalizePrintingName(textRead.name))
      .some((printing) => printsCode(printing, printedCode))
  // why: a sure picture also outranks a name matched only roughly, where one misread letter can name another card. Tokens share pictures with the cards that make them, so only text names one.
  const sureName =
    codeConfirmsName || outsideCatalog || frameHint.isToken ? undefined : input.pictureName?.()
  // why: glare or a moving card can hide part of a title, and what is left can be another card's whole name ("Warp Core" of "Eject the Warp Core").
  const pictureName =
    textRead?.similarity === 1 && !(sureName && isPartOfName(textRead.name, sureName))
      ? undefined
      : sureName
  // why: below the fast gate, so a card only its picture named still needs a second frame that agrees.
  const pictureRead =
    pictureName && tokenPrintedName(pictureName) === undefined
      ? { name: pictureName, similarity: 0.9 }
      : undefined
  // why: the printed symbol names only the type, so it stands in for text only when no text read a card, and an upside-down card samples the wrong end.
  const energyType =
    profile === "pokemon_tcg" &&
    game !== "pokemon-ja" &&
    nameIndex &&
    !outsideCatalog &&
    !textRead &&
    !pictureRead &&
    !frameHint.isToken &&
    !input.upsideDown &&
    photo.energy
      ? basicEnergyType(photo.energy)
      : undefined
  return {
    rowsFromCardTop,
    hasBottomLines,
    bottomLineObjects,
    bottomLines,
    frameHint,
    recoveredHint,
    tokenTitle: tokenTyped || magicToken ? topRead?.name : undefined,
    peeking,
    sublineSuspect,
    usedCollectorFallback,
    energyType,
    read:
      pictureRead ??
      textRead ??
      (energyType ? { name: `${energyType} Energy`, similarity: 0.99 } : undefined),
    // why: the art hash samples from the card's printed top, so an upside-down card hashes the wrong end.
    artHash: input.upsideDown ? undefined : photo.artHash,
    border: readCardBorder(photo.regionColors),
    faceSignature: systemCommerceCapabilities(game).faceSignatures ? photo.signature : undefined,
  }
}

export function scanBottomHint(
  game: string,
  profile: CollectorScanProfile,
  name: string,
  bottomLines: readonly string[],
  frame: Pick<ScanFrameRead, "frameHint" | "recoveredHint"> &
    Partial<Pick<ScanFrameRead, "border">>,
  lookup?: ScanCatalogLookup,
): CollectorHint {
  const fromBottom = scanHintForCard(game, name, bottomLines, lookup)
  const merged = {
    ...fromBottom,
    ...(usesCardCodes(profile) ? frame.frameHint : {}),
    ...frame.recoveredHint,
  }
  if (
    fromBottom.variantHint &&
    (!merged.variantHint ||
      (fromBottom.variantHint.includes("SP") && !merged.variantHint.includes("SP")))
  ) {
    merged.variantHint = fromBottom.variantHint
  }
  // why: a printed set code already names the set, so the border only speaks for cards that print none.
  return frame.border && !merged.setCode ? { ...merged, border: frame.border } : merged
}

// why: fastEligible (adds alone) and voteSafe (a steady second frame adds it) ignore cooldown and vote history, which only the live session holds; replay must not claim them.
export function judgeScanFrame(input: {
  game: string
  profile: CollectorScanProfile
  frame: Pick<
    ScanFrameRead,
    "frameHint" | "rowsFromCardTop" | "hasBottomLines" | "artHash" | "peeking" | "sublineSuspect"
  > &
    Partial<Pick<ScanFrameRead, "energyType" | "usedCollectorFallback">>
  match: Pick<CardNameMatch, "similarity" | "matchedOneFace">
  bottomHint: CollectorHint
  lockedSet: string
  resolved: Pick<
    ResolvedScanPrinting,
    | "printing"
    | "alternates"
    | "artHashSelected"
    | "signatureSelected"
    | "pictureSelected"
    | "setYears"
  >
  detected: boolean
}) {
  const { game, profile, frame, bottomHint, resolved } = input
  const printingLevelIdentity = Boolean(systemCommerceCapabilities(game).printingLevelIdentity)
  const usesCollectorCodes = usesCardCodes(profile)
  const evidence = printingEvidence(game, bottomHint, input.lockedSet, resolved.printing)
  const confirmedCode =
    Boolean(resolved.printing) &&
    bottomHint.collectorNumber?.trim().toUpperCase() ===
      resolved.printing?.collectorNumber?.trim().toUpperCase()
  // why: both checks catch text from the wrong card or place, and a sure picture already names the card in view.
  const layoutSuspect =
    !resolved.pictureSelected &&
    codeInTitleBand(frame.frameHint, frame.rowsFromCardTop, profile, frame.hasBottomLines)
  const tokenNameAndCode =
    confirmedCode &&
    !frame.usedCollectorFallback &&
    isGundamTokenCode(resolved.printing?.collectorNumber)
  const artRefuted =
    !resolved.pictureSelected &&
    !tokenNameAndCode &&
    artRefutesCode({
      artHash: frame.artHash,
      printing: resolved.printing,
      alternates: resolved.alternates,
    })
  const certainty = printingCertainty({
    game,
    hint: bottomHint,
    lockedSet: input.lockedSet,
    evidence,
    resolved,
  })
  const viableRows = resolved.alternates.filter((row) =>
    certainty.viablePrintings.includes(row.printingId),
  )
  const readSet = uniqueFuzzySetMatch(bottomHint.setCode, resolved.alternates)
  const inReadSet = viableRows.filter((row) => row.setCode === readSet)
  const ambiguousIdentity = usesCollectorCodes
    ? new Set(resolved.alternates.map((row) => row.cardId ?? row.printingId)).size > 1
    : printingLevelIdentity &&
      new Set((inReadSet.length ? inReadSet : viableRows).map(collectorIdentity)).size > 1
  // why: a Basic Energy named by its symbol alone never adds on one frame, but two agreeing frames add it with its printing left ambiguous.
  const typeOnly = Boolean(frame.energyType)
  // why: one face of a split card is often a common word ("Start"), and a name several distinct cards share waits until collector evidence names one of them.
  const fastEligible =
    !typeOnly &&
    !layoutSuspect &&
    !artRefuted &&
    (!ambiguousIdentity || (usesCollectorCodes && confirmedCode)) &&
    fastExactGate({
      similarity: input.match.similarity,
      matchedOneFace: input.match.matchedOneFace,
      detected: input.detected,
      printingLevelIdentity,
      usesCollectorCodes,
      confirmedCode,
      evidence,
    })
  const voteSafe =
    typeOnly ||
    safeVoteAdd({
      printingLevelIdentity,
      usesCollectorCodes,
      collectorNumber: bottomHint.collectorNumber,
      conflictingNames: frame.peeking.length,
      sublineSuspect: frame.sublineSuspect,
      codeInTitleBand: layoutSuspect,
      artRefuted,
      ambiguousIdentity,
      confirmedCode,
      artHashSelected: resolved.artHashSelected || Boolean(resolved.pictureSelected),
    })
  // why: Pokémon packs give each stamped or promo variant its own cardId, so variants sharing a name, set and number are one card in several printings.
  const viableCards = new Set(
    viableRows.map((row) =>
      printingLevelIdentity && !usesCollectorCodes
        ? `${row.nameNormalized}|${row.setCode}|${collectorIdentity(row)}`
        : (row.cardId ?? row.printingId),
    ),
  )
  const card: "confirmed" | "ambiguous" =
    !voteSafe || artRefuted || viableCards.size > 1 ? "ambiguous" : "confirmed"
  return {
    evidence,
    confirmedCode,
    card,
    printing: card === "ambiguous" && resolved.printing ? "ambiguous" : certainty.printing,
    viablePrintings: certainty.viablePrintings,
    codeInTitleBand: layoutSuspect,
    artRefuted,
    ambiguousIdentity,
    fastEligible,
    voteSafe,
    typeOnly,
  }
}

const collectorIdentity = (row: Pick<CatalogPrinting, "collectorNumber">) =>
  `${collectorKey(row.collectorNumber)}/${collectorDenominatorKey(row.collectorNumber) ?? ""}`

export function printingCertainty(input: {
  game: string
  hint: CollectorHint
  lockedSet: string
  evidence: PrintingEvidence
  resolved: Pick<
    ResolvedScanPrinting,
    | "printing"
    | "alternates"
    | "artHashSelected"
    | "signatureSelected"
    | "pictureSelected"
    | "setYears"
  >
}) {
  const { game, resolved } = input
  const printing = resolved.printing
  if (!printing) return { printing: "none" as const, viablePrintings: [] as string[] }
  if (resolved.pictureSelected || resolved.signatureSelected || resolved.artHashSelected)
    return { printing: "confirmed" as const, viablePrintings: [printing.printingId] }
  const floor = PRINTING_EVIDENCE_RANK[input.evidence]
  // why: printingEvidence queries set years on each call, so rows reuse the years resolution already read.
  const { copyrightYear, ...read } = input.hint
  const setYears =
    copyrightYear && floor === PRINTING_EVIDENCE_RANK.artist
      ? (resolved.setYears ?? catalogSetYears(game))
      : undefined
  const rank = (row: CatalogPrinting) => {
    const evidence = PRINTING_EVIDENCE_RANK[printingEvidence(game, read, input.lockedSet, row)]
    return evidence === 0 && setYears && setYears.get(row.setCode) === copyrightYear
      ? PRINTING_EVIDENCE_RANK.artist
      : evidence
  }
  const lockedSet = input.lockedSet.toLowerCase()
  // why: a border can be misread, so it picks the default printing but never narrows this list to a confirmed one.
  const viablePrintings = resolved.alternates
    .filter(
      (row) =>
        (lockedSet ? row.setCode === lockedSet : landWordingFits(read.landWording, row.setCode)) &&
        rank(row) >= floor,
    )
    .map((row) => row.printingId)
  if (viablePrintings.length > 1) return { printing: "ambiguous" as const, viablePrintings }
  return { printing: floor > 0 ? ("confirmed" as const) : ("default" as const), viablePrintings }
}
