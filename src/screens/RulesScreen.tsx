import {
  type ComponentRef,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { FlatList, Keyboard, Platform, Pressable, useWindowDimensions, View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"
import type { ImageStyle } from "expo-image"
import { useFocusEffect } from "expo-router"
import { NavigationContext } from "expo-router/react-navigation"
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated"

import { CardFocusDialog } from "@/components/CardFocusDialog"
import { CardImage } from "@/components/CardImage"
import { CardSymbolText } from "@/components/CardSymbolText"
import { Header, HeaderBack } from "@/components/Header"
import { Icon } from "@/components/Icon"
import { RetryableError } from "@/components/RetryableError"
import { Screen } from "@/components/Screen"
import { SegmentedControl } from "@/components/SegmentedControl"
import { $sizeStyles, Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import { useSheetPresence } from "@/components/useSheetPresence"
import type { BackAction } from "@/features/game/useBackToBoard"
import {
  offlineCardRulingCount,
  useCardRulingsRevision,
  useCardRulingsSearch,
  type CardRulingSearchHit,
} from "@/features/rules/cardRulings"
import {
  adjacentSections,
  excerptSegments,
  findRules,
  RULE_PREVIEW_LINES,
  ruleContext,
  rulePreviewText,
  ruleReferences,
  searchRules,
  type ComprehensiveRules,
  type GlossaryEntry,
  type Rule,
  type RuleChapter,
  type RuleSection,
} from "@/features/rules/comprehensiveRules"
import { RULES_TEXT_IN_APP, type TextRules } from "@/features/rules/gameRules"
import {
  findLocalCardByName,
  searchKeywordReminders,
  useKeywordRemindersVersion,
  useLocalCardSearch,
  type KeywordReminderHit,
} from "@/features/rules/localCards"
import { recentRules, rememberRule } from "@/features/rules/recentRules"
import { useComprehensiveRules } from "@/features/rules/rulesSource"
import { useRulesSearchAnalytics } from "@/features/rules/useRulesSearchAnalytics"
import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { textEnd } from "@/theme/direction"
import type { ThemedStyle } from "@/theme/types"
import { openUrl } from "@/utils/openUrl"
import { useReducedMotion } from "@/utils/useReducedMotion"

import type { LocalCard } from "../../convex/lib/localCards"
import { textSearchKey } from "../../convex/lib/magicDataset"

const TABS_COLLAPSE_MS = 180
const TABS_FALLBACK_HEIGHT = 44
const TABS_EASE = Easing.bezier(0.32, 0.72, 0, 1)

const TABS = ["recent", "contents", "glossary"] as const
type Tab = (typeof TABS)[number]
type Peek = { rule: string; reference: string }

type Row =
  | { kind: "chapter"; key: string; chapter: RuleChapter; open: boolean }
  | { kind: "section"; key: string; section: RuleSection }
  | { kind: "recent"; key: string; id: string; title: string }
  | { kind: "term"; key: string; entry: GlossaryEntry }
  | { kind: "reminder"; key: string; hit: KeywordReminderHit }
  | { kind: "card"; key: string; card: LocalCard }
  | { kind: "ruling"; key: string; hit: CardRulingSearchHit }
  | { kind: "result"; key: string; rule: Rule; matched?: ReadonlySet<string>; partial?: string }
  | { kind: "rule"; key: string; rule: Rule; target: boolean }
  | { kind: "all"; key: string; section: RuleSection }
  | { kind: "nav"; key: string; previous?: RuleSection; next?: RuleSection }

type FocusedCardSelection = {
  card: LocalCard
  openRulings?: boolean
  focusRulingKey?: string
}

export interface RulesScreenProps {
  source: TextRules
  system: string
  entryKey?: string
  ruleId?: string
  glossary?: boolean
  initialQuery?: string
  back?: BackAction
  showBackLabelOnAndroid?: boolean
  onOpenRule: (id: string, query?: string) => void
  onReturnToGame?: () => void
  onCards?: () => void
  /** why: true only when rules open from a game that's being played, so searches tell board lookups from deck building. */
  midGame?: boolean
}

function readerRows(rules: ComprehensiveRules, ruleId: string): Row[] {
  const found = findRules(rules, ruleId)
  if (!found) return []
  const { previous, next } = adjacentSections(rules, found.section.id)
  return [
    ...found.rules.map((rule): Row => ({
      kind: "rule",
      key: rule.id,
      rule,
      target: rule.id === ruleId,
    })),
    ...(found.rules.length < found.section.rules.length
      ? [{ kind: "all", key: "all", section: found.section } as const]
      : []),
    { kind: "nav", key: "nav", previous, next },
  ]
}

function homeRows(
  rules: ComprehensiveRules,
  {
    tab,
    query,
    open,
    recent,
    cards,
    rulings,
    reminders,
  }: {
    tab: Tab
    query: string
    open: ReadonlySet<string>
    recent: string[]
    cards: readonly LocalCard[]
    rulings: readonly CardRulingSearchHit[]
    reminders: readonly KeywordReminderHit[]
  },
): Row[] {
  if (query.trim()) {
    const found = searchRules(rules, query).map((result): Row =>
      result.kind === "term"
        ? { kind: "term", key: `term-${result.entry.term}`, entry: result.entry }
        : { ...result, kind: "result", key: result.rule.id },
    )
    const exact = found.find(
      (row) => row.kind === "term" && row.entry.term.toLowerCase() === query.trim().toLowerCase(),
    )
    const rest = found.filter((row) => row !== exact)
    const exactReminders = reminders
      .filter((hit) => hit.exact)
      .map((hit): Row => ({ kind: "reminder", key: `reminder-${hit.term}`, hit }))
    const partialReminders = reminders
      .filter((hit) => !hit.exact)
      .map((hit): Row => ({ kind: "reminder", key: `reminder-${hit.term}`, hit }))
    const asked = textSearchKey(query).split(" ")
    const isNamed = (card: LocalCard) => {
      const words = new Set(textSearchKey(card.name).split(" "))
      return asked.every((word) => words.has(word))
    }
    const cardRows = (named: boolean) =>
      cards
        .filter((card) => named === isNamed(card))
        .map((card): Row => ({ kind: "card", key: `card-${card.cardId}`, card }))
    const rulingRow = (hit: CardRulingSearchHit): Row => ({
      kind: "ruling",
      key: `ruling-${hit.card.cardId}-${hit.rulingKey}`,
      hit,
    })
    const strongRulings = rulings.filter((hit) => hit.complete).map(rulingRow)
    const otherRulings = rulings.filter((hit) => !hit.complete).map(rulingRow)
    return [
      ...(exact ? [exact] : []),
      ...exactReminders,
      ...cardRows(true),
      ...strongRulings,
      ...rest.slice(0, 2),
      ...otherRulings,
      ...rest.slice(2),
      ...partialReminders,
      ...cardRows(false),
    ]
  }
  if (tab === "glossary")
    return rules.glossary.map((entry) => ({ kind: "term", key: entry.term, entry }))
  if (tab === "recent")
    return recent.flatMap((id): Row[] => {
      const context = ruleContext(rules, id)
      return context
        ? [{ kind: "recent", key: id, id, title: context.topic ?? context.section.title }]
        : []
    })
  return rules.chapters.flatMap((chapter): Row[] => [
    { kind: "chapter", key: `chapter-${chapter.id}`, chapter, open: open.has(chapter.id) },
    ...(open.has(chapter.id)
      ? chapter.sections.map((section): Row => ({ kind: "section", key: section.id, section }))
      : []),
  ])
}

export function RulesScreen({
  source,
  system,
  entryKey,
  ruleId,
  glossary,
  initialQuery,
  back,
  showBackLabelOnAndroid,
  onOpenRule,
  onReturnToGame,
  onCards,
  midGame = false,
}: RulesScreenProps) {
  const { theme, themed } = useAppTheme()
  const reducedMotion = useReducedMotion()
  const navigation = useContext(NavigationContext)
  const { rules, failed, retry } = useComprehensiveRules(source)
  const [query, setQuery] = useState(initialQuery ?? "")
  const [recent, setRecent] = useState(() => recentRules(source.cacheKey))
  const [tab, setTab] = useState<Tab>(() =>
    glossary ? "glossary" : recent.length > 0 ? "recent" : "contents",
  )
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const [peek, setPeek] = useState<Peek>()
  const [focusedCard, setFocusedCard] = useState<FocusedCardSelection>()
  const cardSheet = useSheetPresence(focusedCard)
  const shownSelection = cardSheet.shown
  const shownCard = shownSelection?.card
  const pendingRule = useRef<string | undefined>(undefined)
  const glossaryTerms = useMemo(
    () => new Set(rules?.glossary.map((entry) => entry.term.toLowerCase()) ?? []),
    [rules],
  )
  const cards = useLocalCardSearch(system, ruleId ? "" : query)
  const rulings = useCardRulingsSearch(system, ruleId ? "" : query, { glossaryTerms })
  const rulingsRevision = useCardRulingsRevision()
  const remindersVersion = useKeywordRemindersVersion()
  const reminders = useMemo(() => {
    void remindersVersion
    if (!rules || ruleId || !query.trim()) return []
    return searchKeywordReminders(system, query).filter((hit) => !source.keyword?.(rules, hit.term))
  }, [query, remindersVersion, ruleId, rules, source, system])
  useFocusEffect(useCallback(() => setRecent(recentRules(source.cacheKey)), [source.cacheKey]))
  const rows = useMemo(
    () =>
      !rules
        ? []
        : ruleId
          ? readerRows(rules, ruleId)
          : homeRows(rules, { tab, query, open, recent, cards, rulings, reminders }),
    [rules, ruleId, tab, query, open, recent, cards, rulings, reminders],
  )
  const targetIndex = rows.findIndex((row) => row.kind === "rule" && row.target)
  const activeEntry = entryKey ?? ruleId ?? "home"
  const [viewportHeight, setViewportHeight] = useState(0)
  const [measuredContent, setMeasuredContent] = useState({ entry: activeEntry, height: 0 })
  const [measuredRows, setMeasuredRows] = useState<{
    entry: string
    heights: Readonly<Record<string, number>>
  }>({ entry: activeEntry, heights: {} })
  const contentHeight = measuredContent.entry === activeEntry ? measuredContent.height : 0
  const rowHeights = measuredRows.entry === activeEntry ? measuredRows.heights : {}
  const above = rows.slice(0, Math.max(0, targetIndex))
  // why: the list stays at least one screen taller than the rules above the target, so the target can reach the top of a short section and stay there.
  const pinnedHeight =
    targetIndex > 0 && viewportHeight > 0 && above.every((row) => row.key in rowHeights)
      ? above.reduce((sum, row) => sum + rowHeights[row.key], viewportHeight)
      : undefined
  const list = useRef<FlatList<Row>>(null)
  const searchField = useRef<ComponentRef<typeof TextField>>(null)
  const pendingAutoFocus = useRef(!ruleId && !glossary && !initialQuery)
  const scrollOffsets = useRef(new Map<string, number>())
  const scrolledForEntry = useRef<string | undefined>(undefined)
  const savedScrollOffset = scrollOffsets.current.get(activeEntry)
  const section = rules && ruleId ? findRules(rules, ruleId)?.section : undefined
  useEffect(() => {
    setPeek(undefined)
    scrolledForEntry.current = undefined
    if (!ruleId) setRecent(recentRules(source.cacheKey))
  }, [activeEntry, ruleId, source.cacheKey])
  useEffect(() => {
    if (section && ruleId) rememberRule(source.cacheKey, ruleId)
  }, [section, ruleId, source.cacheKey])
  useEffect(() => {
    if (scrolledForEntry.current === activeEntry) return undefined
    if (savedScrollOffset !== undefined) {
      if (viewportHeight <= 0) return undefined
      if (targetIndex > 0 && (pinnedHeight === undefined || contentHeight + 1 < pinnedHeight))
        return undefined
      if (savedScrollOffset === 0 || contentHeight + 1 >= savedScrollOffset + viewportHeight) {
        scrolledForEntry.current = activeEntry
        list.current?.scrollToOffset({ offset: savedScrollOffset, animated: false })
        return undefined
      }
      if (contentHeight <= 0) return undefined
      // why: clearing a bottom rule peek can leave the list shorter than the saved offset, so settle to the closest reachable offset if no taller layout arrives.
      const timer = setTimeout(() => {
        if (scrolledForEntry.current === activeEntry) return
        scrolledForEntry.current = activeEntry
        list.current?.scrollToOffset({
          offset: Math.max(0, Math.min(savedScrollOffset, contentHeight - viewportHeight)),
          animated: false,
        })
      }, 120)
      return () => clearTimeout(timer)
    }
    // why: layout heights are pixel-rounded floats, so the content can measure a hair under the sum it was sized to.
    if (pinnedHeight === undefined || contentHeight + 1 < pinnedHeight) return undefined
    scrolledForEntry.current = activeEntry
    list.current?.scrollToIndex({ index: targetIndex, animated: false })
    return undefined
  }, [activeEntry, contentHeight, pinnedHeight, savedScrollOffset, targetIndex, viewportHeight])
  const title = section ? `${section.id}. ${section.title}` : translate("play:rules.title")
  const home = !ruleId
  useEffect(() => {
    if (!home) {
      pendingAutoFocus.current = false
      return
    }
    if (!pendingAutoFocus.current || !rules) return
    const focus = () => {
      if (!pendingAutoFocus.current) return
      pendingAutoFocus.current = false
      searchField.current?.focus()
    }
    if (Platform.OS === "web" || !navigation) {
      focus()
      return
    }
    // why: iOS blocks the UI thread over 100 ms to bring up the keyboard, so wait for the push transition to finish before focusing.
    const unsubscribe = (
      navigation as unknown as {
        addListener?: (
          event: "transitionEnd",
          cb: (event: { data?: { closing?: boolean } }) => void,
        ) => () => void
      }
    ).addListener?.("transitionEnd", (event) => {
      if (event?.data?.closing) return
      focus()
    })
    const fallback = setTimeout(focus, 400)
    return () => {
      unsubscribe?.()
      clearTimeout(fallback)
    }
  }, [home, navigation, rules])
  const searching = home && Boolean(query.trim())
  const { fontScale } = useWindowDimensions()
  const resultText = Math.ceil(
    ($sizeStyles.sm.lineHeight +
      theme.spacing.xxxs +
      RULE_PREVIEW_LINES * $sizeStyles.xs.lineHeight) *
      fontScale,
  )
  const resultRow: ViewStyle | undefined = searching
    ? { height: resultText + 2 * theme.spacing.sm + 1, overflow: "hidden" }
    : undefined
  const searchResults = rows.flatMap((row) =>
    row.kind === "result"
      ? [row.rule.id]
      : row.kind === "term" || row.kind === "reminder"
        ? ["glossary"]
        : row.kind === "ruling"
          ? ["ruling"]
          : row.kind === "card"
            ? ["card"]
            : [],
  )
  const searchAnalytics = useRulesSearchAnalytics(
    system,
    searching && rules ? { query, results: searchResults } : undefined,
    { midGame, searchSurface: "rules" },
  )
  const openResult = (id: string, index: number) => {
    if (searching) searchAnalytics.openRule(index + 1, id)
    onOpenRule(id, searching ? query : undefined)
  }

  const toggleChapter = (id: string) =>
    setOpen((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const togglePeek = (rule: string, reference: string) =>
    setPeek((current) =>
      current?.rule === rule && current.reference === reference ? undefined : { rule, reference },
    )

  function renderRow({ item, index }: { item: Row; index: number }) {
    switch (item.kind) {
      case "chapter":
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: item.open }}
            onPress={() => toggleChapter(item.chapter.id)}
            style={themed($chapterRow)}
            testID={`rules-chapter-${item.chapter.id}`}
          >
            <Text size="sm" weight="medium" style={$flex} text={item.chapter.title} />
            <Text size="xs" tone="dim" style={$ruleId} text={item.chapter.id} />
            <Icon
              icon="caretRight"
              size={16}
              color={theme.colors.textDim}
              style={item.open ? $caretOpen : undefined}
            />
          </Pressable>
        )
      case "section":
        return (
          <Pressable
            accessibilityRole="link"
            onPress={() => onOpenRule(item.section.id)}
            style={themed($sectionRow)}
            testID={`rules-section-${item.section.id}`}
          >
            <Text size="sm" style={$flex} text={item.section.title} />
            <Text size="xs" tone="dim" style={$ruleId} text={item.section.id} />
          </Pressable>
        )
      case "recent":
        return (
          <Pressable
            accessibilityRole="link"
            onPress={() => onOpenRule(item.id)}
            style={themed($recentRow)}
            testID={`rules-recent-${item.id}`}
          >
            <Text size="sm" numberOfLines={1} style={$flex} text={item.title} />
            <Text size="xs" tone="dim" style={$ruleId} text={item.id} />
          </Pressable>
        )
      case "all":
        return (
          <Pressable
            accessibilityRole="link"
            onPress={() => onOpenRule(item.section.id)}
            style={themed($allRow)}
            testID={`rules-section-${item.section.id}`}
          >
            <Text
              size="sm"
              style={themed($link)}
              tx="play:rules.allOf"
              txOptions={{ section: `${item.section.id}. ${item.section.title}` }}
            />
          </Pressable>
        )
      case "term": {
        const citedRule =
          item.entry.ruleId ??
          ruleReferences(item.entry.text, source.references).find(
            (part) => typeof part !== "string",
          )?.id
        const body = (
          <>
            <Text size="sm" weight="medium" numberOfLines={1} text={item.entry.term} />
            <RuleText
              reference={source.references}
              text={item.entry.text}
              onPressReference={(id) => openResult(id, index)}
              lines={searching ? 2 : undefined}
              size={searching ? "xs" : "sm"}
              dim
            />
          </>
        )
        return citedRule ? (
          <Pressable
            accessibilityRole="link"
            onPress={() => openResult(citedRule, index)}
            style={({ pressed }) => [themed($entry), resultRow, pressed && $pressed]}
            testID={`rules-term-${item.entry.term}`}
          >
            {body}
          </Pressable>
        ) : (
          <View style={[themed($entry), resultRow]}>{body}</View>
        )
      }
      case "reminder": {
        const sourceCard = findLocalCardByName(system, item.hit.cardName)
        const body = (
          <>
            <View style={themed($resultHeader)}>
              <Text
                size="sm"
                weight="medium"
                numberOfLines={1}
                style={$flex}
                text={item.hit.term}
              />
              <Text size="xs" tone="dim" style={$ruleId} tx="decks:cardFocus.reminderText" />
            </View>
            <Text size="xs" tone="dim" numberOfLines={RULE_PREVIEW_LINES} text={item.hit.text} />
          </>
        )
        return sourceCard ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={joinParts([
              item.hit.term,
              translate("decks:cardFocus.reminderText"),
              item.hit.text,
              translate("decks:cardFocus.fromCard", { card: item.hit.cardName }),
            ])}
            onPress={() => {
              if (searching) searchAnalytics.pickCard(index + 1, sourceCard.name)
              Keyboard.dismiss()
              setFocusedCard({ card: sourceCard })
            }}
            style={({ pressed }) => [themed($entry), resultRow, pressed && $pressed]}
            testID={`rules-reminder-${item.hit.term}`}
          >
            {body}
          </Pressable>
        ) : (
          <View style={[themed($entry), resultRow]} testID={`rules-reminder-${item.hit.term}`}>
            {body}
          </View>
        )
      }
      case "card": {
        const rulingCount = offlineCardRulingCount(system, item.card)
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={joinParts([
              item.card.name,
              item.card.typeLine,
              rulingCount > 0
                ? translate("play:rules.rulingsCount", { count: rulingCount })
                : undefined,
            ])}
            onPress={() => {
              // why: a card row is a pick, not a rule open, so it flushes the rules search and reports to the card funnel instead of rules_opened.
              if (searching) searchAnalytics.pickCard(index + 1, item.card.name)
              Keyboard.dismiss()
              setFocusedCard({ card: item.card, openRulings: true })
            }}
            style={({ pressed }) => [themed($cardRow), resultRow, pressed && $pressed]}
            testID={`rules-card-${item.card.cardId}`}
          >
            <CardImage
              game={system}
              cardId={item.card.cardId}
              source={item.card.smallImageUrl ?? item.card.imageUrl}
              compact
              style={[themed($thumbnail), { height: resultText - 2 * theme.spacing.xs }]}
              accessibilityLabel={item.card.name}
            />
            <View style={$flex}>
              <View style={themed($resultHeader)}>
                <Text
                  size="sm"
                  weight="medium"
                  numberOfLines={1}
                  style={$flex}
                  text={item.card.name}
                />
                {rulingCount > 0 ? (
                  <Text
                    size="xs"
                    tone="dim"
                    style={$ruleId}
                    tx="play:rules.rulingsCount"
                    txOptions={{ count: rulingCount }}
                  />
                ) : null}
              </View>
              {item.card.typeLine ? (
                <Text size="xs" tone="dim" numberOfLines={1} text={item.card.typeLine} />
              ) : null}
              {item.card.oracleText ? (
                <CardSymbolText
                  game={system}
                  size="xs"
                  tone="dim"
                  numberOfLines={RULE_PREVIEW_LINES - 1}
                  text={item.card.oracleText}
                />
              ) : null}
            </View>
          </Pressable>
        )
      }
      case "ruling": {
        const segments = excerptSegments(item.hit.previewText, item.hit.matched, item.hit.partial)
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={joinParts([
              item.hit.card.name,
              item.hit.cardQualifier,
              translate("play:rules.ruling"),
              item.hit.previewText,
            ])}
            onPress={() => {
              if (searching) searchAnalytics.pickCard(index + 1, item.hit.card.name)
              Keyboard.dismiss()
              setFocusedCard({
                card: item.hit.card,
                openRulings: true,
                focusRulingKey: item.hit.rulingKey,
              })
            }}
            style={({ pressed }) => [themed($entry), resultRow, pressed && $pressed]}
            testID={`rules-ruling-${item.hit.card.cardId}`}
          >
            <View style={themed($resultHeader)}>
              <Text
                size="sm"
                weight="medium"
                numberOfLines={1}
                style={item.hit.cardQualifier ? $shrink : $flex}
                text={item.hit.card.name}
              />
              {item.hit.cardQualifier ? (
                <Text
                  size="xs"
                  tone="dim"
                  numberOfLines={1}
                  style={$flex}
                  text={item.hit.cardQualifier}
                />
              ) : null}
              <Text size="xs" tone="dim" style={$ruleId} tx="play:rules.ruling" />
            </View>
            <Text size="xs" tone="dim" numberOfLines={RULE_PREVIEW_LINES}>
              {segments.map((segment, segmentIndex) =>
                segment.matched ? (
                  <Text key={segmentIndex} size="xs" weight="medium" text={segment.text} />
                ) : (
                  segment.text
                ),
              )}
            </Text>
          </Pressable>
        )
      }
      case "result": {
        // why: a search lists up to 50 results, so each excerpt is built only when its row renders.
        const context = rules && ruleContext(rules, item.rule.id)
        const title = context?.section.title
        const topic = context?.topic
        const heading = topic ?? title
        const sectionSubtitle =
          topic && title && title.toLowerCase() !== topic.toLowerCase() ? title : undefined
        const segments = excerptSegments(
          rulePreviewText(context?.group ?? [item.rule], item.rule),
          item.matched,
          item.partial,
        )
        return (
          <Pressable
            accessibilityRole="link"
            onPress={() => openResult(item.rule.id, index)}
            style={({ pressed }) => [themed($entry), resultRow, pressed && $pressed]}
            testID={`rule-${item.rule.id}`}
          >
            <View style={themed($resultHeader)}>
              {heading ? (
                <Text
                  size="sm"
                  weight="medium"
                  numberOfLines={1}
                  style={sectionSubtitle ? $shrink : $flex}
                  text={heading}
                />
              ) : null}
              {sectionSubtitle ? (
                <Text size="xs" tone="dim" numberOfLines={1} style={$flex} text={sectionSubtitle} />
              ) : null}
              <Text size="xs" tone="dim" style={$ruleId} text={item.rule.id} />
            </View>
            <Text size="xs" tone="dim" numberOfLines={RULE_PREVIEW_LINES}>
              {segments.map((segment, segmentIndex) =>
                segment.matched ? (
                  <Text key={segmentIndex} size="xs" weight="medium" text={segment.text} />
                ) : (
                  segment.text
                ),
              )}
            </Text>
          </Pressable>
        )
      }
      case "rule": {
        const peeking = peek?.rule === item.rule.id ? peek.reference : undefined
        return (
          <View
            style={[themed($rule), item.target && themed($ruleTarget)]}
            testID={`rule-${item.rule.id}`}
            onLayout={
              index < targetIndex
                ? (event) => {
                    const height = event.nativeEvent.layout.height
                    setMeasuredRows((current) => {
                      const prev = current.entry === activeEntry ? current.heights : {}
                      return prev[item.key] === height
                        ? current
                        : { entry: activeEntry, heights: { ...prev, [item.key]: height } }
                    })
                  }
                : undefined
            }
          >
            <RuleText
              reference={source.references}
              text={item.rule.text}
              active={peeking}
              onPressReference={(reference) => togglePeek(item.rule.id, reference)}
              prefix={
                <>
                  <Text
                    size="xs"
                    weight={item.target || /\d$/.test(item.rule.id) ? "medium" : undefined}
                    tone={item.target ? undefined : "dim"}
                    style={[$tabular, item.target && themed($link)]}
                    text={item.rule.id}
                  />
                  {"  "}
                </>
              }
            />
            {item.rule.examples.map((example) => (
              <View key={example} style={themed($example)}>
                <RuleText
                  reference={source.references}
                  text={example}
                  active={peeking}
                  onPressReference={(reference) => togglePeek(item.rule.id, reference)}
                  dim
                />
              </View>
            ))}
            {rules && peeking ? <RulePeek rules={rules} id={peeking} onOpen={onOpenRule} /> : null}
          </View>
        )
      }
      case "nav":
        return (
          <View style={themed($nav)}>
            {item.previous ? (
              <SectionLink section={item.previous} onOpen={onOpenRule} direction="previous" />
            ) : (
              <View style={$flex} />
            )}
            {item.next ? (
              <SectionLink section={item.next} onOpen={onOpenRule} direction="next" />
            ) : null}
          </View>
        )
    }
  }

  const officialLink = (
    <Pressable accessibilityRole="link" onPress={() => void openUrl(source.pageUrl)}>
      <Text size="sm" style={themed($link)} tx="play:rules.official" />
    </Pressable>
  )

  const tabsOpen = useSharedValue(searching ? 0 : 1)
  const tabsHeight = useSharedValue(TABS_FALLBACK_HEIGHT)
  useEffect(() => {
    const target = searching ? 0 : 1
    if (reducedMotion) {
      tabsOpen.set(target)
      return
    }
    tabsOpen.set(withTiming(target, { duration: TABS_COLLAPSE_MS, easing: TABS_EASE }))
  }, [reducedMotion, searching, tabsOpen])
  const tabsGap = theme.spacing.sm
  const tabsAnimatedStyle = useAnimatedStyle(() => ({
    opacity: tabsOpen.value,
    maxHeight: interpolate(tabsOpen.value, [0, 1], [0, tabsHeight.value + tabsGap]),
    paddingTop: interpolate(tabsOpen.value, [0, 1], [0, tabsGap]),
  }))

  const searchBar = (
    <View style={themed($searchBar)}>
      <TextField
        ref={searchField}
        testID="rules-search"
        accessibilityLabel={translate("play:rules.search")}
        placeholderTx="play:rules.search"
        value={query}
        onChangeText={setQuery}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        clearable
      />
      <Animated.View
        pointerEvents={searching ? "none" : "auto"}
        style={[$tabsClip, tabsAnimatedStyle]}
      >
        <View
          onLayout={(event) => {
            const measured = event.nativeEvent.layout.height
            if (measured > 0) tabsHeight.set(measured)
          }}
        >
          <SegmentedControl
            testID="rules-tabs"
            segments={TABS.map((id) => ({ id, label: translate(`play:rules.${id}`) }))}
            selectedId={tab}
            onSelect={(id) => setTab(TABS.find((candidate) => candidate === id) ?? tab)}
          />
        </View>
      </Animated.View>
    </View>
  )

  const messageBody = !RULES_TEXT_IN_APP ? (
    <View style={themed($message)}>
      <Text size="sm" tx="play:rules.webOnly" txOptions={{ publisher: source.publisher }} />
      {officialLink}
    </View>
  ) : !rules ? (
    <View style={themed($message)}>
      {failed ? (
        <RetryableError
          message={translate("play:rules.failed")}
          onRetry={retry}
          testID="rules-failed"
        />
      ) : (
        <Text
          size="sm"
          tone="dim"
          tx="play:rules.downloading"
          txOptions={{ publisher: source.publisher }}
        />
      )}
    </View>
  ) : null

  const listNode = rules ? (
    <FlatList
      key={activeEntry}
      ref={list}
      testID="rules-list"
      style={$flex}
      data={rows}
      extraData={peek ?? rulingsRevision}
      initialNumToRender={Math.max(10, targetIndex + 1)}
      // why: the default window spans all 50 results, so every keystroke re-rendered every one.
      windowSize={searching ? 3 : undefined}
      scrollEventThrottle={100}
      onScrollBeginDrag={() => {
        scrolledForEntry.current = activeEntry
      }}
      onScroll={(event) => {
        const y = event.nativeEvent.contentOffset.y
        if (y > 0) scrolledForEntry.current = activeEntry
        scrollOffsets.current.set(activeEntry, y)
      }}
      onLayout={(event) => setViewportHeight(event.nativeEvent.layout.height)}
      onContentSizeChange={
        targetIndex > 0 || savedScrollOffset !== undefined
          ? (_, height) => setMeasuredContent({ entry: activeEntry, height })
          : undefined
      }
      onScrollToIndexFailed={({ index }) =>
        setTimeout(() => list.current?.scrollToIndex({ index, animated: false }), 50)
      }
      keyExtractor={(row) => row.key}
      renderItem={renderRow}
      automaticallyAdjustContentInsets={false}
      contentInsetAdjustmentBehavior="never"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={[
        themed($list),
        pinnedHeight !== undefined && { minHeight: pinnedHeight },
      ]}
      ListEmptyComponent={
        <Text
          size="sm"
          tone="dim"
          tx={
            ruleId
              ? "play:rules.notFound"
              : searching
                ? "play:rules.noResults"
                : "play:rules.noRecent"
          }
        />
      }
      ListFooterComponent={
        home &&
        !searching &&
        (tab === "contents" || (source.format === "bundled" && tab === "glossary")) ? (
          <View style={themed($footer)}>
            {rules.effectiveDate ? (
              <Text
                size="xs"
                tone="dim"
                tx="play:rules.effective"
                txOptions={{ date: rules.effectiveDate }}
              />
            ) : null}
            {officialLink}
            {rules.notice.map((line) => (
              <Text key={line} size="xxs" tone="dim" text={line} />
            ))}
          </View>
        ) : null
      }
    />
  ) : null

  const cardDialog = shownCard ? (
    <CardFocusDialog
      card={{
        game: system,
        cardId: shownCard.cardId,
        oracleId: shownCard.oracleId,
        name: shownCard.name,
        imageUrl: shownCard.imageUrl,
        smallImageUrl: shownCard.smallImageUrl,
        quantity: 0,
        boardLabel: "",
      }}
      details={shownCard}
      showQuantity={false}
      initialRulingsOpen={shownSelection?.openRulings}
      focusRulingKey={shownSelection?.focusRulingKey}
      visible={cardSheet.visible}
      onClose={() => setFocusedCard(undefined)}
      onDismissed={() => {
        cardSheet.onDismissed()
        const rule = pendingRule.current
        pendingRule.current = undefined
        if (rule) onOpenRule(rule)
      }}
      onOpenRule={(id) => {
        pendingRule.current = id
        setFocusedCard(undefined)
      }}
    />
  ) : null

  return (
    <Screen
      preset="fixed"
      safeAreaEdges={["bottom"]}
      backgroundColor={theme.colors.background}
      contentContainerStyle={$flex}
    >
      <Header
        title={title}
        titleMode={onReturnToGame && !home ? "flex" : "center"}
        safeAreaEdges={["top"]}
        LeftActionComponent={
          back ? (
            <HeaderBack
              testID="rules-back"
              showLabelOnAndroid={showBackLabelOnAndroid ?? Boolean(onReturnToGame)}
              {...back}
            />
          ) : undefined
        }
        rightTx={
          onReturnToGame ? "connected:nearby.backToGame" : onCards ? "play:rules.cards" : undefined
        }
        onRightPress={onReturnToGame ?? onCards}
      />
      {messageBody ?? (
        <>
          {home ? searchBar : null}
          {listNode}
        </>
      )}
      {cardDialog}
    </Screen>
  )
}

function SectionLink({
  section,
  onOpen,
  direction,
}: {
  section: RuleSection
  onOpen: (id: string) => void
  direction: "previous" | "next"
}) {
  const { themed } = useAppTheme()
  const label = `${section.id}. ${section.title}`
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => onOpen(section.id)}
      style={[$flex, direction === "next" && $alignEnd]}
      testID={`rules-${direction}`}
    >
      <Text
        size="xs"
        style={[themed($link), direction === "next" && $textEnd]}
        text={direction === "previous" ? `‹ ${label}` : `${label} ›`}
      />
    </Pressable>
  )
}

function RulePeek({
  rules,
  id,
  onOpen,
}: {
  rules: ComprehensiveRules
  id: string
  onOpen: (id: string) => void
}) {
  const { themed } = useAppTheme()
  const found = findRules(rules, id)
  const start = Math.max(0, found?.rules.findIndex((rule) => rule.id === id) ?? 0)
  return (
    <View style={themed($peek)} testID={`rule-peek-${id}`}>
      {found ? (
        <>
          <View style={themed($peekHeader)}>
            <Text
              size="xs"
              weight="medium"
              style={$flex}
              // eslint-disable-next-line no-restricted-syntax -- why: the rules and their numbering are published in English only, so this line is quoted as written.
              text={`${found.section.id}. ${found.section.title}`}
            />
            <Pressable accessibilityRole="link" hitSlop={12} onPress={() => onOpen(id)}>
              <Text size="xs" style={themed($link)} tx="play:rules.open" />
            </Pressable>
          </View>
          {found.rules.slice(start, start + 3).map((rule) => (
            <Text
              key={rule.id}
              size="xs"
              tone="dim"
              numberOfLines={4}
              // eslint-disable-next-line no-restricted-syntax -- why: the rules and their numbering are published in English only, so this line is quoted as written.
              text={`${rule.id} ${rule.text}`}
            />
          ))}
        </>
      ) : (
        <Text size="xs" tone="dim" tx="play:rules.notFound" />
      )}
    </View>
  )
}

function RuleText({
  text,
  reference,
  onPressReference,
  active,
  dim,
  lines,
  size = "sm",
  prefix,
}: {
  text: string
  reference: RegExp
  onPressReference: (id: string) => void
  active?: string
  dim?: boolean
  lines?: number
  size?: "sm" | "xs"
  prefix?: ReactNode
}) {
  const { themed } = useAppTheme()
  return (
    <Text size={size} tone={dim ? "dim" : undefined} numberOfLines={lines}>
      {prefix}
      {ruleReferences(text, reference).map((part, index) =>
        typeof part === "string" ? (
          part
        ) : (
          <Text
            key={index}
            size={size}
            accessibilityRole="link"
            style={[themed($link), part.id === active && $active]}
            onPress={() => onPressReference(part.id)}
            text={part.id}
          />
        ),
      )}
    </Text>
  )
}

const $flex: ViewStyle = { flex: 1 }
const $shrink: TextStyle = { flexShrink: 1 }
const $alignEnd: ViewStyle = { alignItems: "flex-end" }
const $textEnd: TextStyle = { textAlign: textEnd }
const $tabular: TextStyle = { fontVariant: ["tabular-nums"] }
const $ruleId: TextStyle = { flexShrink: 0, fontVariant: ["tabular-nums"] }
const $caretOpen = { transform: [{ rotate: "90deg" }] }
const $active: TextStyle = { textDecorationLine: "underline" }
const $pressed: ViewStyle = { opacity: 0.7 }
const $tabsClip: ViewStyle = { overflow: "hidden" }
const $list: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingHorizontal: spacing.md,
  paddingBottom: spacing.xl,
})
const $searchBar: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingHorizontal: spacing.md,
  paddingBottom: spacing.xs,
})
const $message: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  padding: spacing.md,
  gap: spacing.sm,
})
const $chapterRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  minHeight: 44,
  paddingVertical: spacing.xs,
  borderTopWidth: 1,
  borderTopColor: colors.separator,
})
const $sectionRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "baseline",
  gap: spacing.sm,
  minHeight: 36,
  paddingVertical: spacing.xxs,
  paddingStart: spacing.md,
})
const $allRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  justifyContent: "center",
  minHeight: 44,
  paddingVertical: spacing.xs,
})
const $recentRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "baseline",
  gap: spacing.sm,
  minHeight: 44,
  paddingVertical: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $thumbnail: ThemedStyle<ImageStyle> = ({ colors }) => ({
  aspectRatio: 488 / 680,
  backgroundColor: colors.separator,
})
const $cardRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingVertical: spacing.sm,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $entry: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  gap: spacing.xxxs,
  paddingVertical: spacing.sm,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $resultHeader: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "baseline",
  gap: spacing.xs,
})
const $rule: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xxs,
  paddingVertical: spacing.xs,
})
const $ruleTarget: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  borderStartWidth: 2,
  borderStartColor: colors.tint,
  paddingStart: spacing.xs,
  marginStart: -(spacing.xs + 2),
})
const $example: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  paddingStart: spacing.sm,
  borderStartWidth: 2,
  borderStartColor: colors.separator,
})
const $peek: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  gap: spacing.xxs,
  marginTop: spacing.xxs,
  paddingVertical: spacing.xs,
  paddingStart: spacing.sm,
  borderStartWidth: 2,
  borderStartColor: colors.tint,
})
const $peekHeader: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "baseline",
  gap: spacing.sm,
})
const $nav: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  gap: spacing.md,
  marginTop: spacing.lg,
  paddingTop: spacing.sm,
  borderTopWidth: 1,
  borderTopColor: colors.separator,
})
const $footer: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  marginTop: spacing.lg,
  gap: spacing.xs,
})
const $link: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.brandText })
