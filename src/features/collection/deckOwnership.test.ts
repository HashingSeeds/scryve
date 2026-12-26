import type { DeckCard } from "@/features/decks/deckCards"
import { saveDeckScanIntent } from "@/features/decks/deckScanIntent"
import { catalogDb } from "@/storage/catalogDb"
import { localCardDb } from "@/storage/localDb"

import * as collectionStore from "./collectionStore"
import {
  addCollectionCard,
  buildDeck,
  createBinder,
  listCollectionEntries,
} from "./collectionStore"
import {
  buildDeckOwnershipIndex,
  computeDeckOwnership,
  computeDeckOwnershipViews,
  moveDeckCardsFromPlace,
  planDeckCollectionAdd,
  planDeckPlaceMoves,
  planDeckPull,
  restoreMovedPlaceCopies,
} from "./deckOwnership"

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

  it("plans all vs missing deck cards, keeping exact printings, foil-only finishes, and offline fallbacks", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "fdn-forest",
          cardId: "ora-forest",
          name: "Forest",
          nameNormalized: "forest",
          setCode: "fdn",
          collectorNumber: "281",
          finishes: ["nonfoil", "foil"],
          imageUrl: "https://example.test/fdn-forest.jpg",
        },
        {
          game: "mtg",
          printingId: "blb-forest",
          cardId: "ora-forest",
          name: "Forest",
          nameNormalized: "forest",
          setCode: "blb",
          collectorNumber: "378",
          finishes: ["nonfoil"],
        },
        {
          game: "mtg",
          printingId: "tdc-cmd",
          cardId: "ora-cmd",
          name: "Kotis, Sibsig Champion",
          nameNormalized: "kotis sibsig champion",
          setCode: "tdc",
          collectorNumber: "5",
          finishes: ["foil"],
        },
      ],
      "v1",
    )

    addCollectionCard({
      game: "mtg",
      cardId: "ora-forest",
      printingId: "fdn-forest",
      name: "Forest",
      setCode: "fdn",
      collectorNumber: "281",
      quantity: 2,
    })
    addCollectionCard({
      game: "mtg",
      cardId: "name:arcane signet",
      printingId: "scan:arcane signet",
      name: "Arcane Signet",
      setCode: "",
      collectorNumber: "",
      quantity: 1,
    })

    const deck = [
      { name: "Forest", quantity: 2, oracleId: "ora-forest", scryfallId: "fdn-forest" },
      { name: "Forest", quantity: 3, oracleId: "ora-forest", scryfallId: "blb-forest" },
      { name: "Kotis, Sibsig Champion", quantity: 1, oracleId: "ora-cmd", scryfallId: "tdc-cmd" },
      { name: "Arcane Signet", quantity: 2 },
      {
        name: "Brand New Precon Card",
        quantity: 1,
        oracleId: "ora-new",
        scryfallId: "tdc-999",
        imageUrl: "https://example.test/new.jpg",
      },
    ]

    const plan = planDeckCollectionAdd("mtg", deck)
    const ownership = computeDeckOwnership("mtg", deck)

    expect(plan.totalCards).toBe(ownership.totalCards)
    expect(plan.ownedCards).toBe(ownership.ownedCards)
    expect(plan.missingCards).toBe(ownership.missingCards)
    expect(plan.missingInputs.reduce((sum, item) => sum + (item.quantity ?? 1), 0)).toBe(
      plan.missingCards,
    )
    expect(plan.allInputs).toEqual([
      expect.objectContaining({
        cardId: "ora-forest",
        printingId: "fdn-forest",
        setCode: "fdn",
        collectorNumber: "281",
        finish: "nonfoil",
        quantity: 2,
        imageUrl: "https://example.test/fdn-forest.jpg",
      }),
      expect.objectContaining({
        cardId: "ora-forest",
        printingId: "blb-forest",
        setCode: "blb",
        collectorNumber: "378",
        finish: "nonfoil",
        quantity: 3,
      }),
      expect.objectContaining({
        cardId: "ora-cmd",
        printingId: "tdc-cmd",
        finish: "foil",
        quantity: 1,
      }),
      expect.objectContaining({
        cardId: "name:arcane signet",
        printingId: "deck:arcane signet",
        setCode: "",
        collectorNumber: "",
        quantity: 2,
      }),
      expect.objectContaining({
        cardId: "ora-new",
        printingId: "tdc-999",
        setCode: "",
        collectorNumber: "",
        quantity: 1,
        imageUrl: "https://example.test/new.jpg",
      }),
    ])
    expect(plan.missingInputs).toEqual([
      expect.objectContaining({ printingId: "blb-forest", quantity: 3 }),
      expect.objectContaining({ printingId: "tdc-cmd", finish: "foil", quantity: 1 }),
      expect.objectContaining({ cardId: "name:arcane signet", quantity: 1 }),
      expect.objectContaining({ cardId: "ora-new", printingId: "tdc-999", quantity: 1 }),
    ])
  })

  it("collects legacy name-keyed copies from both full and selected groupings when names differ across sections", () => {
    addCollectionCard({
      game: "mtg",
      cardId: "name:wear tear",
      printingId: "scan:wear-tear",
      name: "Wear // Tear",
      setCode: "",
      collectorNumber: "",
      quantity: 1,
    })

    const sideCard = { name: "Wear", oracleId: "ora-wear", quantity: 1, section: "sideboard" }
    const mainCard = { name: "Wear // Tear", oracleId: "ora-wear", quantity: 1 }
    const views = computeDeckOwnershipViews("mtg", [sideCard, mainCard], [mainCard])

    expect(views.selected.ownedCards).toBe(1)
    expect(views.selected.missingCards).toBe(0)
  })

  it("plans and moves copies out of a built deck place, preferring exact printing matches", () => {
    const binder = createBinder({ kind: "binder", name: "Trade", game: "mtg" })
    const exact = addCollectionCard({
      game: "mtg",
      cardId: "ora-bolt",
      printingId: "scry-bolt-a",
      name: "Lightning Bolt",
      setCode: "fdn",
      collectorNumber: "100",
      quantity: 2,
    })
    const alt = addCollectionCard({
      game: "mtg",
      cardId: "ora-bolt",
      printingId: "scry-bolt-b",
      name: "Lightning Bolt",
      setCode: "lea",
      collectorNumber: "161",
      quantity: 2,
    })
    buildDeck({ deckKey: "deck-key-1", name: "Burn", game: "mtg" }, [
      { id: exact.id, quantity: 2 },
      { id: alt.id, quantity: 1 },
    ])

    const cards = [
      {
        name: "Lightning Bolt",
        quantity: 2,
        oracleId: "ora-bolt",
        scryfallId: "scry-bolt-a",
      },
      {
        name: "Sol Ring",
        quantity: 1,
        oracleId: "ora-sol",
        scryfallId: "scry-sol",
      },
    ]

    expect(planDeckPlaceMoves("mtg", "unbuilt-deck", cards).totalCopies).toBe(0)
    const plan = planDeckPlaceMoves("mtg", "deck-key-1", cards)
    expect(plan.totalCopies).toBe(2)

    const moved = moveDeckCardsFromPlace("mtg", "deck-key-1", cards, binder.id)
    expect(moved).toBe(2)
    expect(listCollectionEntries({ game: "mtg", binderId: binder.id })).toEqual([
      expect.objectContaining({ printingId: "scry-bolt-a", quantity: 2 }),
    ])
    expect(listCollectionEntries({ game: "mtg", binderId: "deck-key-1" })).toEqual([
      expect.objectContaining({ printingId: "scry-bolt-b", quantity: 1 }),
    ])
  })

  it("allocates per selected printing before borrowing shortfall copies and supports rollback", () => {
    const binder = createBinder({ kind: "binder", name: "Binder", game: "mtg" })
    const printA = addCollectionCard({
      game: "mtg",
      cardId: "ora-bolt",
      printingId: "scry-bolt-a",
      name: "Lightning Bolt",
      setCode: "fdn",
      collectorNumber: "100",
      quantity: 4,
    })
    const printB = addCollectionCard({
      game: "mtg",
      cardId: "ora-bolt",
      printingId: "scry-bolt-b",
      name: "Lightning Bolt",
      setCode: "lea",
      collectorNumber: "161",
      quantity: 3,
    })
    buildDeck({ deckKey: "deck-print", name: "Burn", game: "mtg" }, [
      { id: printA.id, quantity: 4 },
      { id: printB.id, quantity: 3 },
    ])

    const selected = [
      { name: "Lightning Bolt", quantity: 1, oracleId: "ora-bolt", scryfallId: "scry-bolt-a" },
      { name: "Lightning Bolt", quantity: 3, oracleId: "ora-bolt", scryfallId: "scry-bolt-b" },
    ]
    const plan = planDeckPlaceMoves("mtg", "deck-print", selected)
    expect(plan.totalCopies).toBe(4)

    const moved = collectionStore.moveCollectionCopies(plan.moves, binder.id)
    expect(listCollectionEntries({ game: "mtg", binderId: binder.id })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ printingId: "scry-bolt-a", quantity: 1 }),
        expect.objectContaining({ printingId: "scry-bolt-b", quantity: 3 }),
      ]),
    )
    expect(listCollectionEntries({ game: "mtg", binderId: "deck-print" })).toEqual([
      expect.objectContaining({ printingId: "scry-bolt-a", quantity: 3 }),
    ])

    expect(restoreMovedPlaceCopies(moved)).toBe(true)
    expect(listCollectionEntries({ game: "mtg", binderId: binder.id })).toEqual([])
    expect(listCollectionEntries({ game: "mtg", binderId: "deck-print" })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ printingId: "scry-bolt-a", quantity: 4 }),
        expect.objectContaining({ printingId: "scry-bolt-b", quantity: 3 }),
      ]),
    )
  })

  it("rolls back an Unsorted move using exact entry ids without touching other binders", () => {
    const otherBinder = createBinder({ kind: "binder", name: "Trade", game: "mtg" })
    const inOtherBinder = addCollectionCard({
      game: "mtg",
      cardId: "ora-bolt",
      printingId: "scry-bolt-a",
      name: "Lightning Bolt",
      setCode: "fdn",
      collectorNumber: "100",
      quantity: 3,
      binderId: otherBinder.id,
    })
    const forDeck = addCollectionCard({
      game: "mtg",
      cardId: "ora-bolt",
      printingId: "scry-bolt-a",
      name: "Lightning Bolt",
      setCode: "fdn",
      collectorNumber: "100",
      quantity: 2,
      finish: "foil",
    })
    buildDeck({ deckKey: "deck-unsorted", name: "Burn", game: "mtg" }, [
      { id: forDeck.id, quantity: 2 },
    ])

    const plan = planDeckPlaceMoves("mtg", "deck-unsorted", [
      { name: "Lightning Bolt", quantity: 2, oracleId: "ora-bolt", scryfallId: "scry-bolt-a" },
    ])
    const moved = collectionStore.moveCollectionCopies(plan.moves, undefined)
    expect(moved).toEqual([
      expect.objectContaining({
        fromBinderId: "deck-unsorted",
        toBinderId: undefined,
        quantity: 2,
      }),
    ])
    expect(listCollectionEntries({ game: "mtg", binderId: "deck-unsorted" })).toEqual([])

    expect(restoreMovedPlaceCopies(moved)).toBe(true)
    expect(listCollectionEntries({ game: "mtg", binderId: otherBinder.id })).toEqual([
      expect.objectContaining({ id: inOtherBinder.id, quantity: 3 }),
    ])
    expect(listCollectionEntries({ game: "mtg", binderId: "deck-unsorted" })).toEqual([
      expect.objectContaining({ printingId: "scry-bolt-a", finish: "foil", quantity: 2 }),
    ])
    expect(
      listCollectionEntries({ game: "mtg" }).filter((entry) => entry.binderId === undefined),
    ).toEqual([])
  })

  it("refuses rollback and leaves other binders untouched when moved Unsorted copies are gone", () => {
    const otherBinder = createBinder({ kind: "binder", name: "Trade", game: "mtg" })
    const otherCopy = addCollectionCard({
      game: "mtg",
      cardId: "ora-bolt",
      printingId: "scry-bolt-a",
      name: "Lightning Bolt",
      setCode: "fdn",
      collectorNumber: "100",
      quantity: 4,
      binderId: otherBinder.id,
    })
    const deckCopy = addCollectionCard({
      game: "mtg",
      cardId: "ora-bolt",
      printingId: "scry-bolt-a",
      name: "Lightning Bolt",
      setCode: "fdn",
      collectorNumber: "100",
      quantity: 2,
    })
    buildDeck({ deckKey: "deck-missing", name: "Burn", game: "mtg" }, [
      { id: deckCopy.id, quantity: 2 },
    ])

    const plan = planDeckPlaceMoves("mtg", "deck-missing", [
      { name: "Lightning Bolt", quantity: 2, oracleId: "ora-bolt", scryfallId: "scry-bolt-a" },
    ])
    const moved = collectionStore.moveCollectionCopies(plan.moves, undefined)
    collectionStore.removeCollectionEntry(moved[0].targetEntryId)

    expect(restoreMovedPlaceCopies(moved)).toBe(false)
    expect(listCollectionEntries({ game: "mtg", binderId: otherBinder.id })).toEqual([
      expect.objectContaining({ id: otherCopy.id, quantity: 4 }),
    ])
    expect(listCollectionEntries({ game: "mtg", binderId: "deck-missing" })).toEqual([])
  })

  it("fills per-printing shortfall from other printings of the same card", () => {
    const printA = addCollectionCard({
      game: "mtg",
      cardId: "ora-bolt",
      printingId: "scry-bolt-a",
      name: "Lightning Bolt",
      setCode: "fdn",
      collectorNumber: "100",
      quantity: 4,
    })
    const printB = addCollectionCard({
      game: "mtg",
      cardId: "ora-bolt",
      printingId: "scry-bolt-b",
      name: "Lightning Bolt",
      setCode: "lea",
      collectorNumber: "161",
      quantity: 1,
    })
    buildDeck({ deckKey: "deck-shortfall", name: "Burn", game: "mtg" }, [
      { id: printA.id, quantity: 4 },
      { id: printB.id, quantity: 1 },
    ])

    const plan = planDeckPlaceMoves("mtg", "deck-shortfall", [
      { name: "Lightning Bolt", quantity: 1, oracleId: "ora-bolt", scryfallId: "scry-bolt-a" },
      { name: "Lightning Bolt", quantity: 3, oracleId: "ora-bolt", scryfallId: "scry-bolt-b" },
    ])
    expect(plan.totalCopies).toBe(4)
    const moved = collectionStore.moveCollectionCopies(plan.moves, undefined)
    expect(moved).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ quantity: 3 }),
        expect.objectContaining({ quantity: 1 }),
      ]),
    )
  })

  it("indexes deck ownership and deck-place copies without scanning the whole collection", () => {
    const bolt = addCollectionCard({
      game: "mtg",
      cardId: "ora-bolt",
      printingId: "scry-bolt",
      name: "Lightning Bolt",
      setCode: "fdn",
      collectorNumber: "100",
      quantity: 2,
    })
    buildDeck({ deckKey: "deck-idx", name: "Burn", game: "mtg" }, [{ id: bolt.id, quantity: 2 }])

    const cards = [
      { name: "Lightning Bolt", quantity: 2, oracleId: "ora-bolt", scryfallId: "scry-bolt" },
      { name: "Sol Ring", quantity: 1, oracleId: "ora-sol", scryfallId: "scry-sol" },
    ]
    const listSpy = jest.spyOn(collectionStore, "listCollectionEntries")
    const index = buildDeckOwnershipIndex("mtg", cards, "deck-idx")

    expect(listSpy).toHaveBeenCalledTimes(1)
    expect(listSpy).toHaveBeenCalledWith({ game: "mtg", binderId: "deck-idx" })
    listSpy.mockClear()

    expect(index.hasMissingForSelection([cards[0]])).toBe(false)
    expect(index.hasMissingForSelection([cards[1]])).toBe(true)
    expect(index.hasCopiesInDeckPlace([cards[0]])).toBe(true)
    expect(index.hasCopiesInDeckPlace([cards[1]])).toBe(false)
    expect(listSpy).not.toHaveBeenCalled()
    listSpy.mockRestore()
  })

  it("replays moveDeckCardsFromPlace idempotently via SQLite transfer_receipts without moving extra copies", () => {
    const bolt = addCollectionCard({
      game: "mtg",
      cardId: "ora-bolt",
      printingId: "scry-bolt",
      name: "Lightning Bolt",
      setCode: "fdn",
      collectorNumber: "100",
      quantity: 2,
    })
    buildDeck({ deckKey: "deck-src", name: "Burn", game: "mtg" }, [{ id: bolt.id, quantity: 2 }])
    buildDeck({ deckKey: "deck-dst", name: "Jeskai", game: "mtg" }, [])

    const selected = [
      { name: "Lightning Bolt", quantity: 1, oracleId: "ora-bolt", scryfallId: "scry-bolt" },
    ]
    const first = moveDeckCardsFromPlace("mtg", "deck-src", selected, "deck-dst", 100, "op-phys-1")
    expect(first).toBe(1)
    expect(listCollectionEntries({ game: "mtg", binderId: "deck-src" })).toEqual([
      expect.objectContaining({ name: "Lightning Bolt", quantity: 1 }),
    ])
    expect(listCollectionEntries({ game: "mtg", binderId: "deck-dst" })).toEqual([
      expect.objectContaining({ name: "Lightning Bolt", quantity: 1 }),
    ])

    const replay = moveDeckCardsFromPlace("mtg", "deck-src", selected, "deck-dst", 200, "op-phys-1")
    expect(replay).toBe(1)
    expect(listCollectionEntries({ game: "mtg", binderId: "deck-src" })).toEqual([
      expect.objectContaining({ name: "Lightning Bolt", quantity: 1 }),
    ])
    expect(listCollectionEntries({ game: "mtg", binderId: "deck-dst" })).toEqual([
      expect.objectContaining({ name: "Lightning Bolt", quantity: 1 }),
    ])
  })

  it("replays moveCollectionCopies and restoreMovedPlaceCopies idempotently using operationId receipts", () => {
    const binder = createBinder({ kind: "binder", name: "Trade", game: "mtg" })
    const bolt = addCollectionCard({
      game: "mtg",
      cardId: "ora-bolt",
      printingId: "scry-bolt",
      name: "Lightning Bolt",
      setCode: "fdn",
      collectorNumber: "100",
      quantity: 2,
    })
    buildDeck({ deckKey: "deck-idemp", name: "Burn", game: "mtg" }, [{ id: bolt.id, quantity: 2 }])

    const plan = planDeckPlaceMoves("mtg", "deck-idemp", [
      { name: "Lightning Bolt", quantity: 1, oracleId: "ora-bolt", scryfallId: "scry-bolt" },
    ])
    const movedFirst = collectionStore.moveCollectionCopies(
      plan.moves,
      binder.id,
      100,
      "op-place-1",
    )
    const movedReplay = collectionStore.moveCollectionCopies(
      plan.moves,
      binder.id,
      200,
      "op-place-1",
    )
    expect(movedReplay).toEqual(movedFirst)
    expect(collectionStore.loadCollectionTransferReceipt("op-place-1")).toEqual(movedFirst)
    expect(listCollectionEntries({ game: "mtg", binderId: binder.id })).toEqual([
      expect.objectContaining({ name: "Lightning Bolt", quantity: 1 }),
    ])
    expect(listCollectionEntries({ game: "mtg", binderId: "deck-idemp" })).toEqual([
      expect.objectContaining({ name: "Lightning Bolt", quantity: 1 }),
    ])

    expect(restoreMovedPlaceCopies(movedFirst, 300, "op-place-revert-1")).toBe(true)
    expect(restoreMovedPlaceCopies(movedFirst, 400, "op-place-revert-1")).toBe(true)
    expect(listCollectionEntries({ game: "mtg", binderId: binder.id })).toEqual([])
    expect(listCollectionEntries({ game: "mtg", binderId: "deck-idemp" })).toEqual([
      expect.objectContaining({ name: "Lightning Bolt", quantity: 2 }),
    ])
  })

  it("marks added copies whose printing the deck never named", () => {
    const printing = (setCode: string) => ({
      game: "mtg",
      printingId: `${setCode}-opt`,
      cardId: "ora-opt",
      name: "Opt",
      nameNormalized: "opt",
      setCode,
      collectorNumber: "1",
      finishes: ["nonfoil"],
    })
    const added = (card: Partial<DeckCard>) =>
      planDeckCollectionAdd("mtg", [{ name: "Opt", quantity: 1, ...card }]).allInputs[0]
        .printingUnconfirmed

    catalogDb.replacePrintings("mtg", [printing("fdn"), printing("xln")], "v1")
    expect(added({})).toBe(true)
    expect(added({ oracleId: "ora-opt" })).toBe(true)
    expect(added({ scryfallId: "xln-opt" })).toBeUndefined()

    saveDeckScanIntent("list-deck", "list")
    saveDeckScanIntent("list-deck", "own")
    saveDeckScanIntent("own-deck", "own")
    const addedFrom = (deckKey: string, scryfallId = "xln-opt") =>
      planDeckCollectionAdd("mtg", [{ name: "Opt", quantity: 1, scryfallId }], deckKey).allInputs[0]
    expect(addedFrom("list-deck")).toMatchObject({
      printingId: "xln-opt",
      printingUnconfirmed: true,
    })
    expect(addedFrom("own-deck").printingUnconfirmed).toBeUndefined()
    expect(addedFrom("list-deck", "not-in-catalog").printingUnconfirmed).toBe(true)
    expect(addedFrom("own-deck", "not-in-catalog").printingUnconfirmed).toBeUndefined()

    catalogDb.replacePrintings("mtg", [printing("fdn")], "v2")
    expect(added({})).toBeUndefined()
    expect(addedFrom("list-deck", "fdn-opt").printingUnconfirmed).toBeUndefined()
  })
})
