import { router } from "expo-router"

import type { LocalGameAccountInput } from "./localPersistence"
import { startGame, type PreviousGame } from "./localSession"
import type { LocalSetup } from "./recentSetups"

export function startLocalGame(
  setup: LocalSetup & { account?: LocalGameAccountInput },
  options?: { replacesDiscarded?: boolean },
) {
  const result = startGame(setup, options)
  // why: setup sits above the board it came from, so replacing it would stack a second board that never unmounts.
  if ("started" in result)
    router.dismissTo({
      pathname: "/",
      params: { destination: "play", prepared: JSON.stringify(setup) },
    })
  return result
}

/** why: a deck page's Play opens setup with that deck chosen, and a game discarded on the way keeps its Undo on the board setup starts. */
export function openSetupWithDeck(deckId: string, previous?: PreviousGame) {
  router.push({
    pathname: "/game/new",
    params: { deckId, ...(previous?.how === "discarded" ? { afterDiscard: "1" } : {}) },
  })
}
