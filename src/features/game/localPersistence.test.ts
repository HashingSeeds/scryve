import * as analytics from "@/utils/analytics"
import * as crashReporting from "@/utils/crashReporting"

import {
  applyGameCommand,
  asDeviceId,
  asGameId,
  asPlayerId,
  commanderDamageKey,
  createLocalGame,
  createRematch,
  defaultCommandContext,
  PARTNER_COMMANDER,
} from "./domain"
import { localGameVisibleTo } from "./localGameClaims"
import {
  DEFAULT_LOCAL_SETTINGS,
  LOCAL_KEYS,
  LocalGameRepository,
  MAX_ACTIVE_EVENTS,
  MAX_HISTORY_EVENTS,
  MAX_HISTORY_GAMES,
  MAX_UNFINISHED_GAMES,
} from "./localPersistence"
import type { LocalGame } from "./types"
import { TWO_HEADED_GIANT } from "../../../convex/lib/twoHeadedGiant"
import { NO_SYSTEM_SETTINGS } from "../../../test/fixtures/localSettings"
import { MemoryStorage } from "../../../test/support/memoryStorage"

function makeGame(now = 1) {
  return createLocalGame({
    now,
    startingLife: 20,
    players: [
      { name: "Ada", color: "#000", shape: "hexagon" },
      { name: "Grace", color: "#111", shape: "circle" },
    ],
  })
}

const tapContext = defaultCommandContext(asDeviceId("device"))

function tap(game: LocalGame) {
  const delta = game.events.length % 2 === 0 ? -1 : 1
  return applyGameCommand(
    game,
    { type: "life.change", playerId: game.players[0].id, delta },
    tapContext,
  )
}

describe("LocalGameRepository", () => {
  it("files a discarded game as unfinished and offers it back after a relaunch, until Undo or the offer ends", () => {
    const capture = jest.spyOn(analytics, "captureGame").mockImplementation(() => undefined)
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const started = tap(
      createLocalGame({
        now: 1,
        startingLife: 20,
        players: makeGame().players,
        account: { ownerId: "owner-a", meSeat: 0 },
      }),
    )
    repository.saveActiveGame(started)
    repository.discardActiveGame("game_menu")
    expect(repository.loadActiveGame()).toBeNull()
    expect(repository.loadHistory()).toMatchObject([{ id: started.id, status: "abandoned" }])
    expect(repository.loadHistory()[0].publish).toBeUndefined()
    expect(repository.pendingPublishes("owner-a")).toEqual([])

    const relaunched = new LocalGameRepository(storage)
    expect(relaunched.recentlyDiscarded()?.id).toBe(started.id)
    expect(relaunched.restoreDiscarded()).toEqual(started)
    expect(relaunched.loadActiveGame()).toEqual(started)
    expect(relaunched.loadHistory()).toEqual([])
    expect(relaunched.loadHistoryDetail(started.id)).toBeNull()
    expect(relaunched.recentlyDiscarded()).toBeUndefined()
    expect(capture).not.toHaveBeenCalled()

    relaunched.saveActiveGame(started)
    relaunched.discardActiveGame("stale_game_prompt")
    relaunched.forgetDiscarded()
    expect(relaunched.recentlyDiscarded()).toBeUndefined()
    expect(relaunched.loadHistory()).toMatchObject([{ id: started.id, status: "abandoned" }])
    expect(capture).toHaveBeenCalledTimes(1)
    expect(capture).toHaveBeenCalledWith(
      "game_abandoned",
      expect.objectContaining({ shape: expect.objectContaining({ change_count: 1 }) }),
      "local",
      "stale_game_prompt",
    )
    capture.mockRestore()
  })

  it("keeps the offer and its history entry when Undo cannot write the board", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const started = tap(makeGame())
    repository.saveActiveGame(started)
    repository.discardActiveGame("game_menu")
    const set = storage.set.bind(storage)
    jest.spyOn(storage, "set").mockImplementation((key, value) => {
      if (key === LOCAL_KEYS.active) throw new Error("quota")
      set(key, value)
    })

    expect(() => repository.restoreDiscarded()).toThrow("quota")
    expect(repository.recentlyDiscarded()?.id).toBe(started.id)
    expect(repository.loadHistory()).toMatchObject([{ id: started.id }])
  })

  it("reports a discarded game as ending when it was discarded, not when the offer ran out", () => {
    const capture = jest.spyOn(analytics, "captureGame").mockImplementation(() => undefined)
    const now = jest.spyOn(Date, "now")
    const repository = new LocalGameRepository(new MemoryStorage())
    const started = tap(makeGame())
    repository.saveActiveGame(started)
    now.mockReturnValue(started.updatedAt + 1_000)
    repository.discardActiveGame("game_menu")
    now.mockReturnValue(started.updatedAt + 86_400_000)
    repository.forgetDiscarded()

    expect(capture).toHaveBeenCalledWith(
      "game_abandoned",
      expect.objectContaining({ shape: expect.objectContaining({ idle_ms: 1_000 }) }),
      "local",
      "game_menu",
    )
    now.mockRestore()
    capture.mockRestore()
  })

  it("finishes a restore cut short by a failed history write on the next Undo, keeping play since", () => {
    const capture = jest.spyOn(analytics, "captureGame").mockImplementation(() => undefined)
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const started = tap(makeGame())
    repository.saveActiveGame(started)
    repository.discardActiveGame("game_menu")
    const set = storage.set.bind(storage)
    const refuse = jest.spyOn(storage, "set").mockImplementation((key, value) => {
      if (key === LOCAL_KEYS.historyIndex) throw new Error("quota")
      set(key, value)
    })

    expect(() => repository.restoreDiscarded()).toThrow("quota")
    expect(repository.loadActiveGame()).toEqual(started)
    expect(repository.recentlyDiscarded()?.id).toBe(started.id)

    refuse.mockRestore()
    const later = tap(started)
    repository.saveActiveGame(later)
    expect(repository.restoreDiscarded()).toEqual(later)
    expect(repository.loadActiveGame()).toEqual(later)
    expect(repository.loadHistory()).toEqual([])
    expect(repository.recentlyDiscarded()).toBeUndefined()
    expect(capture).not.toHaveBeenCalledWith(
      "game_abandoned",
      expect.anything(),
      "local",
      "game_menu",
    )
    capture.mockRestore()
  })

  it.each([
    ["history", LOCAL_KEYS.historyIndex],
    ["Undo offer", LOCAL_KEYS.discarded],
  ])(
    "still clears the board, with no offer or history row, when Discard cannot save its %s",
    (_, refusedKey) => {
      const capture = jest.spyOn(analytics, "captureGame").mockImplementation(() => undefined)
      const crash = jest.spyOn(crashReporting, "reportCrash").mockImplementation(() => undefined)
      const storage = new MemoryStorage()
      const repository = new LocalGameRepository(storage)
      const started = tap(makeGame())
      repository.saveActiveGame(started)
      const set = storage.set.bind(storage)
      const refuse = jest.spyOn(storage, "set").mockImplementation((key, value) => {
        if (key === refusedKey) throw new Error("quota")
        set(key, value)
      })

      repository.discardActiveGame("game_menu")
      refuse.mockRestore()
      expect(repository.loadActiveGame()).toBeNull()
      expect(repository.recentlyDiscarded()).toBeUndefined()
      expect(repository.loadHistory()).toEqual([])
      expect(repository.loadHistoryDetail(started.id)).toBeNull()
      expect(crash).toHaveBeenCalledTimes(1)
      expect(capture).toHaveBeenCalledWith(
        "game_abandoned",
        expect.objectContaining({ id: started.id }),
        "local",
        "game_menu",
      )
      crash.mockRestore()
      capture.mockRestore()
    },
  )

  it("drops an untouched board without history, an offer, or a report", () => {
    const capture = jest.spyOn(analytics, "captureGame").mockImplementation(() => undefined)
    const repository = new LocalGameRepository(new MemoryStorage())
    repository.saveActiveGame(makeGame())
    repository.discardActiveGame("new_game_prompt")
    repository.forgetDiscarded()
    expect(repository.loadActiveGame()).toBeNull()
    expect(repository.loadHistory()).toEqual([])
    expect(repository.recentlyDiscarded()).toBeUndefined()
    expect(capture).not.toHaveBeenCalled()
    capture.mockRestore()
  })

  it("keeps a swapped seat order and drops one that does not cover every player", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const game = makeGame()
    repository.saveActiveGame({ ...game, seatOrder: [1, 0] })
    expect(repository.loadActiveGame()?.seatOrder).toEqual([1, 0])

    repository.saveActiveGame({ ...game, seatOrder: [1, 1] })
    expect(repository.loadActiveGame()).not.toHaveProperty("seatOrder")
  })

  it("saves a running 2HG team's color only when both teammates were sent it", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const game = createLocalGame({
      startingLife: 30,
      teams: [
        [0, 1],
        [2, 3],
      ],
      players: ["Ada", "Bo", "Cy", "Di"].map((name, index) => ({
        name,
        color: ["#B85636", "#B85636", "#117B9C", "#117B9C"][index],
      })),
    })
    repository.saveActiveGame(game)
    const save = (colors: string[]) =>
      repository.updateActivePlayers(
        game.id,
        game.players.map(({ name, shape }, index) => ({ name, shape, color: colors[index] })),
      )
    const colors = () => repository.loadActiveGame()?.players.map(({ color }) => color)
    save(["#41476E", "#B85636", "#117B9C", "#39755C"])
    expect(colors()).toEqual(["#B85636", "#B85636", "#117B9C", "#117B9C"])
    save(["#A33A52", "#A33A52", "#117B9C", "#117B9C"])
    expect(colors()).toEqual(["#A33A52", "#A33A52", "#117B9C", "#117B9C"])
  })

  it("keeps a seat's partners through a reload and a setup save that leaves them out", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const game = createLocalGame({
      startingLife: 40,
      players: ["Ada", "Bo"].map((name, index) => ({ name, color: ["#B85636", "#117B9C"][index] })),
    })
    repository.saveActiveGame(game)
    const save = (partners?: boolean) =>
      repository.updateActivePlayers(
        game.id,
        game.players.map(({ name, color }, index) => ({
          name,
          color,
          ...(index === 0 && partners !== undefined ? { partners } : {}),
        })),
      )
    const partners = () => repository.loadActiveGame()?.players.map((player) => !!player.partners)
    save(true)
    expect(partners()).toEqual([true, false])
    save()
    expect(partners()).toEqual([true, false])
    save(false)
    expect(partners()).toEqual([false, false])
  })

  it("updates players on the latest board and keeps events and commander damage", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const original = { ...makeGame(), system: "mtg" as const, format: "commander" }
    const current = applyGameCommand(
      original,
      {
        type: "commanderDamage.assign",
        fromPlayerId: original.players[0].id,
        toPlayerId: original.players[1].id,
        delta: 3,
      },
      defaultCommandContext(asDeviceId("device")),
    )
    repository.saveActiveGame(current)
    const players = original.players.map((player, index) => ({
      name: index ? player.name : "Alex",
      color: "#39755C",
      shape: "star" as const,
    }))
    repository.updateActivePlayers(original.id, players)
    expect(repository.loadActiveGame()).toMatchObject({
      id: original.id,
      events: current.events,
      commanderDamage: current.commanderDamage,
      players: current.players.map((player, index) => ({ ...player, ...players[index] })),
    })
    expect(() => repository.updateActivePlayers("another-game", players)).toThrow(
      "This game changed",
    )
    expect(() => repository.updateActivePlayers(original.id, players.slice(1))).toThrow(
      "This game changed",
    )
    expect(() =>
      repository.updateActivePlayers(
        original.id,
        players.map((p) => ({ ...p, name: "same" })),
      ),
    ).toThrow("unique")
  })

  it("keeps the analytics id stable and independent of gameplay identity", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)

    const analyticsId = repository.getAnalyticsId()
    const deviceId = repository.getDeviceId()

    expect(analyticsId).toMatch(/^analytics_[0-9a-f]{32}$/)
    expect(analyticsId).not.toBe(deviceId)
    expect(repository.getAnalyticsId()).toBe(analyticsId)
    expect(new LocalGameRepository(storage).getAnalyticsId()).toBe(analyticsId)
  })

  it("rotates the analytics id without disturbing the device id", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const deviceId = repository.getDeviceId()
    const before = repository.getAnalyticsId()

    const after = repository.resetAnalyticsId()

    expect(after).not.toBe(before)
    expect(repository.getAnalyticsId()).toBe(after)
    expect(repository.getDeviceId()).toBe(deviceId)
  })

  it("recovers an active game and its negative life/event history", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const context = defaultCommandContext(asDeviceId("device"))
    let game = makeGame()
    for (let index = 0; index < 5; index += 1) {
      game = applyGameCommand(
        game,
        { type: "life.change", playerId: game.players[0].id, delta: -5 },
        context,
      )
    }
    repository.saveActiveGame(game)
    expect(repository.loadActiveGame()).toEqual(game)
    expect(repository.loadActiveGame()?.players[0].life).toBe(-5)
  })

  it("recovers commander damage counters alongside the life they moved", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const context = defaultCommandContext(asDeviceId("device"))
    let game = createLocalGame({
      now: 1,
      startingLife: 40,
      system: "mtg",
      format: "commander",
      players: [
        { name: "Ada", color: "#000", shape: "hexagon" },
        { name: "Grace", color: "#111", shape: "circle" },
      ],
    })
    const [ada, grace] = game.players
    game = applyGameCommand(
      game,
      { type: "commanderDamage.assign", fromPlayerId: ada.id, toPlayerId: grace.id, delta: 7 },
      context,
    )
    game = applyGameCommand(
      game,
      { type: "commanderDamage.assign", fromPlayerId: grace.id, toPlayerId: ada.id, delta: 3 },
      context,
    )
    game = applyGameCommand(
      game,
      {
        type: "commanderDamage.assign",
        fromPlayerId: grace.id,
        toPlayerId: ada.id,
        commander: PARTNER_COMMANDER,
        delta: 2,
      },
      context,
    )

    repository.saveActiveGame(game)
    const loaded = repository.loadActiveGame()

    expect(loaded).toEqual(game)
    expect(loaded?.events.at(-1)).toMatchObject({ commander: PARTNER_COMMANDER })
    expect(loaded?.commanderDamage).toEqual({
      [commanderDamageKey(ada.id, grace.id)]: 7,
      [commanderDamageKey(grace.id, ada.id)]: 3,
      [commanderDamageKey(grace.id, ada.id, PARTNER_COMMANDER)]: 2,
    })
    expect(loaded?.players.map((player) => player.life)).toEqual([35, 33])
  })

  it("loads an active game stored in the schema 1 layout and keeps appending to it", () => {
    const storage = new MemoryStorage()
    let game = makeGame()
    for (let index = 0; index < 150; index += 1) game = tap(game)
    const { events, ...rest } = game
    storage.set(
      LOCAL_KEYS.active,
      JSON.stringify({ schemaVersion: 1, game: rest, eventChunkCount: 2 }),
    )
    storage.set(LOCAL_KEYS.activeEvents(0), JSON.stringify(events.slice(0, 100)))
    storage.set(LOCAL_KEYS.activeEvents(1), JSON.stringify(events.slice(100)))
    const repository = new LocalGameRepository(storage)

    expect(repository.loadActiveGame()).toEqual(game)
    game = tap(game)
    repository.saveActiveGame(game)
    expect(repository.loadActiveGame()).toEqual(game)
  })

  it("writes only the newest chunk per tap and drops the oldest 100 events at once past the cap", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    let game = makeGame()
    for (let index = 0; index < MAX_ACTIVE_EVENTS; index += 1) {
      game = tap(game)
      repository.saveActiveGame(game)
    }
    const set = jest.spyOn(storage, "set")
    const savedKeys = (next: LocalGame) => {
      set.mockClear()
      repository.saveActiveGame(next)
      return set.mock.calls.map(([key]) => key)
    }

    game = tap(game)
    expect(savedKeys(game)).toEqual(
      [0, 1, 2, 3, 4].map(LOCAL_KEYS.activeEvents).concat(LOCAL_KEYS.active),
    )
    const reopened = repository.loadActiveGame()
    expect(reopened?.events).toEqual(game.events.slice(100))

    const tappedAfterReopen = tap(reopened ?? makeGame())
    expect(savedKeys(tappedAfterReopen)).toEqual([LOCAL_KEYS.activeEvents(4), LOCAL_KEYS.active])
    expect(repository.loadActiveGame()?.events).toEqual(tappedAfterReopen.events)
  })

  it("saves the log order only for changes it still keeps, in the same order", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    let game = tap(makeGame())
    const turn = {
      operationId: "operation-0000-turn-operation-00001",
      playerId: game.players[0].id,
      number: 1,
      at: 2,
    }
    const counter = {
      operationId: "counter-operation-0001",
      playerId: game.players[0].id,
      counterId: "poison",
      delta: 1,
      value: 1,
      at: 3,
    }
    const mode = {
      kind: "rolled" as const,
      playerId: game.players[0].id,
      at: 4,
      operationId: "mode-operation-000001",
    }
    game = {
      ...game,
      turnLog: [turn],
      counterLog: [counter],
      table: { designations: {}, players: {}, modes: { log: [mode] } },
      logOrder: [...(game.logOrder ?? []), turn.operationId, counter.operationId, mode.operationId],
    }
    for (let index = 0; index < MAX_ACTIVE_EVENTS; index += 1) game = tap(game)
    repository.saveActiveGame(game)

    const reopened = repository.loadActiveGame()
    const kept = new Set<string>(reopened?.events.map(({ operationId }) => operationId))
    expect(reopened?.events.length).toBeLessThan(game.events.length)
    expect(reopened?.logOrder).toEqual(
      game.logOrder?.filter(
        (id) => kept.has(id) || [turn, counter, mode].some(({ operationId }) => operationId === id),
      ),
    )
  })

  it("loads a Two-Headed Giant game whose groups aren't teams as a plain game, layout included", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const game = createLocalGame({
      startingLife: 30,
      layout: "tabletop",
      players: ["Ada", "Grace", "Alan", "Kim"].map((name) => ({ name, color: "#000" })),
    })
    const [ada, grace, alan, kim] = game.players.map(({ id }) => id)
    repository.saveActiveGame({
      ...game,
      variant: TWO_HEADED_GIANT,
      turnGroups: [[ada, grace, alan], [kim]],
    })

    const loaded = repository.loadActiveGame()
    expect(loaded?.variant).toBeUndefined()
    expect(loaded?.layout).toBe("tabletop")
  })

  it("keeps a game saved by a newer version until the player replaces it", () => {
    const storage = new MemoryStorage()
    const newer = JSON.stringify({ schemaVersion: 3, game: {}, eventChunkCount: 0 })
    storage.set(LOCAL_KEYS.active, newer)
    const repository = new LocalGameRepository(storage)

    expect(repository.loadActiveGame()).toBeNull()
    expect(repository.hasNewerActiveGame()).toBe(true)
    repository.saveActiveGame(tap(makeGame()))
    expect(storage.getString(LOCAL_KEYS.active)).toBe(newer)

    repository.clearActiveGame()
    expect(repository.hasNewerActiveGame()).toBe(false)
    const game = tap(makeGame())
    repository.saveActiveGame(game)
    expect(repository.loadActiveGame()).toEqual(game)
  })

  it("falls back safely when active/settings schemas are corrupt", () => {
    const storage = new MemoryStorage()
    storage.set(LOCAL_KEYS.active, "{bad")
    storage.set(LOCAL_KEYS.settings, JSON.stringify({ schemaVersion: 999 }))
    const repository = new LocalGameRepository(storage)
    expect(repository.loadActiveGame()).toBeNull()
    expect(repository.loadSettings()).toEqual(DEFAULT_LOCAL_SETTINGS)
  })

  it("reads haptics without writing settings", () => {
    const storage = new MemoryStorage()
    storage.set(
      LOCAL_KEYS.settings,
      JSON.stringify({ ...DEFAULT_LOCAL_SETTINGS, hapticsEnabled: false }),
    )
    const set = jest.spyOn(storage, "set")
    const repository = new LocalGameRepository(storage)

    expect(repository.hapticsEnabled()).toBe(false)
    expect(new LocalGameRepository(new MemoryStorage()).hapticsEnabled()).toBe(true)
    expect(set).not.toHaveBeenCalled()
  })

  it("remembers first player per system, Off by default, and drops a stored value it can't read", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    expect(repository.firstPlayerMode("mtg")).toBe("off")

    repository.saveFirstPlayerMode("mtg", "roll")
    repository.saveFirstPlayerMode(undefined, "pick")
    expect(repository.firstPlayerMode("mtg")).toBe("roll")
    expect(repository.firstPlayerMode("pokemon")).toBe("off")
    expect(new LocalGameRepository(storage).firstPlayerMode(undefined)).toBe("pick")

    repository.saveFirstPlayerMode("mtg", "off")
    expect(repository.firstPlayerMode("mtg")).toBe("off")

    storage.set(
      LOCAL_KEYS.settings,
      JSON.stringify({ ...DEFAULT_LOCAL_SETTINGS, firstPlayer: { mtg: "coin", lorcana: "pick" } }),
    )
    expect(repository.firstPlayerMode("mtg")).toBe("off")
    expect(repository.firstPlayerMode("lorcana")).toBe("pick")
  })

  it("keeps a kept hand through a setup edit to the same seat and deck, and drops it for another deck", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const account = {
      ownerId: "owner",
      meSeat: 0,
      deckKey: "burn",
      freeMulligans: "first" as const,
    }
    const created = createLocalGame({
      players: [
        { name: "Ada", color: "#41476E" },
        { name: "Grace", color: "#39755C" },
      ],
      startingLife: 40,
      system: "mtg",
      format: "commander",
      account,
      now: 1,
    })
    repository.saveActiveGame({ ...created, account: { ...created.account!, mulligans: 2 } })
    const players = created.players.map(({ name, color, shape }) => ({ name, color, shape }))

    repository.updateActivePlayers(created.id, players, { ...account, freeMulligans: "all" })
    expect(repository.loadActiveGame()?.account).toMatchObject({
      freeMulligans: "all",
      mulligans: 2,
    })

    repository.updateActivePlayers(created.id, players, { ...account, deckKey: "elves" })
    expect(repository.loadActiveGame()?.account?.mulligans).toBeUndefined()
  })

  it("asks what you play only on a fresh install", () => {
    const fresh = new LocalGameRepository(new MemoryStorage())
    expect(fresh.loadSettings().askWhatYouPlay).toBe(true)
    expect(fresh.loadSettings().askWhatYouPlay).toBe(true)

    const existing = new MemoryStorage()
    existing.set(LOCAL_KEYS.settings, JSON.stringify(DEFAULT_LOCAL_SETTINGS))
    expect(new LocalGameRepository(existing).loadSettings().askWhatYouPlay).toBeUndefined()
  })

  it("migrates unversioned legacy settings", () => {
    const storage = new MemoryStorage()
    storage.set(
      LOCAL_KEYS.legacySettings,
      JSON.stringify({
        defaultPlayerCount: 6,
        defaultStartingLife: 40,
        hapticsEnabled: false,
        themePreference: "dark",
      }),
    )
    const repository = new LocalGameRepository(storage)
    expect(repository.loadSettings()).toMatchObject({
      schemaVersion: 1,
      defaultPlayerCount: 6,
      defaultStartingLife: 40,
    })
    expect(storage.getString(LOCAL_KEYS.legacySettings)).toBeUndefined()
  })

  it("keeps settings written before the menu button style existed", () => {
    const storage = new MemoryStorage()
    storage.set(
      LOCAL_KEYS.settings,
      JSON.stringify({
        schemaVersion: 1,
        defaultPlayerCount: 5,
        defaultStartingLife: 30,
        hapticsEnabled: false,
        themePreference: "dark",
      }),
    )
    const repository = new LocalGameRepository(storage)
    expect(repository.loadSettings()).toEqual({
      schemaVersion: 1,
      defaultPlayerCount: 5,
      defaultStartingLife: 30,
      hapticsEnabled: false,
      themePreference: "dark",
      launchDestination: "play",
    })
  })

  it.each([
    [2, 20, 25],
    [4, 20, 30],
    [2, 22, 22],
  ])("migrates a %i-player Brawl default stored at %i life to %i", (players, stored, expected) => {
    const storage = new MemoryStorage()
    storage.set(
      LOCAL_KEYS.settings,
      JSON.stringify({
        schemaVersion: 1,
        defaultPlayerCount: players,
        defaultStartingLife: stored,
        hapticsEnabled: true,
        themePreference: "dark",
        defaultSystem: "mtg",
        defaultFormat: "brawl",
      }),
    )
    expect(new LocalGameRepository(storage).loadSettings().defaultStartingLife).toBe(expected)
  })

  it("keeps a Brawl starting life of 20 chosen after the migration", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    repository.saveSettings({
      ...repository.loadSettings(),
      defaultSystem: "mtg",
      defaultFormat: "brawl",
      defaultStartingLife: 20,
    })
    expect(new LocalGameRepository(storage).loadSettings().defaultStartingLife).toBe(20)
  })

  describe("moving the old 2/20 fallback to a Commander pod", () => {
    const storedByPreviousBuild = (settings: object) => {
      const storage = new MemoryStorage()
      storage.set(LOCAL_KEYS.settings, JSON.stringify({ ...settings, brawlLifeMigrated: true }))
      return storage
    }

    it("moves untouched settings and keeps everything else, including the active game", () => {
      const storage = storedByPreviousBuild({
        ...NO_SYSTEM_SETTINGS,
        hapticsEnabled: false,
        themePreference: "dark",
      })
      const game = tap(makeGame())
      new LocalGameRepository(storage).saveActiveGame(game)

      const repository = new LocalGameRepository(storage)
      expect(repository.loadSettings()).toEqual({
        ...DEFAULT_LOCAL_SETTINGS,
        hapticsEnabled: false,
        themePreference: "dark",
      })
      expect(repository.loadActiveGame()).toEqual(game)
    })

    it.each([
      { defaultPlayerCount: 3 },
      { defaultStartingLife: 30 },
      { defaultSystem: "mtg" },
      { defaultSystem: "mtg", defaultFormat: "standard" },
      { defaultSystem: "pokemon", defaultFormat: "standard", defaultStartingLife: 6 },
    ])("leaves a chosen default alone: %o", (choice) => {
      const settings = { ...NO_SYSTEM_SETTINGS, ...choice }
      expect(new LocalGameRepository(storedByPreviousBuild(settings)).loadSettings()).toEqual(
        settings,
      )
    })

    it("keeps a 2/20 chosen after the move", () => {
      const storage = storedByPreviousBuild(NO_SYSTEM_SETTINGS)
      const repository = new LocalGameRepository(storage)
      expect(repository.loadSettings().defaultPlayerCount).toBe(4)
      repository.saveSettings(NO_SYSTEM_SETTINGS)
      expect(new LocalGameRepository(storage).loadSettings()).toEqual(NO_SYSTEM_SETTINGS)
    })
  })

  it("makes a started game's setup the next default", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    repository.saveSettings({ ...DEFAULT_LOCAL_SETTINGS, hapticsEnabled: false })

    repository.saveDefaultsFrom(
      createLocalGame({
        startingLife: 20,
        system: "mtg",
        format: "standard",
        players: [
          { name: "Ada", color: "#000" },
          { name: "Grace", color: "#111" },
          { name: "Linus", color: "#222" },
        ],
      }),
    )
    expect(repository.loadSettings()).toEqual({
      ...DEFAULT_LOCAL_SETTINGS,
      hapticsEnabled: false,
      defaultFormat: "standard",
      defaultPlayerCount: 3,
      defaultStartingLife: 20,
    })

    repository.saveDefaultsFrom(makeGame())
    expect(repository.loadSettings()).toEqual({ ...NO_SYSTEM_SETTINGS, hapticsEnabled: false })
  })

  it("stores a default system and format only when both are known", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    expect(repository.loadSettings()).toMatchObject({
      defaultSystem: "mtg",
      defaultFormat: "commander",
      defaultPlayerCount: 4,
      defaultStartingLife: 40,
    })

    repository.saveSettings({
      ...DEFAULT_LOCAL_SETTINGS,
      defaultSystem: "mtg",
      defaultFormat: "commander",
    })
    expect(repository.loadSettings()).toMatchObject({
      defaultSystem: "mtg",
      defaultFormat: "commander",
    })

    storage.set(
      LOCAL_KEYS.settings,
      JSON.stringify({
        ...DEFAULT_LOCAL_SETTINGS,
        defaultSystem: "mtg",
        defaultFormat: "advanced",
      }),
    )
    expect(repository.loadSettings().defaultFormat).toBeUndefined()

    storage.set(
      LOCAL_KEYS.settings,
      JSON.stringify({
        ...DEFAULT_LOCAL_SETTINGS,
        defaultSystem: "netrunner",
        defaultFormat: "commander",
      }),
    )
    expect(repository.loadSettings().defaultSystem).toBeUndefined()
    expect(repository.loadSettings().defaultFormat).toBeUndefined()
  })

  it("stores Yu-Gi-Oh! starting Life Points", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)

    repository.saveSettings({
      ...DEFAULT_LOCAL_SETTINGS,
      defaultSystem: "ygo",
      defaultFormat: "advanced",
      defaultStartingLife: 8000,
    })

    expect(repository.loadSettings()).toMatchObject({
      defaultSystem: "ygo",
      defaultFormat: "advanced",
      defaultStartingLife: 8000,
    })
  })

  it("rejects a starting value above the no-system limit", () => {
    const storage = new MemoryStorage()
    storage.set(
      LOCAL_KEYS.settings,
      JSON.stringify({
        ...DEFAULT_LOCAL_SETTINGS,
        defaultStartingLife: 8000,
      }),
    )

    expect(new LocalGameRepository(storage).loadSettings()).toEqual(DEFAULT_LOCAL_SETTINGS)
  })

  it("archives finish/abandon once, removes the matching active game, and loads detail", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const context = defaultCommandContext(asDeviceId("device"))
    const active = makeGame()
    repository.saveActiveGame(active)
    const finished = applyGameCommand(active, { type: "game.finish" }, context)
    repository.archiveGame(finished)
    repository.archiveGame(finished)
    expect(repository.loadActiveGame()).toBeNull()
    expect(repository.loadHistory()).toHaveLength(1)
    expect(repository.loadHistoryDetail(finished.id)?.game.status).toBe("finished")
  })

  it("keeps a long game's whole life graph after its saved events are cut", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const context = defaultCommandContext(asDeviceId("device"))
    let game = createLocalGame({
      startingLife: 400,
      players: [
        { name: "Ada", color: "#000" },
        { name: "Grace", color: "#111" },
      ],
    })
    for (let index = 0; index < MAX_HISTORY_EVENTS + 10; index += 1)
      game = applyGameCommand(
        game,
        { type: "life.change", playerId: game.players[index % 2].id, delta: -1 },
        context,
      )
    repository.archiveGame(applyGameCommand(game, { type: "game.finish" }, context))
    const detail = repository.loadHistoryDetail(game.id)
    expect(detail?.eventsTruncated).toBe(true)
    expect(detail?.recap?.lives?.[0]).toEqual([400, 400])
    expect(detail?.recap?.lives?.at(-1)).toEqual([270, 270])
  })

  it("keeps a nearby guest's mulligans in both the history row and its detail", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const context = defaultCommandContext(asDeviceId("device"))
    const active = makeGame()
    const guest = active.players[1].id
    const finished = {
      ...applyGameCommand(active, { type: "game.finish" }, context),
      nearbyMulligans: { free: "first" as const, counts: { [guest]: 2 } },
    }
    repository.archiveGame(finished)
    const counts = { free: "first", counts: { [guest]: 2 } }
    expect(repository.loadHistory()[0]?.nearbyMulligans).toEqual(counts)
    expect(repository.loadHistoryDetail(finished.id)?.game.nearbyMulligans).toEqual(counts)
  })

  it("keeps seven-plus-seat games where a six-seat build can neither replace nor drop them", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const context = defaultCommandContext(asDeviceId("device"))
    const wide = createLocalGame({
      now: 1,
      startingLife: 40,
      players: Array.from({ length: 8 }, (_, seat) => ({
        name: `P${seat}`,
        color: "#000",
        shape: "circle" as const,
      })),
    })
    repository.saveActiveGame(wide)
    // why: a six-seat build only keeps an active game it reads as newer.
    expect(JSON.parse(storage.getString(LOCAL_KEYS.active) ?? "{}").schemaVersion).toBe(2)
    expect(repository.loadActiveGame()?.players).toHaveLength(8)

    repository.archiveGame(applyGameCommand(wide, { type: "game.finish" }, context))
    repository.archiveGame(applyGameCommand(makeGame(2), { type: "game.finish" }, context))
    // why: a six-seat build rewrites the main index with only the games it can parse.
    storage.set(
      LOCAL_KEYS.historyIndex,
      JSON.stringify(
        JSON.parse(storage.getString(LOCAL_KEYS.historyIndex) ?? "[]").filter(
          (game: { players: unknown[] }) => game.players.length <= 6,
        ),
      ),
    )
    expect(repository.loadHistory().map(({ id }) => id)).toContain(wide.id)
  })

  it("archives a No system game without a system so History does not file it as Magic", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const finished = applyGameCommand(
      makeGame(),
      { type: "game.finish" },
      defaultCommandContext(asDeviceId("device")),
    )
    repository.archiveGame(finished)
    expect(repository.loadHistory()[0].system).toBeUndefined()
  })

  it("repairs No system games an earlier build archived as Magic, keeping pre-No-system Magic games", () => {
    const storage = new MemoryStorage()
    const context = defaultCommandContext(asDeviceId("device"))
    const afterNoSystem = Date.parse("2026-10-01T00:00:00Z")
    const noSystem = applyGameCommand(makeGame(afterNoSystem), { type: "game.finish" }, context)
    const magic = applyGameCommand(
      { ...makeGame(afterNoSystem + 1), system: "mtg", format: "commander" },
      { type: "game.finish" },
      context,
    )
    const legacyMagic = applyGameCommand(makeGame(1), { type: "game.finish" }, context)
    for (const game of [noSystem, magic, legacyMagic])
      new LocalGameRepository(storage).archiveGame(game)
    const index = JSON.parse(storage.getString(LOCAL_KEYS.historyIndex)!)
    storage.set(
      LOCAL_KEYS.historyIndex,
      JSON.stringify(index.map((game: object) => ({ ...game, system: "mtg" }))),
    )
    storage.remove(LOCAL_KEYS.noSystemHistoryRepaired)

    const history = new LocalGameRepository(storage).loadHistory()

    expect(history.find(({ id }) => id === noSystem.id)?.system).toBeUndefined()
    expect(history.find(({ id }) => id === magic.id)?.system).toBe("mtg")
    expect(history.find(({ id }) => id === legacyMagic.id)?.system).toBe("mtg")
    expect(JSON.parse(storage.getString(LOCAL_KEYS.historyIndex)!)).toEqual(history)
  })

  it("keeps the recorded winner on the archived summary and its detail", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const active = makeGame()
    const winner = active.players[1].id
    const finished = applyGameCommand(
      active,
      { type: "game.finish", result: { kind: "win", winnerPlayerIds: [winner] } },
      defaultCommandContext(asDeviceId("device")),
    )
    repository.archiveGame(finished)
    expect(repository.loadHistory()[0].result).toEqual({ kind: "win", winnerPlayerIds: [winner] })
    expect(repository.loadHistoryDetail(finished.id)?.game.result).toEqual({
      kind: "win",
      winnerPlayerIds: [winner],
    })
  })

  it("ignores a stored result that no longer parses", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const finished = applyGameCommand(
      makeGame(),
      { type: "game.finish", result: { kind: "draw" } },
      defaultCommandContext(asDeviceId("device")),
    )
    repository.archiveGame(finished)
    const detail = JSON.parse(storage.getString(LOCAL_KEYS.historyDetail(finished.id))!)
    detail.game.result = { kind: "win", winnerPlayerIds: [] }
    storage.set(LOCAL_KEYS.historyDetail(finished.id), JSON.stringify(detail))
    expect(repository.loadHistoryDetail(finished.id)?.game.result).toBeUndefined()
  })

  it("bounds history and removes evicted details", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const context = defaultCommandContext(asDeviceId("device"))
    const games = Array.from({ length: MAX_HISTORY_GAMES + 3 }, (_, index) => {
      const game = makeGame(index + 1)
      const ended = applyGameCommand(
        game,
        { type: "game.finish", result: { kind: "draw" } },
        context,
      )
      repository.archiveGame(ended)
      return ended
    })
    expect(repository.loadHistory()).toHaveLength(MAX_HISTORY_GAMES)
    expect(repository.loadHistoryDetail(games[0].id)).toBeNull()
    expect(repository.loadHistoryDetail(games.at(-1)!.id)).not.toBeNull()
  })

  it("caps discarded games apart, so they never push out a match's finished game", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const match = createLocalGame({
      now: 1,
      startingLife: 20,
      players: makeGame().players,
      match: { bestOf: 3 },
    })
    const first = applyGameCommand(
      tap(match),
      { type: "game.finish", result: { kind: "win", winnerPlayerIds: [match.players[0].id] } },
      tapContext,
    )
    repository.archiveGame(first)
    for (let attempt = 0; attempt < MAX_HISTORY_GAMES + 1; attempt += 1)
      repository.discardGame(tap({ ...match, id: asGameId(`attempt_${attempt}`) }), "game_menu")

    expect(repository.latestMatchGame(first.match!.id)?.id).toBe(first.id)
    expect(repository.loadHistory()).toHaveLength(MAX_UNFINISHED_GAMES + 1)
  })

  it("keeps games past the cap until they publish, then evicts them", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const context = defaultCommandContext(asDeviceId("device"))
    const unpublished = applyGameCommand(
      makeGame(0),
      { type: "game.finish", result: { kind: "draw" } },
      context,
    )
    repository.archiveGame(unpublished, "game_menu", "owner-a")
    for (let index = 1; index <= MAX_HISTORY_GAMES; index += 1)
      repository.archiveGame(
        applyGameCommand(
          makeGame(index),
          { type: "game.finish", result: { kind: "draw" } },
          context,
        ),
      )

    expect(repository.loadHistory()).toHaveLength(MAX_HISTORY_GAMES + 1)
    expect(repository.pendingPublishes("owner-a").map(({ id }) => id)).toEqual([unpublished.id])
    expect(repository.loadHistoryDetail(unpublished.id)).not.toBeNull()

    repository.markPublished(unpublished.id)
    expect(repository.loadHistory()).toHaveLength(MAX_HISTORY_GAMES)
    expect(repository.loadHistoryDetail(unpublished.id)).toBeNull()
  })
})

describe("LocalGameRepository account ownership", () => {
  function finished(game: ReturnType<typeof makeGame>, now: number) {
    return applyGameCommand(
      game,
      { type: "game.finish", result: { kind: "win", winnerPlayerIds: [game.players[0].id] } },
      { ...defaultCommandContext(asDeviceId("device-1")), now: () => now },
    )
  }

  it("tags a finished game with the signed-in owner as pending until the server acks", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const game = makeGame(1)
    repository.archiveGame(finished(game, 2), "game_menu", "owner-a")
    expect(repository.loadHistory()[0]).toMatchObject({
      account: { ownerId: "owner-a" },
      publish: "pending",
    })
    expect(repository.pendingPublishes("owner-a").map(({ id }) => id)).toEqual([game.id])
    expect(repository.pendingPublishes("owner-b")).toEqual([])
    repository.markPublished(game.id)
    expect(repository.loadHistory()[0].publish).toBe("published")
    expect(repository.pendingPublishes("owner-a")).toEqual([])
    expect(repository.loadHistoryDetail(game.id)?.game.account).toEqual({ ownerId: "owner-a" })
  })

  it("keeps the seat and deck claimed at setup over the account signed in at the end", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const game = createLocalGame({
      now: 1,
      startingLife: 20,
      players: [
        { name: "Ada", color: "#000" },
        { name: "Grace", color: "#111" },
      ],
      account: { ownerId: "owner-a", meSeat: 1, deckVersionId: "v1", deckName: "Atraxa" },
    })
    repository.archiveGame(finished(game, 2), "game_menu", "owner-b")
    const summary = repository.loadHistory()[0]
    expect(summary.account).toEqual({
      ownerId: "owner-a",
      mePlayerId: game.players[1].id,
      deckVersionId: "v1",
      deckName: "Atraxa",
    })
    const abandoned = applyGameCommand(
      makeGame(5),
      { type: "game.abandon" },
      { ...defaultCommandContext(asDeviceId("device-1")), now: () => 6 },
    )
    repository.archiveGame(abandoned, "game_menu", "owner-a")
    expect(repository.loadHistory()[0]).toMatchObject({ account: { ownerId: "owner-a" } })
    expect(repository.loadHistory()[0].publish).toBeUndefined()
  })

  it("lets setup change the account seat and remembers the last seat picked", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const game = makeGame(1)
    repository.saveActiveGame(game)
    repository.updateActivePlayers(
      game.id,
      game.players.map(({ name, color, shape }) => ({ name, color, shape })),
      { ownerId: "owner-a", meSeat: 0 },
    )
    expect(repository.loadActiveGame()?.account).toEqual({
      ownerId: "owner-a",
      mePlayerId: game.players[0].id,
    })
    expect(repository.loadMeSeat()).toBeUndefined()
    repository.saveMeSeat(2)
    expect(repository.loadMeSeat()).toBe(2)
    repository.saveMeSeat(9)
    expect(repository.loadMeSeat()).toBe(9)
    repository.saveMeSeat(undefined)
    expect(repository.loadMeSeat()).toBe("none")
  })

  it("keeps a local deck pin through reload, archive, claims, and rematch", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const game = createLocalGame({
      now: 1,
      startingLife: 20,
      players: [
        { name: "Ada", color: "#000" },
        { name: "Grace", color: "#111" },
      ],
      account: {
        ownerId: "owner-a",
        meSeat: 1,
        deckKey: "local-key",
        deckName: "Local Burn",
        deckFingerprint: `v1:${"d".repeat(64)}`,
      },
    })
    repository.saveActiveGame(game)
    expect(new LocalGameRepository(storage).loadActiveGame()?.account).toEqual(game.account)
    repository.archiveGame(finished(game, 2), "game_menu", "owner-b")
    repository.resolveClaims("owner-b", [{ id: game.id, claim: true, meSeat: 0 }])
    expect(repository.loadHistory()[0].account).toEqual(game.account)
    expect(repository.loadHistoryDetail(game.id)?.game.account).toEqual(game.account)
    expect(createRematch(game, 3).account).toMatchObject({
      ownerId: "owner-a",
      deckKey: "local-key",
      deckName: "Local Burn",
      deckFingerprint: game.account?.deckFingerprint,
    })
  })

  it("keeps a rejected game on the device without retrying it", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const game = makeGame(1)
    repository.archiveGame(finished(game, 2), "game_menu", "owner-a")
    repository.markPublishFailed(game.id)
    expect(repository.loadHistory()[0].publish).toBe("failed")
    expect(repository.pendingPublishes("owner-a")).toEqual([])
    repository.markPublished(game.id)
    expect(repository.loadHistory()[0].publish).toBe("failed")
  })
})

describe("LocalGameRepository sign-in claims", () => {
  function finished(game: ReturnType<typeof makeGame>, now: number) {
    return applyGameCommand(
      game,
      { type: "game.finish", result: { kind: "win", winnerPlayerIds: [game.players[0].id] } },
      { ...defaultCommandContext(asDeviceId("device-1")), now: () => now },
    )
  }

  it("files claimed games under the account for upload and remembers the skipped ones", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const claimed = makeGame(1)
    const skipped = makeGame(3)
    repository.archiveGame(finished(claimed, 2))
    repository.archiveGame(finished(skipped, 4))
    const listener = jest.fn()
    repository.onGameFinished(listener)

    repository.resolveClaims("owner-a", [
      { id: claimed.id, claim: true, meSeat: 1 },
      { id: skipped.id, claim: false },
    ])

    expect(listener).toHaveBeenCalledTimes(1)
    expect(repository.pendingPublishes("owner-a").map(({ id }) => id)).toEqual([claimed.id])
    expect(repository.loadHistory()).toEqual([
      expect.objectContaining({ id: skipped.id, skippedBy: ["owner-a"] }),
      expect.objectContaining({
        id: claimed.id,
        account: { ownerId: "owner-a", mePlayerId: claimed.players[1].id },
        publish: "pending",
      }),
    ])
    expect(repository.loadHistoryDetail(claimed.id)?.game.account).toEqual({
      ownerId: "owner-a",
      mePlayerId: claimed.players[1].id,
    })
    expect(repository.loadHistoryDetail(skipped.id)?.game.account).toBeUndefined()

    repository.resolveClaims("owner-a", [{ id: skipped.id, claim: false }])
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it("hands a deleted account's games to the device, never to be uploaded", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const deleted = makeGame(1)
    const other = makeGame(3)
    const running = { ...makeGame(5), account: { ownerId: "owner-a" } }
    repository.archiveGame(finished(deleted, 2))
    repository.archiveGame(finished(other, 4), "game_menu", "owner-b")
    repository.resolveClaims("owner-a", [{ id: deleted.id, claim: true, meSeat: 1 }])
    repository.saveActiveGame(running)
    expect(repository.loadHistory().filter((game) => localGameVisibleTo(game))).toEqual([])

    repository.releaseAccountGames("owner-a")

    const account = { ownerId: repository.getDeviceId(), mePlayerId: deleted.players[1].id }
    const visible = repository.loadHistory().filter((game) => localGameVisibleTo(game))
    expect(visible).toEqual([expect.objectContaining({ id: deleted.id, account })])
    expect(repository.pendingPublishes("owner-a")).toEqual([])
    repository.markPublishFailed(deleted.id)
    expect(repository.loadHistory().find(({ id }) => id === deleted.id)?.publish).toBe("pending")
    expect(repository.loadHistoryDetail(deleted.id)?.game.account).toEqual(account)
    expect(repository.loadActiveGame()?.account).toEqual({ ownerId: repository.getDeviceId() })
    expect(repository.pendingPublishes("owner-b").map(({ id }) => id)).toEqual([other.id])
  })

  it("keeps a system this build doesn't know when it writes history back", () => {
    const storage = new MemoryStorage()
    const game = makeGame(1)
    new LocalGameRepository(storage).archiveGame(finished(game, 2))
    const detailKey = LOCAL_KEYS.historyDetail(game.id)
    const [summary] = JSON.parse(storage.getString(LOCAL_KEYS.historyIndex)!)
    storage.set(LOCAL_KEYS.historyIndex, JSON.stringify([{ ...summary, system: "not-a-system" }]))
    const detail = JSON.parse(storage.getString(detailKey)!)
    storage.set(
      detailKey,
      JSON.stringify({ ...detail, game: { ...detail.game, system: "not-a-system" } }),
    )
    const repository = new LocalGameRepository(storage)

    repository.resolveClaims("owner-a", [{ id: game.id, claim: true }])

    expect(JSON.parse(storage.getString(LOCAL_KEYS.historyIndex)!)[0]).toMatchObject({
      system: "not-a-system",
      account: { ownerId: "owner-a" },
    })
    expect(JSON.parse(storage.getString(detailKey)!).game).toMatchObject({
      system: "not-a-system",
      account: { ownerId: "owner-a" },
    })
    expect(repository.loadHistoryDetail(game.id)?.game.system).toBeUndefined()
  })

  it("notifies History on skip-only decisions and repairs a detail whose write failed", () => {
    const storage = new MemoryStorage()
    const repository = new LocalGameRepository(storage)
    const claimed = makeGame(1)
    const skipped = makeGame(3)
    repository.archiveGame(finished(claimed, 2))
    repository.archiveGame(finished(skipped, 4))
    const historyChanged = jest.fn()
    repository.onHistoryChanged(historyChanged)

    repository.resolveClaims("owner-a", [{ id: skipped.id, claim: false }])
    expect(historyChanged).toHaveBeenCalledTimes(1)

    const set = storage.set.bind(storage)
    storage.set = (key, value) => {
      if (key.includes("history.detail")) throw new Error("disk full")
      set(key, value)
    }
    expect(() => repository.resolveClaims("owner-a", [{ id: claimed.id, claim: true }])).toThrow(
      "disk full",
    )
    expect(historyChanged).toHaveBeenCalledTimes(2)
    expect(repository.pendingPublishes("owner-a").map(({ id }) => id)).toEqual([claimed.id])
    expect(repository.loadHistoryDetail(claimed.id)?.game.account).toBeUndefined()

    storage.set = set
    repository.repairClaimedDetails("owner-a")
    expect(repository.loadHistoryDetail(claimed.id)?.game.account).toEqual({ ownerId: "owner-a" })
    repository.repairClaimedDetails("owner-a")
    expect(repository.loadHistoryDetail(claimed.id)?.game.account).toEqual({ ownerId: "owner-a" })
  })
})

describe("first-player offer on the game", () => {
  it("round-trips the chooser seat and the used mark, and ignores values that fit no seat", () => {
    const repository = new LocalGameRepository(new MemoryStorage())
    const game = { ...makeGame(), firstChooserSeat: 1, firstPlayerOffered: true as const }
    repository.saveActiveGame(game)
    expect(repository.loadActiveGame()).toMatchObject({
      firstChooserSeat: 1,
      firstPlayerOffered: true,
    })

    repository.saveActiveGame({ ...makeGame(), firstChooserSeat: 9 })
    const loaded = repository.loadActiveGame()
    expect(loaded?.firstChooserSeat).toBeUndefined()
    expect(loaded?.firstPlayerOffered).toBeUndefined()
  })
})

it("keeps the first player through active saves, history summaries and archived detail", () => {
  const storage = new MemoryStorage()
  const repository = new LocalGameRepository(storage)
  const initial = makeGame()
  const game = { ...initial, firstPlayerId: initial.players[1].id }
  repository.saveActiveGame(game)
  expect(new LocalGameRepository(storage).loadActiveGame()?.firstPlayerId).toBe(game.firstPlayerId)
  const finished = applyGameCommand(game, { type: "game.finish" }, tapContext)
  repository.archiveGame(finished, "game_menu", "owner")
  const reopened = new LocalGameRepository(storage)
  expect(reopened.loadHistory()[0].firstPlayerId).toBe(game.firstPlayerId)
  expect(reopened.pendingPublishes("owner")[0].firstPlayerId).toBe(game.firstPlayerId)
  expect(reopened.loadHistoryDetail(game.id)?.game.firstPlayerId).toBe(game.firstPlayerId)

  repository.saveActiveGame({ ...game, firstPlayerId: asPlayerId("missing") })
  expect(repository.loadActiveGame()?.firstPlayerId).toBeUndefined()
  const summaries = JSON.parse(storage.getString(LOCAL_KEYS.historyIndex)!)
  summaries[0].firstPlayerId = 42
  storage.set(LOCAL_KEYS.historyIndex, JSON.stringify(summaries))
  expect(reopened.loadHistory()[0].firstPlayerId).toBeUndefined()
})
