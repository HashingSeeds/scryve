import type { FocusedCardDetails } from "@/components/CardFocusDialog"

import {
  dealSampleHand,
  drawSampleCard,
  redrawSelectedCards,
  summarizeSampleHand,
  toggleSampleSelection,
} from "./sampleHand"

const fixedRng = () => 0
const facets = (entries: Record<string, string>) =>
  JSON.stringify(Object.entries(entries).map(([key, value]) => ({ key, value })))

describe("sampleHand", () => {
  it("deals 7 for Magic, excludes commander/sideboard, and draws one card at a time", () => {
    const details: Record<string, FocusedCardDetails> = {
      Island: { typeLine: "Basic Land — Island" },
      Brainstorm: { manaCost: "{U}", typeLine: "Instant" },
    }
    const state = dealSampleHand({
      game: "mtg",
      cards: [
        { name: "Commander", quantity: 1, board: "commander" },
        { name: "Island", quantity: 5, board: "main" },
        { name: "Brainstorm", quantity: 5, board: "main" },
        { name: "Sideboard Card", quantity: 4, board: "sideboard" },
      ],
      details: (card) => details[card.name],
      rng: fixedRng,
    })
    expect(state.hand).toHaveLength(7)
    expect(state.deck).toHaveLength(3)
    expect(state.hand.some((card) => card.name === "Commander")).toBe(false)
    expect(state.hand.some((card) => card.name === "Sideboard Card")).toBe(false)

    const next = drawSampleCard(state)
    expect(next.hand).toHaveLength(8)
    expect(next.deck).toHaveLength(2)
    expect(summarizeSampleHand(next).left).toContain("land")
  })

  it("auto-mulligans Pokémon hands without a Basic and deals 6 prize cards", () => {
    const details: Record<string, FocusedCardDetails> = {
      Dreepy: { typeLine: "Pokemon · Basic", facets: facets({ stage: "Basic" }) },
      Iono: { typeLine: "Trainer · Supporter", facets: facets({ trainerType: "Supporter" }) },
    }
    let step = 0
    const state = dealSampleHand({
      game: "pokemon",
      cards: [
        { name: "Iono", quantity: 13, section: "main" },
        { name: "Dreepy", quantity: 1, section: "main" },
      ],
      details: (card) => details[card.name],
      rng: () => {
        step++
        if (step <= 13) return 0.99
        return step === 14 ? 0 : 0.99
      },
    })
    expect(state.hand).toHaveLength(7)
    expect(state.hand.some((card) => card.flags.basicPokemon)).toBe(true)
    expect(state.mulligans).toBeGreaterThanOrEqual(1)
    expect(state.sidePile).toHaveLength(6)
    expect(state.sidePileKind).toBe("prizes")
  })

  it("deals 5 + a 6th going-second draw for Yu-Gi-Oh! and excludes Extra Deck", () => {
    const state = dealSampleHand({
      game: "ygo",
      cards: [
        { name: "Sage", quantity: 6, section: "main" },
        { name: "Wishes", quantity: 4, section: "main" },
        { name: "Spirit Dragon", quantity: 3, section: "extra" },
      ],
      details: (card) =>
        card.name === "Sage"
          ? { typeLine: "Tuner Effect Monster", facets: facets({ frameType: "effect" }) }
          : { typeLine: "Normal Spell", facets: facets({ frameType: "spell" }) },
      rng: fixedRng,
    })
    expect(state.hand).toHaveLength(5)
    expect(state.extraDraw).toBeDefined()
    expect(state.deck).toHaveLength(4)
  })

  it("supports Lorcana selective mulligan redrawing only chosen cards", () => {
    const state = dealSampleHand({
      game: "lorcana",
      cards: [
        { name: "Inkable", quantity: 6, section: "main" },
        { name: "Uninkable", quantity: 6, section: "main" },
      ],
      details: (card) => ({
        typeLine: "Character",
        facets: facets({ cost: "2", inkwell: card.name === "Inkable" ? "true" : "false" }),
      }),
      rng: fixedRng,
    })
    expect(state.mulliganMode).toBe("selective")
    const picked = toggleSampleSelection(toggleSampleSelection(state, 0), 2)
    expect(picked.selectedIndices).toEqual([0, 2])
    const redrawn = redrawSelectedCards(picked, fixedRng)
    expect(redrawn.hand).toHaveLength(7)
    expect(redrawn.deck).toHaveLength(5)
    expect(redrawn.selectedIndices).toEqual([])
    expect(redrawn.mulligans).toBe(1)
  })

  it("uses Hero intellect for Flesh and Blood and Leader life for One Piece", () => {
    const fab = dealSampleHand({
      game: "fab",
      cards: [
        { name: "Kano", quantity: 1, section: "hero" },
        { name: "Spell", quantity: 10, section: "main" },
      ],
      details: (card) =>
        card.name === "Kano"
          ? { typeLine: "Hero", facets: facets({ intelligence: "4" }) }
          : { typeLine: "Action", facets: facets({ pitch: "3", defense: "3" }) },
      rng: fixedRng,
    })
    expect(fab.hand).toHaveLength(4)
    expect(summarizeSampleHand(fab).left).toContain("12")

    const op = dealSampleHand({
      game: "onepiece",
      cards: [
        { name: "Leader", quantity: 1, section: "leader" },
        { name: "Character", quantity: 12, section: "main" },
      ],
      details: (card) =>
        card.name === "Leader"
          ? { typeLine: "Leader", facets: facets({ life: "4" }) }
          : { typeLine: "Character", facets: facets({ cost: "2", counter: "2000" }) },
      rng: fixedRng,
    })
    expect(op.hand).toHaveLength(5)
    expect(op.sidePile).toHaveLength(4)
    expect(op.sidePileKind).toBe("life")
  })
})
