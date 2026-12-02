import { AccessibilityInfo, Alert } from "react-native"
import * as Haptics from "expo-haptics"
import { act, renderHook } from "@testing-library/react-native"

import { captureGame } from "@/utils/analytics"
import { reportCrash } from "@/utils/crashReporting"
import { recordReviewCompletion } from "@/utils/storeReview"
import { resetReducedMotionCacheForTests } from "@/utils/useReducedMotion"

import { createLocalGame } from "./domain"
import { LOCAL_KEYS, LocalGameRepository } from "./localPersistence"
import { callRoundTime, pauseRoundClock, startRoundClock } from "./roundClock"
import type { LocalGame } from "./types"
import { useLocalGame } from "./useLocalGame"
import { MAX_GAMES_PER_MATCH } from "../../../convex/lib/matchResults"
import { MemoryStorage } from "../../../test/support/memoryStorage"

jest.mock("@/utils/analytics", () => ({ captureGame: jest.fn() }))
jest.mock("@/utils/storeReview", () => ({ recordReviewCompletion: jest.fn() }))
jest.mock("@/utils/crashReporting", () => ({
  ErrorType: { HANDLED: "Handled" },
  reportCrash: jest.fn(),
}))

function game() {
  return createLocalGame({
    now: 1,
    startingLife: 20,
    players: [
      { name: "Ada", color: "#000" },
      { name: "Grace", color: "#111" },
    ],
  })
}

describe("useLocalGame round clock", () => {
  it("takes back the extra turn a pass counted when the log undoes that pass", () => {
    const base = game()
    const initial: LocalGame = {
      ...base,
      system: "mtg",
      clock: callRoundTime(startRoundClock({ mode: "countdown", minutes: 50 }, 1), 2),
    }
    const { result } = renderHook(() =>
      useLocalGame(initial, new LocalGameRepository(new MemoryStorage())),
    )
    const [ada, grace] = initial.players
    act(() => {
      result.current.setTurn(ada.id, ada.id)
    })
    act(() => {
      result.current.passTurn(ada.id, grace.id)
    })
    expect(result.current.game.clock?.turn).toBe(1)

    act(() => result.current.undo())
    expect(result.current.game.turn?.playerId).toBe(ada.id)
    expect(result.current.game.clock?.turn).toBe(0)
  })
})

describe("useLocalGame persistence", () => {
  it("renames a seat on a fresh board that no tap has saved yet", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const initial = game()
    const { result } = renderHook(() => useLocalGame(initial, repository))

    let error: string | undefined
    act(() => {
      error = result.current.updatePlayer(initial.players[0].id, { name: "Lin" })
    })
    expect(error).toBeUndefined()
    expect(result.current.game.players[0].name).toBe("Lin")
    expect(repository.loadActiveGame()?.players[0].name).toBe("Lin")
  })

  it("closes the first-player offer in the write that starts play, so clearing the change never reopens it", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const initial = createLocalGame({
      now: 1,
      system: "mtg",
      startingLife: 20,
      players: [
        { name: "Ada", color: "#000" },
        { name: "Grace", color: "#111" },
      ],
    })
    const { result } = renderHook(() => useLocalGame(initial, repository))
    expect(result.current.game.firstPlayerOffered).toBeUndefined()

    act(() => result.current.adjustCounter(initial.players[0].id, "poison", 1))
    expect(result.current.game.firstPlayerOffered).toBe(true)
    expect(repository.loadActiveGame()?.firstPlayerOffered).toBe(true)

    act(() => result.current.adjustCounter(initial.players[0].id, "poison", -1))
    expect(result.current.game.firstPlayerOffered).toBe(true)
  })

  it("closes the first-player offer on any board action, even one that leaves no damage", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const initial = createLocalGame({
      now: 1,
      system: "pokemon",
      startingLife: 6,
      players: [
        { name: "Ash", color: "#000" },
        { name: "Misty", color: "#111" },
      ],
    })
    const { result } = renderHook(() => useLocalGame(initial, repository))

    act(() => {
      result.current.placePokemon(initial.players[0].id, "active", {
        name: "Pikachu",
        hp: 60,
        prizes: 1,
      })
    })
    expect(result.current.game.firstPlayerOffered).toBe(true)
  })

  it("closes the offer when a reopened save already in play is cleared back to its start", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const initial = createLocalGame({
      now: 1,
      system: "mtg",
      startingLife: 20,
      players: [
        { name: "Ada", color: "#000" },
        { name: "Grace", color: "#111" },
      ],
    })
    const first = renderHook(() => useLocalGame(initial, repository))
    act(() => first.result.current.adjustCounter(initial.players[0].id, "poison", 1))
    const { firstPlayerOffered: _, ...unmarked } = first.result.current.game
    repository.saveActiveGame(unmarked)
    first.unmount()

    const reopened = repository.loadActiveGame()!
    const { result } = renderHook(() => useLocalGame(reopened, repository))
    expect(result.current.game.firstPlayerOffered).toBeUndefined()
    act(() => result.current.adjustCounter(initial.players[0].id, "poison", -1))
    expect(result.current.game.firstPlayerOffered).toBe(true)
  })

  it("reopens a played save without writing it", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const played = {
      ...game(),
      players: game().players.map((p, i) => ({ ...p, life: i ? 20 : 18 })),
    }
    repository.saveActiveGame(played)
    const save = jest.spyOn(repository, "saveActiveGame")
    const { result } = renderHook(() => useLocalGame(repository.loadActiveGame()!, repository))
    expect(result.current.game.firstPlayerOffered).toBeUndefined()
    expect(save).not.toHaveBeenCalled()
  })

  it("keeps one table runtime across a life change and replaces it when the table changes", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const initial = createLocalGame({
      now: 1,
      system: "pokemon",
      format: "standard",
      startingLife: 6,
      players: [
        { name: "Ada", color: "#000" },
        { name: "Grace", color: "#111" },
      ],
    })
    const { result } = renderHook(() => useLocalGame(initial, repository))
    const before = result.current.tableRuntime

    act(() => result.current.changeLife(initial.players[0].id, -1))
    expect(result.current.game.players[0].life).toBe(5)
    expect(result.current.tableRuntime).toBe(before)

    act(() => {
      result.current.placePokemon(initial.players[0].id, "active", { hp: 60, prizes: 1 })
    })
    expect(result.current.tableRuntime).not.toBe(before)
    expect(
      result.current.tableRuntime.table.players[initial.players[0].id]?.pokemon?.active,
    ).toMatchObject({ hp: 60 })
  })

  it("persists a life change before publishing it", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const initial = game()
    const { result } = renderHook(() => useLocalGame(initial, repository))

    act(() => result.current.changeLife(initial.players[0].id, 1))

    expect(result.current.game.players[0].life).toBe(21)
    expect(new LocalGameRepository(storage).loadActiveGame()?.players[0].life).toBe(21)
  })

  it("persists layout before a following life change", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const initial = game()
    const { result } = renderHook(() => useLocalGame(initial, repository))
    const save = jest.spyOn(repository, "saveActiveGame")
    act(() => result.current.changeLayout("even-grid"))
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ layout: "even-grid" }))
    act(() => result.current.changeLife(initial.players[0].id, 1))
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ layout: "even-grid" }))
    expect(new LocalGameRepository(storage).loadActiveGame()?.players[0].life).toBe(21)
  })

  it("adopts a rename made under it in the same millisecond before its next tap saves", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const initial = game()
    repository.saveActiveGame(initial)
    const { result, rerender } = renderHook(
      ({ storedGame }: { storedGame: LocalGame }) => useLocalGame(storedGame, repository),
      { initialProps: { storedGame: initial } },
    )
    jest.spyOn(Date, "now").mockReturnValueOnce(initial.updatedAt)
    repository.updateActivePlayers(initial.id, [
      { name: "Alice", color: "#000" },
      { name: "Grace", color: "#111" },
    ])
    expect(repository.loadActiveGame()?.updatedAt).toBe(initial.updatedAt)
    rerender({ storedGame: repository.loadActiveGame() ?? initial })

    act(() => result.current.changeLife(initial.players[1].id, 1))

    const stored = new LocalGameRepository(storage).loadActiveGame()
    expect(stored?.players.map(({ name, life }) => [name, life])).toEqual([
      ["Alice", 20],
      ["Grace", 21],
    ])
  })
})

it("counts the first gameplay action once, then explicit completion", () => {
  jest.mocked(captureGame).mockClear()
  const initial = game()
  const repository = new LocalGameRepository(new MemoryStorage())
  const { result } = renderHook(() => useLocalGame(initial, repository))
  expect(captureGame).not.toHaveBeenCalled()
  act(() => result.current.changeLayout("even-grid"))
  expect(captureGame).not.toHaveBeenCalled()
  act(() => result.current.changeLife(initial.players[0].id, 1))
  act(() => result.current.changeLife(initial.players[0].id, -1))
  expect(captureGame).toHaveBeenCalledTimes(1)
  expect(captureGame).toHaveBeenLastCalledWith(
    "game_started",
    expect.objectContaining({ playerCount: 2 }),
    "local",
  )
  act(() => result.current.finish({ kind: "draw" }))
  expect(captureGame).toHaveBeenLastCalledWith(
    "game_completed",
    expect.objectContaining({ playerCount: 2 }),
    "local",
    "game_menu",
  )
})

it("counts a finished local game for reviews but not a discarded game", () => {
  jest.mocked(recordReviewCompletion).mockClear()
  const repository = new LocalGameRepository(new MemoryStorage())
  const initial = game()
  const finished = renderHook(() => useLocalGame(initial, repository))
  act(() => finished.result.current.finish({ kind: "draw" }))
  expect(recordReviewCompletion).toHaveBeenCalledWith(`local:${initial.id}`)
  const unfinished = game()
  const discarded = renderHook(() => useLocalGame(unfinished, repository))
  act(() => discarded.result.current.changeLife(unfinished.players[0].id, -1))
  act(() => {
    discarded.result.current.discard()
  })
  expect(repository.loadHistory()[0]).toMatchObject({ id: unfinished.id, status: "abandoned" })
  expect(recordReviewCompletion).toHaveBeenCalledTimes(1)
})

it("replaces the first player before play and keeps it after play and undo", () => {
  const repository = new LocalGameRepository(new MemoryStorage())
  const initial = game()
  const [ada, grace] = initial.players
  const { result } = renderHook(() => useLocalGame(initial, repository))
  act(() => result.current.setFirstPlayer(ada.id))
  expect(repository.loadActiveGame()?.firstPlayerId).toBe(ada.id)
  act(() => result.current.setFirstPlayer(undefined))
  expect(repository.loadActiveGame()?.firstPlayerId).toBeUndefined()
  act(() => result.current.setFirstPlayer(grace.id))
  expect(result.current.game.firstPlayerId).toBe(grace.id)
  act(() => result.current.changeLife(ada.id, -1))
  act(() => result.current.setFirstPlayer(undefined))
  expect(result.current.game.firstPlayerId).toBe(grace.id)
  act(() => result.current.setFirstPlayer(ada.id))
  expect(repository.loadActiveGame()?.firstPlayerId).toBe(grace.id)
  act(() => result.current.undo())
  act(() => result.current.setFirstPlayer(ada.id))
  expect(result.current.game.firstPlayerId).toBe(grace.id)
  act(() => result.current.end({ kind: "draw" }))
  expect(repository.loadHistory()[0].firstPlayerId).toBe(grace.id)
  act(() => result.current.playNext())
  expect(result.current.game.firstPlayerId).toBeUndefined()
})

it("follows the haptics setting changed while the board is open", async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValueOnce(false)
  jest.mocked(Haptics.impactAsync).mockClear()
  const repository = new LocalGameRepository(new MemoryStorage())
  const initial = game()
  const [ada] = initial.players
  const { result } = renderHook(() => useLocalGame(initial, repository))
  await act(async () => undefined)

  act(() => result.current.changeLife(ada.id, -1))
  expect(Haptics.impactAsync).toHaveBeenCalledTimes(1)

  repository.saveSettings({ ...repository.loadSettings(), hapticsEnabled: false })
  act(() => result.current.changeLife(ada.id, -1))
  expect(Haptics.impactAsync).toHaveBeenCalledTimes(1)
  resetReducedMotionCacheForTests()
})

it("keeps the board playable and tells the player once when storage refuses the game", () => {
  jest.mocked(reportCrash).mockClear()
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined)
  const storage = new MemoryStorage()
  const repository = new LocalGameRepository(storage)
  const initial = game()
  const [ada] = initial.players
  const { result } = renderHook(() => useLocalGame(initial, repository))
  const set = storage.set.bind(storage)
  const quota = new Error("QuotaExceededError")
  const refuse = () => {
    storage.set = () => {
      throw quota
    }
  }

  refuse()
  act(() => result.current.changeLife(ada.id, -1))
  act(() => result.current.changeLife(ada.id, -1))
  act(() => result.current.changeLayout("even-grid"))

  expect(result.current.game.players[0].life).toBe(18)
  expect(result.current.game.layout).toBe("even-grid")
  expect(alert).toHaveBeenCalledTimes(1)
  expect(reportCrash).toHaveBeenCalledTimes(1)
  expect(reportCrash).toHaveBeenCalledWith(quota, "Handled", expect.anything())

  storage.set = set
  act(() => result.current.changeLife(ada.id, -1))
  refuse()
  act(() => result.current.changeLife(ada.id, -1))
  expect(alert).toHaveBeenCalledTimes(2)
  alert.mockRestore()
})

it("keeps unsaved taps when the route rereads the last good save", () => {
  jest.spyOn(Alert, "alert").mockImplementation(() => undefined)
  const storage = new MemoryStorage()
  const repository = new LocalGameRepository(storage)
  repository.saveActiveGame(game())
  const stored = repository.loadActiveGame()!
  const [ada] = stored.players
  const { result, rerender } = renderHook(
    ({ storedGame }: { storedGame: LocalGame }) => useLocalGame(storedGame, repository),
    { initialProps: { storedGame: stored } },
  )
  const set = storage.set.bind(storage)
  storage.set = () => {
    throw new Error("QuotaExceededError")
  }

  act(() => result.current.changeLife(ada.id, -3))
  rerender({ storedGame: repository.loadActiveGame()! })
  expect(result.current.game.players[0].life).toBe(17)

  storage.set = set
  act(() => result.current.changeLife(ada.id, -1))
  const renamed = { ...repository.loadActiveGame()!, updatedAt: Date.now() + 1_000 }
  renamed.players = renamed.players.map((player) => ({ ...player, name: "Lovelace" }))
  rerender({ storedGame: renamed })
  expect(result.current.game.players[0].name).toBe("Lovelace")
  jest.mocked(Alert.alert).mockRestore()
})

it("keeps a finished game on the board through a reread of the board saved to follow it", () => {
  const repository = new LocalGameRepository(new MemoryStorage())
  const initial = game()
  repository.saveActiveGame(initial)
  const { result, rerender } = renderHook(
    ({ storedGame }: { storedGame: LocalGame }) => useLocalGame(storedGame, repository),
    { initialProps: { storedGame: initial } },
  )
  act(() => result.current.changeLife(initial.players[0].id, -1))
  act(() => result.current.end({ kind: "draw" }))

  const next = repository.loadActiveGame()!
  expect(next.id).not.toBe(initial.id)
  expect(result.current.next?.id).toBe(next.id)
  rerender({ storedGame: next })
  expect(result.current.game).toMatchObject({ id: initial.id, status: "finished" })

  act(() => result.current.changeLayout("tabletop"))
  expect(repository.loadActiveGame()?.id).toBe(next.id)
  act(() => result.current.playNext())
  expect(result.current.game.id).toBe(next.id)
  expect(result.current.next).toBeUndefined()

  const started = game()
  rerender({ storedGame: started })
  expect(result.current.game.id).toBe(started.id)
})

it("starts the waiting board as setup or a sign-in left it in storage, and offers no Undo on the finished one", () => {
  const repository = new LocalGameRepository(new MemoryStorage())
  const initial = game()
  repository.saveActiveGame(initial)
  const { result, rerender } = renderHook(
    ({ storedGame }: { storedGame: LocalGame }) => useLocalGame(storedGame, repository),
    { initialProps: { storedGame: initial } },
  )
  act(() => result.current.changeLife(initial.players[0].id, -1))
  act(() => result.current.end({ kind: "draw" }))
  expect(result.current.canUndo(true)).toBe(false)

  const next = repository.loadActiveGame()!
  repository.updateActivePlayers(next.id, [
    { name: "Lin", color: "#000" },
    { name: "Grace", color: "#111" },
  ])
  act(() => result.current.playNext())
  expect(result.current.game.players[0].name).toBe("Lin")
  expect(repository.loadActiveGame()?.players[0].name).toBe("Lin")

  act(() => result.current.changeLife(next.players[0].id, -1))
  act(() => result.current.end({ kind: "draw" }))
  const following = repository.loadActiveGame()!
  const claimed = { ...following, account: { ownerId: "owner" } }
  repository.saveActiveGame(claimed)
  rerender({ storedGame: repository.loadActiveGame()! })
  expect(result.current.game.status).toBe("finished")
  expect(result.current.next?.account?.ownerId).toBe("owner")
})

it("moves on to the waiting board on a reread once the summary is put away, and keeps a finished board quiet", async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValueOnce(false)
  const repository = new LocalGameRepository(new MemoryStorage())
  const initial = game()
  repository.saveActiveGame(initial)
  const { result, rerender } = renderHook(
    ({ storedGame, hold }: { storedGame: LocalGame; hold: boolean }) =>
      useLocalGame(storedGame, repository, undefined, { summaryOpen: hold }),
    { initialProps: { storedGame: initial, hold: true } },
  )
  await act(async () => undefined)
  act(() => result.current.changeLife(initial.players[0].id, -1))
  act(() => result.current.end({ kind: "draw" }))
  jest.mocked(Haptics.impactAsync).mockClear()
  act(() => result.current.changeLife(initial.players[0].id, -1))
  expect(Haptics.impactAsync).not.toHaveBeenCalled()

  const next = repository.loadActiveGame()!
  rerender({ storedGame: next, hold: false })
  expect(result.current.game.id).toBe(next.id)
  expect(result.current.next).toBeUndefined()
  resetReducedMotionCacheForTests()
})

describe("useLocalGame Finish at a match's game cap", () => {
  function cappedBoard() {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const base = createLocalGame({
      now: 1,
      startingLife: 20,
      players: [
        { name: "Ada", color: "#000" },
        { name: "Grace", color: "#111" },
      ],
      match: { bestOf: 3 },
    })
    const initial: LocalGame = {
      ...base,
      match: { ...base.match!, gameNumber: MAX_GAMES_PER_MATCH },
    }
    repository.saveActiveGame(initial)
    const { result } = renderHook(() => useLocalGame(initial, repository))
    return { storage, repository, initial, result }
  }

  afterEach(() => jest.restoreAllMocks())

  it("keeps the game in play when the wait for the match result can't be written", () => {
    const { repository, initial, result } = cappedBoard()
    const refused = jest.spyOn(repository, "savePendingMatchEnd").mockImplementation(() => {
      throw new Error("quota")
    })

    expect(() => act(() => result.current.end({ kind: "draw" }))).toThrow("quota")
    expect(repository.loadHistoryDetail(initial.id)).toBeNull()
    expect(result.current.game).toMatchObject({ id: initial.id, status: "active" })
    expect(repository.loadActiveGame()).toMatchObject({ id: initial.id, status: "active" })

    refused.mockRestore()
    act(() => result.current.end({ kind: "draw" }))
    expect(repository.loadPendingMatchEnd()).toBe(initial.match!.id)
    expect(repository.loadHistoryDetail(initial.id)?.game.status).toBe("finished")
  })

  it("leaves no wait for the match result when the game can't be filed", () => {
    const { storage, repository, initial, result } = cappedBoard()
    const set = storage.set.bind(storage)
    jest.spyOn(storage, "set").mockImplementation((key, value) => {
      if (key === LOCAL_KEYS.historyIndex) throw new Error("quota")
      set(key, value)
    })

    expect(() => act(() => result.current.end({ kind: "draw" }))).toThrow("quota")
    expect(repository.loadActiveGame()).toMatchObject({ id: initial.id, status: "active" })
    expect(storage.getString(LOCAL_KEYS.pendingMatchEnd)).toBeUndefined()
  })

  it("keeps the wait for the match result when a step after filing the game throws", () => {
    const { storage, repository, initial, result } = cappedBoard()
    repository.onGameFinished(() => {
      throw new Error("listener")
    })

    expect(() => act(() => result.current.end({ kind: "draw" }))).toThrow("listener")
    expect(repository.loadHistoryDetail(initial.id)?.game.status).toBe("finished")
    expect(storage.getString(LOCAL_KEYS.pendingMatchEnd)).toBe(initial.match!.id)
  })
})

it("reports a started match game that is restarted instead of finished", () => {
  jest.mocked(captureGame).mockClear()
  const repository = new LocalGameRepository(new MemoryStorage())
  const initial = createLocalGame({
    now: 1,
    startingLife: 20,
    players: [
      { name: "Ada", color: "#000" },
      { name: "Grace", color: "#111" },
    ],
    match: { bestOf: 3 },
  })
  const { result } = renderHook(() => useLocalGame(initial, repository))
  act(() => {
    result.current.changeLife(initial.players[0].id, -1)
  })
  act(() => {
    result.current.restartMatchGame("stale_game_prompt")
  })
  expect(captureGame).not.toHaveBeenCalledWith(
    "game_abandoned",
    expect.anything(),
    "local",
    expect.anything(),
  )
  act(() => repository.forgetDiscarded())
  expect(captureGame).toHaveBeenCalledWith(
    "game_abandoned",
    expect.objectContaining({ shape: expect.objectContaining({ change_count: 1 }) }),
    "local",
    "stale_game_prompt",
  )
})

describe("useLocalGame attachDeck", () => {
  it("drops a deck pick that resolves after the board was discarded", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const fresh = game()
    const { result } = renderHook(() => useLocalGame(fresh, repository))
    act(() => {
      result.current.discard()
    })
    act(() => result.current.attachDeck(fresh.id, { ownerId: "owner", meSeat: 0, deckKey: "burn" }))
    expect(repository.loadActiveGame()).toBeNull()
  })
})

describe("useLocalGame discarded offer", () => {
  function discardPlayedGame(repository: LocalGameRepository) {
    const first = game()
    const { result } = renderHook(() => useLocalGame(first, repository))
    act(() => result.current.changeLife(first.players[0].id, -1))
    act(() => {
      result.current.discard()
    })
    return result.current.game
  }

  it("offers the discarded game until the next board's first action, then reports it", () => {
    jest.mocked(captureGame).mockClear()
    const repository = new LocalGameRepository(new MemoryStorage())
    const abandoned = discardPlayedGame(repository)
    const next = game()
    const { result } = renderHook(() => useLocalGame(next, repository))
    expect(result.current.discarded).toEqual(abandoned)

    act(() => result.current.changeLayout("tabletop"))
    expect(result.current.discarded).toEqual(abandoned)
    expect(captureGame).not.toHaveBeenCalledWith(
      "game_abandoned",
      expect.anything(),
      "local",
      "game_menu",
    )

    act(() => result.current.markFirstPlayerUsed())
    expect(result.current.discarded).toBeUndefined()
    expect(repository.recentlyDiscarded()).toBeUndefined()
    expect(captureGame).toHaveBeenCalledWith(
      "game_abandoned",
      expect.objectContaining({ id: abandoned.id }),
      "local",
      "game_menu",
    )
  })

  it("keeps the offer on a board that starts with the first-player offer closed, until a real action", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const discarded = discardPlayedGame(repository)
    const archenemy: LocalGame = { ...game(), firstPlayerOffered: true }
    const { result } = renderHook(() => useLocalGame(archenemy, repository))
    expect(result.current.discarded).toEqual(discarded)

    act(() => result.current.changeLife(archenemy.players[0].id, -1))
    expect(result.current.discarded).toBeUndefined()
  })

  it("shows the restored game when Undo put it back but a later write failed", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const discarded = discardPlayedGame(repository)
    const next = game()
    const { result } = renderHook(() => useLocalGame(next, repository))
    const set = storage.set.bind(storage)
    jest.spyOn(storage, "set").mockImplementation((key, value) => {
      if (key.startsWith("count.local.history.index")) throw new Error("quota")
      set(key, value)
    })
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined)

    act(() => result.current.undoDiscard())
    expect(alert).toHaveBeenCalledTimes(1)
    expect(result.current.game).toEqual(discarded)
    expect(result.current.discarded).toBeUndefined()
    alert.mockRestore()
  })

  it("ends the offer on the next board's first clock tap", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    discardPlayedGame(repository)
    const timed = { ...game(), clock: startRoundClock({ mode: "stopwatch" }) }
    const { result } = renderHook(() => useLocalGame(timed, repository))
    expect(result.current.discarded).toBeDefined()

    act(() => result.current.changeClock(pauseRoundClock))
    expect(result.current.discarded).toBeUndefined()
    expect(repository.recentlyDiscarded()).toBeUndefined()
  })

  it("drops the offer when the board moves to a game started after the offer ended", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    discardPlayedGame(repository)
    const { result, rerender } = renderHook(
      ({ stored }: { stored: LocalGame }) => useLocalGame(stored, repository),
      { initialProps: { stored: game() } },
    )
    expect(result.current.discarded).toBeDefined()

    repository.forgetDiscarded()
    rerender({ stored: game() })
    expect(result.current.discarded).toBeUndefined()
  })

  it("puts the discarded game back on Undo after a relaunch, out of history, without reporting it", () => {
    jest.mocked(captureGame).mockClear()
    const storage = new MemoryStorage()
    const abandoned = discardPlayedGame(new LocalGameRepository(storage))
    const repository = new LocalGameRepository(storage)
    const next = game()
    const { result } = renderHook(() => useLocalGame(next, repository))
    expect(result.current.discarded).toEqual(abandoned)
    act(() => result.current.undoDiscard())
    expect(repository.loadHistory()).toEqual([])
    expect(result.current.game).toEqual(abandoned)
    expect(result.current.discarded).toBeUndefined()
    expect(repository.loadActiveGame()).toEqual(abandoned)
    expect(captureGame).not.toHaveBeenCalledWith(
      "game_abandoned",
      expect.anything(),
      "local",
      expect.anything(),
    )
  })
})
