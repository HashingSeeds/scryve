import {
  buildPullListDeckChanges,
  formatPullListCopiesSummary,
  matchPullListScan,
  resolvePullListCollectionInputs,
  selectUnimportedCopies,
} from "./pullList"
import type { PullListItem } from "../../../convex/lib/pullLists"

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
    const requested: PullListItem = {
      id: "req-1",
      name: "Lightning Bolt",
      quantity: 2,
      pulled: 2,
      cardId: "oracle-bolt",
      printingId: "fdn-123",
      pulledCopies: [
        {
          id: "c-match",
          name: "Lightning Bolt",
          cardId: "oracle-bolt",
          printingId: "fdn-123",
        },
        {
          id: "c-replace",
          name: "Chain Lightning",
          cardId: "oracle-chain",
          printingId: "dmr-113",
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
      cardId: "oracle-signet",
      printingId: "cmm-367",
      pulledCopies: [
        {
          id: "c-add",
          name: "Arcane Signet",
          cardId: "oracle-signet",
          printingId: "cmm-367",
        },
      ],
    }
    const sameNamePrintingSwap: PullListItem = {
      id: "req-2",
      name: "Sol Ring",
      quantity: 1,
      pulled: 1,
      cardId: "oracle-sol",
      printingId: "slc-100",
      pulledCopies: [
        {
          id: "c-sol-swap",
          name: "Sol Ring",
          cardId: "oracle-sol",
          printingId: "cmm-410",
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
        cardId: "oracle-chain",
        printingId: "dmr-113",
        replacedName: "Lightning Bolt",
        replacedCardId: "oracle-bolt",
        replacedPrintingId: "fdn-123",
      },
      {
        kind: "add",
        name: "Arcane Signet",
        quantity: 1,
        cardId: "oracle-signet",
        printingId: "cmm-367",
      },
      {
        kind: "replace",
        name: "Sol Ring",
        quantity: 1,
        cardId: "oracle-sol",
        printingId: "cmm-410",
        replacedName: "Sol Ring",
        replacedCardId: "oracle-sol",
        replacedPrintingId: "slc-100",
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
})
