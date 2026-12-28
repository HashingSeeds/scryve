import { asGameId, createLocalGame } from "@/features/game/domain"
import type { LocalGameSummary } from "@/features/game/types"

import { connectedHistoryEntry, withDeviceGames } from "./historyEntries"

it("shows the account's record over a guest's phone copy, but keeps the phone's copy of its own games", () => {
  const { players } = createLocalGame({
    startingLife: 20,
    players: [
      { name: "Ada", color: "#B85636" },
      { name: "Grace", color: "#41476E" },
    ],
  })
  const game = (id: string, ownerId?: string): LocalGameSummary => ({
    schemaVersion: 1,
    id: asGameId(id),
    status: "finished",
    startingLife: 20,
    players,
    eventCount: 0,
    createdAt: 1,
    finishedAt: 2,
    ...(ownerId ? { account: { ownerId } } : {}),
  })
  const saved = (publicId: string, source: "local" | "connected") =>
    connectedHistoryEntry({
      publicId,
      source,
      eventCount: 3,
      finishedAt: 2,
      players: [{ displayName: "Ada", deckNameAtFinish: "Burn" }],
    })

  const entries = withDeviceGames(
    [
      saved("nearby", "local"),
      saved("cloud", "connected"),
      saved("older-cloud", "connected"),
      saved("mine", "local"),
    ],
    [
      game("nearby", "device_1"),
      game("cloud", "device_1"),
      game("older-cloud"),
      game("mine", "user_1"),
      game("offline", "device_1"),
    ],
  )

  expect(
    entries.map(({ routeId, onAccount, eventCount }) => [routeId, onAccount, eventCount]),
  ).toEqual([
    ["nearby", true, 3],
    ["cloud", true, 3],
    ["older-cloud", true, 3],
    ["mine", undefined, 0],
    ["offline", undefined, 0],
  ])
})
