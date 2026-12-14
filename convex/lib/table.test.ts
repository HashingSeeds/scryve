import { tableRules } from "./systems"
import {
  applyTableAction,
  EMPTY_TABLE,
  isValidTableSnapshot,
  matchesValidator,
  MAX_POKEMON_HP,
  pokemonBoardOf,
  pokemonCardFromCatalog,
  pokemonPrizeValue,
  tableActionValidator,
  tableForVersion,
  tableStateValidator,
  type PokemonCondition,
  type TableAction,
  type TableState,
} from "./table"

const commander = tableRules("mtg", "commander")
const pokemon = tableRules("pokemon", "standard")

function run(
  table: TableState,
  action: TableAction,
  options: { rules?: typeof commander; life?: Record<string, number>; operationId?: string } = {},
) {
  const life = options.life ?? { me: 6, them: 6 }
  return applyTableAction(table, action, {
    rules: options.rules ?? pokemon,
    operationId: options.operationId ?? "operation-0000000001",
    lifeOf: (playerId) => life[playerId],
  })
}

const charizard = { cardId: "sv03.5-006", name: "Charizard ex", hp: 330, prizes: 2 }
const pidgey = { name: "Pidgey", hp: 60, prizes: 1 }

function boardWith(...steps: TableAction[]) {
  return steps.reduce((table, action) => run(table, action)!.table, EMPTY_TABLE)
}

describe("table counters and designations", () => {
  it("clamps counters to the registry range and treats a capped tap as a no-op", () => {
    const tax = run(
      EMPTY_TABLE,
      { kind: "counter.changed", playerId: "me", counterId: "commanderTax", delta: 2 },
      { rules: commander },
    )!
    expect(tax.table.players.me.counters).toEqual({ commanderTax: 2 })
    const floor = run(
      EMPTY_TABLE,
      { kind: "counter.changed", playerId: "me", counterId: "poison", delta: -1 },
      { rules: commander },
    )
    expect(floor?.table).toBe(EMPTY_TABLE)
  })

  it("rejects counters the system does not have", () => {
    expect(
      run(
        EMPTY_TABLE,
        { kind: "counter.changed", playerId: "me", counterId: "commanderTax", delta: 2 },
        { rules: tableRules("mtg", "modern") },
      ),
    ).toBeNull()
  })

  it("keeps Riftbound XP on the player who gained it and accepts it in a snapshot", () => {
    const rules = tableRules("riftbound", "constructed")
    const gained = run(
      EMPTY_TABLE,
      { kind: "counter.changed", playerId: "me", counterId: "xp", delta: 3 },
      { rules },
    )!.table
    expect(gained.players).toEqual({ me: { counters: { xp: 3 } } })
    expect(isValidTableSnapshot(gained, rules, new Set(["me", "them"]))).toBe(true)
  })

  it("moves a designation from its holder when another player takes it", () => {
    const taken = run(
      EMPTY_TABLE,
      { kind: "designation.taken", playerId: "me", designationId: "monarch" },
      { rules: commander },
    )!.table
    const moved = run(
      taken,
      { kind: "designation.taken", playerId: "them", designationId: "monarch" },
      { rules: commander },
    )!.table
    expect(moved.designations).toEqual({ monarch: "them" })
    const released = run(
      moved,
      { kind: "designation.released", playerId: "them", designationId: "monarch" },
      { rules: commander },
    )!.table
    expect(released.designations).toEqual({})
  })

  it("lets every hero be marked at once, each on their own seat", () => {
    const fab = tableRules("fab", "cc")
    const mark = (
      table: TableState,
      kind: "designation.taken" | "designation.released",
      playerId: string,
    ) => run(table, { kind, playerId, designationId: "marked" }, { rules: fab })!.table
    const both = mark(mark(EMPTY_TABLE, "designation.taken", "me"), "designation.taken", "them")
    expect(both).toEqual({
      designations: {},
      players: { me: { counters: { marked: 1 } }, them: { counters: { marked: 1 } } },
    })
    expect(mark(both, "designation.taken", "me")).toBe(both)
    const hit = mark(both, "designation.released", "them")
    expect(hit.players).toEqual({ me: { counters: { marked: 1 } }, them: { counters: {} } })

    const seats = new Set(["me", "them"])
    expect(isValidTableSnapshot(both, fab, seats)).toBe(true)
    expect(
      isValidTableSnapshot({ ...both, players: { me: { counters: { marked: 2 } } } }, fab, seats),
    ).toBe(false)
    expect(
      isValidTableSnapshot({ ...EMPTY_TABLE, designations: { marked: "me" } }, fab, seats),
    ).toBe(false)
  })
})

describe("custom counters", () => {
  const custom = (name: string, delta: number, playerId = "me"): TableAction => ({
    kind: "customCounter.changed",
    playerId,
    name,
    delta,
  })
  const apply = (...actions: TableAction[]) =>
    actions.reduce<TableState | null>(
      (table, action) => (table && run(table, action, { rules: commander })?.table) ?? null,
      EMPTY_TABLE,
    )

  it("adds a named counter, matches its name loosely, and drops it at zero", () => {
    expect(apply(custom("  Speed ", 1), custom("speed", 2))?.players.me.customCounters).toEqual([
      { name: "Speed", value: 3 },
    ])
    expect(apply(custom("Speed", 2), custom("SPEED", -2))?.players.me).toEqual({})
  })

  it("are on in games with no system", () => {
    expect(
      run(EMPTY_TABLE, custom("Rad", 2), { rules: tableRules(undefined, undefined) }),
    ).not.toBeNull()
    expect(
      run(EMPTY_TABLE, custom("Rad", 2), { rules: tableRules("none", undefined) }),
    ).not.toBeNull()
  })

  it("refuses blank or long names, systems without them, and a fifth counter", () => {
    expect(apply(custom("   ", 1))).toBeNull()
    expect(apply(custom("x".repeat(21), 1))).toBeNull()
    expect(run(EMPTY_TABLE, custom("Speed", 1), { rules: pokemon })).toBeNull()
    expect(apply(custom("A", 1), custom("B", 1), custom("C", 1), custom("D", 1))).not.toBeNull()
    expect(
      apply(custom("A", 1), custom("B", 1), custom("C", 1), custom("D", 1), custom("E", 1)),
    ).toBeNull()
  })

  it("validates snapshots and hides custom counters from clients before table version 4", () => {
    const table = apply(custom("Rad", 4))!
    const seats = new Set(["me", "them"])
    expect(isValidTableSnapshot(table, commander, seats)).toBe(true)
    expect(isValidTableSnapshot(table, pokemon, seats)).toBe(false)
    const duplicate = {
      ...table,
      players: {
        me: {
          customCounters: [
            { name: "Rad", value: 1 },
            { name: "rad", value: 2 },
          ],
        },
      },
    }
    expect(isValidTableSnapshot(duplicate, commander, seats)).toBe(false)
    expect(tableForVersion(table, 3).players.me).toEqual({})
    expect(tableForVersion(table, 4)).toEqual(table)
  })

  it("records bounded seat rolls, clears the active chip while keeping history, and hides them before table version 7", () => {
    const rolled = apply(
      { kind: "roll.recorded", playerId: "me", roll: { tool: "coin", value: "Heads" } },
      { kind: "roll.recorded", playerId: "me", roll: { tool: "d20", value: 17 } },
    )!
    expect(rolled.players.me).toEqual({
      roll: { tool: "d20", value: 17 },
      rollHistory: [
        { tool: "d20", value: 17 },
        { tool: "coin", value: "Heads" },
      ],
    })
    expect(isValidTableSnapshot(rolled, commander, new Set(["me", "them"]))).toBe(true)
    expect(
      run(EMPTY_TABLE, { kind: "roll.recorded", playerId: "me", roll: { tool: "d6", value: 7 } }),
    ).toBeNull()
    expect(tableForVersion(rolled, 6).players.me).toEqual({})
    expect(tableForVersion(rolled, 7)).toEqual(rolled)

    const cleared = run(rolled, { kind: "roll.cleared", playerId: "me" })!.table
    expect(cleared.players.me.roll).toBeUndefined()
    expect(cleared.players.me.rollHistory).toHaveLength(2)
  })
})

describe("Pokémon board", () => {
  it("keeps damage with each Pokémon when the Active switches with the bench", () => {
    const table = boardWith(
      {
        kind: "pokemon.placed",
        playerId: "me",
        pokemonId: "active-001",
        slot: "active",
        card: charizard,
      },
      {
        kind: "pokemon.placed",
        playerId: "me",
        pokemonId: "bench-0001",
        slot: "bench",
        card: pidgey,
      },
      { kind: "pokemon.damaged", playerId: "me", pokemonId: "active-001", delta: 120 },
      { kind: "pokemon.switched", playerId: "me", pokemonId: "bench-0001" },
    )
    const board = pokemonBoardOf(table, "me")
    expect(board.active).toMatchObject({ id: "bench-0001", damage: 0 })
    expect(board.bench).toEqual([expect.objectContaining({ id: "active-001", damage: 120 })])
  })

  it("refuses an edit that lowers HP to or below the damage on the Pokémon", () => {
    const table = boardWith(
      {
        kind: "pokemon.placed",
        playerId: "me",
        pokemonId: "active-001",
        slot: "active",
        card: charizard,
      },
      { kind: "pokemon.damaged", playerId: "me", pokemonId: "active-001", delta: 120 },
    )
    const edit = (hp: number) =>
      run(table, {
        kind: "pokemon.updated",
        playerId: "me",
        pokemonId: "active-001",
        card: { ...charizard, hp },
      })
    expect(edit(100)).toBeNull()
    expect(edit(120)).toBeNull()
    expect(pokemonBoardOf(edit(130)!.table, "me").active).toMatchObject({ hp: 130, damage: 120 })
  })

  it("caps the bench at the registry size", () => {
    const full = boardWith(
      ...Array.from({ length: 5 }, (_, index): TableAction => ({
        kind: "pokemon.placed",
        playerId: "me",
        pokemonId: `bench-000${index}`,
        slot: "bench",
        card: pidgey,
      })),
    )
    expect(
      run(full, {
        kind: "pokemon.placed",
        playerId: "me",
        pokemonId: "bench-0009",
        slot: "bench",
        card: pidgey,
      }),
    ).toBeNull()
  })

  it("gives the taker prizes on a knockout and undoes exactly that knockout", () => {
    const table = boardWith(
      {
        kind: "pokemon.placed",
        playerId: "me",
        pokemonId: "active-001",
        slot: "active",
        card: charizard,
      },
      { kind: "pokemon.damaged", playerId: "me", pokemonId: "active-001", delta: 300 },
    )
    const knockout = run(
      table,
      {
        kind: "pokemon.knockedOut",
        playerId: "me",
        pokemonId: "active-001",
        takerPlayerId: "them",
      },
      { operationId: "knockout-0000000001" },
    )!
    expect(knockout.life).toEqual([{ playerId: "them", delta: -2 }])
    expect(pokemonBoardOf(knockout.table, "me").active).toBeUndefined()

    const undone = run(
      knockout.table,
      {
        kind: "pokemon.knockoutUndone",
        playerId: "me",
        knockoutOperationId: "knockout-0000000001",
      },
      { life: { me: 6, them: 4 } },
    )!
    expect(undone.life).toEqual([{ playerId: "them", delta: 2 }])
    expect(pokemonBoardOf(undone.table, "me")).toEqual({
      active: { ...charizard, id: "active-001", damage: 300 },
      bench: [],
    })
    expect(
      run(undone.table, {
        kind: "pokemon.knockoutUndone",
        playerId: "me",
        knockoutOperationId: "knockout-0000000001",
      }),
    ).toBeNull()
  })

  it("takes no more prizes than the taker has left", () => {
    const table = boardWith({
      kind: "pokemon.placed",
      playerId: "me",
      pokemonId: "active-001",
      slot: "active",
      card: charizard,
    })
    const knockout = run(
      table,
      {
        kind: "pokemon.knockedOut",
        playerId: "me",
        pokemonId: "active-001",
        takerPlayerId: "them",
      },
      { life: { me: 6, them: 1 } },
    )!
    expect(knockout.life).toEqual([{ playerId: "them", delta: -1 }])
  })

  it("rejects Pokémon actions in systems without a board", () => {
    expect(
      run(
        EMPTY_TABLE,
        {
          kind: "pokemon.placed",
          playerId: "me",
          pokemonId: "active-001",
          slot: "active",
          card: pidgey,
        },
        { rules: commander },
      ),
    ).toBeNull()
  })
})

describe("Pokémon conditions", () => {
  const placed: TableAction[] = [
    {
      kind: "pokemon.placed",
      playerId: "me",
      pokemonId: "active-001",
      slot: "active",
      card: pidgey,
    },
    {
      kind: "pokemon.placed",
      playerId: "me",
      pokemonId: "bench-0001",
      slot: "bench",
      card: pidgey,
    },
  ]
  const condition = (pokemonId: string, which: PokemonCondition, on = true): TableAction => ({
    kind: "pokemon.conditionChanged",
    playerId: "me",
    pokemonId,
    condition: which,
    on,
  })
  const checkup = (coin?: "heads" | "tails", pokemonId = "active-001"): TableAction => ({
    kind: "pokemon.checkedUp",
    playerId: "me",
    pokemonId,
    takerPlayerId: "them",
    ...(coin ? { coin } : {}),
  })
  const sick = boardWith(
    ...placed,
    condition("active-001", "poisoned"),
    condition("active-001", "burned"),
  )

  it("sets conditions on the Active only, and setting one again changes nothing", () => {
    expect(pokemonBoardOf(sick, "me").active).toMatchObject({ poisoned: true, burned: true })
    expect(run(sick, condition("active-001", "poisoned"))!.table).toBe(sick)
    expect(run(sick, condition("bench-0001", "poisoned"))).toBeNull()
    const cured = run(sick, condition("active-001", "poisoned", false))!.table
    expect(pokemonBoardOf(cured, "me").active).toEqual({
      ...pidgey,
      id: "active-001",
      damage: 0,
      burned: true,
    })
  })

  it("keeps conditions when a Pokémon placed without a card gets its first card", () => {
    const sickCardless = boardWith(
      {
        kind: "pokemon.placed",
        playerId: "me",
        pokemonId: "active-001",
        slot: "active",
        card: { hp: MAX_POKEMON_HP, prizes: 1 },
      },
      condition("active-001", "poisoned"),
    )
    const carded = run(sickCardless, {
      kind: "pokemon.updated",
      playerId: "me",
      pokemonId: "active-001",
      card: { ...pidgey, cardId: "sv1-16" },
    })!.table
    expect(pokemonBoardOf(carded, "me").active).toMatchObject({ cardId: "sv1-16", poisoned: true })
  })

  it("clears conditions when the Pokémon retreats, evolves, or goes back to the bench on undo", () => {
    const switched = run(sick, {
      kind: "pokemon.switched",
      playerId: "me",
      pokemonId: "bench-0001",
    })!
    expect(pokemonBoardOf(switched.table, "me").bench).toEqual([
      { ...pidgey, id: "active-001", damage: 0 },
    ])

    const update = (card: typeof pidgey) =>
      pokemonBoardOf(
        run(sick, { kind: "pokemon.updated", playerId: "me", pokemonId: "active-001", card })!
          .table,
        "me",
      ).active
    expect(update({ ...pidgey, hp: 70 })).toMatchObject({ poisoned: true, burned: true })
    expect(update({ name: "Pidgeotto", hp: 80, prizes: 1 })).toEqual({
      name: "Pidgeotto",
      hp: 80,
      prizes: 1,
      id: "active-001",
      damage: 0,
    })

    const knockedOut = boardWith(
      ...placed,
      condition("active-001", "burned"),
      { kind: "pokemon.knockedOut", playerId: "me", pokemonId: "active-001" },
      { kind: "pokemon.switched", playerId: "me", pokemonId: "bench-0001" },
    )
    const undo: TableAction = {
      kind: "pokemon.knockoutUndone",
      playerId: "me",
      knockoutOperationId: "operation-0000000001",
    }
    expect(pokemonBoardOf(run(knockedOut, undo)!.table, "me").bench).toEqual([
      { ...pidgey, id: "active-001", damage: 0 },
    ])

    const removed = run(sick, { kind: "pokemon.removed", playerId: "me", pokemonId: "active-001" })!
    expect(pokemonBoardOf(removed.table, "me").active).toBeUndefined()
  })

  it("keeps one of Asleep, Confused and Paralyzed, beside Poisoned and Burned", () => {
    const asleep = run(sick, condition("active-001", "asleep"))!.table
    const paralyzed = run(asleep, condition("active-001", "paralyzed"))!.table
    expect(pokemonBoardOf(paralyzed, "me").active).toEqual({
      ...pidgey,
      id: "active-001",
      damage: 0,
      poisoned: true,
      burned: true,
      paralyzed: true,
    })
    expect(run(paralyzed, condition("active-001", "asleep", false))!.table).toBe(paralyzed)
    const cured = run(paralyzed, condition("active-001", "poisoned", false))!.table
    expect(pokemonBoardOf(cured, "me").active).toMatchObject({ burned: true, paralyzed: true })
    expect(pokemonBoardOf(run(paralyzed, checkup("heads"))!.table, "me").active).toMatchObject({
      damage: 30,
      poisoned: true,
      paralyzed: true,
    })
  })

  it("clears every condition when the Pokémon retreats or evolves", () => {
    const confused = run(sick, condition("active-001", "confused"))!.table
    const switched = run(confused, {
      kind: "pokemon.switched",
      playerId: "me",
      pokemonId: "bench-0001",
    })!.table
    expect(pokemonBoardOf(switched, "me").bench).toEqual([
      { ...pidgey, id: "active-001", damage: 0 },
    ])
    const evolved = run(confused, {
      kind: "pokemon.updated",
      playerId: "me",
      pokemonId: "active-001",
      card: { name: "Pidgeotto", hp: 80, prizes: 1 },
    })!.table
    expect(pokemonBoardOf(evolved, "me").active).toEqual({
      name: "Pidgeotto",
      hp: 80,
      prizes: 1,
      id: "active-001",
      damage: 0,
    })
  })

  it("puts 10 on Poisoned and 20 on Burned at Checkup, and only heads cures the Burn", () => {
    const tails = run(sick, checkup("tails"))!.table
    expect(pokemonBoardOf(tails, "me").active).toMatchObject({
      damage: 30,
      poisoned: true,
      burned: true,
    })
    expect(pokemonBoardOf(run(sick, checkup())!.table, "me").active).toMatchObject({
      burned: true,
    })
    const heads = pokemonBoardOf(run(sick, checkup("heads"))!.table, "me").active
    expect(heads).toMatchObject({ damage: 30, poisoned: true })
    expect(heads).not.toHaveProperty("burned")

    const healthy = boardWith(...placed)
    expect(run(healthy, checkup("heads"))!.table).toBe(healthy)
    expect(run(sick, checkup(undefined, "bench-0001"))).toBeNull()
  })

  it("knocks out on lethal Checkup damage, gives prizes, and undo restores the Pokémon as it stood", () => {
    const hurt = run(sick, {
      kind: "pokemon.damaged",
      playerId: "me",
      pokemonId: "active-001",
      delta: 40,
    })!.table
    const knockout = run(hurt, checkup("heads"), { operationId: "checkup-000000000001" })!
    expect(knockout.life).toEqual([{ playerId: "them", delta: -1 }])
    expect(pokemonBoardOf(knockout.table, "me").active).toBeUndefined()

    const undone = run(
      knockout.table,
      {
        kind: "pokemon.knockoutUndone",
        playerId: "me",
        knockoutOperationId: "checkup-000000000001",
      },
      { life: { me: 6, them: 5 } },
    )!
    expect(undone.life).toEqual([{ playerId: "them", delta: 1 }])
    expect(pokemonBoardOf(undone.table, "me").active).toEqual(pokemonBoardOf(hurt, "me").active)
  })

  it("accepts tables stored before conditions existed and refuses a Burned bench Pokémon", () => {
    const stored = {
      designations: {},
      players: {
        me: { pokemon: { active: { ...pidgey, id: "active-001", damage: 10 }, bench: [] } },
      },
    }
    expect(matchesValidator(tableStateValidator, stored)).toBe(true)
    const players = new Set(["me", "them"])
    expect(isValidTableSnapshot(sick, pokemon, players)).toBe(true)
    const benchBurned = {
      ...stored,
      players: {
        me: { pokemon: { bench: [{ ...pidgey, id: "bench-0001", damage: 0, burned: true }] } },
      },
    }
    expect(isValidTableSnapshot(benchBurned, pokemon, players)).toBe(false)
    const twoTurned = {
      ...stored,
      players: {
        me: {
          pokemon: {
            active: { ...pidgey, id: "active-001", damage: 0, asleep: true, confused: true },
            bench: [],
          },
        },
      },
    }
    expect(isValidTableSnapshot(twoTurned, pokemon, players)).toBe(false)
  })
})

describe("Pokémon catalog helpers", () => {
  it.each([
    ["Pidgey", 1],
    ["Radiant Charizard", 1],
    ["Charizard ex", 2],
    ["Charizard EX", 2],
    ["M Charizard EX", 2],
    ["Serperior VSTAR", 2],
    ["Pikachu V", 2],
    ["Venusaur & Snivy GX", 3],
    ["Butterfree VMAX", 3],
    ["Mewtwo V-UNION", 3],
    ["Mega Lucario ex", 3],
  ])("%s gives up %i prizes", (name, prizes) => {
    expect(pokemonPrizeValue(name)).toBe(prizes)
  })

  it("reads HP from the catalog and leaves it unset when the catalog lacks it", () => {
    expect(
      pokemonCardFromCatalog({
        cardId: "sv03.5-006",
        name: "Charizard ex",
        facets: [{ key: "hp", value: "330" }],
      }),
    ).toEqual(charizard)
    expect(
      pokemonCardFromCatalog({ cardId: "base1-1", name: "Alakazam", facets: [] }),
    ).not.toHaveProperty("hp")
  })
})

describe("table validators on the client", () => {
  it("rejects fields the server validator would reject", () => {
    const action = { kind: "counter.changed", playerId: "me", counterId: "poison", delta: 1 }
    expect(matchesValidator(tableActionValidator, action)).toBe(true)
    expect(matchesValidator(tableActionValidator, { ...action, extra: true })).toBe(false)
    expect(matchesValidator(tableActionValidator, { ...action, kind: "poison.changed" })).toBe(
      false,
    )
  })
})
