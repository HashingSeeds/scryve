import { addCollectionCard } from "@/features/collection/collectionStore"
import { listToBuy } from "@/features/collection/toBuyStore"
import { catalogDb } from "@/storage/catalogDb"
import { localCardDb } from "@/storage/localDb"
import { storage } from "@/utils/storage"

import { MAX_CARD_COPIES, printingKey, type DeckCard } from "./deckCards"
import { editDeck, openDeckDraft } from "./deckDraft"
import {
  addSelectedCardsToToBuy,
  mergeCardsIntoTargetDeck,
  validMoveSections,
} from "./deckMultiSelect"

describe("deckMultiSelect", () => {
  beforeEach(() => {
    localCardDb.clearAll()
    catalogDb.clearAll()
    storage.clearAll()
  })

  describe("validMoveSections", () => {
    it("excludes identity sections and sections where all selected cards already live", () => {
      const mainBolt: DeckCard = {
        name: "Lightning Bolt",
        quantity: 4,
        scryfallId: "bolt",
        section: "main",
        board: "main",
      }
      const sideNegate: DeckCard = {
        name: "Negate",
        quantity: 2,
        scryfallId: "negate",
        section: "sideboard",
        board: "sideboard",
      }

      expect(validMoveSections("mtg", "commander", [mainBolt]).map((s) => s.id)).toEqual([
        "sideboard",
      ])
      expect(validMoveSections("mtg", "commander", [sideNegate]).map((s) => s.id)).toEqual(["main"])
      expect(
        validMoveSections("mtg", "commander", [mainBolt, sideNegate]).map((s) => s.id),
      ).toEqual(["main", "sideboard"])
    })

    it("excludes leader/hero/legend identity sections in other game systems", () => {
      const card: DeckCard = { name: "Nami", quantity: 4, cardId: "OP01-016", section: "main" }
      expect(validMoveSections("onepiece", "constructed", [card]).map((s) => s.id)).not.toContain(
        "leader",
      )
    })
  })

  describe("mergeCardsIntoTargetDeck", () => {
    it("merges matching printings, strips commanderColor, and normalizes invalid sections to main", () => {
      const targetCards: DeckCard[] = [
        { name: "Sol Ring", quantity: 1, scryfallId: "sol", section: "main", board: "main" },
      ]
      const movingCards: DeckCard[] = [
        { name: "Sol Ring", quantity: 1, scryfallId: "sol", section: "main", board: "main" },
        {
          name: "Atraxa",
          quantity: 1,
          scryfallId: "atraxa",
          section: "commander",
          board: "commander",
          commanderColor: "W",
        },
        {
          name: "Swords to Plowshares",
          quantity: 2,
          scryfallId: "swords",
          section: "sideboard",
          board: "sideboard",
        },
      ]

      const result = mergeCardsIntoTargetDeck(targetCards, movingCards, {
        game: "mtg",
        format: "modern",
      })
      expect("cards" in result).toBe(true)
      if (!("cards" in result)) return
      expect(result.cards).toEqual([
        expect.objectContaining({ name: "Sol Ring", quantity: 2, section: "main", board: "main" }),
        expect.objectContaining({
          name: "Atraxa",
          quantity: 1,
          section: "main",
          board: "main",
          commanderColor: undefined,
        }),
        expect.objectContaining({
          name: "Swords to Plowshares",
          quantity: 2,
          section: "sideboard",
          board: "sideboard",
        }),
      ])
    })

    it("rejects merges that exceed MAX_CARD_COPIES", () => {
      const result = mergeCardsIntoTargetDeck(
        [{ name: "Forest", quantity: MAX_CARD_COPIES, scryfallId: "forest", section: "main" }],
        [{ name: "Forest", quantity: 1, scryfallId: "forest", section: "main" }],
        { game: "mtg", format: "modern" },
      )
      expect("error" in result).toBe(true)
    })
  })

  describe("addSelectedCardsToToBuy", () => {
    it("always adds the selected deck quantity regardless of ownership and deduplicates repeats", () => {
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
          retailCents: 250,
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
        quantity: 1,
      })
      addCollectionCard({
        game: "mtg",
        cardId: "ora-sol",
        printingId: "scry-sol",
        name: "Sol Ring",
        setCode: "cmm",
        collectorNumber: "410",
        quantity: 2,
      })

      const selected: DeckCard[] = [
        { name: "Lightning Bolt", quantity: 4, oracleId: "ora-bolt", scryfallId: "scry-bolt" },
        { name: "Sol Ring", quantity: 1, oracleId: "ora-sol", scryfallId: "scry-sol" },
      ]

      expect(addSelectedCardsToToBuy("mtg", selected)).toBe(5)
      expect(listToBuy("mtg")).toEqual([
        expect.objectContaining({
          name: "Lightning Bolt",
          printingId: "scry-bolt",
          cardId: "ora-bolt",
          setCode: "fdn",
          collectorNumber: "100",
          quantity: 4,
          priceCents: 250,
        }),
        expect.objectContaining({
          name: "Sol Ring",
          printingId: "scry-sol",
          cardId: "ora-sol",
          setCode: "cmm",
          collectorNumber: "410",
          quantity: 1,
          priceCents: 150,
        }),
      ])

      expect(addSelectedCardsToToBuy("mtg", selected)).toBe(0)
    })
  })

  describe("bulk deckDraft actions", () => {
    const bolt: DeckCard = {
      name: "Lightning Bolt",
      quantity: 4,
      scryfallId: "bolt",
      section: "main",
      board: "main",
    }
    const forest: DeckCard = {
      name: "Forest",
      quantity: 2,
      scryfallId: "forest",
      section: "main",
      board: "main",
    }
    const sideBolt: DeckCard = {
      name: "Lightning Bolt",
      quantity: 1,
      scryfallId: "bolt",
      section: "sideboard",
      board: "sideboard",
    }

    it("removeMany removes all selected keys and sets or skips undo", () => {
      const draft = openDeckDraft({ cards: [bolt, forest], note: "", fromCache: false })
      const withUndo = editDeck(
        draft,
        { type: "removeMany", keys: new Set([printingKey(bolt), printingKey(forest)]) },
        { game: "mtg", format: "modern", detailsFor: () => undefined },
      )
      expect("cards" in withUndo).toBe(true)
      if (!("cards" in withUndo)) return
      expect(withUndo.cards).toEqual([])
      expect(withUndo.undo?.cards).toEqual([bolt, forest])

      const withoutUndo = editDeck(
        draft,
        { type: "removeMany", keys: new Set([printingKey(bolt)]), undo: false },
        { game: "mtg", format: "modern", detailsFor: () => undefined },
      )
      expect("cards" in withoutUndo).toBe(true)
      if (!("cards" in withoutUndo)) return
      expect(withoutUndo.cards).toEqual([forest])
      expect(withoutUndo.undo).toBeUndefined()
    })

    it("moveMany moves entries to target section, merges duplicates, and ignores identity sections", () => {
      const draft = openDeckDraft({ cards: [bolt, forest, sideBolt], note: "", fromCache: false })
      const moved = editDeck(
        draft,
        {
          type: "moveMany",
          keys: new Set([printingKey(bolt), printingKey(forest)]),
          section: "sideboard",
        },
        { game: "mtg", format: "commander", detailsFor: () => undefined },
      )
      expect("cards" in moved).toBe(true)
      if (!("cards" in moved)) return
      expect(moved.cards).toEqual([
        expect.objectContaining({ name: "Lightning Bolt", quantity: 5, section: "sideboard" }),
        expect.objectContaining({ name: "Forest", quantity: 2, section: "sideboard" }),
      ])

      const blocked = editDeck(
        draft,
        { type: "moveMany", keys: new Set([printingKey(bolt)]), section: "commander" },
        { game: "mtg", format: "commander", detailsFor: () => undefined },
      )
      expect(blocked).toBe(draft)
    })
  })
})
