import { asGameId, asPlayerId } from "./domain"
import {
  applyClaimDecisions,
  claimableLocalGames,
  claimableLocalUnits,
  localGameVisibleTo,
  parsePlaceholderDeckKey,
  placeholderDeckKey,
  placeholderStableKey,
} from "./localGameClaims"
import type { LocalGameSummary } from "./types"

const ada = asPlayerId("p-ada")
const grace = asPlayerId("p-grace")

function game(id: string, overrides: Partial<LocalGameSummary> = {}): LocalGameSummary {
  return {
    schemaVersion: 1,
    id: asGameId(id),
    status: "finished",
    startingLife: 20,
    players: [
      { id: ada, name: "Ada", color: "#000", life: 5, seat: 1 },
      { id: grace, name: "Grace", color: "#111", life: 0, seat: 2 },
    ],
    eventCount: 3,
    createdAt: 1,
    finishedAt: 2,
    result: { kind: "win", winnerPlayerIds: [ada] },
    ...overrides,
  }
}

describe("claimableLocalGames", () => {
  it("offers finished untagged games the account has not declined", () => {
    const history = [
      game("fresh"),
      game("abandoned", { status: "abandoned" }),
      game("owned", { account: { ownerId: "a" }, publish: "published" }),
      game("skipped-by-a", { skippedBy: ["a"] }),
      game("skipped-by-b", { skippedBy: ["b"] }),
    ]
    expect(claimableLocalGames(history, "a").map(({ id }) => id)).toEqual(["fresh", "skipped-by-b"])
    expect(claimableLocalGames(history, "b").map(({ id }) => id)).toEqual(["fresh", "skipped-by-a"])
  })
})

describe("applyClaimDecisions", () => {
  it("claims selected games with an optional me seat and records who skipped the rest", () => {
    const next = applyClaimDecisions([game("one"), game("two"), game("three")], "a", [
      { id: "one", claim: true, meSeat: 1 },
      { id: "two", claim: true },
      { id: "three", claim: false },
    ])
    expect(next[0]).toMatchObject({
      account: { ownerId: "a", mePlayerId: grace },
      publish: "pending",
    })
    expect(next[1]).toMatchObject({ account: { ownerId: "a" }, publish: "pending" })
    expect(next[1].account?.mePlayerId).toBeUndefined()
    expect(next[2]).toMatchObject({ skippedBy: ["a"] })
    expect(next[2].account).toBeUndefined()
  })

  it("lets a second account claim a game the first skipped, after which neither account is asked again", () => {
    const afterA = applyClaimDecisions([game("one")], "a", [{ id: "one", claim: false }])
    expect(claimableLocalGames(afterA, "a")).toEqual([])
    expect(claimableLocalGames(afterA, "b")).toHaveLength(1)

    const afterB = applyClaimDecisions(afterA, "b", [{ id: "one", claim: true }])
    expect(afterB[0]).toMatchObject({ account: { ownerId: "b" }, publish: "pending" })
    expect(claimableLocalGames(afterB, "a")).toEqual([])
    expect(claimableLocalGames(afterB, "b")).toEqual([])
  })

  it("does not skip twice, and leaves games another account already claimed alone", () => {
    const skipped = applyClaimDecisions([game("one", { skippedBy: ["a"] })], "a", [
      { id: "one", claim: false },
    ])
    expect(skipped[0].skippedBy).toEqual(["a"])
    const owned = game("one", { account: { ownerId: "b" }, publish: "published" })
    expect(applyClaimDecisions([owned], "a", [{ id: "one", claim: true }])[0]).toBe(owned)
  })
})

describe("match units", () => {
  const match = { id: "match-1", bestOf: 3 as const, gameNumber: 1, wins: [0, 0], draws: 0 }
  const first = game("m-game-1", { createdAt: 1, finishedAt: 2, match })
  const second = game("m-game-2", {
    createdAt: 3,
    finishedAt: 4,
    match: { ...match, gameNumber: 2, wins: [1, 0], result: { outcomes: ["win", "loss"] } },
  })
  const single = game("single", { createdAt: 5, finishedAt: 6 })

  it("offers a match as one row with its games oldest first", () => {
    const units = claimableLocalUnits([single, second, first], "a")
    expect(units.map((unit) => unit.id)).toEqual(["single", "match-1"])
    expect(units[1].games.map((unit) => unit.id)).toEqual(["m-game-1", "m-game-2"])
    expect(units[1].match).toEqual(second.match)
  })

  it("brings back a whole match when only some of its games were deferred", () => {
    const deferred = new Set(["m-game-1"])
    expect(claimableLocalUnits([first, second], "a", deferred)).toEqual([
      expect.objectContaining({ id: "match-1", games: [first, second] }),
    ])
    expect(claimableLocalUnits([first, second], "a", new Set(["m-game-1", "m-game-2"]))).toEqual([])
  })

  it("claims every game of the match with one seat and queues the match result", () => {
    const next = applyClaimDecisions([single, second, first], "a", [
      { id: "match-1", claim: true, meSeat: 1 },
      { id: "single", claim: false },
    ])
    expect(next[1]).toMatchObject({
      id: "m-game-2",
      account: { ownerId: "a", mePlayerId: grace },
      publish: "pending",
      matchPublish: "pending",
    })
    expect(next[2]).toMatchObject({
      id: "m-game-1",
      account: { ownerId: "a", mePlayerId: grace },
      publish: "pending",
    })
    expect(next[2].matchPublish).toBeUndefined()
    expect(next[0]).toMatchObject({ skippedBy: ["a"] })
  })

  it("skips every game of the match together", () => {
    const next = applyClaimDecisions([second, first], "a", [{ id: "match-1", claim: false }])
    expect(next.map((unit) => unit.skippedBy)).toEqual([["a"], ["a"]])
    expect(claimableLocalUnits(next, "a")).toEqual([])
  })
})

describe("localGameVisibleTo", () => {
  it("hides claimed games from other viewers and skipped games from the account that skipped them", () => {
    const owned = game("owned", { account: { ownerId: "a" } })
    const skipped = game("skipped", { skippedBy: ["a"] })
    expect(localGameVisibleTo(owned, "a")).toBe(true)
    expect(localGameVisibleTo(owned, "b")).toBe(false)
    expect(localGameVisibleTo(owned)).toBe(false)
    expect(localGameVisibleTo(skipped, "a")).toBe(false)
    expect(localGameVisibleTo(skipped, "b")).toBe(true)
    expect(localGameVisibleTo(skipped)).toBe(true)
  })

  it("keeps device-owned games visible on this device, signed in or not", () => {
    const signedOut = game("signed-out", { account: { ownerId: "device_abc" } })
    expect(localGameVisibleTo(signedOut)).toBe(true)
    expect(localGameVisibleTo(signedOut, "user_xyz")).toBe(true)
    expect(localGameVisibleTo(signedOut, "device_abc")).toBe(true)
  })
})

describe("parsePlaceholderDeckKey", () => {
  it("round-trips a placeholder key, even with colons in the name", () => {
    const key = placeholderDeckKey({
      ownerId: "owner-a",
      name: "Borrowed: Rowan",
      system: "mtg",
      format: "commander",
    })
    expect(parsePlaceholderDeckKey(key)).toMatchObject({
      ownerId: "owner-a",
      name: "Borrowed: Rowan",
      system: "mtg",
      format: "commander",
    })
  })

  it("rejects keys missing a part", () => {
    expect(parsePlaceholderDeckKey("placeholder:owner-a:mtg:commander")).toBeUndefined()
    expect(parsePlaceholderDeckKey("placeholder:")).toBeUndefined()
    expect(parsePlaceholderDeckKey("local-only")).toBeUndefined()
  })

  it("gives colliding short names distinct stable keys", () => {
    expect(
      placeholderStableKey("owner-a", "Aa", "mtg", "commander") ===
        placeholderStableKey("owner-a", "BB", "mtg", "commander"),
    ).toBe(false)
  })
})
