import type { FocusedCardDetails } from "@/components/CardFocusDialog"

import type { DeckCard } from "../deckCards"

import { analyzeSystemDeck } from "./index"

const facets = (entries: Record<string, string>) =>
  JSON.stringify(Object.entries(entries).map(([key, value]) => ({ key, value })))

describe("analyzeSystemDeck", () => {
  it("keeps Riftbound analysis disabled per policy", () => {
    const result = analyzeSystemDeck({
      game: "riftbound",
      format: "constructed",
      cards: [{ name: "Pouty Poro", quantity: 3, section: "main" }],
      details: () => ({ typeLine: "Unit" }),
    })
    expect(result).toBeUndefined()
  })

  it("splits Magic mana curve into creatures vs non-creatures and counts exact card types", () => {
    const detailsByName: Record<string, FocusedCardDetails> = {
      "Island": { typeLine: "Basic Land — Island", oracleText: "({T}: Add {U}.)" },
      "Tolarian Terror": { manaCost: "{6}{U}", typeLine: "Creature — Serpent" },
      "Brainstorm": { manaCost: "{U}", typeLine: "Instant", oracleText: "Draw three cards." },
      "Ponder": { manaCost: "{U}", typeLine: "Sorcery", oracleText: "Draw a card." },
    }
    const report = analyzeSystemDeck({
      game: "mtg",
      format: "pauper",
      cards: [
        { name: "Island", quantity: 16, board: "main" },
        { name: "Tolarian Terror", quantity: 4, board: "main" },
        { name: "Brainstorm", quantity: 20, board: "main" },
        { name: "Ponder", quantity: 20, board: "main" },
      ],
      details: (card) => detailsByName[card.name],
    })
    expect(report).toBeDefined()
    const curve = report?.blocks.find((block) => block.kind === "curve")
    expect(curve?.kind === "curve" && curve.buckets[1].segments).toEqual([
      { count: 0, tone: "accent" },
      { count: 40, tone: "blue" },
    ])
    expect(curve?.kind === "curve" && curve.buckets[7].segments).toEqual([
      { count: 4, tone: "accent" },
      { count: 0, tone: "blue" },
    ])
    const types = report?.blocks.find((block) => block.kind === "composition")
    expect(
      types?.kind === "composition" && types.items.map((item) => [item.label, item.count]),
    ).toEqual([
      ["Creature", 4],
      ["Instant", 20],
      ["Sorcery", 20],
      ["Land", 16],
    ])
  })

  it("analyzes Pokémon splits, subtypes, mulligan risk, and prize odds", () => {
    const detailsByName: Record<string, FocusedCardDetails> = {
      "Dreepy": { typeLine: "Pokemon · Basic · Dragon", facets: facets({ stage: "Basic" }) },
      "Drakloak": { typeLine: "Pokemon · Stage1 · Dragon", facets: facets({ stage: "Stage1" }) },
      "Dragapult ex": {
        typeLine: "Pokemon · Stage2 · Dragon",
        facets: facets({ stage: "Stage2" }),
      },
      "Iono": { typeLine: "Trainer · Supporter", facets: facets({ trainerType: "Supporter" }) },
      "Ultra Ball": { typeLine: "Trainer · Item", facets: facets({ trainerType: "Item" }) },
      "Fire Energy": { typeLine: "Energy · Normal", facets: facets({ energyType: "Normal" }) },
      "Luminous Energy": {
        typeLine: "Energy · Special",
        facets: facets({ energyType: "Special" }),
      },
    }
    const cards: DeckCard[] = [
      { name: "Dreepy", quantity: 10, section: "main" },
      { name: "Drakloak", quantity: 4, section: "main" },
      { name: "Dragapult ex", quantity: 4, section: "main" },
      { name: "Iono", quantity: 12, section: "main" },
      { name: "Ultra Ball", quantity: 22, section: "main" },
      { name: "Fire Energy", quantity: 6, section: "main" },
      { name: "Luminous Energy", quantity: 2, section: "main" },
    ]
    const report = analyzeSystemDeck({
      game: "pokemon",
      format: "standard",
      cards,
      details: (card) => detailsByName[card.name],
    })
    expect(report).toMatchObject({ game: "pokemon", detailed: 60, missing: 0 })
    expect(report?.incomplete).toBeUndefined()
    const split = report?.blocks.find((block) => block.kind === "composition")
    expect(split?.kind === "composition" && split.items.map((item) => item.count)).toEqual([
      18, 34, 8,
    ])
    const odds = report?.blocks.find((block) => block.kind === "odds")
    expect(odds?.kind === "odds" && odds.cells).toHaveLength(6)
    expect(odds?.kind === "odds" && odds.cells[3].value).toBe("10%")
  })

  it("analyzes Yu-Gi-Oh! monster levels, Extra Deck types, archetypes, and 5/6-card odds", () => {
    const detailsByName: Record<string, FocusedCardDetails> = {
      "Sage": {
        typeLine: "Tuner Effect Monster",
        facets: facets({ frameType: "effect", level: "1", archetype: "Blue-Eyes" }),
      },
      "Blue-Eyes": {
        typeLine: "Normal Monster",
        facets: facets({ frameType: "normal", level: "8", archetype: "Blue-Eyes" }),
      },
      "Wishes": {
        typeLine: "Normal Spell",
        facets: facets({ frameType: "spell", archetype: "Blue-Eyes" }),
      },
      "Impermanence": {
        typeLine: "Normal Trap",
        facets: facets({ frameType: "trap" }),
      },
      "Spirit Dragon": {
        typeLine: "Synchro Effect Monster",
        facets: facets({ frameType: "synchro", level: "9", archetype: "Blue-Eyes" }),
      },
    }
    const report = analyzeSystemDeck({
      game: "ygo",
      format: "advanced",
      cards: [
        { name: "Sage", quantity: 10, section: "main" },
        { name: "Blue-Eyes", quantity: 12, section: "main" },
        { name: "Wishes", quantity: 14, section: "main" },
        { name: "Impermanence", quantity: 4, section: "main" },
        { name: "Spirit Dragon", quantity: 5, section: "extra" },
      ],
      details: (card) => detailsByName[card.name],
    })
    expect(report).toMatchObject({ game: "ygo", detailed: 40, missing: 0 })
    const curve = report?.blocks.find((block) => block.kind === "curve")
    expect(curve?.kind === "curve" && curve.buckets[0].segments).toEqual([
      { count: 10, tone: "blue" },
      { count: 0, tone: "amber" },
    ])
    const comp = report?.blocks.find((block) => block.kind === "composition")
    expect(comp?.kind === "composition" && comp.items.map((item) => item.count)).toEqual([
      22, 14, 4, 5,
    ])
    const odds = report?.blocks.find((block) => block.kind === "odds")
    expect(odds?.kind === "odds" && odds.cells[2].value).toBe("34% / 39%")
  })

  it("analyzes Lorcana inkable/uninkable curve and odds", () => {
    const detailsByName: Record<string, FocusedCardDetails> = {
      "Cinderella": {
        typeLine: "Character",
        facets: facets({ cost: "1", inkwell: "true", color: "Amber", lore: "1" }),
      },
      "Grab Your Sword": {
        typeLine: "Action - Song",
        facets: facets({ cost: "5", inkwell: "false", color: "Steel", subtypes: "Song" }),
      },
    }
    const report = analyzeSystemDeck({
      game: "lorcana",
      format: "core",
      cards: [
        { name: "Cinderella", quantity: 44, section: "main" },
        { name: "Grab Your Sword", quantity: 16, section: "main" },
      ],
      details: (card) => detailsByName[card.name],
    })
    expect(report).toMatchObject({ game: "lorcana", detailed: 60, missing: 0 })
    expect(report?.strip.stats[1].value).toBe(16)
    const curve = report?.blocks.find((block) => block.kind === "curve")
    expect(curve?.kind === "curve" && curve.buckets[0].segments).toEqual([
      { count: 44, tone: "green" },
      { count: 0, tone: "accent" },
    ])
    expect(curve?.kind === "curve" && curve.buckets[4].segments).toEqual([
      { count: 0, tone: "green" },
      { count: 16, tone: "accent" },
    ])
  })

  it("analyzes Flesh and Blood pitch curve, defense values, and hero intellect hand odds", () => {
    const detailsByName: Record<string, FocusedCardDetails> = {
      "Kayo": { typeLine: "Hero", facets: facets({ health: "40", intelligence: "4" }) },
      "Red Attack": {
        typeLine: "Action - Attack",
        facets: facets({ pitch: "1", cost: "2", defense: "3" }),
      },
      "Blue Pitch": {
        typeLine: "Action - Attack",
        facets: facets({ pitch: "3", cost: "1", defense: "2" }),
      },
    }
    const report = analyzeSystemDeck({
      game: "fab",
      format: "cc",
      cards: [
        { name: "Kayo", quantity: 1, section: "hero" },
        { name: "Red Attack", quantity: 36, section: "main" },
        { name: "Blue Pitch", quantity: 24, section: "main" },
      ],
      details: (card) => detailsByName[card.name],
    })
    expect(report).toMatchObject({ game: "fab", detailed: 60, missing: 0 })
    expect(report?.strip.visual.kind).toBe("ratio")
    const odds = report?.blocks.find((block) => block.kind === "odds")
    expect(odds?.kind === "odds" && odds.title).toContain("4")
  })

  it("analyzes One Piece counter breakdown, cost curve, and blockers/triggers", () => {
    const detailsByName: Record<string, FocusedCardDetails> = {
      Leader: { typeLine: "Leader", facets: facets({ life: "5" }) },
      TwoK: {
        typeLine: "Character - Straw Hat Crew",
        facets: facets({ cost: "2", counter: "2000", keywords: "Blocker" }),
      },
      Brick: {
        typeLine: "Event",
        facets: facets({ cost: "4", keywords: "Trigger" }),
      },
    }
    const report = analyzeSystemDeck({
      game: "onepiece",
      format: "standard",
      cards: [
        { name: "Leader", quantity: 1, section: "leader" },
        { name: "TwoK", quantity: 36, section: "main" },
        { name: "Brick", quantity: 14, section: "main" },
      ],
      details: (card) => detailsByName[card.name],
    })
    expect(report).toMatchObject({ game: "onepiece", detailed: 50, missing: 0 })
    const comp = report?.blocks.find((block) => block.kind === "composition")
    expect(comp?.kind === "composition" && comp.items.map((item) => item.count)).toEqual([
      36, 0, 14,
    ])
  })

  it("handles evolved Pokémon stages, 7-card Pokémon odds, YGO small/Speed Duel odds, unknown Lorcana inkwell, and FaB 40-card formats", () => {
    const poke = analyzeSystemDeck({
      game: "pokemon",
      format: "standard",
      cards: [
        { name: "Arceus VSTAR", quantity: 3, section: "main" },
        { name: "Iono", quantity: 4, section: "main" },
      ],
      details: (card) =>
        card.name === "Arceus VSTAR"
          ? { typeLine: "Pokemon · VSTAR", facets: facets({ stage: "VSTAR" }) }
          : { typeLine: "Trainer · Supporter", facets: facets({ trainerType: "Supporter" }) },
    })
    expect(poke?.strip.stats[0].value).toBe(0)
    const pokeOdds = poke?.blocks.find((block) => block.kind === "odds")
    expect(pokeOdds?.kind === "odds" && pokeOdds.cells.some((c) => c.label.includes("8"))).toBe(
      false,
    )

    const ygoSmall = analyzeSystemDeck({
      game: "ygo",
      format: "speed",
      cards: [{ name: "Monster", quantity: 6, section: "main" }],
      details: () => ({ typeLine: "Effect Monster", facets: facets({ level: "4" }) }),
    })
    const ygoOdds = ygoSmall?.blocks.find((block) => block.kind === "odds")
    expect(ygoOdds?.kind === "odds" && ygoOdds.cells.map((c) => c.label)).toEqual([
      "1-of",
      "2-of",
      "3-of",
      "6-of",
    ])
    const ygoSpeedComplete = analyzeSystemDeck({
      game: "ygo",
      format: "speed",
      cards: [{ name: "Monster", quantity: 20, section: "main" }],
      details: () => ({ typeLine: "Effect Monster", facets: facets({ level: "4" }) }),
    })
    expect(ygoSpeedComplete?.incomplete).toBeUndefined()

    const lorcanaUnknown = analyzeSystemDeck({
      game: "lorcana",
      format: "core",
      cards: [{ name: "Mystery", quantity: 10, section: "main" }],
      details: () => ({ typeLine: "Character", facets: facets({ cost: "2" }) }),
    })
    expect(lorcanaUnknown?.strip.stats[1].value).toBeUndefined()
    const lorcanaOdds = lorcanaUnknown?.blocks.find((block) => block.kind === "odds")
    expect(lorcanaOdds?.kind === "odds" && lorcanaOdds.cells).toHaveLength(1)

    const fabSilver = analyzeSystemDeck({
      game: "fab",
      format: "silverAge",
      cards: [{ name: "Attack", quantity: 40, section: "main" }],
      details: () => ({
        typeLine: "Action",
        facets: facets({ pitch: "1", cost: "1", defense: "3" }),
      }),
    })
    expect(fabSilver?.incomplete).toBeUndefined()
    const fabUpf = analyzeSystemDeck({
      game: "fab",
      format: "upf",
      cards: [{ name: "Attack", quantity: 40, section: "main" }],
      details: () => ({
        typeLine: "Action",
        facets: facets({ pitch: "1", cost: "1", defense: "3" }),
      }),
    })
    expect(fabUpf?.incomplete).toBeUndefined()
  })

  it("excludes pitch-less FaB cards from red curve, excludes Lorcana locations from high-lore characters, requires full details for ink completeness, and hides tiny-deck opening strip percentages", () => {
    const fabNoPitch = analyzeSystemDeck({
      game: "fab",
      format: "cc",
      cards: [{ name: "Burn Bare", quantity: 3, section: "main" }],
      details: () => ({ typeLine: "Action", facets: facets({ cost: "3", defense: "3" }) }),
    })
    const fabCurve = fabNoPitch?.blocks.find((block) => block.kind === "curve")
    expect(fabCurve?.kind === "curve" && fabCurve.buckets[3].segments).toEqual([
      { count: 0, tone: "red" },
      { count: 0, tone: "amber" },
      { count: 0, tone: "blue" },
      { count: 3, tone: "neutral" },
    ])

    const lorcanaPartial = analyzeSystemDeck({
      game: "lorcana",
      format: "core",
      cards: [
        { name: "Motunui", quantity: 4, section: "main" },
        { name: "Unknown Card", quantity: 6, section: "main" },
      ],
      details: (card) =>
        card.name === "Motunui"
          ? { typeLine: "Location", facets: facets({ cost: "2", inkwell: "true", lore: "2" }) }
          : undefined,
    })
    expect(lorcanaPartial?.strip.stats[1].value).toBeUndefined()
    const lorcanaProfile = lorcanaPartial?.blocks.find((block) => block.kind === "lines")
    expect(
      lorcanaProfile?.kind === "lines" &&
        lorcanaProfile.lines.find((line) => line.label.includes("lore"))?.value,
    ).toBe("0")
    const lorcanaOdds = lorcanaPartial?.blocks.find((block) => block.kind === "odds")
    expect(lorcanaOdds?.kind === "odds" && lorcanaOdds.cells).toHaveLength(1)

    const tinyPoke = analyzeSystemDeck({
      game: "pokemon",
      format: "standard",
      cards: [{ name: "Dreepy", quantity: 4, section: "main" }],
      details: () => ({ typeLine: "Pokemon · Basic", facets: facets({ stage: "Basic" }) }),
    })
    expect(tinyPoke?.strip.stats[1].value).toBeUndefined()

    const tinyYgo = analyzeSystemDeck({
      game: "ygo",
      format: "advanced",
      cards: [{ name: "Sage", quantity: 2, section: "main" }],
      details: () => ({ typeLine: "Effect Monster", facets: facets({ level: "1" }) }),
    })
    expect(tinyYgo?.strip.stats[1].value).toBeUndefined()
  })
})
