import { localGameVisibleTo } from "@/features/game/localGameClaims"
import { localGameRepository } from "@/features/game/localPersistence"
import { localHistoryEntry } from "@/screens/historyEntries"

import {
  archiveGuestGameLocally,
  clearGuestSessions,
  copyGuestSessionToRematch,
  listGuestSessions,
  loadGuestDisplayName,
  loadGuestSession,
  loadGuestToken,
  removeGuestSession,
  saveGuestDisplayName,
  saveGuestSession,
} from "./guestSession"
import { type ConnectedProjection, toConnectedProjection } from "./model"

function finishedProjection(publicId: string): ConnectedProjection {
  return {
    schemaVersion: 1,
    publicId,
    status: "finished",
    playerCount: 2,
    startingLife: 40,
    ruleset: "commander",
    system: "mtg",
    format: "commander",
    isHost: true,
    eventSequence: 4,
    serverUpdatedAt: 1_700_000_000_000,
    recentOperationIds: [],
    players: [
      {
        playerId: "p1",
        seat: 1,
        displayName: "Alex",
        color: "#B85636",
        shape: "heart",
        currentLife: 34,
        controlledByMe: true,
      },
      {
        playerId: "p2",
        seat: 2,
        displayName: "Sam",
        color: "#41476E",
        shape: "circle",
        currentLife: 0,
        controlledByMe: false,
      },
    ],
    commanderDamage: {
      totals: [{ fromPlayerId: "p1", toPlayerId: "p2", total: 21 }],
      pendingClaims: [],
      eliminatedPlayerIds: [],
    },
  }
}

describe("guestSession", () => {
  beforeEach(() => {
    clearGuestSessions("scope-a")
    clearGuestSessions("scope-b")
  })

  it("stores, loads, lists, copies to rematch, and removes deployment-scoped guest sessions", () => {
    saveGuestSession(
      {
        publicId: "game-1",
        guestToken: "token-1-abcdefghijklmnop",
        seat: 1,
        isHost: true,
        displayName: "Alex",
      },
      "scope-a",
    )

    expect(loadGuestSession("game-1", "scope-a")).toMatchObject({
      publicId: "game-1",
      guestToken: "token-1-abcdefghijklmnop",
      seat: 1,
      isHost: true,
      displayName: "Alex",
    })
    expect(loadGuestToken("game-1", "scope-a")).toBe("token-1-abcdefghijklmnop")
    expect(loadGuestSession("game-1", "scope-b")).toBeUndefined()

    copyGuestSessionToRematch("game-1", "game-2", "scope-a")
    expect(loadGuestSession("game-2", "scope-a")).toMatchObject({
      publicId: "game-2",
      guestToken: "token-1-abcdefghijklmnop",
      seat: 1,
      isHost: true,
    })
    expect(
      listGuestSessions("scope-a")
        .map((s) => s.publicId)
        .sort(),
    ).toEqual(["game-1", "game-2"])

    removeGuestSession("game-1", "scope-a")
    expect(loadGuestSession("game-1", "scope-a")).toBeUndefined()
    expect(loadGuestSession("game-2", "scope-a")).toBeDefined()
  })

  it("persists trimmed guest display name", () => {
    saveGuestDisplayName("  Jordan  ")
    expect(loadGuestDisplayName()).toBe("Jordan")
  })

  it("archives a finished guest Cloud game locally once with players and commander damage", () => {
    const publicId = `guest-finished-${Date.now()}`
    const projection = finishedProjection(publicId)
    expect(archiveGuestGameLocally(projection, localGameRepository)).toBe(true)
    expect(archiveGuestGameLocally(projection, localGameRepository)).toBe(false)

    const saved = localGameRepository.loadHistoryDetail(publicId)
    expect(saved?.game).toMatchObject({
      id: publicId,
      status: "finished",
      system: "mtg",
      format: "commander",
      startingLife: 40,
      players: [
        expect.objectContaining({ id: "p1", name: "Alex", life: 34, seat: 0 }),
        expect.objectContaining({ id: "p2", name: "Sam", life: 0, seat: 1 }),
      ],
    })
    expect(saved?.game.commanderDamage).toEqual({ "p1>p2": 21 })
  })

  it("keeps the winner, the guest's own seat and how long the game took", () => {
    const publicId = `guest-result-${Date.now()}`
    const guestResult = {
      playerId: "p2",
      startedAt: 1_000,
      finishedAt: 541_000,
      kind: "win",
      winnerPlayerIds: ["p1"],
    }
    const projection = toConnectedProjection({ ...finishedProjection(publicId), guestResult })!
    archiveGuestGameLocally(projection, localGameRepository)

    const summary = localGameRepository.loadHistory().find(({ id }) => id === publicId)!
    expect(summary).toMatchObject({ createdAt: 1_000, finishedAt: 541_000 })
    expect(localHistoryEntry(summary)).toMatchObject({ outcome: "loss", winnerNames: ["Alex"] })
    expect(localGameVisibleTo(summary)).toBe(true)
  })

  it("ignores non-finished projections when archiving locally", () => {
    const active: ConnectedProjection = {
      ...finishedProjection("guest-active-1"),
      status: "active",
    }
    expect(archiveGuestGameLocally(active, localGameRepository)).toBe(false)
    expect(localGameRepository.loadHistoryDetail("guest-active-1")).toBeNull()
  })
})
