import { printingKey, type DeckCard } from "./deckCards"
import { editDeck } from "./deckDraft"
import {
  deckReplaceCandidates,
  deckScanSlot,
  moveExtraDeckScan,
  reapplyDeckScanListEffect,
  replaceExtraDeckScan,
  revertDeckScanListEffect,
  type DeckListMutator,
  type DeckScanEntry,
} from "./deckScanSlot"

const SECTIONS = ["commander", "main", "sideboard"]

function makeDeckStore(initial: DeckCard[], options?: { useReplace?: boolean }) {
  const useReplace = options?.useReplace ?? true
  let cards = initial.map((card) => ({ ...card }))
  const rules = { game: "mtg", format: "commander", detailsFor: () => undefined }
  const mutator: DeckListMutator<DeckCard> = {
    add(entry) {
      const next = editDeck({ cards }, { type: "add", card: entry }, rules)
      if ("error" in next) return next.error
      cards = next.cards
      return undefined
    },
    remove(entry) {
      const next = editDeck({ cards }, { type: "remove", card: entry }, rules)
      if (!("error" in next)) cards = next.cards
    },
    ...(useReplace
      ? {
          replace(previous, nextCard) {
            const next = editDeck({ cards }, { type: "replace", previous, next: nextCard }, rules)
            if ("error" in next) return next.error
            cards = next.cards
            return undefined
          },
        }
      : {}),
  }
  return {
    get cards() {
      return cards
    },
    mutator,
  }
}

function entryForSection(card: { name: string; scryfallId?: string }, section: string): DeckCard {
  return {
    name: card.name,
    scryfallId: card.scryfallId,
    section,
    quantity: 1,
  }
}

describe("deckScanSlot", () => {
  it("fills open slots in section order before marking scans as extra", () => {
    const cards: DeckCard[] = [
      { name: "Lightning Bolt", section: "main", quantity: 2 },
      { name: "Lightning Bolt", section: "sideboard", quantity: 1 },
    ]
    expect(
      deckScanSlot({
        cards,
        sections: SECTIONS,
        name: "Lightning Bolt",
        inPlace: 0,
        extra: "main",
      }),
    ).toEqual({ kind: "slot", section: "main", nth: 1, of: 2 })
    expect(
      deckScanSlot({
        cards,
        sections: SECTIONS,
        name: "Lightning Bolt",
        inPlace: 2,
        extra: "main",
      }),
    ).toEqual({ kind: "slot", section: "sideboard", nth: 1, of: 1 })
    expect(
      deckScanSlot({
        cards,
        sections: SECTIONS,
        name: "Lightning Bolt",
        inPlace: 3,
        extra: undefined,
      }),
    ).toEqual({ kind: "extra", section: undefined })
  })
})

describe("deckReplaceCandidates", () => {
  it("prioritizes unowned then partially missing then owned cards, excluding locked commander and scanned name", () => {
    const cards: DeckCard[] = [
      { name: "Atraxa, Praetors' Voice", section: "commander", quantity: 1 },
      { name: "Cultivate", section: "main", quantity: 1 },
      { name: "Ponder", section: "main", quantity: 4 },
      { name: "Arcane Signet", section: "main", quantity: 1 },
      { name: "Negate", section: "sideboard", quantity: 1 },
      { name: "Lightning Bolt", section: "main", quantity: 1 },
      { name: "Zero Copy", section: "main", quantity: 0 },
    ]
    const placeEntries = [
      { name: "Cultivate", quantity: 1 },
      { name: "Ponder", quantity: 2 },
    ]

    const candidates = deckReplaceCandidates({
      cards,
      sections: SECTIONS,
      placeEntries,
      scannedName: "lightning bolt",
      lockedSection: "commander",
    })

    expect(
      candidates.map(({ card, section, owned, missing }) => ({
        name: card.name,
        section,
        owned,
        missing,
      })),
    ).toEqual([
      { name: "Arcane Signet", section: "main", owned: 0, missing: 1 },
      { name: "Negate", section: "sideboard", owned: 0, missing: 1 },
      { name: "Ponder", section: "main", owned: 2, missing: 2 },
      { name: "Cultivate", section: "main", owned: 1, missing: 0 },
    ])
  })

  it("allocates owned copies across sections in section order", () => {
    const cards: DeckCard[] = [
      { name: "Negate", section: "sideboard", quantity: 2 },
      { name: "Negate", section: "main", quantity: 2 },
    ]
    const placeEntries = [{ name: "Negate", quantity: 2 }]

    const candidates = deckReplaceCandidates({
      cards,
      sections: SECTIONS,
      placeEntries,
      scannedName: "Sol Ring",
    })

    expect(candidates.map(({ section, owned, missing }) => ({ section, owned, missing }))).toEqual([
      { section: "sideboard", owned: 0, missing: 2 },
      { section: "main", owned: 2, missing: 0 },
    ])
  })

  it("matches by cardId when useCardId is enabled", () => {
    const cards: DeckCard[] = [
      { name: "Monkey.D.Luffy", cardId: "OP01-001", section: "leader", quantity: 1 },
      { name: "Monkey.D.Luffy", cardId: "OP01-024", section: "main", quantity: 2 },
      { name: "Monkey.D.Luffy", cardId: "OP05-119", section: "main", quantity: 2 },
    ]
    const placeEntries = [{ name: "Monkey.D.Luffy", cardId: "OP05-119", quantity: 2 }]

    const candidates = deckReplaceCandidates({
      cards,
      sections: ["leader", "main"],
      placeEntries,
      scannedName: "Monkey.D.Luffy",
      scannedCardId: "OP01-024",
      lockedSection: "leader",
      useCardId: true,
    })

    expect(candidates).toHaveLength(1)
    expect(candidates[0].card.cardId).toBe("OP05-119")
    expect(candidates[0].owned).toBe(2)
    expect(candidates[0].missing).toBe(0)
  })

  it("allocates ID-backed copies before name-only copies when useCardId is enabled", () => {
    const mixedDeck: DeckCard[] = [
      { name: "Monkey.D.Luffy", section: "main", quantity: 1 },
      { name: "Monkey.D.Luffy", cardId: "OP01-001", section: "main", quantity: 1 },
    ]
    const mixed = deckReplaceCandidates({
      cards: mixedDeck,
      sections: ["main"],
      placeEntries: [{ name: "Monkey.D.Luffy", cardId: "OP01-001", quantity: 1 }],
      scannedName: "Nami",
      scannedCardId: "OP01-016",
      useCardId: true,
    })

    expect(mixed.map((c) => `${c.card.cardId ?? "name-only"}:${c.owned}/${c.needed}`)).toEqual([
      "name-only:0/1",
      "OP01-001:1/1",
    ])
  })
})

describe("replaceExtraDeckScan and moveExtraDeckScan", () => {
  it.each([true, false])(
    "replaces from box-only, switches replacement, and restores on move to box (useReplace=%s)",
    (useReplace) => {
      const store = makeDeckStore(
        [
          { name: "Arcane Signet", scryfallId: "signet", section: "main", quantity: 1 },
          { name: "Ponder", scryfallId: "ponder", section: "main", quantity: 4 },
          { name: "Negate", scryfallId: "negate", section: "sideboard", quantity: 1 },
        ],
        { useReplace },
      )
      const scannedCard = { name: "Sol Ring", scryfallId: "sol-ring" }
      let scan: DeckScanEntry<typeof scannedCard, DeckCard> = {
        copyId: "copy-1",
        slot: { kind: "extra", section: undefined },
        card: scannedCard,
      }

      const first = replaceExtraDeckScan({
        scan,
        targetCard: store.cards[0],
        entryForSection,
        mutator: store.mutator,
      })
      expect(first && !("error" in first)).toBe(true)
      if (!first || "error" in first) throw new Error("expected replacement")
      scan = first.scan
      expect(first.slot).toEqual({
        kind: "extra",
        section: "main",
        replaced: { name: "Arcane Signet", section: "main" },
      })
      expect(store.cards.map((c) => `${c.section}:${c.name}:${c.quantity}`)).toEqual([
        "main:Ponder:4",
        "sideboard:Negate:1",
        "main:Sol Ring:1",
      ])

      const second = replaceExtraDeckScan({
        scan,
        targetCard: store.cards.find((c) => c.name === "Ponder")!,
        entryForSection,
        mutator: store.mutator,
      })
      expect(second && !("error" in second)).toBe(true)
      if (!second || "error" in second) throw new Error("expected re-replacement")
      scan = second.scan
      expect(second.slot).toEqual({
        kind: "extra",
        section: "main",
        replaced: { name: "Ponder", section: "main" },
      })
      expect(store.cards.map((c) => `${c.section}:${c.name}:${c.quantity}`)).toEqual([
        "main:Ponder:3",
        "sideboard:Negate:1",
        "main:Sol Ring:1",
        "main:Arcane Signet:1",
      ])

      const third = replaceExtraDeckScan({
        scan,
        targetCard: store.cards.find((c) => c.name === "Negate")!,
        entryForSection,
        mutator: store.mutator,
      })
      expect(third && !("error" in third)).toBe(true)
      if (!third || "error" in third) throw new Error("expected cross-section re-replacement")
      scan = third.scan
      expect(third.slot).toEqual({
        kind: "extra",
        section: "sideboard",
        replaced: { name: "Negate", section: "sideboard" },
      })
      expect(store.cards.map((c) => `${c.section}:${c.name}:${c.quantity}`)).toEqual([
        "main:Ponder:4",
        "main:Arcane Signet:1",
        "sideboard:Sol Ring:1",
      ])

      const movedBox = moveExtraDeckScan({
        scan,
        nextSection: undefined,
        entryForSection,
        mutator: store.mutator,
      })
      expect(movedBox && !("error" in movedBox)).toBe(true)
      if (!movedBox || "error" in movedBox) throw new Error("expected move to box")
      expect(movedBox.slot).toEqual({ kind: "extra", section: undefined })
      expect(movedBox.scan.entry).toBeUndefined()
      expect(movedBox.scan.replaced).toBeUndefined()
      expect(store.cards.map((c) => `${c.section}:${c.name}:${c.quantity}`)).toEqual([
        "main:Ponder:4",
        "main:Arcane Signet:1",
        "sideboard:Negate:1",
      ])
    },
  )

  it("replaces cleanly when extra scan was already added to the same or another section", () => {
    const store = makeDeckStore([
      { name: "Sol Ring", scryfallId: "sol-ring", section: "main", quantity: 1 },
      { name: "Arcane Signet", scryfallId: "signet", section: "main", quantity: 1 },
      { name: "Negate", scryfallId: "negate", section: "sideboard", quantity: 1 },
    ])
    const scannedCard = { name: "Sol Ring", scryfallId: "sol-ring" }
    const sameSectionScan: DeckScanEntry<typeof scannedCard, DeckCard> = {
      copyId: "copy-1",
      slot: { kind: "extra", section: "main" },
      card: scannedCard,
      entry: entryForSection(scannedCard, "main"),
    }

    const replacedSame = replaceExtraDeckScan({
      scan: sameSectionScan,
      targetCard: store.cards.find((c) => c.name === "Arcane Signet")!,
      entryForSection,
      mutator: store.mutator,
    })
    if (!replacedSame || "error" in replacedSame) throw new Error("expected replace")
    expect(store.cards.map((c) => `${c.section}:${c.name}:${c.quantity}`)).toEqual([
      "main:Sol Ring:1",
      "sideboard:Negate:1",
    ])

    const movedMain = moveExtraDeckScan({
      scan: replacedSame.scan,
      nextSection: "main",
      entryForSection,
      mutator: store.mutator,
    })
    if (!movedMain || "error" in movedMain) throw new Error("expected move to main")
    expect(movedMain.slot).toEqual({ kind: "extra", section: "main" })
    expect(movedMain.scan.replaced).toBeUndefined()
    expect(store.cards.map((c) => `${c.section}:${c.name}:${c.quantity}`)).toEqual([
      "main:Sol Ring:1",
      "sideboard:Negate:1",
      "main:Arcane Signet:1",
    ])

    const replacedCross = replaceExtraDeckScan({
      scan: movedMain.scan,
      targetCard: store.cards.find((c) => c.name === "Negate")!,
      entryForSection,
      mutator: store.mutator,
    })
    if (!replacedCross || "error" in replacedCross) {
      throw new Error("expected cross-section replace")
    }
    expect(store.cards.map((c) => `${c.section}:${c.name}:${c.quantity}`)).toEqual([
      "main:Arcane Signet:1",
      "sideboard:Sol Ring:1",
    ])

    const movedBackMain = moveExtraDeckScan({
      scan: replacedCross.scan,
      nextSection: "main",
      entryForSection,
      mutator: store.mutator,
    })
    if (!movedBackMain || "error" in movedBackMain) throw new Error("expected move to main")
    expect(store.cards.map((c) => `${c.section}:${c.name}:${c.quantity}`)).toEqual([
      "main:Arcane Signet:1",
      "main:Sol Ring:1",
      "sideboard:Negate:1",
    ])
  })

  it("leaves the deck unchanged when mutator reports an error", () => {
    const store = makeDeckStore([
      { name: "Arcane Signet", scryfallId: "signet", section: "main", quantity: 1 },
    ])
    const scannedCard = { name: "Sol Ring", scryfallId: "sol-ring" }
    const scan: DeckScanEntry<typeof scannedCard, DeckCard> = {
      copyId: "copy-1",
      slot: { kind: "extra", section: undefined },
      card: scannedCard,
    }

    const result = replaceExtraDeckScan({
      scan,
      targetCard: store.cards[0],
      entryForSection,
      mutator: {
        add: () => "Offline",
        remove: store.mutator.remove,
        replace: () => "Offline",
      },
    })
    expect(result).toEqual({ error: "Offline" })
    expect(store.cards.map((c) => `${c.section}:${c.name}:${c.quantity}`)).toEqual([
      "main:Arcane Signet:1",
    ])
  })

  it("excludes session-added copies from replacement targets so later edits to the earlier scan stay consistent", () => {
    const store = makeDeckStore([
      { name: "Ponder", scryfallId: "ponder", section: "main", quantity: 1 },
    ])
    const solRing = { name: "Sol Ring", scryfallId: "sol-ring" }
    const solEntry = entryForSection(solRing, "main")
    store.mutator.add(solEntry)
    const scanA: DeckScanEntry<typeof solRing, DeckCard> = {
      copyId: "copy-a",
      slot: { kind: "extra", section: "main" },
      card: solRing,
      entry: solEntry,
    }

    const targetsForB = deckReplaceCandidates({
      cards: store.cards,
      sections: ["main"],
      placeEntries: [],
      scannedName: "Arcane Signet",
      reservedEntries: [solEntry],
    })
    expect(targetsForB.map((c) => c.card.name)).toEqual(["Ponder"])

    const replaceResultA = replaceExtraDeckScan({
      scan: scanA,
      targetCard: targetsForB[0].card,
      entryForSection,
      mutator: store.mutator,
    })
    if (!replaceResultA || "error" in replaceResultA) throw new Error("expected A replacement")
    expect(store.cards.map((c) => `${c.section}:${c.name}:${c.quantity}`)).toEqual([
      "main:Sol Ring:1",
    ])
    expect(replaceResultA.slot).toEqual({
      kind: "extra",
      section: "main",
      replaced: { name: "Ponder", section: "main" },
    })

    const storeWithTwo = makeDeckStore([
      { name: "Sol Ring", scryfallId: "sol-ring", section: "main", quantity: 2 },
      { name: "Ponder", scryfallId: "ponder", section: "main", quantity: 1 },
    ])
    const targetsWithSpare = deckReplaceCandidates({
      cards: storeWithTwo.cards,
      sections: ["main"],
      placeEntries: [],
      scannedName: "Arcane Signet",
      reservedEntries: [solEntry],
    })
    expect(targetsWithSpare.map((c) => c.card.name)).toEqual(["Ponder", "Sol Ring"])
  })
})

describe("revertDeckScanListEffect and reapplyDeckScanListEffect", () => {
  it("restores the replaced card on remove/wrong-card and reapplies the swap on undo", () => {
    const store = makeDeckStore([
      { name: "Arcane Signet", scryfallId: "signet", section: "main", quantity: 1 },
    ])
    const scannedCard = { name: "Sol Ring", scryfallId: "sol-ring" }
    const initialScan: DeckScanEntry<typeof scannedCard, DeckCard> = {
      copyId: "copy-1",
      slot: { kind: "extra", section: undefined },
      card: scannedCard,
    }

    const replaced = replaceExtraDeckScan({
      scan: initialScan,
      targetCard: store.cards[0],
      entryForSection,
      mutator: store.mutator,
    })
    if (!replaced || "error" in replaced) throw new Error("expected replacement")
    expect(store.cards.map((c) => c.name)).toEqual(["Sol Ring"])

    const reverted = revertDeckScanListEffect({
      entry: replaced.scan.entry,
      replaced: replaced.scan.replaced,
      mutator: store.mutator,
    })
    expect(reverted).toEqual({ restoredReplaced: true })
    expect(store.cards.map((c) => c.name)).toEqual(["Arcane Signet"])

    const reapplied = reapplyDeckScanListEffect({
      entry: replaced.scan.entry,
      replaced: replaced.scan.replaced,
      currentCards: store.cards,
      mutator: store.mutator,
    })
    expect(reapplied).toBe(true)
    expect(store.cards.map((c) => c.name)).toEqual(["Sol Ring"])
  })

  it("refuses undo when the replaced card is no longer present in the deck", () => {
    const store = makeDeckStore([])
    const entry: DeckCard = {
      name: "Sol Ring",
      scryfallId: "sol-ring",
      section: "main",
      quantity: 1,
    }
    const replaced: DeckCard = {
      name: "Arcane Signet",
      scryfallId: "signet",
      section: "main",
      quantity: 1,
    }
    const ok = reapplyDeckScanListEffect({
      entry,
      replaced,
      currentCards: store.cards,
      mutator: store.mutator,
    })
    expect(ok).toBe(false)
    expect(store.cards).toEqual([])
  })

  it("refuses undo when the only remaining copy of the replaced card is reserved by another scan", () => {
    const replaced: DeckCard = {
      name: "Ponder",
      scryfallId: "ponder",
      section: "main",
      quantity: 1,
    }
    const entry: DeckCard = {
      name: "Sol Ring",
      scryfallId: "sol-ring",
      section: "main",
      quantity: 1,
    }
    const store = makeDeckStore([replaced])
    const ok = reapplyDeckScanListEffect({
      entry,
      replaced,
      currentCards: store.cards,
      reservedEntries: [replaced],
      mutator: store.mutator,
    })
    expect(ok).toBe(false)
    expect(store.cards.map((c) => `${c.section}:${c.name}:${c.quantity}`)).toEqual([
      "main:Ponder:1",
    ])
  })

  it("still removes the scanned card when restoring the replaced card fails", () => {
    const store = makeDeckStore([
      { name: "Sol Ring", scryfallId: "sol-ring", section: "main", quantity: 1 },
    ])
    const entry = store.cards[0]
    const replaced: DeckCard = {
      name: "Arcane Signet",
      scryfallId: "signet",
      section: "main",
      quantity: 1,
    }
    const result = revertDeckScanListEffect({
      entry,
      replaced,
      mutator: {
        add: () => "Deck limit",
        remove: store.mutator.remove,
        replace: () => "Deck limit",
      },
    })
    expect(result).toEqual({ restoredReplaced: false })
    expect(store.cards).toEqual([])
    expect(printingKey(entry)).toBe("main:sol-ring")
  })
})
