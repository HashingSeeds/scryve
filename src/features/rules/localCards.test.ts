import { act, renderHook } from "@testing-library/react-native"

import { catalogDb } from "@/storage/catalogDb"

import {
  lookupKeywordReminder,
  searchKeywordReminders,
  syncLocalCards,
  useLocalCardSearch,
  useLocalCatalogSearch,
} from "./localCards"
import { encodeLocalCards } from "../../../convex/lib/localCards"

const mockQuery = jest.fn()
jest.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    query = (_reference: unknown, args: unknown) => mockQuery(args)
  },
}))

const HOUR = 3_600_000
const DAY = 86_400_000
const file = encodeLocalCards("v1", [
  { cardId: "bolt", name: "Lightning Bolt", rank: 5, oracleText: "Deal 3 damage." },
  { cardId: "arrows", name: "100,000 Arrows", oracleText: "Deal damage." },
  { cardId: "vault", name: "Lim-Dûl's Vault", oracleText: "Look at the top five cards." },
])

beforeEach(() => catalogDb.clearAll())

it("stores the card file, then checks Magic daily with its etag", async () => {
  const fetcher = jest
    .fn()
    .mockResolvedValueOnce(new Response(file, { headers: { etag: '"one"' } }))
    .mockResolvedValueOnce(new Response(null, { status: 304 }))

  await expect(syncLocalCards("mtg", { fetcher, now: 0 })).resolves.toBe(true)
  expect(catalogDb.searchLocalCards("mtg", "lightning", 3)).toEqual([
    expect.objectContaining({ cardId: "bolt", oracleText: "Deal 3 damage." }),
  ])
  expect(catalogDb.searchLocalCards("mtg", "lim duls", 3)).toEqual([
    expect.objectContaining({ name: "Lim-Dûl's Vault" }),
  ])

  await expect(syncLocalCards("mtg", { fetcher, now: HOUR })).resolves.toBe(false)
  expect(fetcher).toHaveBeenCalledTimes(1)

  await expect(syncLocalCards("mtg", { fetcher, now: DAY + 1 })).resolves.toBe(false)
  expect(fetcher).toHaveBeenLastCalledWith(expect.any(String), {
    headers: { "If-None-Match": '"one"' },
  })
  expect(catalogDb.searchLocalCards("mtg", "bolt", 3)).toHaveLength(1)
})

it("stores and searches keyword reminder fallbacks from the header or parsed MTG cards", async () => {
  const withHeader = encodeLocalCards(
    "v-rem",
    [{ cardId: "borg", name: "The Borg Queen", keywords: "Assimilate" }],
    {
      Assimilate: {
        text: "To assimilate a card, put it onto the battlefield under your control with a +1/+1 counter.",
        cardName: "The Borg Queen",
      },
    },
  )
  await syncLocalCards("mtg", {
    fetcher: jest.fn().mockResolvedValue(new Response(withHeader)),
    now: 0,
  })
  expect(lookupKeywordReminder("mtg", "Assimilate")).toEqual({
    text: "To assimilate a card, put it onto the battlefield under your control with a +1/+1 counter.",
    cardName: "The Borg Queen",
  })
  expect(searchKeywordReminders("mtg", "assim")).toEqual([
    {
      term: "Assimilate",
      text: "To assimilate a card, put it onto the battlefield under your control with a +1/+1 counter.",
      cardName: "The Borg Queen",
      exact: false,
    },
  ])

  catalogDb.clearAll()
  const legacy = encodeLocalCards("v-legacy", [
    {
      cardId: "borg",
      name: "The Borg Queen",
      keywords: "Assimilate",
      oracleText:
        "Assimilate that card. (To assimilate a card, put it onto the battlefield under your control with a +1/+1 counter.)",
    },
  ])
  await syncLocalCards("mtg", {
    fetcher: jest.fn().mockResolvedValue(new Response(legacy)),
    now: 0,
  })
  expect(lookupKeywordReminder("mtg", "assimilate")).toEqual({
    text: "To assimilate a card, put it onto the battlefield under your control with a +1/+1 counter.",
    cardName: "The Borg Queen",
  })

  catalogDb.clearAll()
  catalogDb.setMeta("localCards:mtg:version", "v-old")
  catalogDb.setMeta("localCards:mtg:etag", '"old-etag"')
  catalogDb.setMeta("localCards:mtg:checkedAt", String(1000))
  const upgradeFetcher = jest.fn().mockResolvedValue(new Response(withHeader))
  await expect(syncLocalCards("mtg", { fetcher: upgradeFetcher, now: 1000 + HOUR })).resolves.toBe(
    true,
  )
  expect(upgradeFetcher).toHaveBeenCalledWith(expect.any(String), undefined)
  expect(lookupKeywordReminder("mtg", "Assimilate")?.cardName).toBe("The Borg Queen")
})

it("searches cards for names that start with a number, but not for rule numbers", async () => {
  const fetcher = jest.fn().mockResolvedValue(new Response(file))
  await syncLocalCards("mtg", { fetcher, now: Date.now() })
  const names = (query: string) =>
    renderHook(() => useLocalCardSearch("mtg", query)).result.current.map((card) => card.name)

  expect(names("100,000")).toEqual(["100,000 Arrows"])
  expect(names("701.3")).toEqual([])
  expect(names("rule 100")).toEqual([])
})

it("accepts a card file with only its header", async () => {
  const fetcher = jest.fn().mockResolvedValue(new Response(encodeLocalCards("v2", [])))
  await expect(syncLocalCards("mtg", { fetcher, now: 0 })).resolves.toBe(true)
  expect(catalogDb.getMeta("localCards:mtg:version")).toBe("v2")
})

it("honors a custom search limit", async () => {
  const fetcher = jest.fn().mockResolvedValue(
    new Response(
      encodeLocalCards("v1", [
        { cardId: "bolt", name: "Lightning Bolt", rank: 1, oracleText: "Deal 3 damage." },
        { cardId: "helix", name: "Lightning Helix", rank: 2, oracleText: "Deal 3 damage." },
        { cardId: "strike", name: "Lightning Strike", rank: 3, oracleText: "Deal 3 damage." },
        { cardId: "axe", name: "Lightning Axe", rank: 4, oracleText: "Deal damage." },
        { cardId: "ball", name: "Ball Lightning", rank: 5, oracleText: "Trample" },
      ]),
    ),
  )
  await syncLocalCards("mtg", { fetcher, now: Date.now() })
  const names = (limit?: number) =>
    renderHook(() => useLocalCardSearch("mtg", "lightning", limit)).result.current.map(
      (card) => card.name,
    )

  expect(names()).toEqual(["Lightning Bolt", "Lightning Helix", "Lightning Strike"])
  expect(names(5)).toEqual([
    "Lightning Bolt",
    "Lightning Helix",
    "Lightning Strike",
    "Lightning Axe",
    "Ball Lightning",
  ])
})

it("shows cards in an open search once a later download lands", async () => {
  const offline = jest.spyOn(global, "fetch").mockRejectedValue(new Error("offline"))
  const search = renderHook(() => useLocalCardSearch("mtg", "lightning"))
  await act(async () => {})
  expect(search.result.current).toEqual([])
  offline.mockRestore()

  const fetcher = jest.fn().mockResolvedValue(new Response(file))
  await act(() => syncLocalCards("mtg", { fetcher }))
  expect(search.result.current.map((card) => card.name)).toEqual(["Lightning Bolt"])
})

it("returns full CatalogCard results from SQLite once a rich non-Magic pack lands", async () => {
  const now = Date.now()
  const fetchSpy = jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"))
  const legacyFile = encodeLocalCards("v1", [{ cardId: "old", name: "Usopp" }])
  const legacyFetch = jest.fn().mockResolvedValue(new Response(legacyFile))
  await syncLocalCards("onepiece", { fetcher: legacyFetch, now })

  const legacyHook = renderHook(() => useLocalCatalogSearch("onepiece", "usopp"))
  expect(legacyHook.result.current).toEqual({ ready: false, cards: [] })

  const richFile = encodeLocalCards("v2", [
    {
      cardId: "ST01-002",
      name: "Usopp",
      identityNamespace: "onepiece-card",
      category: "Character",
      printingId: "ST01-002",
      providerCardId: "ST01-002",
      setCode: "ST01",
      collectorNumber: "ST01-002",
      rarity: "Common",
      typeLine: "Character - Straw Hat Crew",
      oracleText:
        "[DON!! x2] [When Attacking] Your opponent cannot activate a [Blocker] Character.",
      facets: JSON.stringify([{ key: "power", value: "2000" }]),
    },
  ])
  const richFetch = jest.fn().mockResolvedValue(new Response(richFile))
  await act(() => syncLocalCards("onepiece", { fetcher: richFetch, now: now + 8 * DAY }))

  expect(fetchSpy).not.toHaveBeenCalled()
  fetchSpy.mockRestore()
  expect(legacyHook.result.current.ready).toBe(true)
  expect(legacyHook.result.current.cards).toMatchObject([
    {
      game: "onepiece",
      identityNamespace: "onepiece-card",
      cardId: "ST01-002",
      category: "Character",
      name: "Usopp",
      typeLabel: "Character - Straw Hat Crew",
      facets: [{ key: "power", value: "2000" }],
    },
  ])
})

describe("Riftbound's cards, which come through Convex", () => {
  const deploymentUrl = process.env.EXPO_PUBLIC_CONVEX_URL
  beforeEach(() => {
    process.env.EXPO_PUBLIC_CONVEX_URL = "https://example.convex.cloud"
    mockQuery.mockReset()
  })
  afterAll(() => {
    if (deploymentUrl === undefined) delete process.env.EXPO_PUBLIC_CONVEX_URL
    else process.env.EXPO_PUBLIC_CONVEX_URL = deploymentUrl
  })

  const page = (version: string, name: string, cursor: string | null) => ({
    status: "page",
    version,
    cards: [{ cardId: name.toLowerCase(), name }],
    cursor,
  })

  it("reads every page once, then only asks whether its version is current", async () => {
    const fetcher = jest.fn()
    mockQuery
      .mockResolvedValueOnce(page("v1", "Jinx", "next"))
      .mockResolvedValueOnce(page("v1", "Vi", null))
      .mockResolvedValueOnce({ status: "unchanged" })

    await expect(syncLocalCards("riftbound", { fetcher, now: 0 })).resolves.toBe(true)
    expect(catalogDb.getLocalCard("riftbound", "jinx")).toMatchObject({ name: "Jinx" })
    expect(catalogDb.getLocalCard("riftbound", "vi")).toMatchObject({ name: "Vi" })

    await expect(syncLocalCards("riftbound", { fetcher, now: 8 * DAY })).resolves.toBe(false)
    expect(mockQuery).toHaveBeenLastCalledWith(
      expect.objectContaining({ storedVersion: "v1", cursor: null }),
    )
    expect(fetcher).not.toHaveBeenCalled()
  })

  it("keeps the cards it has when the catalog changes between pages", async () => {
    mockQuery.mockResolvedValueOnce(page("v1", "Jinx", null))
    await syncLocalCards("riftbound", { now: 0 })
    mockQuery
      .mockResolvedValueOnce(page("v2", "Vi", "next"))
      .mockResolvedValueOnce(page("v3", "Ekko", null))

    await expect(syncLocalCards("riftbound", { now: 8 * DAY })).rejects.toThrow("syncing")
    expect(catalogDb.getLocalCard("riftbound", "jinx")).toMatchObject({ name: "Jinx" })
    expect(catalogDb.getLocalCard("riftbound", "vi")).toBeUndefined()
  })
})
