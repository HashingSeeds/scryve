import { useEffect, useMemo, useState } from "react"
import { ScrollView, View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"

import type { FocusedCardDetails } from "@/components/CardFocusDialog"
import { SectionHeader } from "@/components/NumberLane"
import { Sheet } from "@/components/Sheet"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { useCatalogSync } from "@/features/collection/catalogSync"
import { domainName, formatName } from "@/features/game/playSystems"
import { formatList, formatNumber, formatSum, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { textEnd } from "@/theme/direction"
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

export type DeckIssueSheetItem = {
  key: string
  primary: string
  detail?: string
}

export type DeckIssueSheetGroup = {
  key: string
  title: string
  count: number
  items: readonly DeckIssueSheetItem[]
}

export type DeckIssueSummary = {
  inline: readonly string[]
  hasMore: boolean
  totalCount: number
  groups: readonly DeckIssueSheetGroup[]
}

export const MAX_INLINE_ISSUES = 3

function isDeckLevelIssue(issue: DeckIssue) {
  return (
    issue.code === "size" ||
    issue.code === "fabHero" ||
    issue.code === "inkColors" ||
    issue.code === "signatureCount"
  )
}

function cardIssueGroupKey(issue: DeckIssue): string {
  switch (issue.code) {
    case "copies":
      return `copies:${issue.max}`
    case "unique":
      return `unique:${issue.section}`
    case "legality":
      return `legality:${issue.status === "banned" ? "banned" : "not_legal"}:${issue.format}`
    case "colorIdentity":
      return `colorIdentity:${issue.identity}`
    case "domain":
      return `domain:${issue.identity.join(",")}`
    case "champion":
      return "champion"
    case "signatureChampion":
      return "signatureChampion"
    case "fabHeroClass":
      return `fabHeroClass:${issue.hero}`
    case "fabSection":
      return `fabSection:${issue.expected}`
    default:
      return `deck:${issue.code}`
  }
}

function groupedCardInlineLine(group: readonly DeckIssue[], labels: IssueLabels): string {
  const first = group[0]
  if (group.length === 1) return deckIssueText(first, labels)
  const count = group.length
  switch (first.code) {
    case "copies":
      return translate("decks:issues.copiesGroup", { count, max: first.max })
    case "unique":
      return translate("decks:issues.uniqueGroup", {
        count,
        section: labels.section(first.section),
      })
    case "legality":
      return translate(
        first.status === "banned" ? "decks:issues.bannedGroup" : "decks:issues.notLegalCount",
        { count, format: labels.format(first.format) },
      )
    case "colorIdentity":
      return translate("decks:issues.colorIdentityGroup", {
        count,
        identity: first.identity || translate("decks:issues.colorless"),
      })
    case "domain":
      return translate("decks:issues.domainGroup", {
        count,
        identity: formatList(first.identity.map(domainName)),
      })
    case "champion":
      return translate("decks:issues.championGroup", { count })
    case "signatureChampion":
      return translate("decks:issues.signatureChampionGroup", { count })
    case "fabHeroClass":
      return translate("decks:issues.fabHeroClassGroup", { count, hero: first.hero })
    case "fabSection":
      return translate("decks:issues.fabSectionGroup", {
        count,
        section: labels.section(first.expected),
      })
    default:
      return deckIssueText(first, labels)
  }
}

function sheetGroupTitle(first: DeckIssue, labels: IssueLabels): string {
  switch (first.code) {
    case "copies":
      return translate("decks:issues.groupCopies")
    case "unique":
      return translate("decks:issues.groupUnique")
    case "legality":
      return translate(
        first.status === "banned" ? "decks:issues.groupBanned" : "decks:issues.groupNotLegal",
        { format: labels.format(first.format) },
      )
    case "colorIdentity":
      return translate("decks:issues.groupColorIdentity")
    case "domain":
      return translate("decks:issues.groupDomain")
    case "champion":
      return translate("decks:issues.groupChampion")
    case "signatureChampion":
      return translate("decks:issues.groupSignatureChampion")
    case "fabHeroClass":
      return translate("decks:issues.groupFabHeroClass")
    case "fabSection":
      return translate("decks:issues.groupFabSection")
    default:
      return translate("decks:issues.groupDeck")
  }
}

function sheetItemForIssue(
  issue: DeckIssue,
  index: number,
  labels: IssueLabels,
): DeckIssueSheetItem {
  switch (issue.code) {
    case "copies":
      return {
        key: `${issue.code}:${issue.name}:${index}`,
        primary: issue.name,
        detail: translate("decks:versionCompare.fromTo", {
          from: formatNumber(issue.count),
          to: formatNumber(issue.max),
        }),
      }
    case "unique":
      return {
        key: `${issue.code}:${issue.section}:${issue.name}:${index}`,
        primary: issue.name,
        detail: translate("decks:versionCompare.fromTo", {
          from: formatNumber(issue.count),
          to: formatNumber(1),
        }),
      }
    case "legality":
      return { key: `${issue.code}:${issue.name}:${index}`, primary: issue.name }
    case "colorIdentity":
      return {
        key: `${issue.code}:${issue.name}:${index}`,
        primary: issue.name,
        detail: issue.colors,
      }
    case "domain":
      return {
        key: `${issue.code}:${issue.name}:${index}`,
        primary: issue.name,
        detail: formatList(issue.domains.map(domainName)),
      }
    case "signatureChampion":
    case "fabHeroClass":
      return { key: `${issue.code}:${issue.name}:${index}`, primary: issue.name }
    case "fabSection":
      return {
        key: `${issue.code}:${issue.name}:${index}`,
        primary: issue.name,
        detail: labels.section(issue.expected),
      }
    default:
      return {
        key: `${issue.code}:${index}`,
        primary: deckIssueText(issue, labels),
      }
  }
}

export function summarizeDeckIssues(
  issues: readonly DeckIssue[],
  labels: IssueLabels,
): DeckIssueSummary {
  const deckLevel: DeckIssue[] = []
  const cardGroups = new Map<string, DeckIssue[]>()
  for (const issue of issues) {
    if (isDeckLevelIssue(issue)) {
      deckLevel.push(issue)
      continue
    }
    const key = cardIssueGroupKey(issue)
    const bucket = cardGroups.get(key)
    if (bucket) bucket.push(issue)
    else cardGroups.set(key, [issue])
  }

  const inlineEntries: { text: string; collapsed: boolean }[] = [
    ...deckLevel.map((issue) => ({ text: deckIssueText(issue, labels), collapsed: false })),
    ...[...cardGroups.values()].map((group) => ({
      text: groupedCardInlineLine(group, labels),
      collapsed: group.length > 1,
    })),
  ]

  const groups: DeckIssueSheetGroup[] = []
  if (deckLevel.length > 0) {
    groups.push({
      key: "deck",
      title: translate("decks:issues.groupDeck"),
      count: deckLevel.length,
      items: deckLevel.map((issue, index) => sheetItemForIssue(issue, index, labels)),
    })
  }
  for (const [key, bucket] of cardGroups.entries()) {
    groups.push({
      key,
      title: sheetGroupTitle(bucket[0], labels),
      count: bucket.length,
      items: bucket.map((issue, index) => sheetItemForIssue(issue, index, labels)),
    })
  }

  return {
    inline: inlineEntries.slice(0, MAX_INLINE_ISSUES).map((entry) => entry.text),
    hasMore:
      inlineEntries.length > MAX_INLINE_ISSUES || inlineEntries.some((entry) => entry.collapsed),
    totalCount: issues.length,
    groups,
  }
}

export type DeckIssueLine = {
  text: string
  cards: readonly string[]
  reasons: ReadonlyMap<string, string>
  hasHiddenDeckLevel: boolean
}

export function deckIssueLine(
  issues: readonly DeckIssue[],
  labels: IssueLabels,
): DeckIssueLine | undefined {
  if (issues.length === 0) return undefined
  const sizes = issues.flatMap((issue) => (issue.code === "size" ? [issue] : []))
  const sizeParts = [
    ...sizes.filter((issue) => issue.sections.includes("main")),
    ...sizes.filter((issue) => !issue.sections.includes("main")),
  ].map((issue) => {
    const values = { have: issue.count, target: issue.target }
    return issue.sections.includes("main")
      ? translate("decks:issues.sizeShort", values)
      : translate("decks:issues.sizeOfSection", {
          ...values,
          sections: formatSum(issue.sections.map(labels.section)),
        })
  })
  const otherDeckParts = issues
    .filter((issue) => issue.code !== "size" && isDeckLevelIssue(issue))
    .map((issue) => deckIssueText(issue, labels))
  const reasons = new Map<string, string>()
  const cardParts: string[] = []
  for (const issue of issues) {
    if (isDeckLevelIssue(issue) || !("name" in issue) || reasons.has(issue.name)) continue
    reasons.set(issue.name, deckIssueText(issue, labels))
    cardParts.push(
      issue.code === "copies"
        ? translate("decks:issues.cardCopies", { card: issue.name, count: issue.count })
        : issue.name,
    )
  }
  const deckLevelParts = [...sizeParts, ...otherDeckParts]
  const parts = [...deckLevelParts, ...cardParts]
  return {
    text: joinParts([
      ...parts.slice(0, 2),
      parts.length > 2 ? translate("decks:issues.more", { count: parts.length - 2 }) : undefined,
    ]),
    cards: [...reasons.keys()],
    reasons,
    hasHiddenDeckLevel: deckLevelParts.length > 2,
  }
}

export function DeckIssuesSheet({
  visible,
  game,
  issues,
  sectionLabel,
  onClose,
}: {
  visible: boolean
  game: string
  issues: readonly DeckIssue[]
  sectionLabel: (id: string) => string
  onClose: () => void
}) {
  const { themed } = useAppTheme()
  const summary = useMemo(() => {
    if (issues.length === 0) return undefined
    const labels: IssueLabels = {
      section: sectionLabel,
      format: (format) => formatName(game, format),
    }
    return summarizeDeckIssues(issues, labels)
  }, [game, issues, sectionLabel])
  if (!summary) return null
  return (
    <Sheet visible={visible} onClose={onClose} testID="deck-issues-sheet">
      <View style={themed($sheetHeader)}>
        <Text preset="subheading" tx="decks:issues.sheetTitle" />
        <TextAction testID="close-deck-issues" tx="common:close" onPress={onClose} />
      </View>
      <ScrollView
        nestedScrollEnabled
        style={themed($sheetScroll)}
        contentContainerStyle={themed([$sheetScrollContent, $sheetContent])}
      >
        {summary.groups.map((group) => (
          <View key={group.key} style={themed($sheetGroup)}>
            <SectionHeader label={group.title} count={formatNumber(group.count)} />
            {group.items.map((item) => (
              <View key={item.key} style={themed($sheetRow)}>
                <Text size="sm" text={item.primary} style={$flex} />
                {item.detail ? (
                  <Text size="xs" tone="dim" text={item.detail} style={$detail} />
                ) : null}
              </View>
            ))}
          </View>
        ))}
      </ScrollView>
    </Sheet>
  )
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
  const [sheetOpen, setSheetOpen] = useState(false)
  const summary = useMemo(() => {
    if (issues.length === 0) return undefined
    const labels: IssueLabels = {
      section: sectionLabel,
      format: (format) => formatName(game, format),
    }
    return summarizeDeckIssues(issues, labels)
  }, [game, issues, sectionLabel])

  useEffect(() => {
    if (!summary?.hasMore) setSheetOpen(false)
  }, [summary?.hasMore])

  if (!summary) return null

  return (
    <View style={themed($issues)} testID="deck-issues">
      {summary.inline.map((text, index) => (
        <Text key={index} size="xs" text={text} />
      ))}
      {summary.hasMore ? (
        <View style={$viewAllRow}>
          <TextAction
            testID="deck-issues-view-all"
            size="xs"
            text={translate("decks:issues.viewAll", { count: summary.totalCount })}
            onPress={() => setSheetOpen(true)}
          />
        </View>
      ) : null}
      {summary.hasMore ? (
        <DeckIssuesSheet
          visible={sheetOpen}
          game={game}
          issues={issues}
          sectionLabel={sectionLabel}
          onClose={() => setSheetOpen(false)}
        />
      ) : null}
    </View>
  )
}

const $issues: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xxs,
  paddingTop: spacing.md,
})
const $viewAllRow: ViewStyle = { alignItems: "flex-start" }
const $flex: ViewStyle = { flex: 1 }
const $detail: TextStyle = { textAlign: textEnd, fontVariant: ["tabular-nums"] }
const $sheetHeader: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  marginBottom: spacing.sm,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $sheetContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingBottom: spacing.xl,
  gap: spacing.md,
})
const $sheetGroup: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xxs,
})
const $sheetRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.sm,
  paddingVertical: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
