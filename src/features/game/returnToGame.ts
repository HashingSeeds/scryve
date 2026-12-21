import { useContext, useEffect, useEffectEvent } from "react"
import { NavigationContext, NavigationRouteContext } from "expo-router/react-navigation"

import { localGameRepository } from "./localPersistence"

const BOARD_ROUTES = new Set(["game/current", "connected/game/[gameId]", "lan/game"])
const mountedBoards = new Set<string>()
const openMenus = new Set<string>()
let pendingBoardKey: string | undefined

export function isBoardRoute(route: { key: string; name: string } | undefined) {
  if (!route) return false
  if (mountedBoards.has(route.key) || BOARD_ROUTES.has(route.name)) return true
  return route.name === "index" && Boolean(localGameRepository.loadActiveGame())
}

export function setBoardMenuOpen(boardKey: string | undefined, open: boolean) {
  if (!boardKey) return
  if (open) {
    mountedBoards.add(boardKey)
    openMenus.add(boardKey)
  } else {
    openMenus.delete(boardKey)
  }
}

export function isBoardMenuOpen(boardKey: string | undefined) {
  return Boolean(boardKey && openMenus.has(boardKey))
}

/** why: rules sits on the navigation stack above the board, so it tells that specific board underneath to close search and the menu when the player returns to the game. */
export function requestReturnToGame(boardKey: string) {
  pendingBoardKey = boardKey
}

export function isReturnToGamePendingForTests(boardKey: string) {
  return pendingBoardKey === boardKey
}

export function resetReturnToGameForTests() {
  mountedBoards.clear()
  openMenus.clear()
  pendingBoardKey = undefined
}

/** why: the board waits until it is focused again, so its search and menu close where the player can see them. */
export function useOnReturnToGame(onReturn: () => void) {
  const navigation = useContext(NavigationContext)
  const route = useContext(NavigationRouteContext)
  const boardKey = route?.key
  const run = useEffectEvent(onReturn)
  useEffect(() => {
    if (!boardKey) return
    mountedBoards.add(boardKey)
    const unsubscribe = navigation?.addListener("focus", () => {
      if (pendingBoardKey !== boardKey) return
      pendingBoardKey = undefined
      run()
    })
    return () => {
      unsubscribe?.()
      mountedBoards.delete(boardKey)
      openMenus.delete(boardKey)
      if (pendingBoardKey === boardKey) pendingBoardKey = undefined
    }
  }, [boardKey, navigation])
}
