import { router } from "expo-router"

import { startLocalGame } from "@/features/game/gameSetup"
import { localGameRepository } from "@/features/game/localPersistence"
import type { PreviousGame } from "@/features/game/localSession"

import { matchSetupFor } from "./eventLogic"
import type { EventTableView, EventView } from "./eventSource"

/** why: tapping Start match again for the match already running must resume it, not ask to finish it mid-match. */
export function resumeEventMatch(view: EventView, table: EventTableView) {
  const active = localGameRepository.loadActiveGame()
  const names = matchSetupFor(view, table, Date.now()).players.map((player) => player.name)
  if (!active?.match || active.players.map((player) => player.name).join("\n") !== names.join("\n"))
    return false
  router.push("/game/current")
  return true
}

/** why: runs once the current game is settled; a game discarded for this match keeps its Undo on the match board. False when a game in play still holds the board. */
export function startEventMatch(
  view: EventView,
  table: EventTableView,
  ownerId: string | undefined,
  previous?: PreviousGame,
) {
  const setup = matchSetupFor(view, table, Date.now())
  const meSeat = view.myPlayerId ? table.playerIds.indexOf(view.myPlayerId) : -1
  const result = startLocalGame(
    { ...setup, ...(ownerId && meSeat >= 0 ? { account: { ownerId, meSeat } } : {}) },
    { replacesDiscarded: previous?.how === "discarded" },
  )
  return "started" in result
}
