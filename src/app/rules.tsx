import { useCallback, useContext, useEffect, useRef, useState } from "react"
import { Keyboard, Platform } from "react-native"
import { router, useLocalSearchParams } from "expo-router"
import { NavigationContext, NavigationRouteContext } from "expo-router/react-navigation"

import { isBoardMenuOpen, isBoardRoute, requestReturnToGame } from "@/features/game/returnToGame"
import { useBackToBoard } from "@/features/game/useBackToBoard"
import { GAME_RULES, openRules, useGameRules } from "@/features/rules/gameRules"
import { translate } from "@/i18n/translate"
import { RulesScreen } from "@/screens/RulesScreen"
import { captureAnalytics, RULE_PATH_LIMIT } from "@/utils/analytics"
import { fitBackLabel } from "@/utils/useBackLabel"
import { useCloseOnBack } from "@/utils/useCloseOnBack"

const leave = () => (router.canGoBack() ? router.back() : router.replace("/"))

interface HistoryEntry {
  key: string
  ruleId?: string
}

export default function RulesRoute() {
  const { system, rule, glossary, query, mid_game, board } = useLocalSearchParams<{
    system?: string
    rule?: string
    glossary?: string
    query?: string
    mid_game?: string
    board?: string
  }>()
  const rules = useGameRules(system)
  const dismissBack = useBackToBoard()
  const navigation = useContext(NavigationContext)
  const route = useContext(NavigationRouteContext)
  const [belowRoute, setBelowRoute] = useState<{ key: string; name: string } | undefined>(undefined)
  useEffect(() => {
    if (!navigation) {
      setBelowRoute(undefined)
      return
    }
    const sync = () => {
      const routes = navigation.getState()?.routes ?? []
      const index = routes.findIndex(({ key }) => key === route?.key)
      setBelowRoute(index > 0 ? routes[index - 1] : undefined)
    }
    sync()
    return navigation.addListener("state", sync)
  }, [navigation, route?.key])
  const boardBelowKey = isBoardRoute(belowRoute) ? belowRoute?.key : undefined
  const launchedFromSearch = useRef(false)
  if (board && boardBelowKey === board && isBoardMenuOpen(boardBelowKey)) {
    launchedFromSearch.current = true
  }
  const fromSearch = launchedFromSearch.current
  const returnToGame = useCallback(() => {
    if (boardBelowKey) requestReturnToGame(boardBelowKey)
    dismissBack.onPress()
  }, [boardBelowKey, dismissBack])
  const nextId = useRef(1)
  const [history, setHistory] = useState<readonly HistoryEntry[]>(() => [
    { key: "root", ruleId: rule },
  ])
  const isNative = Platform.OS !== "web"
  const opened = useRef<{ rule: string; query?: string; at: number }[]>(
    rule ? [{ rule, query, at: Date.now() }] : [],
  )
  const historyRef = useRef(history)

  const requestPop = useCallback(() => {
    Keyboard.dismiss()
    const current = historyRef.current
    if (current.length <= 1) return
    const next = current.slice(0, -1)
    historyRef.current = next
    setHistory(next)
  }, [])

  useCloseOnBack(isNative && history.length > 1, requestPop)

  useEffect(() => {
    if (!isNative) return
    // why: an iOS edge swipe pops the whole /rules route instead of one drilled rule, so pause the stack gesture while internal history is stacked.
    navigation?.setOptions({ gestureEnabled: history.length === 1 })
  }, [history.length, isNative, navigation])

  const openRule = useCallback((id: string, searchQuery?: string) => {
    Keyboard.dismiss()
    const current = historyRef.current
    if (current[current.length - 1]?.ruleId === id) return
    opened.current.push({ rule: id, query: searchQuery, at: Date.now() })
    const key = `${id}-${nextId.current++}`
    const next = [...current, { key, ruleId: id }]
    historyRef.current = next
    setHistory(next)
  }, [])

  const linkHandled = useRef(false)
  useEffect(() => {
    if (rules?.kind !== "link" || linkHandled.current) return
    linkHandled.current = true
    const routes = navigation?.getState()?.routes ?? []
    const index = routes.findIndex(({ key }) => key === route?.key)
    const below = index > 0 ? routes[index - 1] : undefined
    const key = isBoardRoute(below) ? below?.key : undefined
    if (key && (fromSearch || (board && key === board && isBoardMenuOpen(key)))) {
      requestReturnToGame(key)
    }
    openRules(rules)
    leave()
  }, [board, fromSearch, navigation, route?.key, rules])

  const source = rules?.kind === "text" ? rules : GAME_RULES.mtg
  const activeSystem = rules && system ? system : "mtg"
  const glossaryOpen = glossary !== undefined
  const midGame = mid_game === "1"
  const closing = useRef({ system: activeSystem, midGame, report: false })
  closing.current = {
    system: activeSystem,
    midGame,
    report: isNative && rules?.kind !== "link",
  }
  useEffect(
    () => () => {
      const path = opened.current
      const first = path[0]
      const last = path[path.length - 1]
      if (!first || !last || !closing.current.report) return
      const now = Date.now()
      captureAnalytics("rules_closed", {
        system: closing.current.system,
        open_count: path.length,
        rule: last.rule,
        rule_path: path
          .slice(-RULE_PATH_LIMIT)
          .map((entry) => entry.rule)
          .join(","),
        query: last.query ?? "",
        dwell_ms: now - first.at,
        last_rule_ms: now - last.at,
        mid_game: closing.current.midGame,
        search_surface: "rules",
      })
    },
    [],
  )

  if (rules?.kind === "link") return null

  const top = history[history.length - 1]
  const previous = history.length > 1 ? history[history.length - 2] : undefined
  const back = previous
    ? {
        label: previous.ruleId
          ? fitBackLabel(previous.ruleId)
          : translate("common:appNavigation.rules"),
        onPress: requestPop,
      }
    : fromSearch
      ? { label: translate("common:appNavigation.search"), onPress: dismissBack.onPress }
      : dismissBack
  const showReturnToGame = isNative && Boolean(boardBelowKey) && (fromSearch || history.length > 1)

  return (
    <RulesScreen
      key={source.cacheKey}
      source={source}
      system={activeSystem}
      entryKey={top?.key}
      ruleId={top?.ruleId}
      glossary={history.length === 1 ? glossaryOpen : false}
      initialQuery={history.length === 1 ? query : undefined}
      back={back}
      showBackLabelOnAndroid={Boolean(previous || fromSearch)}
      onOpenRule={openRule}
      onReturnToGame={showReturnToGame ? returnToGame : undefined}
      onCards={
        isNative
          ? undefined
          : () => router.push({ pathname: "/cards", params: { game: activeSystem } })
      }
      midGame={midGame}
    />
  )
}
