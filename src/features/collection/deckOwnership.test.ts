import { catalogDb } from "@/storage/catalogDb"
import { localCardDb } from "@/storage/localDb"

import { addCollectionCard, buildDeck, createBinder } from "./collectionStore"
import { computeDeckOwnership, planDeckPull } from "./deckOwnership"

describe("deckOwnership", () => {
  beforeEach(() => {
    localCardDb.clearAll()
    catalogDb.clearAll()
  })

  it("computes owned vs missing copies and cost to finish from local collection and prices", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "scry-bolt",
          cardId: "ora-bolt",
          name: "Lightning Bolt",
          nameNormalized: "lightning bolt",
          setCode: "fdn",
          collectorNumber: "100",
          finishes: ["nonfoil"],
        },
        {
          game: "mtg",
          printingId: "scry-sol",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "cmm",
          collectorNumber: "410",
          finishes: ["nonfoil"],
        },
      ],
      "v1",
    )
    catalogDb.replacePrices("mtg", [
      {
        game: "mtg",
        printingId: "scry-bolt",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 200,
        updatedAt: "2026-11-24T00:00:00Z",
      },
      {
        game: "mtg",
        printingId: "scry-sol",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 150,
        updatedAt: "2026-11-24T00:00:00Z",
      },
    ])

    addCollectionCard({
      game: "mtg",
      cardId: "ora-bolt",
      printingId: "scry-bolt",
      name: "Lightning Bolt",
      setCode: "fdn",
      collectorNumber: "100",
      quantity: 2,
    })
    addCollectionCard({
      game: "mtg",
      cardId: "ora-sol",
      printingId: "scry-sol",
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "410",
      quantity: 3,
    })

    const summary = computeDeckOwnership("mtg", [
      { name: "Lightning Bolt", quantity: 4, oracleId: "ora-bolt", scryfallId: "scry-bolt" },
      { name: "Sol Ring", quantity: 1, oracleId: "ora-sol", scryfallId: "scry-sol" },
    ])

    expect(summary.totalCards).toBe(5)
    expect(summary.ownedCards).toBe(3)
    expect(summary.missingCards).toBe(2)

    const fallbackPrinting = computeDeckOwnership("mtg", [
      {
        name: "Lightning Bolt",
        quantity: 3,
        oracleId: "ora-bolt",
        scryfallId: "unknown-printing-id",
      },
    ])
    expect(fallbackPrinting.missingCards).toBe(1)
  })

  it("counts owned copies of a deck card that has only a name", () => {
    addCollectionCard({
      game: "mtg",
      cardId: "name:sol ring",
      printingId: "scan:sol ring",
      name: "Sol Ring",
      setCode: "",
      collectorNumber: "",
      quantity: 1,
    })
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "scry-sol",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "cmm",
          collectorNumber: "410",
          finishes: ["nonfoil"],
        },
      ],
      "v1",
    )
    addCollectionCard({
      game: "mtg",
      cardId: "ora-sol",
      printingId: "scry-sol",
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "410",
      quantity: 2,
    })

    const summary = computeDeckOwnership("mtg", [{ name: "Sol Ring", quantity: 4 }])

    expect(summary.ownedCards).toBe(3)
    expect(summary.missingCards).toBe(1)
  })

  it("pulls from loose places largest first, then other built decks, then lists what's missing", () => {
    const card = (cardId: string, name: string) => ({
      game: "mtg",
      cardId,
      printingId: `${cardId}-p`,
      name,
      setCode: "cmm",
      collectorNumber: "1",
    })
    const binder = createBinder({ kind: "binder", name: "Trade binder", game: "mtg" })
    addCollectionCard({ ...card("ora-sol", "Sol Ring"), quantity: 1 })
    addCollectionCard({ ...card("ora-sol", "Sol Ring"), condition: "LP", binderId: binder.id })
    addCollectionCard({ ...card("ora-rift", "Cyclonic Rift"), binderId: binder.id })
    const signet = addCollectionCard({ ...card("ora-signet", "Arcane Signet"), quantity: 2 })
    buildDeck({ deckKey: "partner", name: "Partner Proof", game: "mtg" }, [{ id: signet.id }])

    const plan = planDeckPull("mtg", [
      { name: "Sol Ring", quantity: 2, oracleId: "ora-sol" },
      { name: "Cyclonic Rift", quantity: 1, oracleId: "ora-rift" },
      { name: "Arcane Signet", quantity: 1, oracleId: "ora-signet" },
      { name: "Doubling Season", quantity: 1, oracleId: "ora-doubling" },
    ])

    expect(plan.total).toBe(5)
    expect(
      plan.groups.map((group) => [group.place?.name ?? "Unsorted", group.cards, group.copies]),
    ).toEqual([
      [
        "Trade binder",
        2,
        [
          { name: "Sol Ring", quantity: 1 },
          { name: "Cyclonic Rift", quantity: 1 },
        ],
      ],
      ["Unsorted", 1, [{ name: "Sol Ring", quantity: 1 }]],
      ["Partner Proof", 1, [{ name: "Arcane Signet", quantity: 1 }]],
    ])
    expect(plan.groups[2]?.moves).toEqual([{ id: signet.id, quantity: 1 }])
    expect(plan.missing).toEqual([{ name: "Doubling Season", quantity: 1 }])
  })
})
