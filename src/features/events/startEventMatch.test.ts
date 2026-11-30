import {
  applyGameCommand,
  asDeviceId,
  createLocalGame,
  defaultCommandContext,
} from "@/features/game/domain"
import { localGameRepository } from "@/features/game/localPersistence"

import type { EventTableView, EventView } from "./eventSource"
import { startEventMatch } from "./startEventMatch"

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
  localGameRepository.clearActiveGame()
  localGameRepository.takeBackDiscarded()
})

it("files the game an event match replaces as unfinished and keeps it for Undo on the match board", () => {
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

  expect(startEventMatch(view, table, true, undefined)).toBe(true)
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
