import { useContext, useEffect, useEffectEvent } from "react"
import { NavigationContext } from "expo-router/react-navigation"

let boardSearchOpen = false
let pending = false

export function setBoardSearchOpen(open: boolean) {
  boardSearchOpen = open
}

export function isBoardSearchOpen() {
  return boardSearchOpen
}

/** why: rules sits on the navigation stack above the board, so it tells the board underneath to close search and the menu when the player returns to the game. */
export function requestReturnToGame() {
  pending = true
}

/** why: the board waits until it is focused again, so its search and menu close where the player can see them. */
export function useOnReturnToGame(onReturn: () => void) {
  const navigation = useContext(NavigationContext)
  const run = useEffectEvent(onReturn)
  useEffect(() => {
    if (!navigation) return
    return navigation.addListener("focus", () => {
      if (!pending) return
      pending = false
      run()
    })
  }, [navigation])
}
