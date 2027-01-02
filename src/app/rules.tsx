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

const leave = () => (router.canGoBack() ? router.back() : router.replace("/"))

/** why: following a rule pushes another /rules page, but one visit reports one `rules_closed` with every rule opened. */
let opened: { rule: string; query?: string; at: number }[] = []

export default function RulesRoute() {
  const { system, rule, glossary, query, mid_game, board, drilled } = useLocalSearchParams<{
    system?: string
    rule?: string
    glossary?: string
    query?: string
    mid_game?: string
    board?: string
    drilled?: string
  }>()
  const rules = useGameRules(system)
  const dismissBack = useBackToBoard()
  const navigation = useContext(NavigationContext)
  const route = useContext(NavigationRouteContext)
  const [boardBelowKey, setBoardBelowKey] = useState<string>()
  const [previousRule, setPreviousRule] = useState<string>()
  useEffect(() => {
    if (!navigation) return
    const sync = () => {
      const routes = navigation.getState()?.routes ?? []
      const index = routes.findIndex(({ key }) => key === route?.key)
      const below = index > 0 ? routes.slice(0, index) : []
      const previous = below.at(-1)
      const beneath = below.findLast(({ name }) => name !== "rules")
      setBoardBelowKey(isBoardRoute(beneath) ? beneath?.key : undefined)
      setPreviousRule(
        previous?.name === "rules"
          ? (previous.params as { rule?: string } | undefined)?.rule
          : undefined,
      )
    }
    sync()
    return navigation.addListener("state", sync)
  }, [navigation, route?.key])
  const launchedFromSearch = useRef(false)
  if (board && boardBelowKey === board && isBoardMenuOpen(boardBelowKey)) {
    launchedFromSearch.current = true
  }
  const fromSearch = launchedFromSearch.current
  const returnToGame = useCallback(() => {
    if (!boardBelowKey) return
    const keys = navigation?.getState()?.routes.map(({ key }) => key) ?? []
    requestReturnToGame(boardBelowKey)
    router.dismiss(keys.indexOf(route?.key ?? "") - keys.indexOf(boardBelowKey))
  }, [boardBelowKey, navigation, route?.key])
  const isNative = Platform.OS !== "web"
  const midGame = mid_game === "1"

  const openRule = (id: string, searchQuery?: string) => {
    Keyboard.dismiss()
    if (id === rule || navigation?.isFocused() === false) return
    opened.push({ rule: id, query: searchQuery, at: Date.now() })
    router.push({
      pathname: "/rules",
      params: {
        system: activeSystem,
        rule: id,
        drilled: "1",
        ...(midGame ? { mid_game: "1" } : {}),
      },
    })
  }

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
  const closing = useRef({ system: activeSystem, midGame, report: false })
  closing.current = {
    system: activeSystem,
    midGame,
    report: isNative && !drilled && rules?.kind !== "link",
  }
  const visit = useRef({ rule, query, drilled })
  useEffect(() => {
    const first = visit.current
    if (!first.drilled)
      opened = first.rule ? [{ rule: first.rule, query: first.query, at: Date.now() }] : []
    return () => {
      const path = opened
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
    }
  }, [])

  if (rules?.kind === "link") return null

  const back = previousRule
    ? { ...dismissBack, label: fitBackLabel(previousRule) }
    : fromSearch
      ? { ...dismissBack, label: translate("common:appNavigation.search") }
      : dismissBack
  const showReturnToGame = isNative && Boolean(boardBelowKey) && (fromSearch || Boolean(drilled))

  return (
    <RulesScreen
      key={source.cacheKey}
      source={source}
      system={activeSystem}
      ruleId={rule}
      glossary={glossary !== undefined}
      initialQuery={query}
      back={back}
      showBackLabelOnAndroid={Boolean(drilled || fromSearch)}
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
