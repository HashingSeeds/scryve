import { formatName } from "@/features/game/playSystems"
import { formatList } from "@/i18n/format"
import { translate } from "@/i18n/translate"

import { cardSection, MAX_CARD_COPIES, printingKey, type DeckCard } from "./deckCards"

export type CommanderSelectionDetails = {
  commanderEligibility?: string
  commanderLegality?: string
  pauperCommanderLegality?: string
  hasUncommonPrinting?: boolean | "true"
  colorIdentity?: string
  typeLine?: string
  oracleText?: string
  keywords?: string
  rarity?: string
  power?: string
}

export type CommanderRuleProblem = "unverified" | "ineligible" | "banned" | "not_legal"

type CommanderCandidate = { name: string; details?: CommanderSelectionDetails }

function pairingAbilities(details?: CommanderSelectionDetails) {
  return new Set(
    (details?.oracleText ?? details?.keywords ?? "").split("\n").map((line) =>
      line
        .replace(/\s*\(.*$/, "")
        .replace(/\u2019/g, "'")
        .trim()
        .toLowerCase(),
    ),
  )
}

export function isBackground(details?: CommanderSelectionDetails) {
  return /\bBackground\b/.test(details?.typeLine ?? "")
}

/** why: a Choose a Background commander pairs with an uncommon Background in Pauper Commander, which search defaults must not hide. */
export function choosesBackground(details?: CommanderSelectionDetails) {
  return pairingAbilities(details).has("choose a background")
}

function hasUncommonPauperPrinting(
  details?: CommanderSelectionDetails,
  options?: { hasUncommonPrinting?: boolean },
) {
  return (
    details?.rarity === "uncommon" ||
    details?.pauperCommanderLegality === "restricted" ||
    details?.hasUncommonPrinting === true ||
    details?.hasUncommonPrinting === "true" ||
    options?.hasUncommonPrinting === true
  )
}

export function isPauperCommanderCandidate(
  details?: CommanderSelectionDetails,
  options?: { hasUncommonPrinting?: boolean },
) {
  const front = details?.typeLine?.split(" // ")[0] ?? ""
  if (!front || !hasUncommonPauperPrinting(details, options) || /\bBackground\b/.test(front))
    return false
  return (
    /\bCreature\b/.test(front) ||
    /\bVehicle\b/.test(front) ||
    (/\bSpacecraft\b/.test(front) && details?.power !== undefined)
  )
}

/** why: PDH rule 907.7 pairs a Choose a Background commander only with an uncommon Background; common Backgrounds stay in the 99. */
export function isPauperBackground(
  details?: CommanderSelectionDetails,
  options?: { hasUncommonPrinting?: boolean },
) {
  return isBackground(details) && hasUncommonPauperPrinting(details, options)
}

export function commanderRuleProblem(
  details: CommanderSelectionDetails | undefined,
  format = "commander",
  options?: { allowBackground?: boolean; hasUncommonPrinting?: boolean },
): CommanderRuleProblem | undefined {
  if (format === "paupercommander") {
    const background = options?.allowBackground === true && isPauperBackground(details, options)
    const candidate = isPauperCommanderCandidate(details, options)
    const rarityKnown = Boolean(details?.rarity) || hasUncommonPauperPrinting(details, options)
    if (details?.typeLine && rarityKnown && !background && !candidate) return "ineligible"
    if (
      !details?.typeLine ||
      !rarityKnown ||
      !details.commanderLegality ||
      !details.pauperCommanderLegality
    )
      return "unverified"
    if (details.pauperCommanderLegality === "banned" || details.commanderLegality === "banned")
      return "banned"
    if (details.commanderLegality !== "legal") return "not_legal"
    return undefined
  }
  const background = options?.allowBackground === true && isBackground(details)
  if (details?.commanderEligibility === "ineligible" && !background) return "ineligible"
  if (
    !details ||
    (!background &&
      details.commanderEligibility !== "eligible" &&
      details.commanderEligibility !== "color-choice")
  )
    return "unverified"
  if (!details.commanderLegality) return "unverified"
  if (details.commanderLegality === "banned") return "banned"
  if (details.commanderLegality !== "legal") return "not_legal"
  return undefined
}

export function isEligibleCommander(
  details: CommanderSelectionDetails | undefined,
  format = "commander",
  options?: { allowBackground?: boolean; hasUncommonPrinting?: boolean },
) {
  return commanderRuleProblem(details, format, options) === undefined
}

function isDoctor(details?: CommanderSelectionDetails) {
  return /\bTime Lord Doctor\b/.test(details?.typeLine ?? "")
}

function mayPair(details?: CommanderSelectionDetails) {
  return (
    isBackground(details) ||
    isDoctor(details) ||
    [...pairingAbilities(details)].some((line) =>
      /^(partner|friends forever|choose a background|doctor's companion)\b/.test(line),
    )
  )
}

export function formsCommanderPair(
  first: CommanderCandidate,
  second: CommanderCandidate,
  format = "commander",
) {
  if (first.name === second.name) return false
  const own = pairingAbilities(first.details)
  const other = pairingAbilities(second.details)
  const doctor = (card: CommanderCandidate) => isDoctor(card.details)
  const background = (card: CommanderCandidate) =>
    format === "paupercommander" ? isPauperBackground(card.details) : isBackground(card.details)
  const both = (ability: string) => own.has(ability) && other.has(ability)
  return (
    both("partner") ||
    both("friends forever") ||
    (own.has(`partner with ${second.name.toLowerCase()}`) &&
      other.has(`partner with ${first.name.toLowerCase()}`)) ||
    (own.has("choose a background") && background(second)) ||
    (other.has("choose a background") && background(first)) ||
    (own.has("doctor's companion") && doctor(second)) ||
    (other.has("doctor's companion") && doctor(first))
  )
}

export function selectCommander<T extends DeckCard>(
  cards: readonly T[],
  selectedKey: string,
  detailsFor: (card: T) => CommanderSelectionDetails | undefined,
  commanderColor?: string,
  format = "commander",
): { cards: T[]; warnings: string[] } | { error: string } {
  const commanders = cards.filter((card) => cardSection(card) === "commander")
  const pairs = (first: T, second: T, secondDetails = detailsFor(second)) =>
    formsCommanderPair(
      { name: first.name, details: detailsFor(first) },
      { name: second.name, details: secondDetails },
      format,
    )
  const selected = cards.find((card) => printingKey(card) === selectedKey)
  const commanderCount = commanders.reduce((count, card) => count + card.quantity, 0)
  if (
    commanderCount > 2 ||
    (commanderCount === 2 &&
      (commanders.length !== 2 ||
        !pairs(commanders[0], commanders[1]) ||
        !selected ||
        !commanders.includes(selected)))
  ) {
    return { error: translate("decks:commander.multipleUnsupported") }
  }
  if (!selected || selected.quantity < 1)
    return { error: translate("decks:commander.chooseCardInDeck") }
  const details = detailsFor(selected)
  const partner = commanders.find((card) => card !== selected && pairs(card, selected, details))
  const unreadCommander = commanders.some((card) => {
    const current = detailsFor(card)
    return card !== selected && current?.oracleText === undefined && current?.keywords === undefined
  })
  if (!partner && unreadCommander && mayPair(details)) {
    return { error: translate("decks:commander.pairUnchecked") }
  }
  const joinsAsBackground =
    partner !== undefined &&
    (format === "paupercommander" ? isPauperBackground(details) : isBackground(details))
  const problem = commanderRuleProblem(details, format, { allowBackground: joinsAsBackground })
  if (problem === "ineligible") return { error: translate("decks:commander.ineligible") }
  if (problem === "unverified") return { error: translate("decks:commander.eligibilityUnchecked") }
  if (problem === "banned") {
    return {
      error: translate("decks:commander.banned", { format: formatName("mtg", format) }),
    }
  }
  if (problem === "not_legal") return { error: translate("decks:commander.legalityUnconfirmed") }
  if (details?.commanderEligibility === "color-choice" && !/^[WUBRG]$/.test(commanderColor ?? "")) {
    return { error: translate("decks:commander.chooseColor") }
  }

  const result: T[] = []
  for (const card of cards) {
    if (card === selected) {
      if (card.quantity > 1) {
        const section = cardSection(card)
        const remaining = {
          ...card,
          quantity: card.quantity - 1,
          section,
          board:
            section === "main" || section === "sideboard" || section === "commander"
              ? section
              : undefined,
        }
        delete remaining.commanderColor
        result.push(remaining)
      }
      result.push({
        ...card,
        quantity: 1,
        section: "commander",
        board: "commander",
        commanderColor:
          details?.commanderEligibility === "color-choice" ? commanderColor : undefined,
      })
    } else if (cardSection(card) === "commander" && card !== partner) {
      const demoted = { ...card, section: "main", board: "main" as const }
      delete demoted.commanderColor
      result.push(demoted)
    } else {
      result.push({ ...card })
    }
  }
  const merged = new Map<string, T>()
  for (const card of result) {
    const key = printingKey(card)
    const existing = merged.get(key)
    merged.set(key, existing ? { ...existing, quantity: existing.quantity + card.quantity } : card)
  }
  const nextCards = [...merged.values()]
  if (nextCards.some((card) => card.quantity > MAX_CARD_COPIES)) {
    return { error: translate("decks:commander.copyLimit", { limit: MAX_CARD_COPIES }) }
  }
  const commanderKey = printingKey({ ...selected, section: "commander" })
  return {
    cards: nextCards,
    warnings: getCommanderWarnings(nextCards, (card) =>
      printingKey(card) === commanderKey ? details : detailsFor(card),
    ),
  }
}

export function getCommanderWarnings<T extends DeckCard>(
  cards: readonly T[],
  detailsFor: (card: T) => CommanderSelectionDetails | undefined,
): string[] {
  const commanders = cards.filter((card) => cardSection(card) === "commander")
  if (
    commanders.length === 0 ||
    commanders.length > 2 ||
    commanders.some((card) => card.quantity !== 1)
  )
    return []
  const commanderDetails = commanders.map(detailsFor)
  if (!commanderDetails.every((details) => details !== undefined))
    return [translate("decks:commander.detailsMissing")]
  const warnings: string[] = []
  const copies = (commander: T) =>
    cards
      .filter((card) =>
        commander.oracleId && card.oracleId
          ? card.oracleId === commander.oracleId
          : card.name === commander.name,
      )
      .reduce((count, card) => count + card.quantity, 0)
  if (commanders.some((commander) => copies(commander) > 1)) {
    warnings.push(translate("decks:commander.duplicateCommander"))
  }
  const identity = commanderDetails
    .map(
      (details, index) =>
        `${details.colorIdentity ?? ""}${details.commanderEligibility === "color-choice" ? (commanders[index].commanderColor ?? "") : ""}`,
    )
    .join("")
  const identityKnown = commanderDetails.every((details) => details.colorIdentity !== undefined)
  let incomplete = !identityKnown
  const conflicts: string[] = []
  for (const card of cards) {
    if (cardSection(card) !== "main") continue
    const colorIdentity = detailsFor(card)?.colorIdentity
    if (colorIdentity === undefined) incomplete = true
    else if (identityKnown && [...colorIdentity].some((color) => !identity.includes(color)))
      conflicts.push(card.name)
  }
  if (conflicts.length > 0) {
    const names = [...new Set(conflicts)]
    const shown = formatList(names.slice(0, 3))
    warnings.push(
      names.length > 3
        ? translate("decks:commander.colorIdentityConflictMore", {
            names: shown,
            count: names.length - 3,
          })
        : translate("decks:commander.colorIdentityConflict", { names: shown }),
    )
  }
  if (incomplete) warnings.push(translate("decks:commander.detailsMissing"))
  return warnings
}

export function addCommander<T extends DeckCard>(
  cards: readonly T[],
  card: T,
  detailsFor: (card: T) => CommanderSelectionDetails | undefined,
  commanderColor?: string,
  format = "commander",
) {
  const printing = printingKey({ ...card, section: "main", board: "main" })
  const existing =
    cards.find((entry) => printingKey({ ...entry, section: "main", board: "main" }) === printing) ??
    cards.find((entry) =>
      card.oracleId && entry.oracleId ? card.oracleId === entry.oracleId : card.name === entry.name,
    )
  if (existing)
    return selectCommander(
      cards,
      printingKey(existing),
      (entry) => (entry === existing ? (detailsFor(card) ?? detailsFor(entry)) : detailsFor(entry)),
      commanderColor,
      format,
    )
  const added = { ...card, quantity: 1, section: "main", board: "main" as const }
  return selectCommander([...cards, added], printingKey(added), detailsFor, commanderColor, format)
}
