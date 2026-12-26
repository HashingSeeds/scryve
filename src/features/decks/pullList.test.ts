import {
  listCollectionEntries,
  LOCAL_COLLECTION_SCOPE,
  setCollectionScope,
} from "@/features/collection/collectionStore"
import { clearGuestDecks, loadGuestDeck, saveGuestDeck } from "@/features/decks/guestDeck"
import { catalogDb } from "@/storage/catalogDb"
import { localCardDb } from "@/storage/localDb"

import {
  applyPullListDeckUpdates,
  formatPulledCopyLabel,
  importPullListFinds,
  matchPullListScan,
  planPullListDeckUpdates,
  readPullListImportLedger,
  resolvePullListCollectionInputs,
  singleReplacementName,
  summarizePulledCopies,
  unimportedPullListItems,
  type ClaimImportFn,
} from "./pullList"
import type { PullListItem } from "../../../convex/lib/pullLists"

jest.mock("expo-crypto", () => {
  let seq = 0
  return { randomUUID: () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}` }
})

const cmmSolRing = {
  game: "mtg",
  printingId: "cmm-410",
  cardId: "oracle-sol-ring",
  name: "Sol Ring",
  nameNormalized: "sol ring",
  setCode: "cmm",
  collectorNumber: "410",
  finishes: ["nonfoil", "foil", "etched"],
  imageUrl: "https://cards.scryfall.io/normal/cmm-410.jpg",
  smallImageUrl: "https://cards.scryfall.io/small/cmm-410.jpg",
}

const fdnSolRing = {
  game: "mtg",
  printingId: "fdn-259",
  cardId: "oracle-sol-ring",
  name: "Sol Ring",
  nameNormalized: "sol ring",
  setCode: "fdn",
  collectorNumber: "259",
  finishes: ["nonfoil", "foil"],
  imageUrl: "https://cards.scryfall.io/normal/fdn-259.jpg",
  smallImageUrl: "https://cards.scryfall.io/small/fdn-259.jpg",
}

const jaPikachu = {
  game: "pokemon-ja",
  printingId: "sv2a-025-ja",
  cardId: "card-pikachu",
  name: "ピカチュウ",
  nameNormalized: "ピカチュウ",
  setCode: "sv2a",
  collectorNumber: "025",
  finishes: ["nonfoil", "reverse_holo"],
  imageUrl: "https://images.scryve.test/sv2a-025-ja.jpg",
  smallImageUrl: "https://images.scryve.test/sv2a-025-ja-sm.jpg",
}

const dmrChainLightning = {
  game: "mtg",
  printingId: "dmr-113",
  cardId: "oracle-chain-lightning",
  name: "Chain Lightning",
  nameNormalized: "chain lightning",
  setCode: "dmr",
  collectorNumber: "113",
  finishes: ["nonfoil", "foil"],
  imageUrl: "https://cards.scryfall.io/normal/dmr-113.jpg",
  smallImageUrl: "https://cards.scryfall.io/small/dmr-113.jpg",
}

const twoXmBrainstorm = {
  game: "mtg",
  printingId: "2xm-44",
  cardId: "oracle-brainstorm",
  name: "Brainstorm",
  nameNormalized: "brainstorm",
  setCode: "2xm",
  collectorNumber: "44",
  finishes: ["nonfoil", "foil"],
  imageUrl: "https://cards.scryfall.io/normal/2xm-44.jpg",
  smallImageUrl: "https://cards.scryfall.io/small/2xm-44.jpg",
}

describe("pullList exact pulled copies", () => {
  beforeEach(() => {
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
    localCardDb.clearAll()
    clearGuestDecks()
    catalogDb.clearAll()
    catalogDb.replacePrintings(
      "mtg",
      [cmmSolRing, fdnSolRing, dmrChainLightning, twoXmBrainstorm],
      "v1",
    )
    catalogDb.replacePrintings("pokemon-ja", [jaPikachu], "v1")
  })

  afterEach(() => {
    setCollectionScope(LOCAL_COLLECTION_SCOPE)
  })

  it("resolves recorded pulledCopies with exact printing, finish, condition, and language while falling back for manual increments", () => {
    const item: PullListItem = {
      id: "item-sol",
      name: "Sol Ring",
      cardId: "oracle-sol-ring",
      printingId: "fdn-259",
      setCode: "fdn",
      collectorNumber: "259",
      quantity: 3,
      pulled: 3,
      pulledCopies: [
        {
          copyId: "copy-1",
          printingId: "cmm-410",
          setCode: "cmm",
          collectorNumber: "410",
          finish: "foil",
          condition: "LP",
          language: "de",
        },
        {
          copyId: "copy-2",
          printingId: "cmm-410",
          setCode: "cmm",
          collectorNumber: "410",
          finish: "etched",
          condition: "NM",
          language: "en",
        },
      ],
    }

    const inputs = resolvePullListCollectionInputs("mtg", [{ item, quantity: 3 }])
    expect(inputs).toHaveLength(3)
    expect(inputs[0]).toMatchObject({
      game: "mtg",
      cardId: "oracle-sol-ring",
      printingId: "cmm-410",
      setCode: "cmm",
      collectorNumber: "410",
      finish: "foil",
      condition: "LP",
      language: "de",
      quantity: 1,
    })
    expect(inputs[1]).toMatchObject({
      game: "mtg",
      printingId: "cmm-410",
      finish: "etched",
      condition: "NM",
      language: "en",
      quantity: 1,
    })
    expect(inputs[2]).toMatchObject({
      game: "mtg",
      printingId: "fdn-259",
      setCode: "fdn",
      collectorNumber: "259",
      finish: "nonfoil",
      quantity: 1,
    })
  })

  it.each([
    ["a name", {}, true],
    ["a set with two printings", { setCode: "cmm" }, true],
    ["a set and number", { setCode: "cmm", collectorNumber: "410" }, undefined],
    ["a set with one printing", { setCode: "fdn" }, undefined],
  ])("marks the printing unconfirmed when %s leaves a choice", (_, stated, unconfirmed) => {
    catalogDb.replacePrintings(
      "mtg",
      [cmmSolRing, { ...cmmSolRing, printingId: "cmm-703", collectorNumber: "703" }, fdnSolRing],
      "v2",
    )
    const row = { id: "sol", name: "Sol Ring", quantity: 1, pulled: 1 }
    const inputs = resolvePullListCollectionInputs("mtg", [
      { item: { ...row, ...stated }, quantity: 1 },
      { item: { ...row, pulledCopies: [{ copyId: "copy-1", ...stated }] }, quantity: 1 },
    ])
    expect(inputs.map((input) => input.printingUnconfirmed)).toEqual([unconfirmed, unconfirmed])
  })

  it("resolves legacy items without pulledCopies using the requested printing and nonfoil", () => {
    const legacyItem: PullListItem = {
      id: "legacy-1",
      name: "Sol Ring",
      cardId: "oracle-sol-ring",
      printingId: "fdn-259",
      setCode: "fdn",
      collectorNumber: "259",
      condition: "MP",
      quantity: 2,
      pulled: 2,
    }

    const inputs = resolvePullListCollectionInputs("mtg", [{ item: legacyItem, quantity: 2 }])
    expect(inputs).toEqual([
      expect.objectContaining({
        printingId: "fdn-259",
        finish: "nonfoil",
        condition: "MP",
        quantity: 2,
      }),
    ])
  })

  it("resolves localized Japanese Pokemon pulled copies against the localized catalog", () => {
    const item: PullListItem = {
      id: "poke-1",
      name: "Pikachu",
      cardId: "card-pikachu",
      quantity: 1,
      pulled: 1,
      pulledCopies: [
        {
          copyId: "ja-1",
          printingId: "sv2a-025-ja",
          setCode: "sv2a",
          collectorNumber: "025",
          finish: "reverse_holo",
          condition: "NM",
          language: "ja",
        },
      ],
    }

    const inputs = resolvePullListCollectionInputs("pokemon", [{ item, quantity: 1 }])
    expect(inputs).toEqual([
      expect.objectContaining({
        game: "pokemon",
        printingId: "sv2a-025-ja",
        finish: "reverse_holo",
        language: "ja",
        imageUrl: jaPikachu.imageUrl,
        quantity: 1,
      }),
    ])
  })

  it("imports incremental batches and mixed manual + scanned copies without duplicating earlier copies", async () => {
    const token = "a".repeat(43)
    const serverImported = new Map<string, number>()
    const claimImport: ClaimImportFn = async ({ operationId, requests }) => {
      const granted = []
      for (const req of requests) {
        const current = serverImported.get(req.itemId) ?? 0
        const delta = Math.max(0, req.upToPulled - current)
        if (delta > 0) {
          serverImported.set(req.itemId, current + delta)
          granted.push({ itemId: req.itemId, quantity: delta })
        }
      }
      return {
        operationId,
        granted,
        imported: [...serverImported.entries()].map(([itemId, quantity]) => ({ itemId, quantity })),
      }
    }

    const itemAfterManual: PullListItem = {
      id: "item-sol",
      name: "Sol Ring",
      cardId: "oracle-sol-ring",
      printingId: "fdn-259",
      setCode: "fdn",
      collectorNumber: "259",
      quantity: 3,
      pulled: 1,
    }
    const batch1 = unimportedPullListItems(token, [itemAfterManual], [])
    await importPullListFinds({
      token,
      title: "LGS Run",
      game: "mtg",
      place: "unsorted",
      items: [itemAfterManual],
      selections: batch1,
      claimImport,
    })

    const itemAfterScan: PullListItem = {
      ...itemAfterManual,
      pulled: 2,
      pulledCopies: [
        {
          copyId: "copy-foil",
          printingId: "cmm-410",
          setCode: "cmm",
          collectorNumber: "410",
          finish: "foil",
          condition: "LP",
          language: "en",
        },
      ],
    }
    const batch2 = unimportedPullListItems(
      token,
      [itemAfterScan],
      [{ itemId: "item-sol", quantity: 1 }],
    )
    expect(batch2).toHaveLength(1)
    expect(batch2[0].copies?.map((c) => c.copyId)).toEqual(["copy-foil"])

    await importPullListFinds({
      token,
      title: "LGS Run",
      game: "mtg",
      place: "unsorted",
      items: [itemAfterScan],
      selections: batch2,
      claimImport,
    })

    const itemAfterSecondManual: PullListItem = {
      ...itemAfterScan,
      pulled: 3,
    }
    const batch3 = unimportedPullListItems(
      token,
      [itemAfterSecondManual],
      [{ itemId: "item-sol", quantity: 2 }],
    )
    expect(batch3[0].copies).toBeUndefined()

    await importPullListFinds({
      token,
      title: "LGS Run",
      game: "mtg",
      place: "unsorted",
      items: [itemAfterSecondManual],
      selections: batch3,
      claimImport,
    })

    const entries = listCollectionEntries({ game: "mtg" })
    const fdnNonfoil = entries.find(
      (entry) => entry.printingId === "fdn-259" && entry.finish === "nonfoil",
    )
    const cmmFoil = entries.find(
      (entry) => entry.printingId === "cmm-410" && entry.finish === "foil",
    )
    expect(fdnNonfoil?.quantity).toBe(2)
    expect(cmmFoil?.quantity).toBe(1)
    expect(cmmFoil?.condition).toBe("LP")
  })

  it("skips copies already imported on another device across consecutive multi-device imports", async () => {
    const token = "b".repeat(43)
    const copy1 = {
      copyId: "c1",
      printingId: "fdn-259",
      setCode: "fdn",
      collectorNumber: "259",
      finish: "nonfoil",
    }
    const copy2 = {
      copyId: "c2",
      printingId: "cmm-410",
      setCode: "cmm",
      collectorNumber: "410",
      finish: "foil",
    }
    const copy3 = {
      copyId: "c3",
      printingId: "cmm-410",
      setCode: "cmm",
      collectorNumber: "410",
      finish: "etched",
    }

    const itemAtTwo: PullListItem = {
      id: "item-sol",
      name: "Sol Ring",
      cardId: "oracle-sol-ring",
      quantity: 3,
      pulled: 2,
      pulledCopies: [copy1, copy2],
    }
    const serverImportedAtTwo = [{ itemId: "item-sol", quantity: 1 }]
    const firstOnDeviceB = unimportedPullListItems(token, [itemAtTwo], serverImportedAtTwo)
    expect(firstOnDeviceB[0].copies?.map((c) => c.copyId)).toEqual(["c2"])

    await importPullListFinds({
      token,
      title: "Multi-device",
      game: "mtg",
      place: "unsorted",
      items: [itemAtTwo],
      selections: firstOnDeviceB,
      claimImport: async ({ operationId }) => ({
        operationId,
        granted: [{ itemId: "item-sol", quantity: 1 }],
        imported: [{ itemId: "item-sol", quantity: 2 }],
      }),
    })

    const itemAtThree: PullListItem = {
      ...itemAtTwo,
      pulled: 3,
      pulledCopies: [copy1, copy2, copy3],
    }
    const secondOnDeviceB = unimportedPullListItems(
      token,
      [itemAtThree],
      [{ itemId: "item-sol", quantity: 2 }],
    )
    expect(secondOnDeviceB[0].copies?.map((c) => c.copyId)).toEqual(["c3"])

    await importPullListFinds({
      token,
      title: "Multi-device",
      game: "mtg",
      place: "unsorted",
      items: [itemAtThree],
      selections: secondOnDeviceB,
      claimImport: async ({ operationId }) => ({
        operationId,
        granted: [{ itemId: "item-sol", quantity: 1 }],
        imported: [{ itemId: "item-sol", quantity: 3 }],
      }),
    })

    const entries = listCollectionEntries({ game: "mtg" })
    expect(entries).toHaveLength(2)
    expect(entries.map((entry) => [entry.printingId, entry.finish, entry.quantity])).toEqual(
      expect.arrayContaining([
        ["cmm-410", "foil", 1],
        ["cmm-410", "etched", 1],
      ]),
    )
  })

  it("marks other-item copies imported on another device when merging server counts during a separate item import", async () => {
    const token = "c".repeat(43)
    const x1 = {
      copyId: "x1",
      printingId: "fdn-259",
      setCode: "fdn",
      collectorNumber: "259",
      finish: "nonfoil",
    }
    const x2 = {
      copyId: "x2",
      printingId: "cmm-410",
      setCode: "cmm",
      collectorNumber: "410",
      finish: "foil",
    }
    const y1 = {
      copyId: "y1",
      printingId: "cmm-410",
      setCode: "cmm",
      collectorNumber: "410",
      finish: "etched",
    }
    const itemXInitial: PullListItem = {
      id: "item-x",
      name: "Sol Ring",
      cardId: "oracle-sol-ring",
      quantity: 2,
      pulled: 1,
      pulledCopies: [x1],
    }
    const itemY: PullListItem = {
      id: "item-y",
      name: "Sol Ring",
      cardId: "oracle-sol-ring",
      quantity: 1,
      pulled: 1,
      pulledCopies: [y1],
    }

    const batchY = unimportedPullListItems(
      token,
      [itemXInitial, itemY],
      [{ itemId: "item-x", quantity: 1 }],
    )
    expect(batchY.map((entry) => entry.item.id)).toEqual(["item-y"])

    await importPullListFinds({
      token,
      title: "Two-item multi-device",
      game: "mtg",
      place: "unsorted",
      items: [itemXInitial, itemY],
      selections: batchY,
      claimImport: async ({ operationId }) => ({
        operationId,
        granted: [{ itemId: "item-y", quantity: 1 }],
        imported: [
          { itemId: "item-x", quantity: 1 },
          { itemId: "item-y", quantity: 1 },
        ],
      }),
    })

    const itemXAfterSecondScan: PullListItem = {
      ...itemXInitial,
      pulled: 2,
      pulledCopies: [x1, x2],
    }
    const batchX = unimportedPullListItems(
      token,
      [itemXAfterSecondScan, itemY],
      [
        { itemId: "item-x", quantity: 1 },
        { itemId: "item-y", quantity: 1 },
      ],
    )
    expect(batchX).toHaveLength(1)
    expect(batchX[0].item.id).toBe("item-x")
    expect(batchX[0].copies?.map((copy) => copy.copyId)).toEqual(["x2"])

    await importPullListFinds({
      token,
      title: "Two-item multi-device",
      game: "mtg",
      place: "unsorted",
      items: [itemXAfterSecondScan, itemY],
      selections: batchX,
      claimImport: async ({ operationId }) => ({
        operationId,
        granted: [{ itemId: "item-x", quantity: 1 }],
        imported: [
          { itemId: "item-x", quantity: 2 },
          { itemId: "item-y", quantity: 1 },
        ],
      }),
    })

    const entries = listCollectionEntries({ game: "mtg" })
    expect(entries).toHaveLength(2)
    expect(entries.map((entry) => [entry.printingId, entry.finish, entry.quantity])).toEqual(
      expect.arrayContaining([
        ["cmm-410", "etched", 1],
        ["cmm-410", "foil", 1],
      ]),
    )
  })

  it("does not double-skip a third copy when retrying a pending claim after another device imported the first", async () => {
    const token = "pending-retry-third-copy"
    const copy1 = {
      copyId: "x1",
      printingId: "fdn-259",
      setCode: "fdn",
      collectorNumber: "259",
      finish: "nonfoil" as const,
      condition: "NM" as const,
    }
    const copy2 = {
      copyId: "x2",
      printingId: "cmm-410",
      setCode: "cmm",
      collectorNumber: "410",
      finish: "foil" as const,
      condition: "LP" as const,
    }
    const copy3 = {
      copyId: "x3",
      printingId: "cmm-410",
      setCode: "cmm",
      collectorNumber: "410",
      finish: "etched" as const,
      condition: "MP" as const,
    }
    const itemWithTwo: PullListItem = {
      id: "item-x",
      name: "Sol Ring",
      cardId: "card-sol-ring",
      printingId: "fdn-259",
      setCode: "fdn",
      collectorNumber: "259",
      quantity: 3,
      pulled: 2,
      pulledCopies: [copy1, copy2],
    }

    const firstSelections = unimportedPullListItems(
      token,
      [itemWithTwo],
      [{ itemId: "item-x", quantity: 1 }],
    )
    expect(firstSelections).toHaveLength(1)
    expect(firstSelections[0]?.copies?.map((copy) => copy.copyId)).toEqual(["x2"])

    await expect(
      importPullListFinds({
        token,
        title: "Retry third copy",
        game: "mtg",
        place: "unsorted",
        items: [itemWithTwo],
        selections: firstSelections,
        claimImport: async () => {
          throw new Error("connection dropped")
        },
      }),
    ).rejects.toThrow("connection dropped")

    const itemWithThree: PullListItem = {
      ...itemWithTwo,
      pulled: 3,
      pulledCopies: [copy1, copy2, copy3],
    }

    await importPullListFinds({
      token,
      title: "Retry third copy",
      game: "mtg",
      place: "unsorted",
      items: [itemWithThree],
      selections: [],
      claimImport: async ({ operationId }) => ({
        operationId,
        granted: [{ itemId: "item-x", quantity: 1 }],
        imported: [{ itemId: "item-x", quantity: 2 }],
      }),
    })

    const remainingSelections = unimportedPullListItems(
      token,
      [itemWithThree],
      [{ itemId: "item-x", quantity: 2 }],
    )
    expect(remainingSelections).toHaveLength(1)
    expect(remainingSelections[0]?.quantity).toBe(1)
    expect(remainingSelections[0]?.copies?.map((copy) => copy.copyId)).toEqual(["x3"])

    await importPullListFinds({
      token,
      title: "Retry third copy",
      game: "mtg",
      place: "unsorted",
      items: [itemWithThree],
      selections: remainingSelections,
      claimImport: async ({ operationId }) => ({
        operationId,
        granted: [{ itemId: "item-x", quantity: 1 }],
        imported: [{ itemId: "item-x", quantity: 3 }],
      }),
    })

    const entries = listCollectionEntries({ game: "mtg" })
    expect(entries).toHaveLength(2)
    expect(
      entries.map((entry) => [entry.printingId, entry.finish, entry.condition, entry.quantity]),
    ).toEqual(
      expect.arrayContaining([
        ["cmm-410", "foil", "LP", 1],
        ["cmm-410", "etched", "MP", 1],
      ]),
    )
  })

  it("imports the originally claimed copy when a replay returns a higher server total from another device", async () => {
    const token = "replay-with-later-device-import"
    const copy1 = {
      copyId: "x1",
      printingId: "cmm-410",
      setCode: "cmm",
      collectorNumber: "410",
      finish: "foil" as const,
      condition: "LP" as const,
    }
    const copy2 = {
      copyId: "x2",
      printingId: "cmm-410",
      setCode: "cmm",
      collectorNumber: "410",
      finish: "etched" as const,
      condition: "MP" as const,
    }
    const itemWithOne: PullListItem = {
      id: "item-x",
      name: "Sol Ring",
      cardId: "card-sol-ring",
      printingId: "fdn-259",
      setCode: "fdn",
      collectorNumber: "259",
      quantity: 2,
      pulled: 1,
      pulledCopies: [copy1],
    }

    const initialSelections = unimportedPullListItems(token, [itemWithOne], [])
    expect(initialSelections).toHaveLength(1)
    expect(initialSelections[0]?.copies?.map((copy) => copy.copyId)).toEqual(["x1"])

    await expect(
      importPullListFinds({
        token,
        title: "Replay claim",
        game: "mtg",
        place: "unsorted",
        items: [itemWithOne],
        selections: initialSelections,
        claimImport: async () => {
          throw new Error("connection dropped")
        },
      }),
    ).rejects.toThrow("connection dropped")

    const itemWithTwo: PullListItem = {
      ...itemWithOne,
      pulled: 2,
      pulledCopies: [copy1, copy2],
    }

    await importPullListFinds({
      token,
      title: "Replay claim",
      game: "mtg",
      place: "unsorted",
      items: [itemWithTwo],
      selections: [],
      claimImport: async ({ operationId }) => ({
        operationId,
        granted: [{ itemId: "item-x", quantity: 1 }],
        imported: [{ itemId: "item-x", quantity: 2 }],
      }),
    })

    const entries = listCollectionEntries({ game: "mtg" })
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      printingId: "cmm-410",
      finish: "foil",
      condition: "LP",
      quantity: 1,
    })
    expect(
      unimportedPullListItems(token, [itemWithTwo], [{ itemId: "item-x", quantity: 2 }]),
    ).toEqual([])
  })

  it("formats and groups pulled copy details cleanly", () => {
    expect(
      formatPulledCopyLabel({
        copyId: "1",
        setCode: "cmm",
        collectorNumber: "410",
        finish: "foil",
        condition: "LP",
        language: "ja",
      }),
    ).toContain("CMM")

    const grouped = summarizePulledCopies([
      { copyId: "1", setCode: "cmm", collectorNumber: "410", finish: "foil" },
      { copyId: "2", setCode: "cmm", collectorNumber: "410", finish: "foil" },
      { copyId: "3", setCode: "fdn", collectorNumber: "259", finish: "nonfoil" },
    ])
    expect(grouped).toContain("2×")
    expect(grouped).toContain("CMM")
    expect(grouped).toContain("FDN")
  })

  it("matches open same-card printing mismatches as sameCard and ignores offered items", () => {
    const specificSolRing: PullListItem = {
      id: "item-sol-cmm",
      name: "Sol Ring",
      cardId: "oracle-sol-ring",
      printingId: "cmm-410",
      setCode: "cmm",
      collectorNumber: "410",
      quantity: 1,
      pulled: 0,
    }
    const offeredBrainstorm: PullListItem = {
      id: "offered-1",
      name: "Brainstorm",
      cardId: "oracle-brainstorm",
      quantity: 1,
      pulled: 1,
      offered: true,
      pulledCopies: [
        {
          copyId: "off-1",
          printingId: "2xm-44",
          setCode: "2xm",
          collectorNumber: "44",
          finish: "foil",
        },
      ],
    }

    const mismatch = matchPullListScan([specificSolRing, offeredBrainstorm], {
      name: "Sol Ring",
      cardId: "oracle-sol-ring",
      printingId: "fdn-259",
      setCode: "fdn",
      collectorNumber: "259",
    })
    expect(mismatch).toEqual({ kind: "notFound", sameCard: specificSolRing })

    const rescanOffered = matchPullListScan([specificSolRing, offeredBrainstorm], {
      name: "Brainstorm",
      cardId: "oracle-brainstorm",
      printingId: "2xm-44",
      setCode: "2xm",
      collectorNumber: "44",
    })
    expect(rescanOffered).toEqual({ kind: "notFound" })
  })

  it("resolves replacement copies with the substitute card identity and offered items cleanly", () => {
    const replacedRow: PullListItem = {
      id: "item-bolt",
      name: "Lightning Bolt",
      cardId: "oracle-bolt",
      printingId: "fdn-123",
      setCode: "fdn",
      collectorNumber: "123",
      condition: "HP",
      imageUrl: "https://cards.scryfall.io/normal/bolt.jpg",
      quantity: 2,
      pulled: 2,
      pulledCopies: [
        {
          copyId: "rep-1",
          name: "Chain Lightning",
          cardId: "oracle-chain-lightning",
          printingId: "dmr-113",
          setCode: "dmr",
          collectorNumber: "113",
          finish: "foil",
          condition: "LP",
          language: "de",
          replacement: true,
        },
        {
          copyId: "rep-name-only",
          name: "Uncached Substitute",
          finish: "nonfoil",
          replacement: true,
        },
      ],
    }
    const offeredRow: PullListItem = {
      id: "offered-brainstorm",
      name: "Brainstorm",
      cardId: "oracle-brainstorm",
      quantity: 1,
      pulled: 1,
      offered: true,
      pulledCopies: [
        {
          copyId: "off-1",
          printingId: "2xm-44",
          setCode: "2xm",
          collectorNumber: "44",
          finish: "foil",
          condition: "NM",
          language: "en",
        },
      ],
    }

    const inputs = resolvePullListCollectionInputs("mtg", [
      { item: replacedRow, quantity: 2 },
      { item: offeredRow, quantity: 1 },
    ])
    expect(inputs).toHaveLength(3)
    expect(inputs[0]).toMatchObject({
      game: "mtg",
      name: "Chain Lightning",
      cardId: "oracle-chain-lightning",
      printingId: "dmr-113",
      setCode: "dmr",
      collectorNumber: "113",
      finish: "foil",
      condition: "LP",
      language: "de",
      imageUrl: dmrChainLightning.imageUrl,
      quantity: 1,
    })
    expect(inputs[1]).toMatchObject({
      game: "mtg",
      name: "Uncached Substitute",
      cardId: "name:uncached substitute",
      printingId: "name:uncached substitute",
      setCode: "",
      collectorNumber: "",
      finish: "nonfoil",
      quantity: 1,
    })
    expect(inputs[1].condition).toBeUndefined()
    expect(inputs[1].imageUrl).toBeUndefined()
    expect(inputs[2]).toMatchObject({
      game: "mtg",
      name: "Brainstorm",
      cardId: "oracle-brainstorm",
      printingId: "2xm-44",
      setCode: "2xm",
      collectorNumber: "44",
      finish: "foil",
      condition: "NM",
      language: "en",
      imageUrl: twoXmBrainstorm.imageUrl,
      quantity: 1,
    })

    expect(singleReplacementName([replacedRow.pulledCopies![0]], 1)).toBe("Chain Lightning")
    expect(singleReplacementName(replacedRow.pulledCopies, 2)).toBeUndefined()
    expect(
      summarizePulledCopies(replacedRow.pulledCopies!, {
        includeReplacementName: true,
        replacedCardName: "Lightning Bolt",
      }),
    ).toContain("Chain Lightning")
  })

  it("imports a granted offered item on pending claim retry even after the row is removed", async () => {
    const token = "pending-offered-removed"
    const offeredRow: PullListItem = {
      id: "offered-removed-1",
      name: "Brainstorm",
      cardId: "oracle-brainstorm",
      quantity: 1,
      pulled: 1,
      offered: true,
      pulledCopies: [
        {
          copyId: "off-removed-copy",
          printingId: "2xm-44",
          setCode: "2xm",
          collectorNumber: "44",
          finish: "foil",
          condition: "NM",
          language: "en",
        },
      ],
    }

    const selections = unimportedPullListItems(token, [offeredRow])
    await expect(
      importPullListFinds({
        token,
        title: "Offered recovery",
        game: "mtg",
        place: "unsorted",
        items: [offeredRow],
        selections,
        claimImport: async () => {
          throw new Error("connection dropped")
        },
      }),
    ).rejects.toThrow("connection dropped")

    expect(readPullListImportLedger(token).pendingClaim?.offeredItems).toHaveLength(1)

    const result = await importPullListFinds({
      token,
      title: "Offered recovery",
      game: "mtg",
      place: "unsorted",
      items: [],
      selections: [],
      claimImport: async ({ operationId }) => ({
        operationId,
        granted: [{ itemId: offeredRow.id, quantity: 1 }],
        imported: [{ itemId: offeredRow.id, quantity: 1 }],
      }),
    })

    expect(result.importedCount).toBe(1)
    expect(readPullListImportLedger(token).pendingClaim).toBeUndefined()
    const entries = listCollectionEntries({ game: "mtg" })
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      name: "Brainstorm",
      printingId: "2xm-44",
      finish: "foil",
      quantity: 1,
    })
  })

  it("plans swaps for different-card replacements and additions for offered items while ignoring same-card printing swaps", () => {
    const chainOracle = "33333333-3333-3333-3333-333333333331"
    const chainScryfall = "33333333-3333-3333-3333-333333333332"
    const brainstormOracle = "55555555-5555-5555-5555-555555555551"
    const brainstormScryfall = "55555555-5555-5555-5555-555555555552"
    catalogDb.replacePrintings(
      "mtg",
      [
        cmmSolRing,
        fdnSolRing,
        {
          ...dmrChainLightning,
          cardId: chainOracle,
          printingId: chainScryfall,
        },
        {
          ...twoXmBrainstorm,
          cardId: brainstormOracle,
          printingId: brainstormScryfall,
        },
      ],
      "v2",
    )

    const swappedBolt: PullListItem = {
      id: "item-bolt",
      name: "Lightning Bolt",
      cardId: "11111111-1111-1111-1111-111111111111",
      printingId: "11111111-1111-1111-1111-111111111112",
      quantity: 3,
      pulled: 3,
      pulledCopies: [
        {
          copyId: "rep-1",
          name: "Chain Lightning",
          cardId: chainOracle,
          printingId: chainScryfall,
          replacement: true,
        },
        {
          copyId: "rep-2",
          name: "Chain Lightning",
          cardId: chainOracle,
          printingId: chainScryfall,
          replacement: true,
        },
        {
          copyId: "normal-3",
          printingId: "11111111-1111-1111-1111-111111111112",
        },
      ],
    }
    const sameCardPrintingSwap: PullListItem = {
      id: "item-sol",
      name: "Sol Ring",
      cardId: "oracle-sol-ring",
      printingId: "fdn-259",
      quantity: 1,
      pulled: 1,
      pulledCopies: [
        {
          copyId: "sol-alt",
          name: "Sol Ring",
          cardId: "oracle-sol-ring",
          printingId: "cmm-410",
          replacement: true,
        },
      ],
    }
    const offeredBrainstorm: PullListItem = {
      id: "offered-1",
      name: "Brainstorm",
      cardId: brainstormOracle,
      quantity: 1,
      pulled: 1,
      offered: true,
      pulledCopies: [
        {
          copyId: "off-1",
          printingId: brainstormScryfall,
          finish: "foil",
        },
      ],
    }

    const plan = planPullListDeckUpdates("mtg", [
      { item: swappedBolt, quantity: 3, copies: swappedBolt.pulledCopies },
      { item: sameCardPrintingSwap, quantity: 1, copies: sameCardPrintingSwap.pulledCopies },
      { item: offeredBrainstorm, quantity: 1, copies: offeredBrainstorm.pulledCopies },
    ])

    expect(plan.swapCount).toBe(2)
    expect(plan.addCount).toBe(1)
    expect(plan.totalCount).toBe(3)
    expect(plan.updates).toEqual([
      {
        kind: "swap",
        replace: {
          name: "Lightning Bolt",
          cardId: "11111111-1111-1111-1111-111111111111",
          printingId: "11111111-1111-1111-1111-111111111112",
        },
        withCard: expect.objectContaining({
          name: "Chain Lightning",
          cardId: chainOracle,
          printingId: chainScryfall,
          oracleId: chainOracle,
          scryfallId: chainScryfall,
        }),
        quantity: 2,
      },
      {
        kind: "add",
        card: expect.objectContaining({
          name: "Brainstorm",
          cardId: brainstormOracle,
          printingId: brainstormScryfall,
          oracleId: brainstormOracle,
          scryfallId: brainstormScryfall,
        }),
        quantity: 1,
      },
    ])

    const alreadyImportedBatch = planPullListDeckUpdates("mtg", [
      { item: swappedBolt, quantity: 1 },
    ])
    expect(alreadyImportedBatch.totalCount).toBe(0)

    const pokemonSameNamePrinting = planPullListDeckUpdates("pokemon", [
      {
        item: {
          id: "req-ultra-ball",
          name: "Ultra Ball",
          cardId: "sv1-196",
          quantity: 1,
          pulled: 1,
          pulledCopies: [
            {
              copyId: "copy-ultra-alt",
              name: "Ultra Ball",
              cardId: "sv2-186",
              printingId: "sv2-186",
              replacement: true,
            },
          ],
        },
        quantity: 1,
      },
    ])
    expect(pokemonSameNamePrinting.totalCount).toBe(0)
  })

  it("applies deck updates to cloud decks first and falls back to local guest decks by sourceDeckKey", async () => {
    const boltOracle = "11111111-1111-1111-1111-111111111111"
    const boltScryfall = "11111111-1111-1111-1111-111111111112"
    const negateOracle = "22222222-2222-2222-2222-222222222221"
    const negateScryfall = "22222222-2222-2222-2222-222222222222"
    const chainOracle = "33333333-3333-3333-3333-333333333331"
    const chainScryfall = "33333333-3333-3333-3333-333333333332"
    const brainstormOracle = "55555555-5555-5555-5555-555555555551"
    const brainstormScryfall = "55555555-5555-5555-5555-555555555552"

    const localDeck = saveGuestDeck(
      {
        name: "Local Burn",
        format: "modern",
        game: "mtg",
        cards: [
          {
            name: "Lightning Bolt",
            cardId: boltOracle,
            printingId: boltScryfall,
            oracleId: boltOracle,
            scryfallId: boltScryfall,
            section: "main",
            board: "main",
            quantity: 2,
          },
          {
            name: "Negate",
            cardId: negateOracle,
            printingId: negateScryfall,
            oracleId: negateOracle,
            scryfallId: negateScryfall,
            section: "sideboard",
            board: "sideboard",
            quantity: 1,
          },
        ],
      },
      { deckKey: "local-burn-key" },
    )

    const cloudHandled = await applyPullListDeckUpdates({
      sourceDeckKey: "local-burn-key",
      game: "mtg",
      updates: [
        {
          kind: "add",
          card: {
            name: "Brainstorm",
            cardId: brainstormOracle,
            printingId: brainstormScryfall,
            oracleId: brainstormOracle,
            scryfallId: brainstormScryfall,
          },
          quantity: 1,
        },
      ],
      applyCloudDeckUpdates: async () => ({
        status: "updated",
        appliedCount: 1,
        skippedCount: 0,
      }),
    })
    expect(cloudHandled).toEqual({ status: "updated", appliedCount: 1, skippedCount: 0 })
    expect(loadGuestDeck(localDeck.localId)?.deck.cards).toHaveLength(2)

    const localFallback = await applyPullListDeckUpdates({
      sourceDeckKey: "local-burn-key",
      game: "mtg",
      updates: [
        {
          kind: "swap",
          replace: { name: "Negate", cardId: negateOracle },
          withCard: {
            name: "Chain Lightning",
            cardId: chainOracle,
            printingId: chainScryfall,
            oracleId: chainOracle,
            scryfallId: chainScryfall,
          },
          quantity: 1,
        },
        {
          kind: "swap",
          replace: { name: "Missing Card" },
          withCard: {
            name: "Chain Lightning",
            cardId: chainOracle,
            printingId: chainScryfall,
            oracleId: chainOracle,
            scryfallId: chainScryfall,
          },
          quantity: 1,
        },
        {
          kind: "add",
          card: {
            name: "Brainstorm",
            cardId: brainstormOracle,
            printingId: brainstormScryfall,
            oracleId: brainstormOracle,
            scryfallId: brainstormScryfall,
          },
          quantity: 1,
        },
      ],
      applyCloudDeckUpdates: async () => ({
        status: "not_found",
        appliedCount: 0,
        skippedCount: 3,
      }),
    })

    expect(localFallback).toEqual({ status: "updated", appliedCount: 2, skippedCount: 1 })
    const saved = loadGuestDeck(localDeck.localId)
    expect(
      saved?.deck.cards
        .map((card) => ({
          name: card.name,
          section: card.section,
          board: card.board,
          quantity: card.quantity,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    ).toEqual([
      { name: "Brainstorm", section: "main", board: "main", quantity: 1 },
      { name: "Chain Lightning", section: "sideboard", board: "sideboard", quantity: 1 },
      { name: "Lightning Bolt", section: "main", board: "main", quantity: 2 },
    ])

    const notFound = await applyPullListDeckUpdates({
      sourceDeckKey: "deleted-deck-key",
      game: "mtg",
      updates: [
        {
          kind: "add",
          card: { name: "Brainstorm", cardId: brainstormOracle, printingId: brainstormScryfall },
          quantity: 1,
        },
      ],
      applyCloudDeckUpdates: async () => ({
        status: "not_found",
        appliedCount: 0,
        skippedCount: 1,
      }),
    })
    expect(notFound).toEqual({ status: "not_found", appliedCount: 0, skippedCount: 1 })

    const skippedUnresolvedMagic = await applyPullListDeckUpdates({
      sourceDeckKey: "local-burn-key",
      game: "mtg",
      updates: [{ kind: "add", card: { name: "Unknown Promo Card" }, quantity: 1 }],
    })
    expect(skippedUnresolvedMagic).toEqual({
      status: "updated",
      appliedCount: 0,
      skippedCount: 1,
    })
    expect(loadGuestDeck(localDeck.localId)?.deck.cards).toHaveLength(3)
  })
})
