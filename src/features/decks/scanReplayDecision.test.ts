import { catalogDb } from "@/storage/catalogDb"

import { cardNameIndex, namesFromCardTop } from "./cardNameMatch"
import { cardScanSpec, type CollectorHint } from "./cardScan"
import { correctedListEntry } from "./correctedList"
import { judgeScanFrame } from "./scanFrame"
import { artRefutesCode, reconcileReadWithHint } from "./scanReconcile"
import { decideScan } from "./scanReplayDecision"
import { encodeFinishes, encodeRarity } from "../../../convex/lib/cardPricing"
import {
  resolveScannedPrinting,
  syncCatalogPrintingsAndPrices,
} from "../../features/collection/catalogSync"

jest.mock("../../../modules/card-text-reader", () => ({}))

const onepiecePack = {
  version: "v1",
  sets: { op01: "OP01: Romance Dawn" },
  rows: [
    [
      "tcg:1",
      "OP01-002",
      "Trafalgar Law",
      "op01",
      "OP01-002",
      encodeRarity("L"),
      encodeFinishes(["nonfoil"]),
      1,
      "",
    ],
    [
      "tcg:2",
      "OP01-024",
      "Monkey.D.Luffy",
      "op01",
      "OP01-024",
      encodeRarity("c"),
      encodeFinishes(["nonfoil"]),
      2,
      "",
    ],
    [
      "tcg:3",
      "OP01-024",
      "Monkey.D.Luffy",
      "op01",
      "OP01-024",
      encodeRarity("c"),
      encodeFinishes(["foil"]),
      3,
      "",
      "",
      "Parallel",
    ],
  ],
}
const pricesPack = {
  version: "v1",
  asOf: 1000,
  prices: { "tcg:1": [125], "tcg:2": [100], "tcg:3": [null, 450] },
}

async function loadCatalog() {
  const mockFetch = jest.fn(async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input.toString()
    if (url.includes("printings.json"))
      return new Response(JSON.stringify(onepiecePack), { status: 200 })
    if (url.includes("prices.json"))
      return new Response(JSON.stringify(pricesPack), { status: 200 })
    throw new Error(`unexpected url ${url}`)
  }) as unknown as typeof fetch
  await syncCatalogPrintingsAndPrices("onepiece", { fetcher: mockFetch, now: 1000, force: true })
}

it("keeps a valid code when two parallel prints tie on art", () => {
  const printing = { collectorNumber: "OP01-024", artHash: "ffffffffffffffff" }
  const parallel = { collectorNumber: "op01-024", artHash: "0c0c88b024267650" }
  expect(
    artRefutesCode({
      artHash: parallel.artHash,
      printing,
      alternates: [printing, parallel, parallel],
    }),
  ).toBe(false)
  expect(
    artRefutesCode({
      artHash: parallel.artHash,
      printing,
      alternates: [printing, { ...parallel, collectorNumber: "OP01-025" }],
    }),
  ).toBe(true)
})

function judge(
  name: string,
  hint: CollectorHint,
  options: {
    similarity?: number
    detected?: boolean
    peeking?: string[]
    pick?: "artHashSelected" | "signatureSelected"
  } = {},
) {
  const found = resolveScannedPrinting("onepiece", name, hint)
  const resolved = options.pick ? { ...found, [options.pick]: true } : found
  const judgment = judgeScanFrame({
    game: "onepiece",
    profile: "onepiece",
    frame: {
      frameHint: hint,
      rowsFromCardTop: [[name]],
      hasBottomLines: true,
      artHash: undefined,
      peeking: options.peeking ?? [],
      sublineSuspect: false,
    },
    match: { similarity: options.similarity ?? 1 },
    bottomHint: hint,
    lockedSet: "",
    resolved,
    detected: options.detected ?? true,
  })
  return { resolved, judgment }
}

describe("decideScan", () => {
  beforeEach(async () => {
    catalogDb.clearAll()
    await loadCatalog()
  })

  it("repairs a parsed but unknown code only with a corroborating title", () => {
    const lines = ["OPQ1-024"]
    const hint = cardScanSpec("onepiece").extractHint(lines)
    expect(hint.collectorNumber?.toUpperCase()).toBe("OPQ1-024")
    const recover = (name: string) =>
      reconcileReadWithHint("onepiece", { name, similarity: 1 }, hint, {
        profile: "onepiece",
        bottomLines: lines,
      }).recoveredHint
    expect(recover("Monkey.D.Luffy")?.collectorNumber?.toUpperCase()).toBe("OP01-024")
    expect(recover("Trafalgar Law")).toBeUndefined()
  })

  it("accepts an exact name plus a confirmed code, and names the printing", () => {
    const decision = decideScan({
      detected: true,
      read: { name: "Trafalgar Law", similarity: 1 },
      hintCollectorNumber: "OP01-002",
      ...judge("Trafalgar Law", { setCode: "op01", collectorNumber: "OP01-002" }),
    })
    expect(decision.decision).toBe("accept")
    expect(decision.identity).toBe("confirmed")
    expect(decision.printing).toBe("confirmed")
    expect(decision.printingId).toBe("tcg:1")
    expect(decision.basis).toBe("code")
  })

  it("leaves parallel printings that share a code ambiguous until art or a face signature picks one", () => {
    const parallel = decideScan({
      detected: true,
      read: { name: "Monkey.D.Luffy", similarity: 1 },
      hintCollectorNumber: "OP01-024",
      ...judge("Monkey.D.Luffy", { setCode: "op01", collectorNumber: "OP01-024" }),
    })
    expect(parallel.decision).toBe("accept")
    expect(parallel.identity).toBe("confirmed")
    expect(parallel.printing).toBe("ambiguous")
    expect(parallel.ambiguousPrintings).toEqual(["tcg:2", "tcg:3"])
    for (const pick of ["artHashSelected", "signatureSelected"] as const) {
      const picked = decideScan({
        detected: true,
        read: { name: "Monkey.D.Luffy", similarity: 1 },
        hintCollectorNumber: "OP01-024",
        ...judge("Monkey.D.Luffy", { setCode: "op01", collectorNumber: "OP01-024" }, { pick }),
      })
      expect(picked.printing).toBe("confirmed")
      expect(picked.ambiguousPrintings).toBeUndefined()
    }
  })

  it("keeps collector fallback and exact-name-only reads as candidates, like the two-frame vote", () => {
    const fallback = decideScan({
      detected: true,
      read: { name: "Trafalgar Law", similarity: 0.99 },
      usedCollectorFallback: true,
      hintCollectorNumber: "OP01-002",
      ...judge(
        "Trafalgar Law",
        { setCode: "op01", collectorNumber: "OP01-002" },
        { similarity: 0.99 },
      ),
    })
    expect(fallback.decision).toBe("candidate")
    expect(fallback.vote).toBe("eligible")
    expect(fallback.identity).toBe("confirmed")
    expect(fallback.printing).toBe("confirmed")
    expect(fallback.basis).toBe("fallback")
    const nameOnly = decideScan({
      detected: true,
      read: { name: "Trafalgar Law", similarity: 1 },
      ...judge("Trafalgar Law", {}),
    })
    expect(nameOnly.decision).toBe("candidate")
    expect(nameOnly.printing).toBe("default")
    const luffy = decideScan({
      detected: true,
      read: { name: "Monkey.D.Luffy", similarity: 1 },
      ...judge("Monkey.D.Luffy", {}),
    })
    expect(luffy.identity).toBe("confirmed")
    expect(luffy.printing).toBe("ambiguous")
  })

  it("stays a candidate when nothing was read, when the printing is unknown, and on approximate single-frame reads", () => {
    expect(decideScan({ detected: true }).reason).toBe("no name or collector read")
    expect(
      decideScan({
        detected: true,
        read: { name: "Trafalgar Law", similarity: 1 },
      }).reason,
    ).toBe("no catalog printing matched the read")
    const unpriced = decideScan({
      detected: true,
      read: { name: "Trafalgar Law", similarity: 1 },
      judgment: judge("Trafalgar Law", { setCode: "op01", collectorNumber: "OP01-002" }).judgment,
    })
    expect(unpriced).toMatchObject({ identity: "confirmed", printing: "none" })
    expect(
      decideScan({
        detected: true,
        read: { name: "Trafalgar Lw", similarity: 0.9 },
        hintCollectorNumber: "OP01-002",
        ...judge(
          "Trafalgar Law",
          { setCode: "op01", collectorNumber: "OP01-002" },
          { similarity: 0.9 },
        ),
      }).reason,
    ).toContain("vote-eligible")
  })

  it("reports no detection only when an outline-less frame read nothing", () => {
    const empty = decideScan({ detected: false })
    expect(empty.decision).toBe("no_detection")
    expect(empty.identity).toBe("none")
    const voteOnly = decideScan({
      detected: false,
      read: { name: "Trafalgar Law", similarity: 1 },
      hintCollectorNumber: "OP01-002",
      ...judge(
        "Trafalgar Law",
        { setCode: "op01", collectorNumber: "OP01-002" },
        { detected: false },
      ),
    })
    expect(voteOnly.decision).toBe("candidate")
    expect(voteOnly.vote).toBe("eligible")
    expect(voteOnly.reason).toContain("vote-only")
  })

  it("does not confirm a card whose vote is blocked by another name in the band", () => {
    const blocked = decideScan({
      detected: true,
      read: { name: "Monkey.D.Luffy", similarity: 1 },
      conflictingNames: 1,
      ...judge("Monkey.D.Luffy", {}, { peeking: ["Trafalgar Law"] }),
    })
    expect(blocked.decision).toBe("candidate")
    expect(blocked.vote).toBe("blocked")
    expect(blocked.identity).toBe("ambiguous")
    expect(blocked.printing).toBe("ambiguous")
    expect(blocked.reason).toContain("another name")
  })

  it("does not confirm a name that spans several distinct cards until a code is read", () => {
    catalogDb.replacePrintings(
      "onepiece",
      ["OP17-118", "OP17-039"].map((code) => ({
        game: "onepiece",
        printingId: `tcg:${code}`,
        cardId: code,
        name: "Rocks.D.Xebec",
        nameNormalized: "rocks d xebec",
        setCode: "op17",
        setName: "OP17",
        collectorNumber: code,
        rarity: "L",
        finishes: ["nonfoil"],
        tcgplayerId: 1,
      })),
      "v1",
    )
    const read = { name: "Rocks.D.Xebec", similarity: 1 }
    const nameOnly = decideScan({ detected: true, read, ...judge(read.name, {}) })
    expect(nameOnly.vote).toBe("blocked")
    expect(nameOnly.identity).toBe("ambiguous")
    expect(nameOnly.reason).toContain("distinct cards")
    const coded = decideScan({
      detected: true,
      read,
      hintCollectorNumber: "OP17-039",
      ...judge(read.name, { setCode: "op17", collectorNumber: "OP17-039" }),
    })
    expect(coded.decision).toBe("accept")
    expect(coded.identity).toBe("confirmed")
    expect(coded.printing).toBe("confirmed")
  })
})

describe("wrong-game replay", () => {
  beforeEach(async () => {
    catalogDb.clearAll()
    await loadCatalog()
  })

  it("never resolves a Magic photo against the One Piece catalog", () => {
    const read = reconcileReadWithHint("onepiece", undefined, {
      collectorNumber: "123",
      collectorDenominator: "280",
    })
    const decision = decideScan({
      detected: true,
      read: read.read,
      usedCollectorFallback: read.usedCollectorFallback,
      hintCollectorNumber: "123",
    })
    expect(read.read).toBeUndefined()
    expect(decision.decision).toBe("candidate")
    expect(decision.identity).toBe("none")
  })

  it("rejects a wrong-game name read even at similarity 1 with a One Piece code read", () => {
    const hint = { setCode: "cmm", collectorNumber: "410" }
    const read = reconcileReadWithHint("onepiece", { name: "Sol Ring", similarity: 1 }, hint)
    const resolved = resolveScannedPrinting("onepiece", read.read?.name ?? "Sol Ring", hint)
    const decision = decideScan({
      detected: true,
      read: read.read,
      usedCollectorFallback: read.usedCollectorFallback,
      hintCollectorNumber: "410",
      resolved,
    })
    expect(resolved.printing).toBeUndefined()
    expect(decision.decision).toBe("candidate")
    expect(decision.identity).toBe("none")
  })
})

describe("existing-game replay regression", () => {
  beforeEach(async () => {
    catalogDb.clearAll()
    await loadCatalog()
  })

  it("keeps the One Piece scan spec and hints aligned with the production path", () => {
    const spec = cardScanSpec("onepiece")
    expect(spec.ocrBands[0]).toEqual({ top: 0.82, bottom: 0.93 })
    expect(spec.artBand).toEqual({ top: 0.12, bottom: 0.45 })
    const parallel = resolveScannedPrinting(
      "onepiece",
      "Monkey.D.Luffy",
      {
        setCode: "op01",
        collectorNumber: "OP01-024",
      },
      { finish: "foil" },
    )
    expect(parallel.printing?.printingId).toBe("tcg:2")
    expect(parallel.finish).toBe("nonfoil")
  })

  it("matches a card by its top-band rows through the production name index", () => {
    const index = cardNameIndex(catalogDb.listPrintingNames("onepiece"))
    const match = namesFromCardTop(index, [["Trafalgar Law"]], "onepiece").match
    expect(match?.name).toBe("Trafalgar Law")
  })
})

describe("correctedListEntry", () => {
  const landing = (card: { category?: string }) => (card.category === "Leader" ? "leader" : "main")

  it("moves a leader entry to main when the corrected card has no local record", () => {
    const corrected = correctedListEntry({
      previous: {
        name: "Portgas.D.Ace",
        quantity: 1,
        printingId: "tcg:op01-003",
        cardId: "OP01-003",
        providerCardId: "OP01-003",
        category: "Leader",
        section: "leader",
        imageUrl: "old.jpg",
      },
      update: {
        printingId: "tcg:op01-024",
        setCode: "op01",
        collectorNumber: "OP01-024",
        imageUrl: "new.jpg",
      },
      game: "onepiece",
      cardId: "OP01-024",
      localCategory: undefined,
      landingSection: landing,
    })
    expect(corrected.cardId).toBe("OP01-024")
    expect(corrected.providerCardId).toBe("OP01-024")
    expect(corrected.category).toBeUndefined()
    expect(corrected.section).toBe("main")
    expect(corrected.imageUrl).toBe("new.jpg")
  })

  it("keeps a person-chosen section when the category follows the corrected card", () => {
    const corrected = correctedListEntry({
      previous: {
        name: "Portgas.D.Ace",
        quantity: 1,
        printingId: "tcg:op01-003",
        cardId: "OP01-003",
        category: "Leader",
        section: "custom",
      },
      update: { printingId: "tcg:op01-024", setCode: "op01", collectorNumber: "OP01-024" },
      game: "onepiece",
      cardId: "OP01-024",
      localCategory: "Character",
      landingSection: landing,
    })
    expect(corrected.category).toBe("Character")
    expect(corrected.section).toBe("custom")
  })

  it("leaves Magic entries on the scryfall path untouched except the printing", () => {
    const corrected = correctedListEntry({
      previous: {
        name: "Sol Ring",
        quantity: 1,
        scryfallId: "ora-sol",
        category: "Commander",
        section: "main",
      },
      update: { printingId: "cmm-sol", setCode: "cmm", collectorNumber: "410" },
      game: "mtg",
      cardId: "ora-sol",
      landingSection: landing,
    })
    expect(corrected.scryfallId).toBe("cmm-sol")
    expect(corrected.category).toBe("Commander")
  })
})

describe("recoverCollectorRead ambiguity", () => {
  it("rejects two repaired codes that resolve to distinct Rocks.D.Xebec card ids", async () => {
    catalogDb.clearAll()
    catalogDb.replacePrintings(
      "onepiece",
      [
        {
          game: "onepiece",
          printingId: "tcg:op17-118",
          cardId: "OP17-118",
          name: "Rocks.D.Xebec",
          nameNormalized: "rocks d xebec",
          setCode: "op17",
          setName: "OP17",
          collectorNumber: "OP17-118",
          rarity: "L",
          finishes: ["nonfoil"],
          tcgplayerId: 1,
        },
        {
          game: "onepiece",
          printingId: "tcg:op17-039",
          cardId: "OP17-039",
          name: "Rocks.D.Xebec",
          nameNormalized: "rocks d xebec",
          setCode: "op17",
          setName: "OP17",
          collectorNumber: "OP17-039",
          rarity: "L",
          finishes: ["nonfoil"],
          tcgplayerId: 2,
        },
      ],
      "v1",
    )
    const read = reconcileReadWithHint(
      "onepiece",
      { name: "Rocks.D.Xebec", similarity: 1 },
      {},
      { profile: "onepiece", bottomLines: ["OP17-1184 6", "OP17-0394 2"] },
    )
    expect(read.usedCollectorFallback).toBe(false)
    expect(read.recoveredHint).toBeUndefined()
    catalogDb.clearAll()
  })
})
