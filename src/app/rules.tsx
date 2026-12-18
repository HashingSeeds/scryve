import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Keyboard, Platform } from "react-native"
import { router, useLocalSearchParams } from "expo-router"

import { useBackToBoard } from "@/features/game/useBackToBoard"
import { GAME_RULES, openRules, useGameRules } from "@/features/rules/gameRules"
import { translate } from "@/i18n/translate"
import { RulesScreen } from "@/screens/RulesScreen"
import { RulesSheet, type RulesSheetLayer } from "@/screens/RulesSheet"
import { captureAnalytics, RULE_PATH_LIMIT } from "@/utils/analytics"
import { fitBackLabel } from "@/utils/useBackLabel"

const leave = () => (router.canGoBack() ? router.back() : router.replace("/"))

interface HistoryEntry {
  key: string
  ruleId?: string
}

export default function RulesRoute() {
  const { system, rule, glossary, query, mid_game } = useLocalSearchParams<{
    system?: string
    rule?: string
    glossary?: string
    query?: string
    mid_game?: string
  }>()
  const rules = useGameRules(system)
  const dismissBack = useBackToBoard()
  const nextId = useRef(1)
  const [history, setHistory] = useState<readonly HistoryEntry[]>(() => [
    { key: "root", ruleId: rule },
  ])
  const [poppingKey, setPoppingKey] = useState<string | undefined>()
  const isSheet = Platform.OS !== "web"
  const opened = useRef<{ rule: string; query?: string; at: number }[]>(
    rule ? [{ rule, query, at: Date.now() }] : [],
  )
  const historyRef = useRef(history)

  const requestPop = useCallback(() => {
    Keyboard.dismiss()
    const current = historyRef.current
    if (current.length <= 1) return
    if (!isSheet) {
      const next = current.slice(0, -1)
      historyRef.current = next
      setHistory(next)
      return
    }
    const top = current[current.length - 1]
    setPoppingKey((activePop) => activePop ?? top.key)
  }, [isSheet])

  const finishPop = useCallback((key: string) => {
    setPoppingKey((current) => (current === key ? undefined : current))
    const current = historyRef.current
    if (current.length <= 1 || current[current.length - 1]?.key !== key) return
    const next = current.slice(0, -1)
    historyRef.current = next
    setHistory(next)
  }, [])

  const openRule = useCallback((id: string, searchQuery?: string) => {
    Keyboard.dismiss()
    setPoppingKey(undefined)
    const current = historyRef.current
    if (current[current.length - 1]?.ruleId === id) return
    opened.current.push({ rule: id, query: searchQuery, at: Date.now() })
    const key = `${id}-${nextId.current++}`
    const next = [...current, { key, ruleId: id }]
    historyRef.current = next
    setHistory(next)
  }, [])

  useEffect(() => {
    if (rules?.kind !== "link") return
    openRules(rules)
    leave()
  }, [rules])

  const source = rules?.kind === "text" ? rules : GAME_RULES.mtg
  const activeSystem = rules && system ? system : "mtg"
  const glossaryOpen = glossary !== undefined
  const midGame = mid_game === "1"
  const closing = useRef({ system: activeSystem, midGame, report: false })
  closing.current = {
    system: activeSystem,
    midGame,
    report: isSheet && rules?.kind !== "link",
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

  const layers = useMemo<readonly RulesSheetLayer[]>(
    () =>
      history.map((entry, index) => {
        const previous = index > 0 ? history[index - 1] : undefined
        const back = previous
          ? {
              label: previous.ruleId
                ? fitBackLabel(previous.ruleId)
                : translate("common:appNavigation.rules"),
              onPress: requestPop,
            }
          : undefined
        return {
          key: entry.key,
          render: ({ active, opened, dragGesture, onOverscrollDismiss }) => (
            <RulesScreen
              source={source}
              system={activeSystem}
              ruleId={entry.ruleId}
              glossary={index === 0 ? glossaryOpen : false}
              initialQuery={index === 0 ? query : undefined}
              active={active}
              sheet
              sheetOpened={opened}
              back={back}
              dragGesture={dragGesture}
              onOverscrollDismiss={onOverscrollDismiss}
              onOpenRule={openRule}
              midGame={midGame}
            />
          ),
        }
      }),
    [activeSystem, glossaryOpen, history, midGame, openRule, query, requestPop, source],
  )

  if (rules?.kind === "link") return null

  if (isSheet) {
    return (
      <RulesSheet
        key={source.cacheKey}
        layers={layers}
        poppingKey={poppingKey}
        onRequestPop={requestPop}
        onPopped={finishPop}
        onDismiss={dismissBack.onPress}
      />
    )
  }

  const top = history[history.length - 1]
  const previous = history.length > 1 ? history[history.length - 2] : undefined
  const webBack = previous
    ? {
        label: previous.ruleId
          ? fitBackLabel(previous.ruleId)
          : translate("common:appNavigation.rules"),
        onPress: requestPop,
      }
    : dismissBack

  return (
    <RulesScreen
      key={source.cacheKey}
      source={source}
      system={activeSystem}
      ruleId={top?.ruleId}
      glossary={glossaryOpen}
      initialQuery={query}
      back={webBack}
      onOpenRule={openRule}
      onCards={() => router.push({ pathname: "/cards", params: { game: activeSystem } })}
      midGame={midGame}
    />
  )
}
