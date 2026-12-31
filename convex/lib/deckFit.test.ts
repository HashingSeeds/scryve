import { cardFitsDeck, compareDeckFitCards, deckFitContext } from "./deckFit"

const context = deckFitContext({
  format: "commander",
  identityColors: ["W", "U"],
  cards: [{ name: "Sol Ring" }, { name: "  counterspell " }],
})

describe("shared deck-fit rules", () => {
  it("excludes cards already in the deck regardless of case or spacing", () => {
    expect(cardFitsDeck({ name: "SOL RING", colorIdentity: "" }, context)).toBe(false)
    expect(cardFitsDeck({ name: "Counterspell", colorIdentity: "U" }, context)).toBe(false)
    expect(
      cardFitsDeck({ name: "Counterspell", colorIdentity: "U" }, context, {
        onlyDeckColors: false,
      }),
    ).toBe(false)
  })

  it("keeps cards inside the deck's color identity unless told otherwise", () => {
    expect(cardFitsDeck({ name: "Azorius Signet", colorIdentity: "WU" }, context)).toBe(true)
    expect(cardFitsDeck({ name: "Island", colorIdentity: "U" }, context)).toBe(true)
    expect(cardFitsDeck({ name: "Lightning Bolt", colorIdentity: "R" }, context)).toBe(false)
    expect(cardFitsDeck({ name: "Unknown Card" }, context)).toBe(false)
    expect(
      cardFitsDeck({ name: "Lightning Bolt", colorIdentity: "R" }, context, {
        onlyDeckColors: false,
      }),
    ).toBe(true)
    const colorlessDeck = deckFitContext({ format: "commander", identityColors: [], cards: [] })
    expect(cardFitsDeck({ name: "Sol Ring", colorIdentity: "" }, colorlessDeck)).toBe(true)
    expect(cardFitsDeck({ name: "Island", colorIdentity: "U" }, colorlessDeck)).toBe(false)
  })

  it("filters by mana value and type words", () => {
    const creature = {
      name: "Llanowar Elves",
      manaValue: 1,
      typeLine: "Creature — Elf Druid",
      colorIdentity: "U",
      legalFormats: ["commander"],
    }
    expect(cardFitsDeck(creature, context)).toBe(true)
    expect(cardFitsDeck(creature, context, { maxManaValue: 1 })).toBe(true)
    expect(cardFitsDeck(creature, context, { minManaValue: 2 })).toBe(false)
    expect(cardFitsDeck(creature, context, { types: ["Creature"] })).toBe(true)
    expect(cardFitsDeck(creature, context, { types: ["creature", "Elf"] })).toBe(true)
    expect(cardFitsDeck(creature, context, { types: ["Creature", "Instant"] })).toBe(false)
    expect(
      cardFitsDeck({ name: "Mystery", colorIdentity: "U" }, context, { maxManaValue: 3 }),
    ).toBe(false)
    expect(
      cardFitsDeck({ name: "Mystery", colorIdentity: "U" }, context, { types: ["Artifact"] }),
    ).toBe(false)
  })

  it("checks legality only for tracked formats and leaves unknown rules unverified", () => {
    const card = { name: "Opt", colorIdentity: "U", legalFormats: ["modern"] }
    expect(cardFitsDeck(card, context)).toBe(false)
    expect(cardFitsDeck({ ...card, legalFormats: ["modern", "commander"] }, context)).toBe(true)
    expect(cardFitsDeck({ name: "Opt", colorIdentity: "U" }, context)).toBe(true)
    const casual = deckFitContext({ format: "casual", cards: [] })
    expect(cardFitsDeck(card, casual)).toBe(true)
  })

  it("sorts by mana value, then name", () => {
    const sorted = [
      { name: "Counterspell", manaValue: 2 },
      { name: "Sol Ring", manaValue: 1 },
      { name: "Opt", manaValue: 1 },
    ].sort(compareDeckFitCards)
    expect(sorted.map((card) => card.name)).toEqual(["Opt", "Sol Ring", "Counterspell"])
  })
})
