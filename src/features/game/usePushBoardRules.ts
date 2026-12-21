import { useCallback, useContext } from "react"
import { router } from "expo-router"
import { NavigationRouteContext } from "expo-router/react-navigation"

import { rulesHref } from "@/features/rules/gameRules"

import type { SystemId } from "../../../convex/lib/systems"

export function usePushBoardRules() {
  const boardKey = useContext(NavigationRouteContext)?.key
  return useCallback(
    (system: SystemId, rule?: string, midGame?: boolean, fromSearch?: boolean) =>
      router.push(rulesHref(system, rule, undefined, midGame, fromSearch ? boardKey : undefined)),
    [boardKey],
  )
}
