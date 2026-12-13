import {
  counterStanding,
  flooredLifeDelta,
  formatDefinition,
  hasCommandZone,
  identitySection,
  identityStartingValue,
  isCounterOut,
  picksCommander,
  SYSTEM_IDS,
  startingValueRange,
  SYSTEMS,
  tableRules,
} from "."

describe("system definitions", () => {
  it("plays Brawl from the command zone without the 21 commander damage loss", () => {
    expect(formatDefinition("mtg", "brawl")).toMatchObject({ singleton: true, startingValue: 25 })
    expect(formatDefinition("mtg", "brawl")?.commanderDamage).toBeUndefined()
    expect(hasCommandZone("mtg", "brawl")).toBe(true)
  })

  it("plays Pauper Commander from the command zone at 30 life and 16 commander damage", () => {
    expect(formatDefinition("mtg", "paupercommander")).toMatchObject({
      singleton: true,
      startingValue: 30,
      commanderDamage: { lethal: 16 },
    })
    expect(hasCommandZone("mtg", "paupercommander")).toBe(true)
    expect(picksCommander("mtg", "paupercommander")).toBe(true)
  })

  it("picks an identity card in Commander, Pauper Commander, Flesh and Blood, and Riftbound, and runs the Commander picker for Commander formats", () => {
    const identities = SYSTEM_IDS.flatMap((system) =>
      SYSTEMS[system].formats.flatMap((format) => {
        const section = identitySection(system, format.id)
        return section ? [`${system}:${format.id}:${section.id}`] : []
      }),
    )
    expect(identities).toEqual([
      "mtg:commander:commander",
      "mtg:paupercommander:commander",
      ...SYSTEMS.fab.formats.map(({ id }) => `fab:${id}:hero`),
      "riftbound:constructed:legend",
      "onepiece:standard:leader",
    ])
    expect(
      SYSTEM_IDS.flatMap((system) =>
        SYSTEMS[system].formats.flatMap(({ id }) => (picksCommander(system, id) ? [id] : [])),
      ),
    ).toEqual(["commander", "paupercommander"])
  })

  it("starts a seat at its identity card's printed life, within the counter's range", () => {
    const hero = (health: string) => [
      { key: "pitch", value: "1" },
      { key: "health", value: health },
    ]
    expect(identityStartingValue("fab", "cc", hero("38"))).toBe(38)
    expect(identityStartingValue("fab", "blitz", hero("20"))).toBe(20)
    expect(identityStartingValue("onepiece", "standard", [{ key: "life", value: "4" }])).toBe(4)
    expect(identityStartingValue("fab", "cc", hero("*"))).toBeUndefined()
    expect(identityStartingValue("fab", "cc", hero("0"))).toBeUndefined()
    expect(identityStartingValue("fab", "cc", [])).toBeUndefined()
    expect(identityStartingValue("mtg", "commander", hero("40"))).toBeUndefined()
    expect(formatDefinition("fab", "blitz")?.startingValue).toBe(20)
    expect(SYSTEMS.fab.counter).toMatchObject({ defaultValue: 40, goal: { kind: "survive" } })
  })

  it("tracks commander damage only in Commander formats, each with its own lethal amount", () => {
    const formats = SYSTEM_IDS.flatMap((system) =>
      SYSTEMS[system].formats.flatMap((format) =>
        "commanderDamage" in format ? [[format.id, format.commanderDamage.lethal]] : [],
      ),
    )
    expect(formats).toEqual([
      ["commander", 21],
      ["paupercommander", 16],
    ])
  })

  it("knocks a survivor out at 0 and ends a race when anyone reaches the goal", () => {
    const life = SYSTEMS.mtg.counter
    expect(isCounterOut(life, 0, [20])).toBe(true)
    expect(isCounterOut(life, 1, [-3])).toBe(false)

    const onePieceLife = SYSTEMS.onepiece.counter
    expect(isCounterOut(onePieceLife, 0, [5])).toBe(false)
    expect(isCounterOut(onePieceLife, -1, [5])).toBe(true)
    expect(flooredLifeDelta("onepiece", 1, -2)).toBe(-1)
    expect(flooredLifeDelta("onepiece", 0, -2)).toBe(-1)
    expect(flooredLifeDelta("onepiece", -1, -1)).toBe(0)

    const prizes = SYSTEMS.pokemon.counter
    expect(isCounterOut(prizes, 4, [0])).toBe(true)
    expect(isCounterOut(prizes, 0, [1])).toBe(false)

    const lore = SYSTEMS.lorcana.counter
    expect(isCounterOut(lore, 0, [21])).toBe(true)
    expect(isCounterOut(lore, 20, [19])).toBe(false)
    expect(counterStanding(lore, 12)).toBeGreaterThan(counterStanding(lore, 3))
    expect(counterStanding(prizes, 1)).toBeGreaterThan(counterStanding(prizes, 3))
  })

  it("starts a counting-up race from 0 and short of its goal", () => {
    expect(startingValueRange("lorcana")).toEqual({ min: 0, max: 19 })
    expect(startingValueRange("pokemon")).toMatchObject({ min: 1 })
    expect(startingValueRange("mtg")).toMatchObject({ min: 1 })
    expect(startingValueRange(undefined)).toEqual({ min: 1, max: 999 })
  })

  it("offers experience and commander tax only where a command zone exists, and a Pokémon board only in Pokémon", () => {
    const counterIds = (system: string, format: string) =>
      tableRules(system, format).counters.map(({ id }) => id)
    expect(counterIds("mtg", "commander")).toEqual([
      "poison",
      "energy",
      "experience",
      "commanderTax",
    ])
    expect(counterIds("mtg", "brawl")).toEqual(["poison", "energy", "experience", "commanderTax"])
    expect(counterIds("mtg", "modern")).toEqual(["poison", "energy"])
    expect(tableRules("mtg", "modern").designations.map(({ id }) => id)).toEqual([
      "monarch",
      "initiative",
    ])
    expect(tableRules("fab", "cc").designations).toEqual([
      { id: "marked", label: "Marked", exclusive: false },
    ])
    expect(tableRules("pokemon", "standard").pokemon).toEqual({ benchSize: 5, damageStep: 10 })
    expect(tableRules("ygo", "advanced")).toEqual({ counters: [], designations: [] })
    expect(tableRules("mtg", "commander")).toBe(tableRules("mtg", "commander"))
  })

  it("gives each Riftbound player their own XP total with no losing value", () => {
    expect(tableRules("riftbound", "constructed")).toEqual({
      counters: [{ id: "xp", label: "XP", step: 1, max: 99 }],
      designations: [],
    })
  })

  it("keeps each default format inside its system", () => {
    for (const system of SYSTEM_IDS) {
      const { deck, play } = SYSTEMS[system].defaultFormat
      expect(formatDefinition(system, deck)).toBeDefined()
      expect(formatDefinition(system, play)).toBeDefined()
    }
  })
})
