import {
  type ComponentRef,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { Keyboard, Platform, Pressable, ScrollView, useWindowDimensions, View } from "react-native"
import { useKeyboardState } from "react-native-keyboard-controller"
import Animated, {
  cancelAnimation,
  FadeIn,
  FadeOut,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import type { AccountEntry } from "@/components/AppUtilityMenu"
import { CardFocusDialog } from "@/components/CardFocusDialog"
import { PressableIcon, Icon } from "@/components/Icon"
import { Text } from "@/components/Text"
import { TextField, type TextFieldAccessoryProps } from "@/components/TextField"
import { SwitchInput } from "@/components/Toggle/Switch"
import { useSheetPresence } from "@/components/useSheetPresence"
import { supportsCardScanning } from "@/features/collection/systemCapabilities"
import { useGuestDecks } from "@/features/decks/guestDeck"
import type { MyDecks } from "@/features/decks/LocalDeckChoicesSource"
import { useCardSearchAnalytics } from "@/features/decks/useCardSearchAnalytics"
import { useMagicCards } from "@/features/decks/useMagicCards"
import { useEventsEntry } from "@/features/events/openEvents"
import type { FeedbackSummary } from "@/features/feedback/FeedbackSummarySource"
import { openSupport } from "@/features/feedback/supportItems"
import { localGameRepository } from "@/features/game/localPersistence"
import { openCards } from "@/features/library/openCards"
import { useCardRulingsSearch } from "@/features/rules/cardRulings"
import {
  type ComprehensiveRules,
  excerptSegments,
  RULE_PREVIEW_LINES,
} from "@/features/rules/comprehensiveRules"
import { gameRules, type GameRules, openRules, RULES_TEXT_IN_APP } from "@/features/rules/gameRules"
import { useLocalCardSearch } from "@/features/rules/localCards"
import { downloadRules, loadStoredRules } from "@/features/rules/rulesSource"
import { useRuleSearch } from "@/features/rules/useRuleSearch"
import { useRulesSearchAnalytics } from "@/features/rules/useRulesSearchAnalytics"
import { setSettingsSwitch } from "@/features/settings/setSettingsSwitch"
import {
  type OpenSettings,
  type SettingsItem,
  settingsItems,
} from "@/features/settings/settingsItems"
import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { catalogDb } from "@/storage/catalogDb"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { useReducedMotion } from "@/utils/useReducedMotion"

import { boardCardMatches, boardCardRows, needsMagicText } from "./boardCardSearch"
import {
  boardRuleRows,
  boardSearchRows,
  type BoardScreen,
  type BoardSearchHit,
  type BoardSearchRow,
  type BoardSearchTab,
  type BoardSearchTarget,
  WHOLE_TEXT,
} from "./boardSearchRows"
import { isLocalCardGame, type LocalCard } from "../../../convex/lib/localCards"
import type { SystemId } from "../../../convex/lib/systems"
import { canReadCardText } from "../../../modules/card-text-reader"

export type BoardSearchGo = Partial<
  Record<Exclude<BoardScreen, "events" | "settings">, () => void> & { settings: OpenSettings }
>

const TABS = [
  "all",
  "cards",
  "rules",
  "support",
  "settings",
] as const satisfies readonly BoardSearchTab[]
const SCREENS = [
  "history",
  "account",
  "settings",
  "events",
  "support",
  "decks",
  "join",
  "host",
] as const satisfies readonly BoardScreen[]
const MIN_QUERY = 2
const TAB_HEIGHT = 40
const FIELD_HEIGHT = 46
// why: the panel sits over the menu's petals, so its header holds their text cap and keeps its height at any text size.
const HEADER_MAX_FONT_SCALE = 1.2
// why: the tabs draw at 40pt, so the slop keeps a 44pt target.
const TAB_SLOP = { top: 2, bottom: 2, left: 8, right: 8 }
const GEAR_SLOP = { top: 2, bottom: 2, left: 12, right: 12 }
const ROW_GLYPH = 20
const DIM_MS = 180
const PANEL_EXIT_MS = 160
const PANEL_EXIT_SHIFT = 16
// why: Reanimated reads the system setting only at startup, so the live preference gates these instead.
const DIM_ENTERING = FadeIn.duration(DIM_MS).reduceMotion(ReduceMotion.Never)
const DIM_EXITING = FadeOut.duration(DIM_MS).reduceMotion(ReduceMotion.Never)
// why: a web mouse-down would blur an empty field first, which ends the search before the click lands.
const KEEP_FOCUS =
  Platform.OS === "web"
    ? { onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault() }
    : {}

function canScan(system: SystemId | undefined) {
  return canReadCardText && (!system || supportsCardScanning(system))
}

/** why: the open game menu's search, so a card, a rule, a setting or a screen is two taps from the board. */
export function BoardSearch({
  open = true,
  system,
  ownerId,
  accountEntry = "account",
  go,
  midGame = false,
  onRules,
  onLeave,
  onClosed,
  onSearchingChange,
}: {
  open?: boolean
  system: SystemId | undefined
  ownerId?: string
  accountEntry?: AccountEntry
  go: BoardSearchGo
  midGame?: boolean
  onRules?: (system: SystemId, ruleId?: string, midGame?: boolean) => void
  /** why: each destination leaves the board, so the menu is shut when the player comes back. */
  onLeave: () => void
  onClosed?: () => void
  onSearchingChange: (searching: boolean) => void
}) {
  const {
    themed,
    theme: { colors, spacing },
  } = useAppTheme()
  const insets = useSafeAreaInsets()
  const { height, width } = useWindowDimensions()
  const [headerHeight, setHeaderHeight] = useState(0)
  const field = useRef<ComponentRef<typeof TextField>>(null)
  const [query, setQuery] = useState("")
  const [tab, setTab] = useState<BoardSearchTab>("all")
  const [focused, setFocused] = useState(false)
  const [focusedCard, setFocusedCard] = useState<{
    card: LocalCard
    openRulings?: boolean
    focusRulingKey?: string
  }>()
  const cardSheet = useSheetPresence(focusedCard)
  const shownSelection = cardSheet.shown
  const shownCard = shownSelection?.card
  const searched = useDeferredValue(query)
  // why: not useGameRules, which needs Convex; a rule row opens Rules, and that route still links out a game whose in-app rules are not released.
  const rules = gameRules(system)
  const hasCards = Boolean(system && RULES_TEXT_IN_APP && isLocalCardGame(system))
  const screenLabels = screenLabelsFor(accountEntry)

  const hasQuery = searched.trim() !== ""
  // why: told from the handlers rather than an effect, since a report on mount cost the menu's opening a second commit.
  const update = (next: { focused?: boolean; query?: string }) => {
    const nextFocused = next.focused ?? focused
    const nextQuery = next.query ?? query
    if (next.focused !== undefined) setFocused(nextFocused)
    if (next.query !== undefined) setQuery(nextQuery)
    onSearchingChange(nextFocused || nextQuery.trim() !== "")
  }
  useEffect(() => () => onSearchingChange(false), [onSearchingChange])

  const placeholder =
    tab === "support"
      ? translate("feedback:support.search")
      : translate(`board:search.placeholder.${tab}`)

  const showsRows = hasQuery || focused
  const leave = (run: (() => void) | undefined) => {
    if (!run) return
    onLeave()
    run()
  }
  const openRule = (ruleId?: string) => {
    if (!rules || !system) return
    if (rules.kind === "text") {
      Keyboard.dismiss()
      onRules?.(system, ruleId, midGame)
      return
    }
    leave(() => openRules(rules))
  }

  const searching = focused || query.trim() !== ""
  const cancel = () => {
    field.current?.blur()
    Keyboard.dismiss()
    setTab("all")
    update({ focused: false, query: "" })
  }

  const chooseTab = (next: BoardSearchTab) => {
    setTab(next)
    field.current?.focus()
  }
  const resetSearch = useEffectEvent(() => {
    setTab("all")
    update({ focused: false, query: "" })
  })
  const top = insets.top + 8
  const animateFully = useReducedMotion() === false
  const progress = useSharedValue(open ? 1 : 0)
  const wasOpen = useRef(open)
  useEffect(() => {
    cancelAnimation(progress)
    if (open) {
      if (!wasOpen.current) resetSearch()
      wasOpen.current = true
      progress.value = 1
      return
    }
    wasOpen.current = false
    field.current?.blur()
    Keyboard.dismiss()
    if (!animateFully) {
      progress.value = 0
      onClosed?.()
      return
    }
    progress.value = withTiming(0, { duration: PANEL_EXIT_MS }, (finished) => {
      if (finished && onClosed) runOnJS(onClosed)()
    })
  }, [animateFully, onClosed, open, progress])
  const panelAnimatedStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: -PANEL_EXIT_SHIFT * (1 - progress.value) }],
  }))

  return (
    <>
      {open && searching ? (
        // why: the menu stays in place while searching, dimmed under the search; tapping the dim is Cancel. Only the shade fades out, so the tap target leaves at once and a quick tap on a petal lands.
        <>
          <Animated.View
            pointerEvents="none"
            entering={animateFully ? DIM_ENTERING : undefined}
            exiting={animateFully ? DIM_EXITING : undefined}
            style={[themed($dim), { height }]}
          />
          <Pressable
            testID="board-search-dim"
            accessibilityRole="button"
            accessibilityLabel={translate("common:cancel")}
            style={[$dimTarget, { height }]}
            onPress={cancel}
            {...KEEP_FOCUS}
          />
        </>
      ) : null}
      <Animated.View
        testID="board-search"
        pointerEvents={open ? "box-none" : "none"}
        aria-hidden={!open}
        accessibilityElementsHidden={!open}
        importantForAccessibility={open ? "auto" : "no-hide-descendants"}
        style={[themed($panel), { top }, panelAnimatedStyle]}
      >
        <View style={themed($box)}>
          <View
            testID="board-search-header"
            onLayout={(event) => setHeaderHeight(event.nativeEvent.layout.height)}
          >
            <View style={$fieldRow}>
              <TextField
                ref={field}
                testID="board-search-field"
                accessibilityLabel={placeholder}
                placeholder={placeholder}
                placeholderTextColor={colors.board.muted}
                maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE}
                value={query}
                onChangeText={(text) => update({ query: text })}
                onFocus={() => update({ focused: true })}
                onBlur={() => update({ focused: false })}
                autoCorrect={false}
                autoCapitalize="none"
                returnKeyType="search"
                clearable
                LeftAccessory={SearchGlyph}
                inputWrapperStyle={$field}
                containerStyle={$fieldSlot}
                style={themed($input)}
              />
              {!searching && canScan(system) ? (
                <PressableIcon
                  testID="board-search-scan"
                  icon="camera"
                  size={ROW_GLYPH}
                  color={colors.board.accent}
                  accessibilityRole="button"
                  accessibilityLabel={translate("board:search.scanCard")}
                  containerStyle={$scan}
                  onPress={() => leave(() => openCards(system, "scan"))}
                />
              ) : null}
              {searching ? (
                <Pressable
                  testID="board-search-cancel"
                  accessibilityRole="button"
                  style={({ pressed }) => [themed($cancel), pressed && $pressed]}
                  onPress={cancel}
                  {...KEEP_FOCUS}
                >
                  <Text
                    tx="common:cancel"
                    size="sm"
                    weight="semiBold"
                    maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE}
                    style={{ color: colors.board.accent }}
                  />
                </Pressable>
              ) : go.account ? (
                <Pressable
                  testID="board-search-account"
                  accessibilityRole="button"
                  accessibilityLabel={screenLabels.account}
                  style={({ pressed }) => [themed($cancel), pressed && $pressed]}
                  onPress={() => leave(go.account)}
                >
                  <Text
                    text={screenLabels.account}
                    size="sm"
                    weight="semiBold"
                    maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE}
                    style={{
                      color: accountEntry === "signIn" ? colors.board.accent : colors.board.text,
                    }}
                  />
                </Pressable>
              ) : null}
            </View>
            <View style={themed($tabs)}>
              {TABS.filter((each) =>
                each === "cards"
                  ? hasCards
                  : each === "rules"
                    ? rules
                    : each === "support"
                      ? go.support
                      : true,
              ).map((each) => (
                <Tab
                  key={each}
                  tab={each}
                  selected={tab === each}
                  onPress={() => chooseTab(each)}
                />
              ))}
            </View>
          </View>
          {showsRows ? (
            <BoardSearchResults
              system={system}
              ownerId={ownerId}
              rules={rules}
              hasCards={hasCards}
              searched={searched}
              tab={tab}
              go={go}
              midGame={midGame}
              screenLabels={screenLabels}
              height={height}
              width={width}
              top={top}
              headerHeight={headerHeight}
              bottomInset={insets.bottom}
              bottomGap={spacing.sm}
              onRules={onRules}
              onLeave={onLeave}
              onFocusCard={setFocusedCard}
            />
          ) : null}
        </View>
        {shownCard && system ? (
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
            onDismissed={cardSheet.onDismissed}
            onOpenRule={(ruleId) => {
              setFocusedCard(undefined)
              openRule(ruleId)
            }}
          />
        ) : null}
      </Animated.View>
    </>
  )
}

function BoardSearchResults({
  system,
  ownerId,
  rules,
  hasCards,
  searched,
  tab,
  go,
  midGame,
  screenLabels,
  height,
  width,
  top,
  headerHeight,
  bottomInset,
  bottomGap,
  onRules,
  onLeave,
  onFocusCard,
}: {
  system: SystemId | undefined
  ownerId?: string
  rules: GameRules | undefined
  hasCards: boolean
  searched: string
  tab: BoardSearchTab
  go: BoardSearchGo
  midGame: boolean
  screenLabels: Record<BoardScreen, string>
  height: number
  width: number
  top: number
  headerHeight: number
  bottomInset: number
  bottomGap: number
  onRules?: (system: SystemId, ruleId?: string, midGame?: boolean) => void
  onLeave: () => void
  onFocusCard: (next: { card: LocalCard; openRulings?: boolean; focusRulingKey?: string }) => void
}) {
  const keyboard = useKeyboardState((state) => (state.isVisible ? state.height : 0))
  // why: dismissing the keyboard grows the list and Android clamps the scroll offset, losing the player's place; hold the pre-dismiss viewport until the search closes.
  const [holdKeyboard, setHoldKeyboard] = useState(0)
  const holdViewport = () => {
    if (keyboard > 0) setHoldKeyboard(keyboard)
  }
  useEffect(() => {
    // why: a keyboard height held in portrait can shrink or zero the landscape list.
    setHoldKeyboard(0)
  }, [height, width])

  const typed = searched.trim().length >= MIN_QUERY
  const wants = (source: BoardSearchTab) => tab === "all" || tab === source
  const names = useLocalCardSearch(
    hasCards && system ? system : "",
    wants("cards") ? searched : "",
    5,
  )
  const cardQuery = hasCards && wants("cards") ? searched.trim() : ""
  const magic = useMagicCards(needsMagicText(cardQuery, names) ? (system ?? "") : "")
  const cardMatches = useMemo(
    () =>
      boardCardMatches(names, magic, cardQuery, 5, (keys) =>
        catalogDb.findLocalCardsByNames(system ?? "", keys),
      ),
    [names, magic, cardQuery, system],
  )
  const cards = cardMatches.map(({ card }) => card)
  const ruleHits = useRuleHits(system, rules, wants("rules") && typed ? searched : "")
  const [mine, setMine] = useState<MyDecks>()
  const deckNames = useDeckNames(mine)
  const events = useEventsEntry()
  const [settings, setSettings] = useState<SettingsItem[]>([])
  // why: a flipped switch has no store to subscribe to for every setting, so a flip rereads them.
  const [settingsFlips, setSettingsFlips] = useState(0)
  const [feedback, setFeedback] = useState<FeedbackSummary>()
  const goTo = (screen: BoardScreen) => (screen === "events" ? events : go[screen])
  const listsSettings = Boolean(go.settings) && wants("settings")
  const linkRules = rules && (rules.kind === "link" || !RULES_TEXT_IN_APP)

  const rows = boardSearchRows({
    query: searched,
    tab,
    cards: boardCardRows(cardMatches, searched),
    rules: linkRules ? [] : ruleHits,
    decks: go.decks ? deckNames : [],
    screens: SCREENS.filter((screen) => goTo(screen)).map((screen) => ({
      screen,
      label: screenLabels[screen],
    })),
    settings: listsSettings ? settings : [],
    feedback,
    scan: canScan(system),
  })
  // why: told only while the box holds a real query, so an idle menu opening adds no capture work.
  const reportRuleSearch = useRulesSearchAnalytics(
    system ?? "",
    typed && rules && !linkRules && wants("rules")
      ? {
          query: searched,
          results: ruleHits.map((hit) =>
            hit.key.startsWith("term:")
              ? "glossary"
              : hit.key.startsWith("ruling:")
                ? "ruling"
                : hit.key.slice("rule:".length),
          ),
        }
      : undefined,
    { midGame, searchSurface: "board" },
  )
  const reportCardSearch = useCardSearchAnalytics(
    system ?? "",
    typed && hasCards && wants("cards")
      ? { query: searched, results: cards.map(({ name }) => name) }
      : undefined,
    { midGame, searchSurface: "board" },
  )

  const leave = (run: (() => void) | undefined) => {
    if (!run) return
    onLeave()
    run()
  }
  const openRule = (ruleId?: string) => {
    if (!rules || !system) return
    if (rules.kind === "text") {
      // why: an unhelpful rule or full-rules browse should return to the same search, so the rules screen pushes over it and the query, tab, results and list position survive dismissal.
      holdViewport()
      Keyboard.dismiss()
      onRules?.(system, ruleId, midGame)
      return
    }
    leave(() => openRules(rules))
  }
  const openTarget = (target: BoardSearchTarget, index: number) => {
    switch (target.kind) {
      case "card":
        reportCardSearch(index + 1, target.card.name)
        holdViewport()
        Keyboard.dismiss()
        return onFocusCard({ card: target.card })
      case "ruling":
        reportRuleSearch.pickCard(index + 1, target.card.name)
        holdViewport()
        Keyboard.dismiss()
        return onFocusCard({
          card: target.card,
          openRulings: true,
          focusRulingKey: target.rulingKey,
        })
      case "rule":
        // why: the menu's rule rows point at one rule or a cited glossary term, so the row reports its own rank.
        if (target.ruleId) reportRuleSearch.openRule(index + 1, target.ruleId)
        return openRule(target.ruleId)
      case "deck":
        return leave(go.decks)
      case "screen":
        return leave(goTo(target.screen))
      case "setting": {
        const { settings } = go
        return leave(settings && (() => settings(target.item)))
      }
      case "switch":
        setSettingsSwitch(target.item, target.on)
        return setSettingsFlips((count) => count + 1)
      case "support":
        return leave(() => openSupport(target.open))
      case "scan":
        return leave(() => openCards(system, "scan"))
      case "collection":
        return leave(() => openCards(system))
    }
  }

  const listHeight =
    height - top - headerHeight - Math.max(keyboard || holdKeyboard, bottomInset) - bottomGap

  return (
    <>
      {ownerId && typed && tab === "all" ? (
        <AccountDecks ownerId={ownerId} onChange={setMine} />
      ) : null}
      {listsSettings ? <SettingsSource flips={settingsFlips} onChange={setSettings} /> : null}
      {tab === "support" ? <SupportSource onChange={setFeedback} /> : null}
      {rows.length ? (
        <ScrollView
          testID="board-search-results"
          style={{ maxHeight: Math.max(listHeight, 0) }}
          keyboardShouldPersistTaps="handled"
        >
          {rows.map((row, index) => (
            <ResultRow key={row.key} row={row} onOpen={(target) => openTarget(target, index)} />
          ))}
        </ScrollView>
      ) : null}
    </>
  )
}

function SearchGlyph({ style }: TextFieldAccessoryProps) {
  const {
    theme: { colors },
  } = useAppTheme()
  return <Icon icon="search" size={18} color={colors.board.muted} containerStyle={style} />
}

function Tab({
  tab,
  selected,
  onPress,
}: {
  tab: BoardSearchTab
  selected: boolean
  onPress: () => void
}) {
  const {
    theme: { colors },
  } = useAppTheme()
  const label =
    tab === "support" ? translate("common:appMenu.support") : translate(`board:search.tab.${tab}`)
  const color = selected ? colors.board.text : colors.board.muted
  return (
    <Pressable
      testID={`board-search-tab-${tab}`}
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      hitSlop={tab === "settings" ? GEAR_SLOP : TAB_SLOP}
      style={({ pressed }) => [
        $tab,
        tab === "support" && $supportTab,
        tab === "settings" && $settingsTab,
        { borderBottomColor: selected ? colors.board.accent : colors.transparent },
        pressed && $pressed,
      ]}
      onPress={onPress}
    >
      {tab === "settings" ? (
        <Icon icon="settings" size={ROW_GLYPH} color={color} />
      ) : (
        <Text
          text={label}
          size="xs"
          weight="semiBold"
          numberOfLines={1}
          maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE}
          style={{ color }}
        />
      )}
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
  const {
    themed,
    theme: { colors },
  } = useAppTheme()
  const $row = [themed($resultRow), row.detailLines === WHOLE_TEXT && themed($wholeTextRow)]
  const accent = target?.kind === "scan"
  const leads = Boolean(row.icon) || target?.kind === "setting" || target?.kind === "support"
  const body = (
    <>
      {row.tag ? (
        <Text
          text={translate(`board:search.tag.${row.tag}`)}
          size="xxs"
          numberOfLines={1}
          style={themed($tag)}
        />
      ) : null}
      {row.icon ? (
        <Icon
          icon={row.icon}
          size={ROW_GLYPH}
          color={accent ? colors.board.accent : colors.board.text}
        />
      ) : null}
      <View style={$rowText}>
        <View style={themed($titleRow)}>
          <Text
            text={row.title}
            weight={target ? "semiBold" : "normal"}
            size="sm"
            // why: a row with nowhere to go explains, so it wraps instead of cutting off.
            numberOfLines={target ? 1 : undefined}
            style={[$rowTitle, { color: accent ? colors.board.accent : colors.board.text }]}
          />
          {row.value ? (
            <Text text={row.value} size="xs" numberOfLines={1} style={themed($value)} />
          ) : null}
        </View>
        {row.detailSegments?.length ? (
          <Text
            size="meta"
            numberOfLines={row.tag === "rule" || row.tag === "ruling" ? RULE_PREVIEW_LINES : 1}
            style={themed($muted)}
          >
            {row.detailSegments.map((segment, index) => (
              <Text
                key={index}
                size="meta"
                weight={segment.matched ? "semiBold" : undefined}
                text={segment.text}
                style={{ color: segment.matched ? colors.board.text : colors.board.muted }}
              />
            ))}
          </Text>
        ) : row.detail ? (
          <Text
            text={row.detail}
            size="meta"
            numberOfLines={
              row.detailLines ??
              (row.tag === "rule" || row.tag === "ruling" ? RULE_PREVIEW_LINES : 1)
            }
            style={themed($muted)}
          />
        ) : null}
      </View>
      {row.on === undefined ? null : (
        <SwitchInput
          on={row.on}
          status={undefined}
          disabled={false}
          // why: the panel is dark in both themes, where the light theme's off switch would outshine an on one.
          outerStyle={{ backgroundColor: colors.board.border }}
          innerStyle={{ backgroundColor: row.on ? colors.board.accent : colors.board.text }}
          detailStyle={{ backgroundColor: colors.board.field }}
        />
      )}
      {leads ? <Icon icon="caretRight" size={16} color={colors.board.muted} /> : null}
    </>
  )
  if (!target)
    return (
      <View testID={`board-search-row-${row.key}`} style={$row}>
        {body}
      </View>
    )
  return (
    <Pressable
      testID={`board-search-row-${row.key}`}
      accessibilityRole={row.on === undefined ? "button" : "switch"}
      aria-checked={row.on}
      accessibilityLabel={joinParts([
        row.tag && translate(`board:search.tag.${row.tag}`),
        row.title,
        row.detail,
        row.value,
      ])}
      style={({ pressed }) => [$row, pressed && $pressed]}
      onPress={() => onOpen(target)}
      {...KEEP_FOCUS}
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

/** why: lazy, because which settings show depends on the account, which reaches Clerk too, and only a settings list needs it. */
function SettingsSource({
  flips,
  onChange,
}: {
  flips: number
  onChange: (items: SettingsItem[]) => void
}) {
  const { useSettingsOptions } =
    require("@/features/settings/useSettingsOptions") as typeof import("@/features/settings/useSettingsOptions")
  const options = useSettingsOptions()
  useEffect(
    () => onChange(settingsItems(localGameRepository.loadSettings(), options)),
    [flips, onChange, options],
  )
  return null
}

/** why: lazy, as AccountDecks is, since a player's feedback depends on the account. */
function SupportSource(props: { onChange: (summary: FeedbackSummary) => void }) {
  const { FeedbackSummarySource } =
    require("@/features/feedback/FeedbackSummarySource") as typeof import("@/features/feedback/FeedbackSummarySource")
  return <FeedbackSummarySource {...props} />
}

function screenLabelsFor(accountEntry: AccountEntry): Record<BoardScreen, string> {
  return {
    history: translate("common:appMenu.history"),
    account: translate(`common:appMenu.${accountEntry}`),
    settings: translate("common:appMenu.settings"),
    events: translate("events:title"),
    support: translate("common:appMenu.support"),
    decks: translate("common:appNavigation.myCards"),
    join: translate("board:gameSheet.join"),
    host: translate("board:gameSheet.host"),
  }
}

/** why: the board prefetched these rules, so they usually load from memory; a first search downloads them like Rules would. */
function useRuleHits(
  system: SystemId | undefined,
  rules: GameRules | undefined,
  query: string,
): BoardSearchHit[] {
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
  const glossaryTerms = useMemo(
    () => new Set(loaded?.glossary?.map((entry) => entry.term.toLowerCase()) ?? []),
    [loaded],
  )
  const rulingHits = useCardRulingsSearch(system ?? "", source ? query : "", {
    glossaryTerms,
    limit: 2,
  })
  const results = useRuleSearch(system, source, loaded, source ? query : "")
  return useMemo(() => {
    if (!source || !query) return []
    const needle = query.trim().toLowerCase()
    const orderedRules = loaded
      ? boardRuleRows(loaded, results.slice(0, 10), query, source.references)
      : []
    const hasExactTerm = orderedRules[0]?.key.toLowerCase() === `term:${needle}`
    const toBoardRuling = (hit: (typeof rulingHits)[number]): BoardSearchHit => ({
      key: `ruling:${hit.card.cardId}:${hit.rulingKey}`,
      tag: "ruling",
      title: hit.card.name,
      value: hit.cardQualifier,
      detail: hit.previewText,
      detailSegments: excerptSegments(hit.previewText, hit.matched, hit.partial),
      exact: hit.complete,
      target: { kind: "ruling", card: hit.card, rulingKey: hit.rulingKey },
    })
    const strongRulings = rulingHits.filter((hit) => hit.complete).map(toBoardRuling)
    const otherRulings = rulingHits.filter((hit) => !hit.complete).map(toBoardRuling)
    return [
      ...(hasExactTerm ? [orderedRules[0]] : []),
      ...strongRulings,
      ...(hasExactTerm ? orderedRules.slice(1) : orderedRules),
      ...otherRulings,
    ]
  }, [loaded, query, results, source, rulingHits])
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

// why: under the panel (zIndex 50) and over the game menu's petals (zIndex 30). Window-tall, not stage-tall: the keyboard shrinks the screen but the board stays window-sized behind the translucent keyboard, so a stage-sized dim stopped at the keyboard's top.
const $dimTarget: ViewStyle = { position: "absolute", top: 0, start: 0, end: 0, zIndex: 40 }
const $dim: ThemedStyle<ViewStyle> = ({ colors }) => ({
  ...$dimTarget,
  backgroundColor: colors.gameMenu.backdrop,
})
const $panel: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  position: "absolute",
  zIndex: 50,
  start: spacing.md,
  end: spacing.md,
  alignSelf: "center",
  maxWidth: 520,
})
const $box: ThemedStyle<ViewStyle> = ({ colors }) => ({
  borderRadius: 14,
  borderWidth: 1,
  borderColor: colors.board.surfaceRaised,
  backgroundColor: colors.board.field,
  overflow: "hidden",
})
const $fieldRow: ViewStyle = { flexDirection: "row", alignItems: "center" }
const $fieldSlot: ViewStyle = { flex: 1 }
const $scan: ViewStyle = {
  width: 44,
  height: FIELD_HEIGHT,
  alignItems: "center",
  justifyContent: "center",
}
// why: Cancel sits inside the box, so the box keeps its width when searching starts.
const $cancel: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  alignSelf: "stretch",
  justifyContent: "center",
  paddingHorizontal: spacing.sm,
  borderStartWidth: 1,
  borderStartColor: colors.board.divider,
})
const $field: ViewStyle = {
  minHeight: FIELD_HEIGHT,
  borderWidth: 0,
  borderRadius: 0,
  backgroundColor: "transparent",
}
// why: a web input keeps an intrinsic minimum width, which would push the clear X past the box beside Cancel.
const $input: ThemedStyle<TextStyle> = ({ colors }) => ({ minWidth: 0, color: colors.board.text })
const $tabs: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  gap: spacing.sm,
  paddingHorizontal: spacing.sm,
  borderTopWidth: 1,
  borderTopColor: colors.board.divider,
})
const $tab: ViewStyle = {
  height: TAB_HEIGHT,
  justifyContent: "center",
  borderBottomWidth: 2,
}
// why: the one label that gives way when a long language runs out of room, so the gear never leaves the strip.
const $supportTab: ViewStyle = { flexShrink: 1 }
const $settingsTab: ViewStyle = { marginStart: "auto" }
const $resultRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 48,
  paddingHorizontal: spacing.sm,
  paddingVertical: spacing.xxs,
  borderTopWidth: 1,
  borderTopColor: colors.board.divider,
})
const $wholeTextRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({ paddingVertical: spacing.xs })
const $tag: ThemedStyle<TextStyle> = ({ colors }) => ({ width: 50, color: colors.board.muted })
const $rowText: ViewStyle = { flex: 1, minWidth: 0 }
const $titleRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "baseline",
  gap: spacing.xs,
})
const $rowTitle: TextStyle = { flex: 1 }
const $muted: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.board.muted })
const $value: ThemedStyle<TextStyle> = ({ colors }) => ({
  flexShrink: 1,
  maxWidth: "45%",
  color: colors.board.muted,
  fontVariant: ["tabular-nums"],
})
const $pressed: ViewStyle = { opacity: 0.72 }
