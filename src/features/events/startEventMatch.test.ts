import { router } from "expo-router"

import {
  applyGameCommand,
  asDeviceId,
  createLocalGame,
  defaultCommandContext,
} from "@/features/game/domain"
import { localGameRepository } from "@/features/game/localPersistence"
import { settleGame } from "@/features/game/localSession"

import type { EventTableView, EventView } from "./eventSource"
import { resumeEventMatch, startEventMatch } from "./startEventMatch"

jest.mock("expo-router", () => ({ router: { push: jest.fn(), dismissTo: jest.fn() } }))

const table: EventTableView = {
  id: "t1",
  table: 1,
  playerIds: ["a", "b"],
  status: "open",
  result: null,
  reportedBy: null,
}

const view: EventView = {
  id: "e1",
  code: "ABC123",
  name: "Friday Modern",
  system: "mtg",
  format: "modern",
  structure: "swiss",
  bestOf: 3,
  points: { win: 3, draw: 1, loss: 0 },
  plannedRounds: 3,
  roundMinutes: 50,
  status: "active",
  round: 1,
  clock: null,
  isOrganizer: false,
  myPlayerId: "a",
  players: [
    { id: "a", name: "Ada", guest: false, dropped: false },
    { id: "b", name: "Grace", guest: true, dropped: false },
  ],
  tables: [table],
}

afterEach(() => {
  localGameRepository.restoreDiscarded()
  localGameRepository.clearActiveGame()
})

it("keeps a game discarded for an event match for Undo on the match board", () => {
  const fresh = createLocalGame({
    startingLife: 20,
    players: [
      { name: "Sam", color: "#000" },
      { name: "Lee", color: "#111" },
    ],
  })
  const running = applyGameCommand(
    fresh,
    { type: "life.change", playerId: fresh.players[0].id, delta: -1 },
    defaultCommandContext(asDeviceId("device")),
  )
  localGameRepository.saveActiveGame(running)
  const { previous } = settleGame(running.id, undefined, { endSource: "event_match" })

  startEventMatch(view, table, undefined, previous)
  expect(localGameRepository.loadActiveGame()?.players.map(({ name }) => name)).toEqual([
    "Ada",
    "Grace",
  ])
  expect(localGameRepository.loadHistory()[0]).toMatchObject({
    id: running.id,
    status: "abandoned",
  })
  expect(localGameRepository.recentlyDiscarded()?.id).toBe(running.id)
})

it("resumes the event match already on the board instead of asking about it", () => {
  expect(resumeEventMatch(view, table)).toBe(false)
  startEventMatch(view, table, undefined)
  expect(resumeEventMatch(view, table)).toBe(true)
  expect(router.push).toHaveBeenCalledWith("/game/current")
})

it("reports a start a game in play still blocks", () => {
  const fresh = createLocalGame({
    startingLife: 20,
    players: [
      { name: "Sam", color: "#000" },
      { name: "Lee", color: "#111" },
    ],
  })
  const running = applyGameCommand(
    fresh,
    { type: "life.change", playerId: fresh.players[0].id, delta: -1 },
    defaultCommandContext(asDeviceId("device")),
  )
  localGameRepository.saveActiveGame(running)
  expect(startEventMatch(view, table, undefined)).toBe(false)
  expect(localGameRepository.loadActiveGame()?.id).toBe(running.id)
})
