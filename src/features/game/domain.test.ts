import {
  applyGameCommand,
  applyLocalTableAction,
  asActorId,
  canUndo,
  hasLocalGameStarted,
  commanderDamageBetween,
  commandToEvent,
  incomingCommanderDamage,
  localOutReason,
  localStandingWinners,
  MAX_COMMANDER_DAMAGE,
  PARTNER_COMMANDER,
  asDeviceId,
  asGameId,
  asOperationId,
  asPlayerId,
  createLocalGame,
  createRematch,
  createNextMatchGame,
  meSeatOf,
  reduceGameEvent,
  validatePlayerNames,
  restartMatchGame,
  soleLoserSeat,
} from "./domain"
import { LocalGameRepository } from "./localPersistence"
import type { CommandContext, GameEvent, LifeDelta, LocalGame, LocalGameResult } from "./types"
import { MemoryStorage } from "../../../test/support/memoryStorage"

function makeContext(actor = "local") {
  let now = 100
  let sequence = 0
  const context: CommandContext = {
    actorId: asActorId(actor),
    deviceId: asDeviceId("device"),
    now: () => ++now,
    operationId: () => asOperationId(`operation-test-000-${++sequence}`),
  }
  return context
}

function makeGame(count = 2, startingLife = 20, format?: "commander") {
  return createLocalGame({
    gameId: asGameId("game"),
    now: 1,
    startingLife,
    ...(format ? { system: "mtg", format } : {}),
    players: Array.from({ length: count }, (_, i) => ({ name: `Player ${i + 1}`, color: "#000" })),
  })
}

describe("local game domain", () => {
  it("starts on game activity, stays started after undo, and ignores setup edits", () => {
    const game = { ...makeGame(), layout: "tabletop" as const }
    game.players[0].name = "Alex"
    expect(hasLocalGameStarted(game)).toBe(false)
    const context = makeContext()
    const changed = applyGameCommand(
      game,
      {
        type: "life.change",
        playerId: game.players[0].id,
        delta: -1,
      },
      context,
    )
    expect(hasLocalGameStarted(changed)).toBe(true)
    const undone = applyGameCommand(changed, { type: "life.undo" }, context)
    expect(undone.players[0].life).toBe(game.startingLife)
    expect(hasLocalGameStarted(undone)).toBe(true)
  })

  it("keeps a seat's partners for the rematch", () => {
    const game = createLocalGame({
      startingLife: 40,
      players: [
        { name: "Ada", color: "#000", partners: true },
        { name: "Bo", color: "#111" },
      ],
    })
    expect(createRematch(game).players.map(({ partners }) => !!partners)).toEqual([true, false])
  })

  it("starts a seat at its hero's life without counting as started, and keeps it for the rematch", () => {
    const game = createLocalGame({
      gameId: asGameId("hero-game"),
      now: 1,
      startingLife: 40,
      system: "fab",
      format: "cc",
      players: [
        { name: "Hero", color: "#000", startingLife: 38 },
        { name: "Other", color: "#111", startingLife: 40 },
      ],
    })
    expect(game.players.map(({ life, startingLife }) => [life, startingLife])).toEqual([
      [38, 38],
      [40, undefined],
    ])
    expect(hasLocalGameStarted(game)).toBe(false)
    expect(createRematch(game).players.map(({ life }) => life)).toEqual([38, 40])
    expect(() =>
      createLocalGame({
        startingLife: 40,
        system: "fab",
        players: [
          { name: "A", color: "#000", startingLife: 0 },
          { name: "B", color: "#111" },
        ],
      }),
    ).toThrow()
  })

  it.each([2, 3, 4, 5, 6])("creates a valid %i-player game", (count) => {
    const game = makeGame(count, 40)
    expect(game.players).toHaveLength(count)
    expect(game.players.every(({ life }) => life === 40)).toBe(true)
    expect(game.system).toBeUndefined()
    expect(game.lifeStep).toBe(1)
    expect(game.players[0].shape).toBe("heart")
    expect(new Set(game.players.map(({ shape }) => shape)).size).toBe(count)
  })

  it("uses the system change amount unless the game overrides it", () => {
    const magic = createLocalGame({
      startingLife: 20,
      system: "mtg",
      players: [
        { name: "Ada", color: "#000" },
        { name: "Grace", color: "#111" },
      ],
    })
    const custom = createLocalGame({
      startingLife: 20,
      system: "mtg",
      lifeStep: 5,
      players: [
        { name: "Ada", color: "#000" },
        { name: "Grace", color: "#111" },
      ],
    })

    expect(magic.lifeStep).toBe(1)
    expect(custom.lifeStep).toBe(5)
  })

  it("keeps a chosen player mark", () => {
    const game = createLocalGame({
      gameId: asGameId("game"),
      now: 1,
      startingLife: 20,
      players: [
        { name: "Ada", color: "#39755C", shape: "hexagon" },
        { name: "Grace", color: "#B85636", shape: "circle" },
      ],
    })

    expect(game.players.map(({ color, shape }) => ({ color, shape }))).toEqual([
      { color: "#39755C", shape: "hexagon" },
      { color: "#B85636", shape: "circle" },
    ])
  })

  it("rejects invalid player counts and starting life", () => {
    expect(() => makeGame(1)).toThrow("2–10")
    expect(() => makeGame(11)).toThrow("2–10")
    expect(() => makeGame(2, 0)).toThrow("1 to 999")
  })

  it("normalizes valid player names and rejects blank, duplicate, or overlong seats", () => {
    expect(validatePlayerNames([" Ada ", "Grace"])).toEqual({
      valid: true,
      names: ["Ada", "Grace"],
      errors: [undefined, undefined],
    })
    expect(validatePlayerNames([" ", "Ada", "ada", "x".repeat(25)])).toEqual({
      valid: false,
      names: ["", "Ada", "ada", "x".repeat(25)],
      errors: [
        "Enter a player name.",
        "Player names must be unique.",
        "Player names must be unique.",
        "Use 24 characters or fewer.",
      ],
    })
  })

  it("allows life below zero and applies preset or custom additive deltas", () => {
    const context = makeContext()
    let game = makeGame(2, 1)
    const playerId = game.players[0].id
    for (const delta of [-5, -1, 1, 5, 17] as LifeDelta[]) {
      game = applyGameCommand(game, { type: "life.change", playerId, delta }, context)
    }
    game = applyGameCommand(game, { type: "life.change", playerId, delta: -23 }, context)
    expect(game.players[0].life).toBe(-5)
  })

  it("deduplicates operation IDs", () => {
    const game = makeGame()
    const event: GameEvent = {
      type: "life.changed",
      gameId: game.id,
      playerId: game.players[0].id,
      delta: 5,
      actorId: asActorId("actor"),
      deviceId: asDeviceId("device"),
      operationId: asOperationId("operation-same-0001"),
      clientCreatedAt: 2,
    }
    const once = reduceGameEvent(game, event)
    expect(reduceGameEvent(once, event)).toBe(once)
    expect(once.players[0].life).toBe(25)
  })

  it("undoes the latest actor change with a compensating event and preserves history", () => {
    const context = makeContext("actor-a")
    let game = makeGame()
    game = applyGameCommand(
      game,
      { type: "life.change", playerId: game.players[0].id, delta: -5 },
      context,
    )
    const original = game.events[0]
    game = applyGameCommand(game, { type: "life.undo" }, context)
    expect(game.players[0].life).toBe(20)
    expect(game.events).toHaveLength(2)
    expect(game.events[0]).toBe(original)
    expect(game.events[1]).toMatchObject({
      type: "life.changed",
      delta: 5,
      compensatesOperationId: original.operationId,
    })
    expect(applyGameCommand(game, { type: "life.undo" }, context)).toBe(game)
  })

  it("loads and replays a saved game whose undo took back an older change", () => {
    const context = makeContext()
    const start = makeGame()
    let game = start
    const [first, second] = game.players.map(({ id }) => id)
    for (const [playerId, delta] of [
      [first, -1],
      [first, -2],
      [second, -3],
    ] as const)
      game = applyGameCommand(game, { type: "life.change", playerId, delta }, context)
    // why: beta builds with #923's card undo arrow stored undos of a seat's change even after another seat changed.
    const seatUndo: GameEvent = {
      type: "life.changed",
      operationId: asOperationId("operation-test-000-seat-undo"),
      gameId: game.id,
      actorId: context.actorId,
      deviceId: context.deviceId,
      clientCreatedAt: 200,
      playerId: first,
      delta: 2,
      compensatesOperationId: game.events[1].operationId,
    }
    game = reduceGameEvent(game, seatUndo)
    const repository = new LocalGameRepository(new MemoryStorage())
    repository.saveActiveGame(game)

    const loaded = repository.loadActiveGame()
    if (!loaded) throw new Error("saved game did not load")
    expect(loaded.players.map(({ life }) => life)).toEqual([19, 17])
    expect(loaded.events.reduce(reduceGameEvent, start).players).toEqual(loaded.players)
    const undone = applyGameCommand(loaded, { type: "life.undo" }, context)
    expect(undone.players.map(({ life }) => life)).toEqual([19, 20])
    expect(
      applyGameCommand(undone, { type: "life.undo" }, context).players.map(({ life }) => life),
    ).toEqual([20, 20])
  })

  it("does not undo another actor's action", () => {
    const actorA = makeContext("actor-a")
    const actorB = makeContext("actor-b")
    let game = makeGame()
    game = applyGameCommand(
      game,
      { type: "life.change", playerId: game.players[1].id, delta: 1 },
      actorA,
    )
    expect(applyGameCommand(game, { type: "life.undo" }, actorB)).toBe(game)
  })

  const finishing = makeGame(3)
  const [first, second] = finishing.players.map(({ id }) => id)
  const stranger = asPlayerId("stranger")
  it.each<[string, LocalGameResult | undefined, LocalGameResult | undefined]>([
    [
      "the chosen winners",
      { kind: "win", winnerPlayerIds: [second] },
      { kind: "win", winnerPlayerIds: [second] },
    ],
    ["a draw", { kind: "draw" }, { kind: "draw" }],
    ["no result when none was reported", undefined, undefined],
    [
      "only winners who played, once each",
      { kind: "win", winnerPlayerIds: [first, first, stranger] },
      { kind: "win", winnerPlayerIds: [first] },
    ],
    ["no result when no winner played", { kind: "win", winnerPlayerIds: [stranger] }, undefined],
  ])("records %s when a game is finished", (_name, result, expected) => {
    const ended = applyGameCommand(
      finishing,
      { type: "game.finish", ...(result ? { result } : {}) },
      makeContext(),
    )
    expect(ended.status).toBe("finished")
    expect(ended.result).toEqual(expected)
    const event = ended.events.at(-1)
    expect(event?.type).toBe("game.finished")
    expect(event && "result" in event ? event.result : undefined).toEqual(expected)
  })

  it("stops Yu-Gi-Oh! Life Points at 0 and marks that player out", () => {
    const context = makeContext()
    let game = createLocalGame({
      gameId: asGameId("ygo"),
      now: 1,
      system: "ygo",
      startingLife: 8000,
      players: [
        { name: "Alice", color: "#000" },
        { name: "Bob", color: "#000" },
      ],
    })
    const [alice, bob] = game.players.map(({ id }) => id)
    game = applyGameCommand(game, { type: "life.change", playerId: alice, delta: -8500 }, context)
    expect(game.players[0].life).toBe(0)
    expect(game.events.at(-1)).toMatchObject({ type: "life.changed", delta: -8000 })
    expect(
      commandToEvent(game, { type: "life.change", playerId: alice, delta: -1000 }, context),
    ).toBeNull()
    expect(localStandingWinners(game)).toEqual([bob])
    game = applyGameCommand(game, { type: "life.undo" }, context)
    expect(game.players[0].life).toBe(8000)
  })

  it("freezes life changes after finish or abandon", () => {
    const context = makeContext()
    for (const command of [{ type: "game.finish" }, { type: "game.abandon" }] as const) {
      const active = makeGame()
      const ended = applyGameCommand(active, command, context)
      expect(ended.status).toBe(command.type === "game.finish" ? "finished" : "abandoned")
      expect(
        applyGameCommand(
          ended,
          { type: "life.change", playerId: ended.players[0].id, delta: 1 },
          context,
        ),
      ).toBe(ended)
    }
  })
})

describe("commander damage", () => {
  const assign = (
    game: LocalGame,
    from: number,
    to: number,
    delta: number,
    context = sharedContext,
  ) =>
    applyGameCommand(
      game,
      {
        type: "commanderDamage.assign",
        fromPlayerId: game.players[from].id,
        toPlayerId: game.players[to].id,
        delta,
      },
      context,
    )

  let sharedContext: CommandContext
  beforeEach(() => {
    sharedContext = makeContext()
  })

  it("moves the counter and the life total in one event", () => {
    const game = assign(makeGame(4, 40, "commander"), 0, 1, 7)
    expect(commanderDamageBetween(game, game.players[0].id, game.players[1].id)).toBe(7)
    expect(game.players[1].life).toBe(33)
    expect(game.players[0].life).toBe(40)
    expect(game.events).toHaveLength(1)
  })

  it("accumulates from the same commander and keeps sources separate", () => {
    let game = makeGame(4, 40, "commander")
    game = assign(game, 0, 1, 7)
    game = assign(game, 0, 1, 6)
    game = assign(game, 2, 1, 4)
    expect(commanderDamageBetween(game, game.players[0].id, game.players[1].id)).toBe(13)
    expect(commanderDamageBetween(game, game.players[2].id, game.players[1].id)).toBe(4)
    expect(game.players[1].life).toBe(23)
  })

  it("reports incoming damage keyed by the commander that dealt it", () => {
    let game = makeGame(3, 40, "commander")
    game = assign(game, 0, 1, 5)
    const incoming = incomingCommanderDamage(game, game.players[1].id)
    expect(incoming[game.players[0].id]).toBe(5)
    expect(incoming[game.players[2].id]).toBe(0)
    expect(incoming[game.players[1].id]).toBeUndefined()
  })

  it("clamps at zero and records only the delta that lands", () => {
    let game = makeGame(2, 40, "commander")
    game = assign(game, 0, 1, 3)
    game = assign(game, 0, 1, -10)
    expect(commanderDamageBetween(game, game.players[0].id, game.players[1].id)).toBe(0)
    expect(game.players[1].life).toBe(40)
  })

  it("clamps at the maximum", () => {
    let game = makeGame(2, 40, "commander")
    game = assign(game, 0, 1, MAX_COMMANDER_DAMAGE + 20)
    expect(commanderDamageBetween(game, game.players[0].id, game.players[1].id)).toBe(
      MAX_COMMANDER_DAMAGE,
    )
    const before = game.events.length
    game = assign(game, 0, 1, 5)
    expect(game.events).toHaveLength(before)
  })

  it("rejects self-assignment, zero, and fractional deltas", () => {
    const game = makeGame(2, 40, "commander")
    expect(assign(game, 0, 0, 5)).toBe(game)
    expect(assign(game, 0, 1, 0)).toBe(game)
    expect(assign(game, 0, 1, 1.5)).toBe(game)
  })

  it("undoes the counter and the life together", () => {
    let game = assign(makeGame(4, 40, "commander"), 0, 1, 7)
    expect(canUndo(game, sharedContext.actorId)).toBe(true)
    game = applyGameCommand(game, { type: "life.undo" }, sharedContext)
    expect(commanderDamageBetween(game, game.players[0].id, game.players[1].id)).toBe(0)
    expect(game.players[1].life).toBe(40)
    expect(canUndo(game, sharedContext.actorId)).toBe(false)
  })

  it("undoes commander damage and life changes in the order they happened", () => {
    let game = makeGame(4, 40, "commander")
    game = assign(game, 0, 1, 7)
    game = applyGameCommand(
      game,
      { type: "life.change", playerId: game.players[1].id, delta: -3 as LifeDelta },
      sharedContext,
    )
    game = applyGameCommand(game, { type: "life.undo" }, sharedContext)
    expect(game.players[1].life).toBe(33)
    expect(commanderDamageBetween(game, game.players[0].id, game.players[1].id)).toBe(7)
    game = applyGameCommand(game, { type: "life.undo" }, sharedContext)
    expect(game.players[1].life).toBe(40)
    expect(commanderDamageBetween(game, game.players[0].id, game.players[1].id)).toBe(0)
  })

  it("refuses to compensate the same assignment twice", () => {
    let game = assign(makeGame(2, 40, "commander"), 0, 1, 7)
    const undo = commandToEvent(game, { type: "life.undo" }, sharedContext)
    expect(undo).not.toBeNull()
    game = reduceGameEvent(game, undo as GameEvent)
    const duplicate = {
      ...(undo as GameEvent),
      operationId: asOperationId("operation-test-000-duplicate"),
    }
    expect(reduceGameEvent(game, duplicate)).toBe(game)
  })

  const commanderGame = (count: number, life: number, format = "commander"): LocalGame => ({
    ...makeGame(count, life, "commander"),
    system: "mtg",
    format,
  })

  it.each([
    ["commander", 20, false],
    ["commander", 21, true],
    ["commander", 22, true],
  ])("in %s, marks elimination at %i damage: %s", (format, damage, eliminated) => {
    const game = assign(commanderGame(4, 40, format), 0, 1, damage)
    expect(localOutReason(game, game.players[1].id)).toEqual(
      eliminated
        ? { cause: "commanderDamage", fromPlayerId: game.players[0].id, total: damage }
        : undefined,
    )
    expect(localOutReason(game, game.players[0].id)).toBeUndefined()
  })

  it("does not eliminate on 21 spread across two commanders", () => {
    let game = commanderGame(4, 40)
    game = assign(game, 0, 1, 11)
    game = assign(game, 2, 1, 10)
    expect(localOutReason(game, game.players[1].id)).toBeUndefined()
  })

  it("keeps a partner's damage apart, lethal on its own, and undoes it on its own", () => {
    const partner = (game: LocalGame, delta: number) =>
      applyGameCommand(
        game,
        {
          type: "commanderDamage.assign",
          fromPlayerId: game.players[0].id,
          toPlayerId: game.players[1].id,
          commander: PARTNER_COMMANDER,
          delta,
        },
        sharedContext,
      )
    let game = partner(assign(commanderGame(2, 40), 0, 1, 11), 10)
    const [attacker, defender] = game.players.map(({ id }) => id)
    expect(commanderDamageBetween(game, attacker, defender)).toBe(11)
    expect(commanderDamageBetween(game, attacker, defender, PARTNER_COMMANDER)).toBe(10)
    expect(game.players[1].life).toBe(19)
    expect(localOutReason(game, defender)).toBeUndefined()
    expect(Object.keys(game.commanderDamage ?? {})).toEqual([
      `${attacker}>${defender}`,
      `${attacker}#1>${defender}`,
    ])

    game = partner(game, 11)
    expect(localOutReason(game, defender)).toEqual({
      cause: "commanderDamage",
      fromPlayerId: attacker,
      total: 21,
    })

    game = applyGameCommand(game, { type: "life.undo" }, sharedContext)
    expect(commanderDamageBetween(game, attacker, defender)).toBe(11)
    expect(commanderDamageBetween(game, attacker, defender, PARTNER_COMMANDER)).toBe(10)
    expect(game.events.at(-1)).toMatchObject({ commander: PARTNER_COMMANDER, delta: -11 })
  })

  it("names the last player standing once life and commander damage knock out the rest", () => {
    let game = assign(commanderGame(3, 40), 0, 1, 21)
    expect(localStandingWinners(game)).toBeUndefined()
    game = applyGameCommand(
      game,
      { type: "life.change", playerId: game.players[0].id, delta: -40 },
      sharedContext,
    )
    expect(localStandingWinners(game)).toEqual([game.players[2].id])
  })
})

describe("local game account", () => {
  const input = {
    startingLife: 20,
    players: [
      { name: "Ada", color: "#000" },
      { name: "Grace", color: "#111" },
    ],
  }

  it("maps the setup seat to a player id and drops the deck without a seat", () => {
    const seated = createLocalGame({
      ...input,
      account: { ownerId: "owner", meSeat: 1, deckVersionId: "v1", deckName: "Atraxa" },
    })
    expect(seated.account).toEqual({
      ownerId: "owner",
      mePlayerId: seated.players[1].id,
      deckVersionId: "v1",
      deckName: "Atraxa",
    })
    expect(meSeatOf(seated)).toBe(1)
    const unseated = createLocalGame({
      ...input,
      account: { ownerId: "owner", deckVersionId: "v1" },
    })
    expect(unseated.account).toEqual({ ownerId: "owner" })
    expect(meSeatOf(unseated)).toBeUndefined()
  })

  it("carries the account seat and deck into a rematch", () => {
    const seated = createLocalGame({
      ...input,
      account: { ownerId: "owner", meSeat: 1, deckVersionId: "v1", deckName: "Atraxa" },
    })
    const rematch = createRematch(seated, 50)
    expect(rematch.account).toEqual({
      ownerId: "owner",
      mePlayerId: rematch.players[1].id,
      deckVersionId: "v1",
      deckName: "Atraxa",
    })
    expect(rematch.players[1].id).not.toBe(seated.players[1].id)
  })
})

describe("soleLoserSeat", () => {
  const game = createLocalGame({
    players: [
      { name: "Ada", color: "#41476E" },
      { name: "Grace", color: "#39755C" },
      { name: "Katherine", color: "#7B5A91" },
    ],
    startingLife: 20,
    now: 1,
  })
  const [ada, grace] = game.players

  it("names the one seat that lost, and nobody for a draw, several losers, or an unfinished game", () => {
    expect(
      soleLoserSeat({ ...game, result: { kind: "win", winnerPlayerIds: [ada.id, grace.id] } }),
    ).toBe(2)
    expect(
      soleLoserSeat({ ...game, result: { kind: "win", winnerPlayerIds: [ada.id] } }),
    ).toBeUndefined()
    expect(soleLoserSeat({ ...game, result: { kind: "draw" } })).toBeUndefined()
    expect(soleLoserSeat(game)).toBeUndefined()
  })
})

describe("first chooser on a rematch", () => {
  const finished = {
    ...createLocalGame({
      players: [
        { name: "Ada", color: "#41476E" },
        { name: "Grace", color: "#39755C" },
      ],
      startingLife: 20,
      now: 1,
      match: { bestOf: 3 },
    }),
    status: "finished" as const,
  }

  it("hands the loser the first choice, keeps it through a restart, and reopens the offer", () => {
    const won = {
      ...finished,
      firstPlayerId: finished.players[0].id,
      result: { kind: "win" as const, winnerPlayerIds: [finished.players[0].id] },
    }
    const next = createRematch(won)
    expect(next.firstChooserSeat).toBe(1)
    expect(next.firstPlayerOffered).toBeUndefined()
    expect(next.firstPlayerId).toBeUndefined()
    expect(createNextMatchGame(won).firstPlayerId).toBeUndefined()
    expect(
      createRematch({ ...finished, result: { kind: "draw" } }).firstChooserSeat,
    ).toBeUndefined()

    const restarted = restartMatchGame({
      ...next,
      firstPlayerOffered: true,
      firstPlayerId: next.players[0].id,
    })
    expect(restarted.firstChooserSeat).toBe(1)
    expect(restarted.firstPlayerOffered).toBeUndefined()
    expect(restarted.firstPlayerId).toBeUndefined()
    expect(restarted.match).toEqual(next.match)
  })
})

describe("counter log", () => {
  const at = { operationId: "operation-counter-0001", now: 500 }

  it("records each counter change a local game accepts, including ones a player named", () => {
    const base = createLocalGame({
      gameId: asGameId("game"),
      now: 1,
      startingLife: 40,
      system: "mtg",
      format: "commander",
      players: [
        { name: "Ada", color: "#000" },
        { name: "Grace", color: "#111" },
      ],
    })
    const [ada] = base.players
    const poisoned = applyLocalTableAction(
      base,
      { kind: "counter.changed", playerId: ada.id, counterId: "poison", delta: 2 },
      at,
    )
    const sped = applyLocalTableAction(
      poisoned,
      { kind: "customCounter.changed", playerId: ada.id, name: "speed", delta: 1 },
      { ...at, operationId: "operation-counter-0002", now: 600 },
    )
    const capped = applyLocalTableAction(
      sped,
      { kind: "counter.changed", playerId: ada.id, counterId: "poison", delta: -5 },
      { ...at, operationId: "operation-counter-0003", now: 700 },
    )
    expect(capped.counterLog).toEqual([
      expect.objectContaining({ counterId: "poison", delta: 2, value: 2, at: 500 }),
      expect.objectContaining({ counterId: "custom:speed", delta: 1, value: 1, at: 600 }),
      expect.objectContaining({ counterId: "poison", delta: -2, value: 0, at: 700 }),
    ])
  })

  it("lets a game with no system keep counters a player names", () => {
    const game = makeGame()
    const named = applyLocalTableAction(
      game,
      { kind: "customCounter.changed", playerId: game.players[0].id, name: "Rad", delta: 3 },
      at,
    )
    expect(named.table?.players[game.players[0].id].customCounters).toEqual([
      { name: "Rad", value: 3 },
    ])
  })

  it("persists recorded and cleared seat rolls through the local table engine", () => {
    const game = makeGame()
    const playerId = game.players[0].id
    const flipped = applyLocalTableAction(
      game,
      { kind: "roll.recorded", playerId, roll: { tool: "coin", value: "Heads" } },
      at,
    )
    const rerolled = applyLocalTableAction(
      flipped,
      { kind: "roll.recorded", playerId, roll: { tool: "d20", value: 18 } },
      { operationId: "operation-roll-0002", now: 600 },
    )
    expect(rerolled.table?.players[playerId]).toEqual({
      roll: { tool: "d20", value: 18 },
      rollHistory: [
        { tool: "d20", value: 18 },
        { tool: "coin", value: "Heads" },
      ],
    })
    const cleared = applyLocalTableAction(
      rerolled,
      { kind: "roll.cleared", playerId },
      { operationId: "operation-roll-0003", now: 700 },
    )
    expect(cleared.table?.players[playerId]).toEqual({
      rollHistory: [
        { tool: "d20", value: 18 },
        { tool: "coin", value: "Heads" },
      ],
    })
  })
})
