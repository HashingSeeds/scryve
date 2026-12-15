import type { FocusedCardDetails } from "@/components/CardFocusDialog"

import type { DeckCard } from "./deckCards"
import {
  dealSampleHand,
  drawSampleCard,
  mulliganSampleHand,
  redrawSelectedCards,
  refreshSampleHandDetails,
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

    const secondSelect = toggleSampleSelection(redrawn, 0)
    expect(secondSelect.selectedIndices).toEqual([])
    expect(redrawSelectedCards(redrawn, fixedRng)).toBe(redrawn)
  })

  it("keeps hand size when Lorcana deck has fewer remaining cards than selected, and rejects redraw on an empty library", () => {
    const eightCards = dealSampleHand({
      game: "lorcana",
      cards: [{ name: "Mickey", quantity: 8, section: "main" }],
      details: () => ({ typeLine: "Character", facets: facets({ cost: "2", inkwell: "true" }) }),
      rng: fixedRng,
    })
    const pickedTwo = toggleSampleSelection(toggleSampleSelection(eightCards, 0), 1)
    const redrawn = redrawSelectedCards(pickedTwo, fixedRng)
    expect(redrawn.hand).toHaveLength(7)
    expect(redrawn.deck).toHaveLength(1)

    const sevenCards = dealSampleHand({
      game: "lorcana",
      cards: [{ name: "Mickey", quantity: 7, section: "main" }],
      details: () => ({ typeLine: "Character", facets: facets({ cost: "2", inkwell: "true" }) }),
      rng: fixedRng,
    })
    const pickedAll = toggleSampleSelection(sevenCards, 0)
    expect(redrawSelectedCards(pickedAll, fixedRng)).toBe(pickedAll)
  })

  it("uses format-specific Yu-Gi-Oh! opening rules and draws the held extraDraw card first", () => {
    const cards: DeckCard[] = [{ name: "Monster", quantity: 10, section: "main" }]
    const details = () => ({ typeLine: "Effect Monster", facets: facets({ level: "4" }) })

    const advanced = dealSampleHand({
      game: "ygo",
      format: "advanced",
      cards,
      details,
      rng: fixedRng,
    })
    expect(advanced.hand).toHaveLength(5)
    expect(advanced.extraDraw).toBeDefined()
    const heldId = advanced.extraDraw?.id
    const afterDraw = drawSampleCard(advanced)
    expect(afterDraw.extraDraw).toBeUndefined()
    expect(afterDraw.hand[5].id).toBe(heldId)

    const speed = dealSampleHand({ game: "ygo", format: "speed", cards, details, rng: fixedRng })
    expect(speed.hand).toHaveLength(4)
    expect(speed.extraDraw).toBeUndefined()
  })

  it("gives same-name printings distinct ids, limits One Piece to one mulligan, and skips Prizes when no Basic is dealt", () => {
    const duplicatePrintings = dealSampleHand({
      game: "mtg",
      cards: [
        { name: "Island", quantity: 4, section: "main", printingId: "a" },
        { name: "Island", quantity: 4, section: "main", printingId: "b" },
      ],
      details: () => ({ typeLine: "Basic Land — Island" }),
      rng: fixedRng,
    })
    const ids = [...duplicatePrintings.hand, ...duplicatePrintings.deck].map((card) => card.id)
    expect(new Set(ids).size).toBe(8)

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
    const firstMulligan = mulliganSampleHand({
      state: op,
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
    expect(firstMulligan.mulligans).toBe(1)
    const secondMulligan = mulliganSampleHand({
      state: firstMulligan,
      game: "onepiece",
      cards: [
        { name: "Leader", quantity: 1, section: "leader" },
        { name: "Character", quantity: 12, section: "main" },
      ],
      details: () => ({ typeLine: "Character", facets: facets({ cost: "2", counter: "2000" }) }),
      rng: fixedRng,
    })
    expect(secondMulligan).toBe(firstMulligan)

    const noBasicPokemon = dealSampleHand({
      game: "pokemon",
      cards: [
        { name: "Arceus VSTAR", quantity: 4, section: "main" },
        { name: "Iono", quantity: 16, section: "main" },
      ],
      details: (card) =>
        card.name === "Arceus VSTAR"
          ? { typeLine: "Pokemon · VSTAR", facets: facets({ stage: "VSTAR" }) }
          : { typeLine: "Trainer · Supporter", facets: facets({ trainerType: "Supporter" }) },
      rng: fixedRng,
    })
    expect(noBasicPokemon.sidePile).toEqual([])
    expect(noBasicPokemon.setupIssue).toBe("noBasic")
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

  it("uses singular Yu-Gi-Oh! counts and refreshes loaded metadata in place", () => {
    const ygo = dealSampleHand({
      game: "ygo",
      format: "speed",
      cards: [
        { name: "Sage", quantity: 1, section: "main" },
        { name: "Wishes", quantity: 1, section: "main" },
        { name: "Impermanence", quantity: 1, section: "main" },
      ],
      details: (card) =>
        card.name === "Sage"
          ? { typeLine: "Effect Monster", facets: facets({ frameType: "effect", level: "1" }) }
          : card.name === "Wishes"
            ? { typeLine: "Normal Spell", facets: facets({ frameType: "spell" }) }
            : { typeLine: "Normal Trap", facets: facets({ frameType: "trap" }) },
      rng: fixedRng,
    })
    expect(summarizeSampleHand(ygo).left).toBe("1 Monster · 1 Spell · 1 Trap")

    const pokeCards: DeckCard[] = [
      { name: "Dreepy", quantity: 10, section: "main" },
      { name: "Iono", quantity: 10, section: "main" },
    ]
    const initial = dealSampleHand({
      game: "pokemon",
      cards: pokeCards,
      details: () => undefined,
      rng: fixedRng,
    })
    expect(initial.setupIssue).toBe("noBasic")
    expect(initial.sidePile).toEqual([])
    const refreshed = refreshSampleHandDetails({
      state: initial,
      cards: pokeCards,
      details: (card) =>
        card.name === "Dreepy"
          ? { typeLine: "Pokemon · Basic", facets: facets({ stage: "Basic" }) }
          : { typeLine: "Trainer · Supporter", facets: facets({ trainerType: "Supporter" }) },
    })
    expect(refreshed.hand.map((card) => card.id)).toEqual(initial.hand.map((card) => card.id))
    expect(refreshed.setupIssue).toBeUndefined()
    expect(refreshed.sidePile).toHaveLength(6)
    expect(refreshed.deck).toHaveLength(initial.deck.length - 6)
    expect(refreshed.hand.some((card) => card.flags.basicPokemon)).toBe(true)

    const refreshedAgain = refreshSampleHandDetails({
      state: refreshed,
      cards: pokeCards,
      details: (card) =>
        card.name === "Dreepy"
          ? { typeLine: "Pokemon · Basic", facets: facets({ stage: "Basic" }) }
          : { typeLine: "Trainer · Supporter", facets: facets({ trainerType: "Supporter" }) },
    })
    expect(refreshedAgain.sidePile.map((card) => card.id)).toEqual(
      refreshed.sidePile.map((card) => card.id),
    )
  })
})
