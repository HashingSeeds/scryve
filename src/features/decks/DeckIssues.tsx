import { useMemo } from "react"
import { View } from "react-native"
import type { ViewStyle } from "react-native"

import type { FocusedCardDetails } from "@/components/CardFocusDialog"
import { Text } from "@/components/Text"
import { useCatalogSync } from "@/features/collection/catalogSync"
import { domainName, formatName } from "@/features/game/playSystems"
import { formatList, formatSum } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { cardSection, type DeckCard } from "./deckCards"
import { useDeckCardDetails } from "./useDeckCardDetails"
import { cardHasUncommonPrinting } from "./useDeckEditor"
import { useMagicCards } from "./useMagicCards"
import {
  deckIssues,
  readsCardDetails,
  type CardFacets,
  type DeckIssue,
} from "../../../convex/lib/deckRules"

function isFacet(value: unknown): value is CardFacets[number] {
  return (
    typeof value === "object" &&
    value !== null &&
    "key" in value &&
    typeof value.key === "string" &&
    "value" in value &&
    typeof value.value === "string"
  )
}

function parseFacets(serialized: string | undefined): CardFacets {
  if (serialized === undefined) return []
  try {
    const facets: unknown = JSON.parse(serialized)
    return Array.isArray(facets) ? facets.filter(isFacet) : []
  } catch {
    return []
  }
}

/** why: catalog cards send facets, while Magic's Scryfall details carry the same facts as named fields. */
function readFacets(
  details: FocusedCardDetails | undefined,
  hasUncommonPrinting?: boolean,
): CardFacets | undefined {
  if (!details) return undefined
  const named = {
    "typeLine": details.typeLine,
    "oracleText": details.oracleText,
    "keywords": details.keywords,
    "rarity": details.rarity,
    "power": details.power,
    "colorIdentity": details.colorIdentity,
    "legality:commander": details.commanderLegality,
    "legality:paupercommander": details.pauperCommanderLegality,
    ...(hasUncommonPrinting ? { hasUncommonPrinting: "true" } : {}),
  }
  return [
    ...parseFacets(details.facets),
    ...Object.entries(named).flatMap(([key, value]) =>
      value === undefined ? [] : [{ key, value }],
    ),
  ]
}

export function useDeckIssues(game: string, format: string, cards: readonly DeckCard[]) {
  const { detailsFor } = useDeckCardDetails(game, cards, readsCardDetails(game, format), format)
  const pauperCommander = format === "paupercommander"
  const magicCards = useMagicCards(pauperCommander ? game : "")
  const { version: catalogVersion } = useCatalogSync(game, pauperCommander)
  return useMemo(() => {
    void catalogVersion
    return deckIssues(game, format, cards, (card) => {
      const details = detailsFor(card)
      return readFacets(
        details,
        pauperCommander && cardSection(card) === "commander"
          ? cardHasUncommonPrinting(game, card, details, magicCards)
          : undefined,
      )
    })
  }, [game, format, pauperCommander, cards, detailsFor, magicCards, catalogVersion])
}

export type IssueLabels = { section: (id: string) => string; format: (id: string) => string }

export function deckIssueText(issue: DeckIssue, labels: IssueLabels) {
  const sectionLabel = labels.section
  switch (issue.code) {
    case "size": {
      const { count: have, target, exact } = issue
      const values = {
        sections: formatSum(issue.sections.map(sectionLabel)),
        have,
        target,
        diff: Math.abs(have - target),
      }
      if (have < target)
        return translate(exact ? "decks:issues.sizeUnder" : "decks:issues.sizeAtLeast", values)
      return translate(exact ? "decks:issues.sizeOver" : "decks:issues.sizeAtMost", values)
    }
    case "copies":
      return translate("decks:issues.copies", {
        card: issue.name,
        have: issue.count,
        max: issue.max,
        diff: issue.count - issue.max,
      })
    case "unique":
      return translate("decks:issues.unique", {
        section: sectionLabel(issue.section),
        card: issue.name,
        have: issue.count,
        diff: issue.count - 1,
      })
    case "domain":
      return translate("decks:issues.domain", {
        card: issue.name,
        domains: formatList(issue.domains.map(domainName)),
        identity: formatList(issue.identity.map(domainName)),
      })
    case "champion":
      return issue.champion.length > 0
        ? translate("decks:issues.champion", {
            card: issue.name,
            champion: formatList(issue.champion),
          })
        : translate("decks:issues.championUnit", { card: issue.name })
    case "signatureCount":
      return translate("decks:issues.signatureCount", {
        have: issue.count,
        max: issue.max,
        diff: issue.count - issue.max,
      })
    case "signatureChampion":
      return translate("decks:issues.signatureChampion", { card: issue.name })
    case "legality":
      return translate(
        issue.status === "banned" ? "decks:issues.banned" : "decks:issues.notLegal",
        { card: issue.name, format: labels.format(issue.format) },
      )
    case "colorIdentity":
      return translate("decks:issues.colorIdentity", {
        card: issue.name,
        colors: issue.colors,
        identity: issue.identity || translate("decks:issues.colorless"),
      })
    case "inkColors":
      return translate("decks:issues.inkColors", {
        have: issue.inks.length,
        inks: formatList(issue.inks),
        max: issue.max,
      })
    case "fabHero":
      return translate(
        issue.expected === "young" ? "decks:issues.youngHero" : "decks:issues.adultHero",
        { card: issue.name },
      )
    case "fabHeroClass":
      return translate("decks:issues.fabHeroClass", { card: issue.name, hero: issue.hero })
    case "fabSection":
      return translate("decks:issues.fabSection", {
        card: issue.name,
        section: sectionLabel(issue.expected),
      })
  }
}

/** why: cards sharing one not-legal reason share one line; every other issue stands alone. */
export function deckIssueLines(issues: readonly DeckIssue[], labels: IssueLabels): string[] {
  const groups: DeckIssue[][] = []
  const legal = new Map<string, DeckIssue[]>()
  for (const issue of issues) {
    const groupable =
      issue.code === "legality" && (issue.status === "not_legal" || issue.status === "not-legal")
    const group = groupable ? legal.get(issue.format) : undefined
    if (group) {
      group.push(issue)
      continue
    }
    const fresh: DeckIssue[] = [issue]
    if (groupable) legal.set(issue.format, fresh)
    groups.push(fresh)
  }
  return groups.map((group) => {
    const issue = group[0]
    if (group.length > 1 && issue.code === "legality") {
      return translate("decks:issues.notLegalGroup", {
        cards: formatList(group.flatMap((item) => (item.code === "legality" ? [item.name] : []))),
        format: labels.format(issue.format),
      })
    }
    return deckIssueText(issue, labels)
  })
}

export function DeckIssues({
  game,
  issues,
  sectionLabel,
}: {
  game: string
  issues: readonly DeckIssue[]
  sectionLabel: (id: string) => string
}) {
  const { themed } = useAppTheme()
  if (issues.length === 0) return null
  const labels: IssueLabels = {
    section: sectionLabel,
    format: (format) => formatName(game, format),
  }
  return (
    <View style={themed($issues)} testID="deck-issues">
      {deckIssueLines(issues, labels).map((text, index) => (
        <Text key={index} size="xs" text={text} />
      ))}
    </View>
  )
}

const $issues: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xxs,
  paddingTop: spacing.md,
})
