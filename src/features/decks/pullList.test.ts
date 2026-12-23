import {
  buildPullListDeckChanges,
  buildToBuyPullListItems,
  clearPendingPullListDeckUpdates,
  flushPendingPullListAcks,
  flushPendingPullListDeckUpdates,
  formatPullListCopiesSummary,
  importPullListFinds,
  matchPullListScan,
  pendingPullListDeckUpdateCount,
  readPullListImportLedger,
  resolvePullListCollectionInputs,
  selectUnimportedCopies,
  unimportedPullListItems,
} from "./pullList"
import { summarizePulledCopies, type PullListItem } from "../../../convex/lib/pullLists"

describe("pullList helpers", () => {
  it("ignores offered items when matching scans and suggests same-name printing mismatches for replacement", () => {
    const items: PullListItem[] = [
      {
        id: "offer-1",
        name: "Sol Ring",
        quantity: 1,
        pulled: 1,
        offered: true,
        printingId: "cmm-410",
      },
      {
        id: "req-1",
        name: "Sol Ring",
        quantity: 1,
        pulled: 0,
        cardId: "oracle-sol-ring",
        printingId: "slc-100",
        setCode: "slc",
        collectorNumber: "100",
      },
    ]

    const mismatch = matchPullListScan(items, {
      name: "Sol Ring",
      cardId: "oracle-sol-ring",
      printingId: "cmm-410",
      setCode: "cmm",
      collectorNumber: "410",
    })
    expect(mismatch).toEqual({
      kind: "notFound",
      suggestedReplaceItem: items[1],
    })

    const exact = matchPullListScan(items, {
      name: "Sol Ring",
      cardId: "oracle-sol-ring",
      printingId: "slc-100",
      setCode: "slc",
      collectorNumber: "100",
    })
    expect(exact).toEqual({ kind: "match", item: items[1] })

    const unrelated = matchPullListScan(items, {
      name: "Arcane Signet",
      printingId: "cmm-367",
    })
    expect(unrelated).toEqual({ kind: "notFound" })
  })

  it("selects exact unimported copies across local and remote partial imports", () => {
    const item: PullListItem = {
      id: "bolt-1",
      name: "Lightning Bolt",
      quantity: 4,
      pulled: 4,
      pulledCopies: [
        { id: "c1", printingId: "fdn-1", finish: "foil" },
        { id: "c2", printingId: "fdn-2", finish: "nonfoil" },
        { id: "c3", printingId: "fdn-3", finish: "etched" },
      ],
    }

    const remaining = selectUnimportedCopies(item, 2, 2, new Set())
    expect(remaining.map((copy) => copy.id)).toEqual(["c2", "c3"])

    const afterLocal = selectUnimportedCopies(item, 2, 1, new Set(["c1"]))
    expect(afterLocal.map((copy) => copy.id)).toEqual(["c2", "c3"])
  })

  it("resolves exact scanned copies, replacements, and manual fallback into collection inputs", () => {
    const requested: PullListItem = {
      id: "req-bolt",
      name: "Lightning Bolt",
      quantity: 2,
      pulled: 2,
      cardId: "oracle-bolt",
      printingId: "fdn-123",
      setCode: "fdn",
      collectorNumber: "123",
      condition: "NM",
      pulledCopies: [
        {
          id: "copy-replace",
          name: "Chain Lightning",
          cardId: "oracle-chain",
          printingId: "dmr-113",
          setCode: "dmr",
          collectorNumber: "113",
          finish: "foil",
          condition: "LP",
          language: "ja",
          replacement: true,
        },
      ],
    }

    const inputs = resolvePullListCollectionInputs("mtg", [
      { item: requested, quantity: 2, copies: requested.pulledCopies },
    ])
    expect(inputs).toEqual([
      expect.objectContaining({
        game: "mtg",
        name: "Chain Lightning",
        cardId: "oracle-chain",
        printingId: "dmr-113",
        setCode: "dmr",
        collectorNumber: "113",
        finish: "foil",
        condition: "LP",
        language: "ja",
        quantity: 1,
      }),
      expect.objectContaining({
        game: "mtg",
        name: "Lightning Bolt",
        cardId: "oracle-bolt",
        printingId: "fdn-123",
        setCode: "fdn",
        collectorNumber: "123",
        condition: "NM",
        quantity: 1,
      }),
    ])
  })

  it("builds deck list update changes for replacements and offered additions only", () => {
    const boltCardId = "11111111-1111-4111-8111-111111111111"
    const boltPrintId = "22222222-2222-4222-8222-222222222222"
    const chainCardId = "33333333-3333-4333-8333-333333333333"
    const chainPrintId = "44444444-4444-4444-8444-444444444444"
    const signetCardId = "55555555-5555-4555-8555-555555555555"
    const signetPrintId = "66666666-6666-4666-8666-666666666666"
    const solCardId = "77777777-7777-4777-8777-777777777777"
    const solOldPrintId = "88888888-8888-4888-8888-888888888888"
    const solNewPrintId = "99999999-9999-4999-8999-999999999999"
    const requested: PullListItem = {
      id: "req-1",
      name: "Lightning Bolt",
      quantity: 2,
      pulled: 2,
      cardId: boltCardId,
      printingId: boltPrintId,
      pulledCopies: [
        {
          id: "c-match",
          name: "Lightning Bolt",
          cardId: boltCardId,
          printingId: boltPrintId,
        },
        {
          id: "c-replace",
          name: "Chain Lightning",
          cardId: chainCardId,
          printingId: chainPrintId,
          replacement: true,
        },
      ],
    }
    const offered: PullListItem = {
      id: "offer-1",
      name: "Arcane Signet",
      quantity: 1,
      pulled: 1,
      offered: true,
      cardId: signetCardId,
      printingId: signetPrintId,
      pulledCopies: [
        {
          id: "c-add",
          name: "Arcane Signet",
          cardId: signetCardId,
          printingId: signetPrintId,
        },
      ],
    }
    const sameNamePrintingSwap: PullListItem = {
      id: "req-2",
      name: "Sol Ring",
      quantity: 1,
      pulled: 1,
      cardId: solCardId,
      printingId: solOldPrintId,
      pulledCopies: [
        {
          id: "c-sol-swap",
          name: "Sol Ring",
          cardId: solCardId,
          printingId: solNewPrintId,
          replacement: true,
        },
      ],
    }

    const changes = buildPullListDeckChanges("mtg", [
      { item: requested, quantity: 2, copies: requested.pulledCopies },
      { item: offered, quantity: 1, copies: offered.pulledCopies },
      { item: sameNamePrintingSwap, quantity: 1, copies: sameNamePrintingSwap.pulledCopies },
    ])
    expect(changes).toEqual([
      {
        kind: "replace",
        name: "Chain Lightning",
        quantity: 1,
        cardId: chainCardId,
        printingId: chainPrintId,
        replacedName: "Lightning Bolt",
        replacedCardId: boltCardId,
        replacedPrintingId: boltPrintId,
      },
      {
        kind: "add",
        name: "Arcane Signet",
        quantity: 1,
        cardId: signetCardId,
        printingId: signetPrintId,
      },
      {
        kind: "replace",
        name: "Sol Ring",
        quantity: 1,
        cardId: solCardId,
        printingId: solNewPrintId,
        replacedName: "Sol Ring",
        replacedCardId: solCardId,
        replacedPrintingId: solOldPrintId,
      },
    ])
  })

  it("formats grouped pulled copy summaries cleanly", () => {
    const item: PullListItem = {
      id: "req-1",
      name: "Lightning Bolt",
      quantity: 3,
      pulled: 3,
      pulledCopies: [
        { id: "c1", setCode: "fdn", collectorNumber: "123", finish: "foil", condition: "NM" },
        { id: "c2", setCode: "fdn", collectorNumber: "123", finish: "foil", condition: "NM" },
        {
          id: "c3",
          name: "Chain Lightning",
          setCode: "dmr",
          collectorNumber: "113",
          finish: "nonfoil",
          condition: "LP",
          replacement: true,
        },
      ],
    }
    const summary = formatPullListCopiesSummary(item)
    expect(summary).toContain("2×")
    expect(summary).toContain("FDN")
    expect(summary).toContain("#123")
    expect(summary).toContain("Chain Lightning")
    expect(summary).toContain("DMR")
  })

  it("excludes server-claimed copyIds even after a later manual pull increment", () => {
    const item: PullListItem = {
      id: "bolt-manual",
      name: "Lightning Bolt",
      quantity: 2,
      pulled: 2,
      pulledCopies: [{ id: "c1", printingId: "fdn-1", finish: "foil" }],
    }
    const unimported = unimportedPullListItems(
      "token-copy-ids-test",
      [item],
      [{ itemId: "bolt-manual", quantity: 1, copyIds: ["c1"] }],
    )
    expect(unimported).toHaveLength(1)
    expect(unimported[0].quantity).toBe(1)
    expect(unimported[0].copies).toEqual([])
  })

  it("preserves updateDeckList across lost-response claim retries and reports skipped/not_found failures", async () => {
    const item: PullListItem = {
      id: "offer-retry",
      name: "Arcane Signet",
      quantity: 1,
      pulled: 1,
      offered: true,
      cardId: "11111111-1111-4111-8111-111111111111",
      printingId: "22222222-2222-4222-8222-222222222222",
      pulledCopies: [
        {
          id: "copy-offer-retry",
          name: "Arcane Signet",
          cardId: "11111111-1111-4111-8111-111111111111",
          printingId: "22222222-2222-4222-8222-222222222222",
          finish: "foil",
        },
      ],
    }
    const token = "token-lost-response-retry"
    let attempts = 0
    const claimImport = jest.fn(async ({ operationId }: { operationId: string }) => {
      attempts += 1
      if (attempts === 1) throw new Error("network lost")
      return {
        operationId,
        granted: [{ itemId: item.id, quantity: 1, copyIds: ["copy-offer-retry"] }],
        imported: [{ itemId: item.id, quantity: 1, copyIds: ["copy-offer-retry"] }],
      }
    })
    const applyDeckUpdates = jest.fn(async () => ({
      status: "updated" as const,
      appliedCount: 0,
      skippedCount: 1,
    }))

    await expect(
      importPullListFinds({
        token,
        title: "Retry Deck",
        game: "mtg",
        sourceDeckKey: "deck-retry",
        place: "deck",
        items: [item],
        selections: [{ item, quantity: 1, copies: item.pulledCopies }],
        claimImport,
        applyDeckUpdates,
        updateDeckList: true,
      }),
    ).rejects.toThrow("network lost")

    const retryResult = await importPullListFinds({
      token,
      title: "Retry Deck",
      game: "mtg",
      sourceDeckKey: "deck-retry",
      place: "deck",
      items: [item],
      selections: [],
      claimImport,
      applyDeckUpdates,
      updateDeckList: false,
    })

    expect(applyDeckUpdates).toHaveBeenCalledTimes(1)
    expect(retryResult.importedCount).toBe(1)
    expect(retryResult.deckUpdateFailed).toBe(true)
  })

  it("treats a server grant without copyIds as zero scanned copies so prior replacements are not re-applied", async () => {
    const item: PullListItem = {
      id: "bolt-second-device",
      name: "Lightning Bolt",
      quantity: 2,
      pulled: 2,
      cardId: "11111111-1111-4111-8111-111111111111",
      printingId: "22222222-2222-4222-8222-222222222222",
      pulledCopies: [
        {
          id: "c1-replace",
          name: "Chain Lightning",
          cardId: "55555555-5555-4555-8555-555555555555",
          printingId: "66666666-6666-4666-8666-666666666666",
          finish: "foil",
          replacement: true,
        },
      ],
    }
    const applyDeckUpdates = jest.fn(async () => ({
      status: "updated" as const,
      appliedCount: 1,
      skippedCount: 0,
    }))
    const claimImport = jest.fn(async ({ operationId }: { operationId: string }) => ({
      operationId,
      granted: [{ itemId: item.id, quantity: 1 }],
      imported: [{ itemId: item.id, quantity: 2, copyIds: ["c1-replace"] }],
    }))

    const result = await importPullListFinds({
      token: "token-second-device-manual",
      title: "Second Device",
      game: "mtg",
      sourceDeckKey: "deck-second",
      place: "deck",
      items: [item],
      selections: [{ item, quantity: 1, copies: [] }],
      claimImport,
      applyDeckUpdates,
      updateDeckList: true,
    })

    expect(result.importedCount).toBe(1)
    expect(applyDeckUpdates).not.toHaveBeenCalled()
  })

  it("retains claimed copy snapshots on retry even if the scanned copy is removed before retrying", async () => {
    const replacementCopy = {
      id: "c-lost-replace",
      name: "Chain Lightning",
      cardId: "55555555-5555-4555-8555-555555555555",
      printingId: "66666666-6666-4666-8666-666666666666",
      finish: "foil",
      replacement: true,
    }
    const itemBeforeRetry: PullListItem = {
      id: "bolt-lost-claim",
      name: "Lightning Bolt",
      quantity: 1,
      pulled: 1,
      cardId: "11111111-1111-4111-8111-111111111111",
      printingId: "22222222-2222-4222-8222-222222222222",
      pulledCopies: [replacementCopy],
    }
    const itemAfterRemoval: PullListItem = {
      ...itemBeforeRetry,
      pulled: 0,
      pulledCopies: [],
    }
    let attempt = 0
    const claimImport = jest.fn(async ({ operationId }: { operationId: string }) => {
      attempt += 1
      if (attempt === 1) throw new Error("network lost")
      return {
        operationId,
        granted: [{ itemId: itemBeforeRetry.id, quantity: 1, copyIds: [replacementCopy.id] }],
        imported: [{ itemId: itemBeforeRetry.id, quantity: 1, copyIds: [replacementCopy.id] }],
      }
    })
    const applyDeckUpdates = jest.fn(async () => ({
      status: "updated" as const,
      appliedCount: 1,
      skippedCount: 0,
    }))

    await expect(
      importPullListFinds({
        token: "token-lost-claim-snapshot",
        title: "Lost Snapshot",
        game: "mtg",
        sourceDeckKey: "deck-lost-snap",
        place: "deck",
        items: [itemBeforeRetry],
        selections: [{ item: itemBeforeRetry, quantity: 1, copies: [replacementCopy] }],
        claimImport,
        applyDeckUpdates,
        updateDeckList: true,
      }),
    ).rejects.toThrow("network lost")

    const retryResult = await importPullListFinds({
      token: "token-lost-claim-snapshot",
      title: "Lost Snapshot",
      game: "mtg",
      sourceDeckKey: "deck-lost-snap",
      place: "deck",
      items: [itemAfterRemoval],
      selections: [],
      claimImport,
      applyDeckUpdates,
      updateDeckList: false,
    })

    expect(retryResult.importedCount).toBe(1)
    expect(retryResult.deckUpdatedCount).toBe(1)
    expect(retryResult.deckUpdateFailed).toBe(false)
    expect(applyDeckUpdates).toHaveBeenCalledTimes(1)
    expect(applyDeckUpdates).toHaveBeenCalledWith(
      expect.objectContaining({
        changes: [
          expect.objectContaining({
            kind: "replace",
            name: "Chain Lightning",
            replacedName: "Lightning Bolt",
          }),
        ],
      }),
    )
  })

  it("keeps unresolved authoritative copy IDs retryable instead of dropping or converting them", async () => {
    const token = "token-unresolved-copy"
    const item: PullListItem = {
      id: "bolt-unresolved",
      name: "Lightning Bolt",
      quantity: 1,
      pulled: 1,
      cardId: "11111111-1111-4111-8111-111111111111",
      printingId: "22222222-2222-4222-8222-222222222222",
      pulledCopies: [],
    }
    const claimImport = jest.fn(async ({ operationId }: { operationId: string }) => ({
      operationId,
      granted: [{ itemId: item.id, quantity: 1, copyIds: ["deleted-remote-copy"] }],
      imported: [{ itemId: item.id, quantity: 1, copyIds: ["deleted-remote-copy"] }],
    }))

    await expect(
      importPullListFinds({
        token,
        title: "Unresolved Copy",
        game: "mtg",
        sourceDeckKey: "deck-unresolved",
        place: "deck",
        items: [item],
        selections: [{ item, quantity: 1, copies: [] }],
        claimImport,
      }),
    ).rejects.toThrow("Missing pull list copy metadata")

    expect(readPullListImportLedger(token).pendingClaim).toBeDefined()
    expect(readPullListImportLedger(token).importedByItem[item.id]).toBeUndefined()
  })

  it("uses server grant copy snapshots when another scanner replaced a copy before claim", async () => {
    const token = "token-server-grant-snapshot"
    const itemBefore: PullListItem = {
      id: "bolt-concurrent",
      name: "Lightning Bolt",
      quantity: 1,
      pulled: 1,
      cardId: "11111111-1111-4111-8111-111111111111",
      printingId: "22222222-2222-4222-8222-222222222222",
      pulledCopies: [{ id: "c1-old", name: "Lightning Bolt", finish: "nonfoil" }],
    }
    const remoteCopy = {
      id: "c2-remote",
      name: "Chain Lightning",
      cardId: "55555555-5555-4555-8555-555555555555",
      printingId: "66666666-6666-4666-8666-666666666666",
      finish: "foil",
      replacement: true,
    }
    const claimImport = jest.fn(async ({ operationId }: { operationId: string }) => ({
      operationId,
      granted: [
        { itemId: itemBefore.id, quantity: 1, copyIds: ["c2-remote"], copies: [remoteCopy] },
      ],
      imported: [{ itemId: itemBefore.id, quantity: 1, copyIds: ["c2-remote"] }],
    }))
    const applyDeckUpdates = jest.fn(async () => ({
      status: "updated" as const,
      appliedCount: 1,
      skippedCount: 0,
    }))

    const result = await importPullListFinds({
      token,
      title: "Concurrent Scan",
      game: "mtg",
      sourceDeckKey: "deck-concurrent",
      place: "deck",
      items: [itemBefore],
      selections: [{ item: itemBefore, quantity: 1, copies: itemBefore.pulledCopies }],
      claimImport,
      applyDeckUpdates,
      updateDeckList: true,
    })

    expect(result.importedCount).toBe(1)
    expect(applyDeckUpdates).toHaveBeenCalledWith(
      expect.objectContaining({
        changes: [
          expect.objectContaining({
            kind: "replace",
            name: "Chain Lightning",
            replacedName: "Lightning Bolt",
          }),
        ],
      }),
    )
  })

  it("does not inherit item.printingId when a same-name copy supplies its own set or collector number", () => {
    const item: PullListItem = {
      id: "sol-ring-req",
      name: "Sol Ring",
      quantity: 1,
      pulled: 1,
      cardId: "11111111-1111-4111-8111-111111111111",
      printingId: "slc-100",
      setCode: "slc",
      collectorNumber: "100",
    }
    const inputs = resolvePullListCollectionInputs("mtg", [
      {
        item,
        quantity: 1,
        copies: [
          {
            id: "c-other-set",
            name: "Sol Ring",
            setCode: "cmm",
            collectorNumber: "410",
            finish: "foil",
          },
        ],
      },
    ])
    expect(inputs).toHaveLength(1)
    expect(inputs[0].printingId).not.toBe("slc-100")
    expect(inputs[0].setCode).toBe("cmm")
    expect(inputs[0].collectorNumber).toBe("410")
  })

  it("keeps distinct same-name replacement targets separate by replacedCardId", () => {
    const repCardId = "11111111-1111-4111-8111-111111111111"
    const repPrintId = "22222222-2222-4222-8222-222222222222"
    const changes = buildPullListDeckChanges("mtg", [
      {
        item: {
          id: "row-a",
          name: "Split Card",
          quantity: 1,
          pulled: 1,
          cardId: "card-a",
        },
        quantity: 1,
        copies: [
          {
            id: "rep-1",
            name: "Replacement",
            cardId: repCardId,
            printingId: repPrintId,
            replacement: true,
          },
        ],
      },
      {
        item: {
          id: "row-b",
          name: "Split Card",
          quantity: 1,
          pulled: 1,
          cardId: "card-b",
        },
        quantity: 1,
        copies: [
          {
            id: "rep-2",
            name: "Replacement",
            cardId: repCardId,
            printingId: repPrintId,
            replacement: true,
          },
        ],
      },
    ])
    expect(changes).toHaveLength(2)
    expect(changes.map((c) => c.replacedCardId).sort()).toEqual(["card-a", "card-b"])
  })

  it("persists pending deck updates across failures and not_found without blocking claim acks, and allows dropping them", async () => {
    const addedItem: PullListItem = {
      id: "offered-persist",
      name: "Pyroblast",
      quantity: 1,
      pulled: 1,
      offered: true,
      cardId: "77777777-7777-4777-8777-777777777777",
      printingId: "88888888-8888-4888-8888-888888888888",
      pulledCopies: [
        {
          id: "c-pyro-1",
          name: "Pyroblast",
          cardId: "77777777-7777-4777-8777-777777777777",
          printingId: "88888888-8888-4888-8888-888888888888",
          finish: "nonfoil",
        },
      ],
    }
    const token = "token-persist-deck-update"
    const claimImport = jest.fn(async ({ operationId }: { operationId: string }) => ({
      operationId,
      granted: [
        {
          itemId: addedItem.id,
          quantity: 1,
          copyIds: ["c-pyro-1"],
          copies: addedItem.pulledCopies,
        },
      ],
      imported: [{ itemId: addedItem.id, quantity: 1, copyIds: ["c-pyro-1"] }],
    }))
    const ackedOpIds: string[] = []
    const ackImport = jest.fn(async ({ operationId }: { operationId: string }) => {
      ackedOpIds.push(operationId)
      return null
    })
    let attempt = 0
    const seenOperationIds: (string | undefined)[] = []
    const applyDeckUpdates = jest.fn(async (args: { operationId?: string }) => {
      attempt += 1
      seenOperationIds.push(args.operationId)
      if (attempt === 1) throw new Error("connection dropped")
      if (attempt === 2) return { status: "not_found" as const, appliedCount: 0, skippedCount: 1 }
      return { status: "updated" as const, appliedCount: 1, skippedCount: 0 }
    })

    const first = await importPullListFinds({
      token,
      title: "Persist Deck Update",
      game: "mtg",
      sourceDeckKey: "deck-persist",
      place: "deck",
      items: [addedItem],
      selections: [{ item: addedItem, quantity: 1, copies: addedItem.pulledCopies }],
      claimImport,
      ackImport,
      applyDeckUpdates,
      updateDeckList: true,
    })

    const claimOpId = claimImport.mock.calls[0]?.[0]?.operationId
    expect(claimOpId).toBeTruthy()
    expect(first.importedCount).toBe(1)
    expect(first.deckUpdateFailed).toBe(true)
    expect(pendingPullListDeckUpdateCount(token)).toBe(1)
    expect(ackedOpIds).toEqual([claimOpId])

    const notFoundFlush = await flushPendingPullListDeckUpdates(token, applyDeckUpdates, ackImport)
    expect(notFoundFlush).toEqual({ updatedCount: 0, failed: true })
    expect(pendingPullListDeckUpdateCount(token)).toBe(1)
    expect(ackedOpIds).toEqual([claimOpId])

    const flushed = await flushPendingPullListDeckUpdates(token, applyDeckUpdates, ackImport)
    expect(flushed).toEqual({ updatedCount: 1, failed: false })
    expect(pendingPullListDeckUpdateCount(token)).toBe(0)
    expect(ackedOpIds).toEqual([claimOpId, `${claimOpId}:deck:0`])
    expect(seenOperationIds[0]).toBe(`${claimOpId}:deck:0`)
    expect(seenOperationIds[1]).toBe(seenOperationIds[0])
    expect(seenOperationIds[2]).toBe(seenOperationIds[0])
  })

  it("chunks >300 deck updates into server-sized batches and clears pending batches when dropped", async () => {
    const total = 305
    const items: PullListItem[] = Array.from({ length: total }, (_, idx) => {
      const hex = (idx + 1).toString(16).padStart(12, "0")
      const cardId = `11111111-1111-4111-8111-${hex}`
      const printingId = `22222222-2222-4222-8222-${hex}`
      return {
        id: `offer-chunk-${idx}`,
        name: `Chunk Card ${idx}`,
        quantity: 1,
        pulled: 1,
        offered: true,
        cardId,
        printingId,
        pulledCopies: [
          {
            id: `copy-chunk-${idx}`,
            name: `Chunk Card ${idx}`,
            cardId,
            printingId,
            finish: "nonfoil",
          },
        ],
      }
    })
    const token = "token-chunked-deck-updates"
    const claimImport = jest.fn(async ({ operationId }: { operationId: string }) => ({
      operationId,
      granted: items.map((item) => ({
        itemId: item.id,
        quantity: 1,
        copyIds: item.pulledCopies!.map((copy) => copy.id),
        copies: item.pulledCopies,
      })),
      imported: items.map((item) => ({
        itemId: item.id,
        quantity: 1,
        copyIds: item.pulledCopies!.map((copy) => copy.id),
      })),
    }))
    const ackedOpIds: string[] = []
    const ackImport = jest.fn(async ({ operationId }: { operationId: string }) => {
      ackedOpIds.push(operationId)
      return null
    })
    const batchesSeen: { operationId?: string; count: number }[] = []
    let failSecondChunkOnce = true
    const applyDeckUpdates = jest.fn(
      async (args: { operationId?: string; changes: readonly unknown[] }) => {
        batchesSeen.push({ operationId: args.operationId, count: args.changes.length })
        if (args.changes.length === 5 && failSecondChunkOnce) {
          failSecondChunkOnce = false
          throw new Error("transient failure on chunk 2")
        }
        return { status: "updated" as const, appliedCount: args.changes.length, skippedCount: 0 }
      },
    )

    const result = await importPullListFinds({
      token,
      title: "Large Pull List",
      game: "mtg",
      sourceDeckKey: "deck-chunked",
      place: "deck",
      items,
      selections: items.map((item) => ({ item, quantity: 1, copies: item.pulledCopies })),
      claimImport,
      ackImport,
      applyDeckUpdates,
      updateDeckList: true,
    })

    const parentOpId = claimImport.mock.calls[0]?.[0]?.operationId
    expect(parentOpId).toBeTruthy()
    expect(batchesSeen).toEqual([
      { operationId: `${parentOpId}:deck:0`, count: 300 },
      { operationId: `${parentOpId}:deck:1`, count: 5 },
    ])
    expect(result.deckUpdatedCount).toBe(300)
    expect(result.deckUpdateFailed).toBe(true)
    expect(pendingPullListDeckUpdateCount(token)).toBe(5)
    expect(ackedOpIds).toEqual([parentOpId, `${parentOpId}:deck:0`])

    clearPendingPullListDeckUpdates(token, ackImport)
    expect(pendingPullListDeckUpdateCount(token)).toBe(0)
    await Promise.resolve()
    expect(ackedOpIds).toEqual([parentOpId, `${parentOpId}:deck:0`, `${parentOpId}:deck:1`])
  })

  it("does not re-dispatch a deck batch that a concurrent flush already completed", async () => {
    const makeItem = (idx: number): PullListItem => ({
      id: `offer-conc-${idx}`,
      name: `Concurrent Card ${idx}`,
      quantity: 1,
      pulled: 1,
      offered: true,
      cardId: `33333333-3333-4333-8333-00000000000${idx}`,
      printingId: `44444444-4444-4444-8444-00000000000${idx}`,
      pulledCopies: [
        {
          id: `copy-conc-${idx}`,
          name: `Concurrent Card ${idx}`,
          cardId: `33333333-3333-4333-8333-00000000000${idx}`,
          printingId: `44444444-4444-4444-8444-00000000000${idx}`,
          finish: "nonfoil",
        },
      ],
    })
    const itemA = makeItem(1)
    const itemB = makeItem(2)
    const token = "token-concurrent-flush"
    const failOnce = jest.fn(async () => {
      throw new Error("offline")
    })
    for (const item of [itemA, itemB]) {
      await importPullListFinds({
        token,
        title: "Concurrent Flush",
        game: "mtg",
        sourceDeckKey: "deck-conc",
        place: "deck",
        items: [item],
        selections: [{ item, quantity: 1, copies: item.pulledCopies }],
        claimImport: async ({ operationId }) => ({
          operationId,
          granted: [
            {
              itemId: item.id,
              quantity: 1,
              copyIds: item.pulledCopies!.map((c) => c.id),
              copies: item.pulledCopies,
            },
          ],
          imported: [
            { itemId: item.id, quantity: 1, copyIds: item.pulledCopies!.map((c) => c.id) },
          ],
        }),
        applyDeckUpdates: failOnce,
        updateDeckList: true,
      })
    }
    expect(pendingPullListDeckUpdateCount(token)).toBe(2)

    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    let calls = 0
    const applyDeckUpdates = jest.fn(async () => {
      calls += 1
      if (calls === 1) await firstGate
      return { status: "updated" as const, appliedCount: 1, skippedCount: 0 }
    })

    const flushA = flushPendingPullListDeckUpdates(token, applyDeckUpdates)
    const flushB = flushPendingPullListDeckUpdates(token, applyDeckUpdates)
    releaseFirst()
    await Promise.all([flushA, flushB])

    expect(applyDeckUpdates).toHaveBeenCalledTimes(2)
    expect(pendingPullListDeckUpdateCount(token)).toBe(0)
  })

  it("keeps distinct synthetic printingIds per set/collector and preserves matching parent images", async () => {
    const item: PullListItem = {
      id: "row-printings",
      name: "Unlisted Promo",
      quantity: 3,
      pulled: 3,
      printingId: "promo-a",
      setCode: "prm",
      collectorNumber: "1",
      imageUrl: "https://img.example/promo-a.jpg",
      smallImageUrl: "https://img.example/promo-a-sm.jpg",
      pulledCopies: [
        {
          id: "c-match",
          name: "Unlisted Promo",
          printingId: "promo-a",
          setCode: "prm",
          collectorNumber: "1",
          finish: "nonfoil",
        },
        {
          id: "c-set-1",
          name: "Unlisted Promo",
          setCode: "alt",
          collectorNumber: "10",
          finish: "nonfoil",
        },
        {
          id: "c-set-2",
          name: "Unlisted Promo",
          setCode: "alt",
          collectorNumber: "11",
          finish: "nonfoil",
        },
      ],
    }
    const entries = resolvePullListCollectionInputs("mtg", [
      { item, quantity: 3, copies: item.pulledCopies },
    ])
    expect(entries).toHaveLength(3)
    const matched = entries.find((entry) => entry.printingId === "promo-a")
    expect(matched?.imageUrl).toBe("https://img.example/promo-a.jpg")
    expect(matched?.smallImageUrl).toBe("https://img.example/promo-a-sm.jpg")

    const alt10 = entries.find((entry) => entry.collectorNumber === "10")
    const alt11 = entries.find((entry) => entry.collectorNumber === "11")
    expect(alt10?.printingId).toBe("name:unlisted promo:alt:10")
    expect(alt11?.printingId).toBe("name:unlisted promo:alt:11")
    expect(alt10?.imageUrl).toBeUndefined()
    expect(alt11?.imageUrl).toBeUndefined()
  })

  it("shows a rescanned copy as unimported after the previously imported copy was removed", () => {
    const token = "token-client-rescan"
    const rescannedItem: PullListItem = {
      id: "bolt-1",
      name: "Lightning Bolt",
      quantity: 2,
      pulled: 1,
      pulledCopies: [{ id: "c-new", printingId: "2x2-1", finish: "foil" }],
    }
    const unimported = unimportedPullListItems(
      token,
      [rescannedItem],
      [{ itemId: "bolt-1", quantity: 2, copyTracked: true, copyIds: ["c-old"] }],
    )
    expect(unimported).toHaveLength(1)
    expect(unimported[0]?.quantity).toBe(1)
    expect(unimported[0]?.copies?.map((c) => c.id)).toEqual(["c-new"])
  })

  it("imports a viewer's replacement copy locally even when importedByItem already equals pulled", async () => {
    const token = "token-viewer-rescan"
    const originalItem: PullListItem = {
      id: "bolt-viewer",
      name: "Lightning Bolt",
      quantity: 2,
      pulled: 1,
      pulledCopies: [
        { id: "c-old", name: "Lightning Bolt", printingId: "lea-161", finish: "nonfoil" },
      ],
    }
    const first = await importPullListFinds({
      token,
      title: "Viewer Pulls",
      game: "mtg",
      place: "unsorted",
      items: [originalItem],
      selections: unimportedPullListItems(token, [originalItem]),
    })
    expect(first.importedCount).toBe(1)

    const replacedItem: PullListItem = {
      ...originalItem,
      pulled: 1,
      pulledCopies: [
        { id: "c-new", name: "Lightning Bolt", printingId: "2x2-117", finish: "foil" },
      ],
    }
    const unimported = unimportedPullListItems(token, [replacedItem])
    expect(unimported).toHaveLength(1)
    expect(unimported[0]?.copies?.map((c) => c.id)).toEqual(["c-new"])

    const second = await importPullListFinds({
      token,
      title: "Viewer Pulls",
      game: "mtg",
      place: "unsorted",
      items: [replacedItem],
      selections: unimported,
    })
    expect(second.importedCount).toBe(1)
    expect(unimportedPullListItems(token, [replacedItem])).toEqual([])
  })

  it("durably queues discarded in-flight deck update opIds for ack while deferring execution until settlement", async () => {
    const token = "token-discard-inflight-durable"
    const offeredItem: PullListItem = {
      id: "offer-ring",
      name: "Sol Ring",
      cardId: "11111111-1111-4111-8111-111111111111",
      printingId: "22222222-2222-4222-8222-222222222222",
      quantity: 1,
      pulled: 1,
      offered: true,
      pulledCopies: [
        {
          id: "ring-1",
          name: "Sol Ring",
          cardId: "11111111-1111-4111-8111-111111111111",
          printingId: "22222222-2222-4222-8222-222222222222",
          finish: "nonfoil",
        },
      ],
    }
    let resolveDeckUpdate!: (value: {
      status: "updated" | "not_found"
      appliedCount: number
      skippedCount: number
    }) => void
    const deckUpdatePromise = new Promise<{
      status: "updated" | "not_found"
      appliedCount: number
      skippedCount: number
    }>((resolve) => {
      resolveDeckUpdate = resolve
    })
    const acked: string[] = []
    const ackImport = async ({ operationId }: { operationId: string }) => {
      acked.push(operationId)
    }

    await importPullListFinds({
      token,
      title: "Durable Discard Pulls",
      game: "mtg",
      place: "unsorted",
      sourceDeckKey: "deck-durable-discard",
      items: [offeredItem],
      selections: [{ item: offeredItem, quantity: 1, copies: offeredItem.pulledCopies }],
      updateDeckList: true,
      applyDeckUpdates: async () => {
        throw new Error("offline")
      },
    })
    const pendingBatchOpId =
      readPullListImportLedger(token).pendingDeckUpdateBatches[0]?.operationId
    expect(pendingBatchOpId).toBeDefined()

    const flushTask = flushPendingPullListDeckUpdates(token, () => deckUpdatePromise, ackImport)
    clearPendingPullListDeckUpdates(token, ackImport)

    expect(readPullListImportLedger(token).pendingDeckUpdateBatches).toEqual([])
    expect(readPullListImportLedger(token).pendingAckOpIds).toContain(pendingBatchOpId)

    await flushPendingPullListAcks(token, ackImport)
    expect(acked).not.toContain(pendingBatchOpId)

    resolveDeckUpdate({ status: "updated", appliedCount: 1, skippedCount: 0 })
    await flushTask
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(acked).toContain(pendingBatchOpId)
    expect(readPullListImportLedger(token).pendingAckOpIds).not.toContain(pendingBatchOpId)
  })

  it("migrates legacy local ledger copy history so inferred copies are not offered again", async () => {
    const token = "token-legacy-local-migration"
    const { localCardDb } = require("@/storage/localDb") as typeof import("@/storage/localDb")
    const { currentCollectionScope } =
      require("@/features/collection/collectionStore") as typeof import("@/features/collection/collectionStore")
    localCardDb.setKv(
      `scryve.pullListImport.v1.${currentCollectionScope()}.${token}`,
      JSON.stringify({
        importedByItem: { "bolt-legacy": 1 },
        importedCopyIds: [],
        appliedOpIds: ["legacy-op-1"],
        pendingAckOpIds: [],
        pendingToBuyBatches: [],
        pendingDeckUpdateBatches: [],
      }),
    )

    const item: PullListItem = {
      id: "bolt-legacy",
      name: "Lightning Bolt",
      quantity: 2,
      pulled: 2,
      pulledCopies: [
        { id: "c1", name: "Lightning Bolt", printingId: "lea-161", finish: "nonfoil" },
        { id: "c2", name: "Lightning Bolt", printingId: "2x2-117", finish: "foil" },
      ],
    }

    const firstUnimported = unimportedPullListItems(token, [item])
    expect(firstUnimported).toHaveLength(1)
    expect(firstUnimported[0]?.quantity).toBe(1)
    expect(firstUnimported[0]?.copies?.map((c) => c.id)).toEqual(["c2"])

    const imported = await importPullListFinds({
      token,
      title: "Legacy Pulls",
      game: "mtg",
      place: "unsorted",
      items: [item],
      selections: firstUnimported,
    })
    expect(imported.importedCount).toBe(1)

    const ledgerAfter = readPullListImportLedger(token)
    expect(ledgerAfter.importedCopyIdsByItem?.["bolt-legacy"]?.sort()).toEqual(["c1", "c2"])
    expect(unimportedPullListItems(token, [item])).toEqual([])

    const recheckedManual: PullListItem = {
      ...item,
      pulled: 2,
      pulledCopies: [],
    }
    expect(unimportedPullListItems(token, [recheckedManual])).toEqual([])
  })

  it("does not inherit item.cardId when a same-name copy specifies a different printingId without cardId", () => {
    const item: PullListItem = {
      id: "pika-row",
      name: "Pikachu",
      quantity: 2,
      pulled: 2,
      cardId: "sv1-card-001",
      printingId: "sv1-print-001",
      pulledCopies: [
        {
          id: "c-other-print",
          name: "Pikachu",
          printingId: "sv2-print-062",
          finish: "nonfoil",
        },
        {
          id: "c-same-print",
          name: "Pikachu",
          printingId: "sv1-print-001",
          finish: "nonfoil",
        },
      ],
    }

    const inputs = resolvePullListCollectionInputs("pokemon", [
      { item, quantity: 2, copies: item.pulledCopies },
    ])
    const otherPrint = inputs.find((entry) => entry.printingId === "sv2-print-062")
    const samePrint = inputs.find((entry) => entry.printingId === "sv1-print-001")
    expect(otherPrint?.cardId).toBe("name:pikachu")
    expect(samePrint?.cardId).toBe("sv1-card-001")
  })

  it("includes corrected names directly in offered-copy summaries and guards offered cardId when printing differs", () => {
    const offeredItem: PullListItem = {
      id: "offer-multi",
      name: "Pikachu",
      quantity: 2,
      pulled: 2,
      offered: true,
      cardId: "sv1-card-001",
      printingId: "sv1-print-001",
      pulledCopies: [
        {
          id: "c-1",
          name: "Pikachu",
          printingId: "sv2-print-062",
          setCode: "sv2",
          collectorNumber: "62",
          finish: "nonfoil",
        },
        {
          id: "c-2",
          name: "Raichu",
          setCode: "sv1",
          collectorNumber: "64",
          finish: "foil",
        },
      ],
      copySummary: [
        { count: 1, setCode: "sv2", collectorNumber: "62", finish: "nonfoil" },
        { count: 1, name: "Raichu", setCode: "sv1", collectorNumber: "64", finish: "foil" },
      ],
    }

    const fromCopies = formatPullListCopiesSummary(offeredItem)
    expect(fromCopies).toContain("Raichu")
    expect(fromCopies).not.toContain("Replaced with")

    const summaryOnlyItem: PullListItem = { ...offeredItem, pulledCopies: undefined }
    const fromSummary = formatPullListCopiesSummary(summaryOnlyItem)
    expect(fromSummary).toBe(fromCopies)
    expect(formatPullListCopiesSummary(summaryOnlyItem, [])).toBe("")

    const deckChanges = buildPullListDeckChanges("pokemon", [
      { item: offeredItem, quantity: 2, copies: offeredItem.pulledCopies },
    ])
    const pikaChange = deckChanges.find((change) => change.printingId === "sv2-print-062")
    expect(pikaChange).toBeDefined()
    expect(pikaChange?.cardId).toBeUndefined()
  })

  it("retains skipped deck changes under a new operationId without replaying already-applied changes", async () => {
    const token = "pull-list-partial-skip-retry"
    const ringCardId = "11111111-1111-4111-8111-111111111111"
    const ringPrintId = "22222222-2222-4222-8222-222222222222"
    const signetCardId = "33333333-3333-4333-8333-333333333333"
    const signetPrintId = "44444444-4444-4444-8444-444444444444"
    const addChange = {
      kind: "add" as const,
      name: "Sol Ring",
      quantity: 1,
      cardId: ringCardId,
      printingId: ringPrintId,
    }
    const replaceChange = {
      kind: "replace" as const,
      name: "Arcane Signet",
      quantity: 1,
      cardId: signetCardId,
      printingId: signetPrintId,
      replacedName: "Missing Card",
    }
    const offeredItem: PullListItem = {
      id: "offer-add",
      name: "Sol Ring",
      quantity: 1,
      pulled: 1,
      offered: true,
      cardId: ringCardId,
      printingId: ringPrintId,
      pulledCopies: [
        {
          id: "c-add",
          name: "Sol Ring",
          cardId: ringCardId,
          printingId: ringPrintId,
          finish: "nonfoil",
        },
      ],
    }
    const replacedItem: PullListItem = {
      id: "req-replace",
      name: "Missing Card",
      quantity: 1,
      pulled: 1,
      pulledCopies: [
        {
          id: "c-rep",
          name: "Arcane Signet",
          cardId: signetCardId,
          printingId: signetPrintId,
          finish: "nonfoil",
          replacement: true,
        },
      ],
    }

    const appliedCalls: Array<{
      operationId?: string
      changes: Array<{ kind: string; name: string }>
    }> = []
    const ackedOps: string[] = []

    const firstImport = await importPullListFinds({
      token,
      title: "Partial Retry Pulls",
      game: "mtg",
      place: "unsorted",
      items: [offeredItem, replacedItem],
      selections: [
        { item: offeredItem, quantity: 1, copies: offeredItem.pulledCopies },
        { item: replacedItem, quantity: 1, copies: replacedItem.pulledCopies },
      ],
      claimImport: async ({ operationId }) => ({
        operationId,
        granted: [
          {
            itemId: offeredItem.id,
            quantity: 1,
            copyIds: ["c-add"],
            copies: offeredItem.pulledCopies,
          },
          {
            itemId: replacedItem.id,
            quantity: 1,
            copyIds: ["c-rep"],
            copies: replacedItem.pulledCopies,
          },
        ],
        imported: [
          { itemId: offeredItem.id, quantity: 1, copyIds: ["c-add"] },
          { itemId: replacedItem.id, quantity: 1, copyIds: ["c-rep"] },
        ],
      }),
      ackImport: async ({ operationId }) => {
        ackedOps.push(operationId)
      },
      updateDeckList: true,
      applyDeckUpdates: async ({ operationId, changes }) => {
        appliedCalls.push({
          operationId,
          changes: changes.map((c) => ({ kind: c.kind, name: c.name })),
        })
        return {
          status: "updated",
          appliedCount: 1,
          skippedCount: 1,
          skippedIndexes: [1],
        }
      },
    })

    expect(firstImport.deckUpdatedCount).toBe(1)
    expect(firstImport.deckUpdateFailed).toBe(true)
    expect(pendingPullListDeckUpdateCount(token)).toBe(1)

    const afterPartial = readPullListImportLedger(token)
    expect(afterPartial.pendingDeckUpdateBatches).toHaveLength(1)
    const retryBatch = afterPartial.pendingDeckUpdateBatches[0]
    expect(retryBatch.operationId).not.toBe(appliedCalls[0]?.operationId)
    expect(retryBatch.changes).toEqual([
      expect.objectContaining({
        kind: replaceChange.kind,
        name: replaceChange.name,
        replacedName: replaceChange.replacedName,
      }),
    ])
    expect(ackedOps).toContain(appliedCalls[0]?.operationId)

    const retryResult = await flushPendingPullListDeckUpdates(
      token,
      async ({ operationId, changes }) => {
        appliedCalls.push({
          operationId,
          changes: changes.map((c) => ({ kind: c.kind, name: c.name })),
        })
        return { status: "updated", appliedCount: changes.length, skippedCount: 0 }
      },
      async ({ operationId }) => {
        ackedOps.push(operationId)
      },
    )

    expect(retryResult).toEqual({ updatedCount: 1, failed: false })
    expect(pendingPullListDeckUpdateCount(token)).toBe(0)
    expect(appliedCalls).toHaveLength(2)
    expect(appliedCalls[0]?.changes).toEqual([
      { kind: addChange.kind, name: addChange.name },
      { kind: replaceChange.kind, name: replaceChange.name },
    ])
    expect(appliedCalls[1]?.changes).toEqual([
      { kind: replaceChange.kind, name: replaceChange.name },
    ])
    expect(appliedCalls[1]?.operationId).toBe(retryBatch.operationId)
    expect(ackedOps).toContain(retryBatch.operationId)
  })

  it("does not inherit item printing metadata when copy.cardId differs from item.cardId", () => {
    const item: PullListItem = {
      id: "same-name-diff-card",
      name: "Pikachu",
      quantity: 1,
      pulled: 1,
      cardId: "sv1-card-001",
      printingId: "sv1-print-001",
      setCode: "sv1",
      collectorNumber: "001",
      imageUrl: "https://example.com/sv1.png",
      smallImageUrl: "https://example.com/sv1-sm.png",
      pulledCopies: [
        {
          id: "c-diff-card",
          name: "Pikachu",
          cardId: "sv2-card-062",
          finish: "nonfoil",
        },
      ],
    }

    const [entry] = resolvePullListCollectionInputs("pokemon", [
      { item, quantity: 1, copies: item.pulledCopies },
    ])
    expect(entry.cardId).toBe("sv2-card-062")
    expect(entry.printingId).toBe("name:pikachu")
    expect(entry.setCode).toBe("")
    expect(entry.collectorNumber).toBe("")
    expect(entry.imageUrl).toBeUndefined()
    expect(entry.smallImageUrl).toBeUndefined()
  })

  it("omits ID-less untrusted MTG add and replace changes when catalog IDs are unavailable", () => {
    const untrustedOffered: PullListItem = {
      id: "offer-untrusted",
      name: "Unknown Symbol Card",
      quantity: 1,
      pulled: 1,
      offered: true,
      pulledCopies: [{ id: "c-add-untrusted", name: "Unknown Symbol Card", finish: "nonfoil" }],
    }
    const untrustedReplaced: PullListItem = {
      id: "req-untrusted-replace",
      name: "Lightning Bolt",
      quantity: 1,
      pulled: 1,
      pulledCopies: [
        {
          id: "c-rep-untrusted",
          name: "Unknown Replacement Card",
          finish: "nonfoil",
          replacement: true,
        },
      ],
    }
    expect(
      buildPullListDeckChanges("mtg", [
        { item: untrustedOffered, quantity: 1, copies: untrustedOffered.pulledCopies },
        { item: untrustedReplaced, quantity: 1, copies: untrustedReplaced.pulledCopies },
      ]),
    ).toEqual([])
  })

  it("renders the overflow indicator from copySummary when an item has five distinct copy groups", () => {
    const copies = [
      { id: "c1", setCode: "fdn", collectorNumber: "1", finish: "nonfoil" },
      { id: "c2", setCode: "dmr", collectorNumber: "2", finish: "foil" },
      { id: "c3", setCode: "cmm", collectorNumber: "3", finish: "nonfoil" },
      { id: "c4", setCode: "sld", collectorNumber: "4", finish: "etched" },
      { id: "c5", setCode: "lea", collectorNumber: "5", finish: "nonfoil" },
    ]
    const item: PullListItem = {
      id: "five-groups",
      name: "Lightning Bolt",
      quantity: 5,
      pulled: 5,
      copySummary: summarizePulledCopies(copies),
    }

    const formatted = formatPullListCopiesSummary(item)
    expect(formatted).toContain("FDN")
    expect(formatted).toContain("DMR")
    expect(formatted).toContain("CMM")
    expect(formatted).toContain("+2")
  })

  it("does not reject To-buy pull lists above 2000 total quantity when payload bytes fit", () => {
    const built = buildToBuyPullListItems("mtg", [
      { id: "tb-1", name: "Plains", quantity: 700, done: false, addedAt: 1 },
      { id: "tb-2", name: "Island", quantity: 700, done: false, addedAt: 2 },
      { id: "tb-3", name: "Swamp", quantity: 700, done: false, addedAt: 3 },
    ])
    expect(built.ok).toBe(true)
  })

  it("reports deckUpdateFailed when deck changes are discarded for lacking valid IDs", async () => {
    const token = "token-discarded-deck-change"
    const untrustedOffered: PullListItem = {
      id: "offer-no-id",
      name: "Unknown Symbol Card",
      quantity: 1,
      pulled: 1,
      offered: true,
      pulledCopies: [{ id: "copy-no-id", name: "Unknown Symbol Card", finish: "nonfoil" }],
    }
    const applyDeckUpdates = jest.fn(async () => ({
      status: "updated" as const,
      appliedCount: 0,
      skippedCount: 0,
    }))

    const result = await importPullListFinds({
      token,
      title: "Untrusted Offer Deck",
      game: "mtg",
      place: "unsorted",
      sourceDeckKey: "deck-discarded-id",
      items: [untrustedOffered],
      selections: [{ item: untrustedOffered, quantity: 1, copies: untrustedOffered.pulledCopies }],
      updateDeckList: true,
      applyDeckUpdates,
    })

    expect(result.importedCount).toBe(1)
    expect(result.deckUpdateFailed).toBe(true)
    expect(applyDeckUpdates).not.toHaveBeenCalled()
    expect(readPullListImportLedger(token).pendingDeckUpdateBatches).toEqual([])
  })

  it("preserves copy.cardId instead of substituting a different catalog cardId on name lookup", () => {
    const { catalogDb } = require("@/storage/catalogDb") as typeof import("@/storage/catalogDb")
    const spy = jest.spyOn(catalogDb, "findPrintingsByName").mockReturnValue([
      {
        game: "pokemon",
        printingId: "sv1-001-print",
        cardId: "sv1-001",
        name: "Pikachu",
        nameNormalized: "pikachu",
        setCode: "sv1",
        collectorNumber: "001",
        finishes: ["nonfoil"],
        rarity: "common",
      },
    ])
    try {
      const offered: PullListItem = {
        id: "offer-pika",
        name: "Pikachu",
        quantity: 1,
        pulled: 1,
        offered: true,
        pulledCopies: [{ id: "copy-pika", name: "Pikachu", cardId: "sv2-062", finish: "nonfoil" }],
      }
      expect(
        buildPullListDeckChanges("pokemon", [
          { item: offered, quantity: 1, copies: offered.pulledCopies },
        ]),
      ).toEqual([
        {
          kind: "add",
          name: "Pikachu",
          cardId: "sv2-062",
          quantity: 1,
        },
      ])
    } finally {
      spy.mockRestore()
    }
  })

  it("rejects unknown finish strings on pulled copies when resolving collection inputs", () => {
    const item: PullListItem = {
      id: "bolt-bad-finish",
      name: "Lightning Bolt",
      quantity: 1,
      pulled: 1,
      pulledCopies: [{ id: "copy-bad-finish", finish: "shiny" }],
    }
    const inputs = resolvePullListCollectionInputs("mtg", [
      { item, quantity: 1, copies: item.pulledCopies },
    ])
    expect(inputs).toHaveLength(1)
    expect(inputs[0]?.finish).toBe("nonfoil")
  })

  it("does not display an overflow label for a lone unlabeled copySummary group", () => {
    const item: PullListItem = {
      id: "unlabeled-copy",
      name: "Lightning Bolt",
      quantity: 1,
      pulled: 1,
      copySummary: [{ count: 1 }],
    }
    expect(formatPullListCopiesSummary(item)).toBe("")
  })

  it("does not inherit a parent Pokemon cardId for a different set/collector printing when catalog is unavailable", () => {
    const item: PullListItem = {
      id: "pika-sv1",
      name: "Pikachu",
      cardId: "sv1-001",
      printingId: "sv1-001",
      setCode: "sv1",
      collectorNumber: "001",
      quantity: 2,
      pulled: 2,
      pulledCopies: [
        { id: "pika-same", setCode: "sv1", collectorNumber: "001", finish: "nonfoil" },
        { id: "pika-other", setCode: "sv2", collectorNumber: "062", finish: "nonfoil" },
      ],
    }
    const inputs = resolvePullListCollectionInputs("pokemon", [
      { item, quantity: 2, copies: item.pulledCopies },
    ])
    expect(inputs).toHaveLength(2)
    expect(inputs[0]?.cardId).toBe("sv1-001")
    expect(inputs[1]?.cardId).toBe("name:pikachu:sv2:062")
    expect(inputs[1]?.printingId).toBe("name:pikachu:sv2:062")
  })

  it("treats renamed requested copies as replacements in deck changes even without replacement flag", () => {
    const item: PullListItem = {
      id: "req-bolt",
      name: "Lightning Bolt",
      cardId: "11111111-1111-4111-8111-111111111111",
      printingId: "22222222-2222-4222-8222-222222222222",
      quantity: 1,
      pulled: 1,
      pulledCopies: [
        {
          id: "copy-chain",
          name: "Chain Lightning",
          cardId: "33333333-3333-4333-8333-333333333333",
          printingId: "44444444-4444-4444-8444-444444444444",
          finish: "nonfoil",
        },
      ],
    }
    expect(
      buildPullListDeckChanges("mtg", [{ item, quantity: 1, copies: item.pulledCopies }]),
    ).toEqual([
      {
        kind: "replace",
        name: "Chain Lightning",
        quantity: 1,
        cardId: "33333333-3333-4333-8333-333333333333",
        printingId: "44444444-4444-4444-8444-444444444444",
        replacedName: "Lightning Bolt",
        replacedCardId: "11111111-1111-4111-8111-111111111111",
        replacedPrintingId: "22222222-2222-4222-8222-222222222222",
      },
    ])
  })
})
