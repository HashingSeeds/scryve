import { type ComponentRef, useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { Keyboard, Pressable, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import type { AccountEntry } from "@/components/AppUtilityMenu"
import { CardFocusDialog } from "@/components/CardFocusDialog"
import { Icon } from "@/components/Icon"
import { Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import { useSheetPresence } from "@/components/useSheetPresence"
import { openJoin } from "@/features/connected/openJoin"
import { useGuestDecks } from "@/features/decks/guestDeck"
import type { MyDecks } from "@/features/decks/LocalDeckChoicesSource"
import { useEventsEntry } from "@/features/events/openEvents"
import {
  type ComprehensiveRules,
  ruleContext,
  ruleReferences,
  searchRules,
} from "@/features/rules/comprehensiveRules"
import { gameRules, type GameRules, openRules, RULES_TEXT_IN_APP } from "@/features/rules/gameRules"
import { useLocalCardSearch } from "@/features/rules/localCards"
import { downloadRules, loadStoredRules } from "@/features/rules/rulesSource"
import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { accessibleForeground } from "@/utils/colorContrast"

import {
  boardSearchRows,
  type BoardScreen,
  type BoardSearchHit,
  type BoardSearchRow,
  type BoardSearchScope,
  type BoardSearchTarget,
} from "./boardSearchRows"
import { isLocalCardGame, type LocalCard } from "../../../convex/lib/localCards"
import type { SystemId } from "../../../convex/lib/systems"

export type BoardSearchGo = Partial<Record<Exclude<BoardScreen, "events">, () => void>>

const SCOPES = ["cards", "rules"] as const satisfies readonly BoardSearchScope[]
const SCREENS = [
  "history",
  "account",
  "settings",
  "events",
  "support",
  "decks",
] as const satisfies readonly BoardScreen[]
const JUMPS = SCREENS.slice(0, 4)
const MIN_QUERY = 2
const CHIP_HEIGHT = 34
// why: the chip draws at 34pt, so the slop keeps a 44pt target.
const CHIP_SLOP = (44 - CHIP_HEIGHT) / 2
const JUMP_GLYPH = 18

/** why: the open game menu's search, so a card, a rule, a code or a screen is two taps from the board. */
export function BoardSearch({
  system,
  ownerId,
  accountEntry = "account",
  go,
  onRules,
  onLeave,
  onSearchingChange,
}: {
  system: SystemId | undefined
  ownerId?: string
  accountEntry?: AccountEntry
  go: BoardSearchGo
  onRules?: (system: SystemId, ruleId?: string) => void
  /** why: each destination leaves the board, so the menu is shut when the player comes back. */
  onLeave: () => void
  onSearchingChange: (searching: boolean) => void
}) {
  const { themed } = useAppTheme()
  const insets = useSafeAreaInsets()
  const field = useRef<ComponentRef<typeof TextField>>(null)
  const [query, setQuery] = useState("")
  const [scope, setScope] = useState<BoardSearchScope>("all")
  const [focused, setFocused] = useState(false)
  const [card, setCard] = useState<LocalCard>()
  const cardSheet = useSheetPresence(card)
  const shownCard = cardSheet.shown
  const searched = useDeferredValue(query)
  const typed = searched.trim().length >= MIN_QUERY
  // why: not useGameRules, which needs Convex; a rule row opens Rules, and that route still links out a game whose in-app rules are not released.
  const rules = gameRules(system)
  const hasCards = Boolean(system && RULES_TEXT_IN_APP && isLocalCardGame(system))
  const wants = (source: BoardSearchScope) => scope === "all" || scope === source
  const cards = useLocalCardSearch(hasCards && system ? system : "", wants("cards") ? searched : "")
  const ruleHits = useRuleHits(rules, wants("rules") && typed ? searched : "")
  const [mine, setMine] = useState<MyDecks>()
  const deckNames = useDeckNames(mine)
  const events = useEventsEntry()
  const screenLabels = screenLabelsFor(accountEntry)
  const goTo = (screen: BoardScreen) => (screen === "events" ? events : go[screen])

  const hasQuery = searched.trim() !== ""
  const searching = focused || hasQuery
  // why: told from the handlers rather than an effect, since a report on mount cost the menu's opening a second commit.
  const update = (next: { focused?: boolean; query?: string }) => {
    const nextFocused = next.focused ?? focused
    const nextQuery = next.query ?? query
    if (next.focused !== undefined) setFocused(nextFocused)
    if (next.query !== undefined) setQuery(nextQuery)
    onSearchingChange(nextFocused || nextQuery.trim() !== "")
  }
  useEffect(() => () => onSearchingChange(false), [onSearchingChange])

  const linkRules = rules && (rules.kind === "link" || !RULES_TEXT_IN_APP) ? rules : undefined
  const rows = boardSearchRows({
    query: searched,
    scope,
    cards: cards.map((found) => ({
      key: `card:${found.cardId}`,
      title: found.name,
      detail: found.typeLine,
      target: { kind: "card", card: found },
    })),
    rules: linkRules
      ? scope === "rules"
        ? [
            {
              key: "rules-link",
              title: translate("board:search.openRules"),
              target: { kind: "rule" },
            },
          ]
        : []
      : ruleHits,
    decks: go.decks ? deckNames : [],
    screens: SCREENS.filter((screen) => goTo(screen)).map((screen) => ({
      screen,
      label: screenLabels[screen],
    })),
  })

  const leave = (run: (() => void) | undefined) => {
    if (!run) return
    onLeave()
    run()
  }
  const openRule = (ruleId?: string) =>
    rules &&
    system &&
    leave(() => (ruleId ? onRules?.(system, ruleId) : openRules(rules, () => onRules?.(system))))
  const open = (target: BoardSearchTarget) => {
    switch (target.kind) {
      case "join":
        return leave(() => openJoin(target.code))
      case "card":
        Keyboard.dismiss()
        return setCard(target.card)
      case "rule":
        return openRule(target.ruleId)
      case "deck":
        return leave(go.decks)
      case "screen":
        return leave(goTo(target.screen))
    }
  }

  const chooseScope = (next: BoardSearchScope) => {
    setScope(scope === next ? "all" : next)
    field.current?.focus()
  }
  const showsRows = hasQuery || (focused && scope === "rules")

  return (
    <View
      testID="board-search"
      pointerEvents="box-none"
      style={[themed($panel), { top: insets.top + 8 }]}
    >
      {ownerId && typed && scope === "all" ? (
        <AccountDecks ownerId={ownerId} onChange={setMine} />
      ) : null}
      <TextField
        ref={field}
        testID="board-search-field"
        accessibilityLabel={translate(`board:search.placeholder.${scope}`)}
        placeholder={translate(`board:search.placeholder.${scope}`)}
        value={query}
        onChangeText={(text) => update({ query: text })}
        onFocus={() => update({ focused: true })}
        onBlur={() => update({ focused: false })}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        clearable
      />
      <View style={themed($chips)}>
        {SCOPES.filter((each) => (each === "cards" ? hasCards : rules)).map((each) => (
          <Chip
            key={each}
            testID={`board-search-scope-${each}`}
            text={
              scope === each
                ? translate("board:search.scopeOn", {
                    scope: translate(`board:search.scope.${each}`),
                  })
                : translate(`board:search.scope.${each}`)
            }
            selected={scope === each}
            onPress={() => chooseScope(each)}
          />
        ))}
        {searching ? null : (
          <View style={themed($jumps)}>
            {JUMPS.filter((screen) => goTo(screen)).map((screen) => (
              <Jump
                key={screen}
                screen={screen}
                label={screenLabels[screen]}
                onPress={() => open({ kind: "screen", screen })}
              />
            ))}
          </View>
        )}
      </View>
      {showsRows && rows.length ? (
        <View testID="board-search-results" style={themed($results)}>
          {rows.map((row) => (
            <ResultRow key={row.key} row={row} onOpen={open} />
          ))}
        </View>
      ) : null}
      {shownCard && system ? (
        <CardFocusDialog
          card={{
            game: system,
            cardId: shownCard.cardId,
            name: shownCard.name,
            imageUrl: shownCard.imageUrl,
            smallImageUrl: shownCard.smallImageUrl,
            quantity: 0,
            boardLabel: "",
          }}
          details={shownCard}
          showQuantity={false}
          visible={cardSheet.visible}
          onClose={() => setCard(undefined)}
          onDismissed={cardSheet.onDismissed}
          onOpenRule={(ruleId) => {
            setCard(undefined)
            openRule(ruleId)
          }}
        />
      ) : null}
    </View>
  )
}

/** why: a scope under the field, in the accent outline so it reads apart from the quiet screen icons. */
function Chip({
  testID,
  text,
  selected,
  onPress,
}: {
  testID: string
  text: string
  selected: boolean
  onPress: () => void
}) {
  const {
    themed,
    theme: { colors },
  } = useAppTheme()
  const accent = colors.tint
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={text}
      accessibilityState={{ selected }}
      // why: RN's types omit aria-pressed, but react-native-web needs it, since it ignores accessibilityState.
      {...{ "aria-pressed": selected }}
      hitSlop={CHIP_SLOP}
      style={({ pressed }) => [
        themed($chip),
        // why: on a narrow phone or in a longer language the scope names truncate so the icons keep the line.
        { flexShrink: 1, borderColor: accent },
        selected && { backgroundColor: accent },
        pressed && $pressed,
      ]}
      onPress={onPress}
    >
      <Text
        text={text}
        size="xs"
        weight="semiBold"
        numberOfLines={1}
        style={{ color: selected ? accessibleForeground(accent) : accent }}
      />
    </Pressable>
  )
}

function Jump({
  screen,
  label,
  onPress,
}: {
  screen: BoardScreen
  label: string
  onPress: () => void
}) {
  const {
    themed,
    theme: { colors },
  } = useAppTheme()
  return (
    <Pressable
      testID={`board-search-go-${screen}`}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={CHIP_SLOP}
      style={({ pressed }) => [themed($chip), $jump, pressed && $pressed]}
      onPress={onPress}
    >
      <Icon icon={screen} size={JUMP_GLYPH} color={colors.board.text} />
    </Pressable>
  )
}

function ResultRow({
  row: { target, ...row },
  onOpen,
}: {
  row: BoardSearchRow
  onOpen: (target: BoardSearchTarget) => void
}) {
  const { themed } = useAppTheme()
  const body = (
    <>
      <Text
        text={translate(`board:search.tag.${row.tag}`)}
        size="xxs"
        weight="bold"
        style={themed($tag)}
      />
      <View style={$rowText}>
        <Text
          text={row.title}
          weight={target ? "semiBold" : "normal"}
          size="sm"
          // why: a row with nowhere to go explains, so it wraps instead of cutting off.
          numberOfLines={target ? 1 : undefined}
          style={themed($title)}
        />
        {row.detail ? (
          <Text text={row.detail} size="xs" numberOfLines={1} style={themed($detail)} />
        ) : null}
      </View>
    </>
  )
  if (!target)
    return (
      <View testID={`board-search-row-${row.key}`} style={themed($resultRow)}>
        {body}
      </View>
    )
  return (
    <Pressable
      testID={`board-search-row-${row.key}`}
      accessibilityRole="button"
      accessibilityLabel={joinParts([
        translate(`board:search.tag.${row.tag}`),
        row.title,
        row.detail,
      ])}
      style={({ pressed }) => [themed($resultRow), pressed && $pressed]}
      onPress={() => onOpen(target)}
    >
      {body}
    </Pressable>
  )
}

/** why: lazy, because the deck source reaches Clerk, which jest-expo can't parse, and only a signed-in search needs it. */
function AccountDecks(props: { ownerId: string; onChange: (decks: MyDecks) => void }) {
  const { MyDecksSource } =
    require("@/features/decks/LocalDeckChoicesSource") as typeof import("@/features/decks/LocalDeckChoicesSource")
  return <MyDecksSource {...props} />
}

function screenLabelsFor(accountEntry: AccountEntry): Record<BoardScreen, string> {
  return {
    history: translate("common:appMenu.history"),
    account: translate(`common:appMenu.${accountEntry}`),
    settings: translate("common:appMenu.settings"),
    events: translate("events:title"),
    support: translate("common:appMenu.support"),
    decks: translate("common:appNavigation.decks"),
  }
}

/** why: the board prefetched these rules, so they usually load from memory; a first search downloads them like Rules would. */
function useRuleHits(rules: GameRules | undefined, query: string): BoardSearchHit[] {
  const source = RULES_TEXT_IN_APP && rules?.kind === "text" ? rules : undefined
  const [loaded, setLoaded] = useState<ComprehensiveRules>()
  const needed = Boolean(source && query)
  useEffect(() => {
    if (!source || !needed || loaded) return
    const stored = loadStoredRules(source)?.rules
    if (stored) return setLoaded(stored)
    let active = true
    downloadRules(source)
      .then((next) => active && setLoaded(next))
      .catch(() => {})
    return () => {
      active = false
    }
  }, [loaded, needed, source])
  return useMemo(() => {
    if (!loaded || !source || !query) return []
    const needle = query.trim().toLowerCase()
    const hits = searchRules(loaded, query, 10).flatMap((result): BoardSearchHit[] => {
      if (result.kind === "term") {
        // why: a glossary entry opens at the rule it cites, as it does in Rules; one that cites none has nowhere to go.
        const cited = ruleReferences(result.entry.text, source.references).find(
          (part) => typeof part !== "string",
        )
        return cited
          ? [
              {
                key: `term:${result.entry.term}`,
                title: joinParts([result.entry.term, cited.id]),
                detail: result.entry.text,
                target: { kind: "rule", ruleId: cited.id },
              },
            ]
          : []
      }
      const context = ruleContext(loaded, result.rule.id)
      return [
        {
          key: `rule:${result.rule.id}`,
          title: joinParts([context?.topic ?? context?.section.title, result.rule.id]),
          detail: result.rule.text,
          target: { kind: "rule", ruleId: result.rule.id },
        },
      ]
    })
    const exact = hits.findIndex((hit) => hit.key.toLowerCase() === `term:${needle}`)
    return exact > 0 ? [hits[exact], ...hits.filter((_, index) => index !== exact)] : hits
  }, [loaded, query, source])
}

function useDeckNames(mine: MyDecks): string[] {
  const guest = useGuestDecks()
  return useMemo(
    () => [
      ...new Set([
        ...(Array.isArray(mine) ? mine.map((deck) => deck.name) : []),
        ...guest.map((deck) => deck.deck.name),
      ]),
    ],
    [guest, mine],
  )
}

const $panel: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  position: "absolute",
  zIndex: 50,
  start: spacing.md,
  end: spacing.md,
  alignSelf: "center",
  maxWidth: 520,
  gap: spacing.xs,
})
const $chips: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
})
const $jumps: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.xs,
  marginStart: "auto",
})
const $chip: ThemedStyle<ViewStyle> = ({ colors, spacing, radius }) => ({
  height: CHIP_HEIGHT,
  justifyContent: "center",
  paddingHorizontal: spacing.sm,
  borderRadius: radius.lg,
  borderWidth: 1,
  borderColor: colors.board.border,
  backgroundColor: colors.board.surface,
})
const $results: ThemedStyle<ViewStyle> = ({ colors }) => ({
  borderRadius: 14,
  borderWidth: 1,
  borderColor: colors.board.border,
  backgroundColor: colors.board.surface,
  overflow: "hidden",
})
const $resultRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 52,
  paddingHorizontal: spacing.sm,
  paddingVertical: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.board.border,
})
const $tag: ThemedStyle<TextStyle> = ({ colors }) => ({
  minWidth: 48,
  color: colors.board.text,
  opacity: 0.7,
  textAlign: "center",
})
const $rowText: ViewStyle = { flex: 1, minWidth: 0 }
const $title: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.board.text })
const $detail: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.board.text, opacity: 0.7 })
const $jump: ViewStyle = { width: CHIP_HEIGHT, paddingHorizontal: 0, alignItems: "center" }
const $pressed: ViewStyle = { opacity: 0.72 }
