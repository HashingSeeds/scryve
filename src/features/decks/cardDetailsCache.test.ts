import { ConvexError } from "convex/values"

import { localCardDb } from "@/storage/localDb"
import { clear, storage } from "@/utils/storage"

import {
  clearCardDetails,
  completeCardDetails,
  fetchCardDetails,
  loadCardDetails,
  prefetchCardDetails,
  readCardDetail,
  saveCardDetails,
  type CardDetailStore,
} from "./cardDetailsCache"
import { parseMagicCards, type MagicCards } from "./localMagicSearch"

let mockLoadedMagicCards: MagicCards | undefined
jest.mock("./useMagicCards", () => ({
  loadedMagicCards: () => mockLoadedMagicCards,
}))

const mockPrefetch = jest.fn(async (_urls: string | string[], _cachePolicy?: string) => true)
jest.mock("expo-image", () => ({
  Image: {
    prefetch: (urls: string | string[], cachePolicy?: string) => mockPrefetch(urls, cachePolicy),
  },
}))

function memoryStore(values = new Map<string, string>()): CardDetailStore {
  return {
    getString: (key) => values.get(key),
    set: (key, value) => {
      values.set(key, value)
    },
    remove: (key) => {
      values.delete(key)
    },
  }
}

const DETAILS_KEY = "scryve.cards.details.v1"
const solRing = {
  oracleText: "{T}: Add {C}{C}.",
  typeLine: "Artifact",
  pauperCommanderLegality: "not_legal",
}

describe("card details cache", () => {
  beforeEach(() => {
    mockPrefetch.mockClear()
    mockLoadedMagicCards = undefined
    clearCardDetails()
    storage.clearAll()
    localCardDb.clearAll()
  })

  it("round-trips warmed details and ignores corrupt payloads", () => {
    const store = memoryStore()
    expect(loadCardDetails(store)).toEqual({})
    saveCardDetails({ ring: solRing }, store)
    expect(readCardDetail("ring", store)).toEqual(solRing)
    expect(readCardDetail("missing", store)).toBeUndefined()
    expect(loadCardDetails(memoryStore(new Map([[DETAILS_KEY, "not-json{"]])))).toEqual({})
    const mixed = JSON.stringify({ bad: 42, ring: solRing })
    expect(loadCardDetails(memoryStore(new Map([[DETAILS_KEY, mixed]])))).toEqual({ ring: solRing })
  })

  it("keeps details saved by earlier versions and persists new ones for the next session", () => {
    const values = new Map([[DETAILS_KEY, JSON.stringify({ ring: solRing })]])
    const store = memoryStore(values)
    saveCardDetails({ bolt: { typeLine: "Instant" } }, store)
    saveCardDetails({ island: { typeLine: "Land" } }, store)
    expect(loadCardDetails(store)).toEqual({
      ring: solRing,
      bolt: { typeLine: "Instant" },
      island: { typeLine: "Land" },
    })
    expect(loadCardDetails(memoryStore(values))).toEqual(loadCardDetails(store))
  })

  it("migrates legacy MMKV card details into SQLite and reflects external database clears", () => {
    storage.set(DETAILS_KEY, JSON.stringify({ ring: solRing }))
    expect(readCardDetail("ring")).toEqual(solRing)
    expect(storage.getString(DETAILS_KEY)).toBeUndefined()
    const listSpy = jest.spyOn(localCardDb, "listCardDetails")
    expect(loadCardDetails()).toEqual({ ring: solRing })
    expect(loadCardDetails()).toEqual({ ring: solRing })
    expect(listSpy).toHaveBeenCalledTimes(1)
    listSpy.mockRestore()
    localCardDb.clearCardDetails()
    expect(loadCardDetails()).toEqual({})
  })

  it("keeps legacy and newly saved details readable in memory when SQLite writes fail and flushes them on recovery", () => {
    storage.set(DETAILS_KEY, JSON.stringify({ ring: solRing }))
    const upsert = jest.spyOn(localCardDb, "upsertCardDetails").mockImplementation(() => {
      throw new Error("disk full")
    })
    const errorLog = jest.spyOn(console, "error").mockImplementation(() => {})
    expect(readCardDetail("ring")).toEqual(solRing)
    saveCardDetails({ bolt: { typeLine: "Instant" } })
    expect(readCardDetail("bolt")).toEqual({ typeLine: "Instant" })
    expect(loadCardDetails()).toEqual({ ring: solRing, bolt: { typeLine: "Instant" } })
    upsert.mockRestore()

    saveCardDetails({ island: { typeLine: "Land" } })
    expect(loadCardDetails()).toEqual({
      ring: solRing,
      bolt: { typeLine: "Instant" },
      island: { typeLine: "Land" },
    })
    expect(localCardDb.getCardDetail("bolt")).toBe('{"typeLine":"Instant"}')
    expect(localCardDb.getCardDetail("island")).toBe('{"typeLine":"Land"}')
    errorLog.mockRestore()
  })

  it("sanitizes non-string fields on save so SearchCard payloads round-trip cleanly", () => {
    saveCardDetails({
      ring: {
        ...solRing,
        manaValue: 1,
        legalFormats: ["commander"],
      } as unknown as typeof solRing,
    })
    expect(readCardDetail("ring")).toEqual(solRing)
    expect(loadCardDetails()).toEqual({ ring: solRing })
  })

  it("keeps newer SQLite card details when a legacy migration retries", () => {
    storage.set(DETAILS_KEY, JSON.stringify({ ring: solRing, bolt: { typeLine: "Old" } }))
    const upsert = jest.spyOn(localCardDb, "upsertCardDetails").mockImplementationOnce(() => {
      throw new Error("disk full")
    })
    const errorLog = jest.spyOn(console, "error").mockImplementation(() => {})
    expect(readCardDetail("ring")).toEqual(solRing)
    upsert.mockRestore()

    const updatedRing = { oracleText: "Updated text", typeLine: "Artifact" }
    saveCardDetails({ ring: updatedRing })

    expect(loadCardDetails()).toEqual({
      ring: updatedRing,
      bolt: { typeLine: "Old" },
    })
    expect(storage.getString(DETAILS_KEY)).toBeUndefined()
    expect(readCardDetail("ring")).toEqual(updatedRing)
    errorLog.mockRestore()
  })

  it("retries SQLite reads after a transient listCardDetails failure without an intervening write", () => {
    saveCardDetails({ ring: solRing })
    const list = jest.spyOn(localCardDb, "listCardDetails").mockImplementationOnce(() => {
      throw new Error("busy")
    })
    const errorLog = jest.spyOn(console, "error").mockImplementation(() => {})
    expect(loadCardDetails()).toEqual({})
    list.mockRestore()

    expect(loadCardDetails()).toEqual({ ring: solRing })
    expect(readCardDetail("ring")).toEqual(solRing)
    errorLog.mockRestore()
  })

  it("replaces an unreadable SQLite row with valid legacy details during migration", () => {
    localCardDb.upsertCardDetails([{ key: "ring", payload: "not-json{", accessedAt: 1 }], 1500)
    storage.set(DETAILS_KEY, JSON.stringify({ ring: solRing }))

    expect(readCardDetail("ring")).toEqual(solRing)
    expect(storage.getString(DETAILS_KEY)).toBeUndefined()
    expect(loadCardDetails()).toEqual({ ring: solRing })
    expect(localCardDb.getCardDetail("ring")).toBe(JSON.stringify(solRing))
  })

  it("clears pending and cached card details when storage.clear runs", () => {
    const upsert = jest.spyOn(localCardDb, "upsertCardDetails").mockImplementation(() => {
      throw new Error("disk full")
    })
    const errorLog = jest.spyOn(console, "error").mockImplementation(() => {})
    saveCardDetails({ bolt: { typeLine: "Instant" } })
    expect(readCardDetail("bolt")).toEqual({ typeLine: "Instant" })
    upsert.mockRestore()

    clear()

    expect(readCardDetail("bolt")).toBeUndefined()
    expect(loadCardDetails()).toEqual({})
    saveCardDetails({ island: { typeLine: "Land" } })
    expect(loadCardDetails()).toEqual({ island: { typeLine: "Land" } })
    errorLog.mockRestore()
  })

  it("evicts the least recently saved details past 1,500 entries", () => {
    const store = memoryStore()
    saveCardDetails(
      Object.fromEntries(Array.from({ length: 1500 }, (_, i) => [`card-${i}`, solRing])),
      store,
    )
    saveCardDetails({ "card-0": solRing }, store)
    saveCardDetails({ fresh: solRing }, store)
    const keys = Object.keys(loadCardDetails(store))
    expect(keys).toHaveLength(1500)
    expect(keys).toContain("card-0")
    expect(keys).toContain("fresh")
    expect(keys).not.toContain("card-1")
  })

  it("batch-repairs stale Pauper Commander results through byIds with a deviceId", async () => {
    const store = memoryStore()
    saveCardDetails({ "stale-id": { typeLine: "Enchantment", oracleText: "{T}: Add {U}." } }, store)
    const query = jest.fn(async () => [{ key: "stale-id", details: { typeLine: "Enchantment" } }])
    const action = jest.fn(async () => [
      {
        scryfallId: "stale-id",
        details: {
          typeLine: "Enchantment",
          pauperCommanderLegality: "banned",
          commanderLegality: "legal",
          colorIdentity: "U",
        },
      },
    ])
    const found = await fetchCardDetails(
      { query, action },
      "mtg",
      [{ name: "Rhystic Study", quantity: 1, scryfallId: "stale-id" }],
      store,
      { format: "paupercommander", deviceId: "device-test-0001" },
    )
    expect(query).toHaveBeenCalledTimes(1)
    expect(action).toHaveBeenCalledTimes(1)
    expect(action).toHaveBeenCalledWith(expect.anything(), {
      scryfallIds: ["stale-id"],
      deviceId: "device-test-0001",
    })
    expect(readCardDetail("stale-id", store)).toMatchObject({
      pauperCommanderLegality: "banned",
    })
    expect(found).toEqual([
      {
        key: "stale-id",
        details: {
          typeLine: "Enchantment",
          pauperCommanderLegality: "banned",
          commanderLegality: "legal",
          colorIdentity: "U",
        },
      },
    ])
  })

  it("heals a Commander deck card cached with a stale non-legal flag through byIds", async () => {
    const store = memoryStore()
    saveCardDetails(
      {
        "stale-trk-id": {
          typeLine: "Creature — Human Officer",
          commanderEligibility: "ineligible",
          commanderLegality: "not_legal",
          commanderRulesUpdatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
      store,
    )
    const query = jest.fn(async () => [
      {
        key: "stale-trk-id",
        details: {
          typeLine: "Creature — Human Officer",
          commanderEligibility: "ineligible",
          commanderLegality: "not_legal",
          commanderRulesUpdatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
    ])
    const action = jest.fn(async () => [
      {
        scryfallId: "stale-trk-id",
        details: {
          typeLine: "Creature — Human Officer",
          commanderEligibility: "ineligible",
          commanderLegality: "legal",
          commanderRulesUpdatedAt: new Date().toISOString(),
        },
      },
    ])
    const found = await fetchCardDetails(
      { query, action },
      "mtg",
      [{ name: "Tactical Officer", quantity: 1, scryfallId: "stale-trk-id" }],
      store,
      { format: "commander", deviceId: "device-test-0001" },
    )
    expect(query).toHaveBeenCalledTimes(1)
    expect(action).toHaveBeenCalledTimes(1)
    expect(action).toHaveBeenCalledWith(expect.anything(), {
      scryfallIds: ["stale-trk-id"],
      deviceId: "device-test-0001",
    })
    expect(readCardDetail("stale-trk-id", store)).toMatchObject({ commanderLegality: "legal" })
    expect(found).toEqual([
      {
        key: "stale-trk-id",
        details: expect.objectContaining({ commanderLegality: "legal" }),
      },
    ])
  })

  it("does not re-verify a Commander flag cached within the last day", async () => {
    const store = memoryStore()
    saveCardDetails(
      {
        "fresh-id": {
          typeLine: "Artifact",
          commanderEligibility: "ineligible",
          commanderLegality: "banned",
          commanderRulesUpdatedAt: new Date().toISOString(),
        },
      },
      store,
    )
    const query = jest.fn(async () => [])
    const action = jest.fn()
    await fetchCardDetails(
      { query, action },
      "mtg",
      [{ name: "Mana Crypt", quantity: 1, scryfallId: "fresh-id" }],
      store,
      { format: "commander" },
    )
    expect(query).not.toHaveBeenCalled()
    expect(action).not.toHaveBeenCalled()
  })

  it("heals a stale non-legal Pauper Commander main-deck card while leaving an uncommon commander alone", async () => {
    const store = memoryStore()
    saveCardDetails(
      {
        "pdh-commander": {
          typeLine: "Legendary Creature — Human Knight",
          rarity: "uncommon",
          commanderEligibility: "eligible",
          commanderLegality: "legal",
          pauperCommanderLegality: "not_legal",
          commanderRulesUpdatedAt: "2026-01-01T00:00:00.000Z",
        },
        "pdh-downshifted": {
          typeLine: "Instant",
          rarity: "common",
          commanderEligibility: "ineligible",
          commanderLegality: "legal",
          pauperCommanderLegality: "not_legal",
          commanderRulesUpdatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
      store,
    )
    const query = jest.fn(async () => [
      {
        key: "pdh-downshifted",
        details: {
          typeLine: "Instant",
          rarity: "common",
          commanderEligibility: "ineligible",
          commanderLegality: "legal",
          pauperCommanderLegality: "not_legal",
          commanderRulesUpdatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
    ])
    const action = jest.fn(async () => [
      {
        scryfallId: "pdh-downshifted",
        details: {
          typeLine: "Instant",
          rarity: "common",
          commanderEligibility: "ineligible",
          commanderLegality: "legal",
          pauperCommanderLegality: "legal",
          commanderRulesUpdatedAt: new Date().toISOString(),
        },
      },
    ])

    await fetchCardDetails(
      { query, action },
      "mtg",
      [
        {
          name: "Syr Konrad, the Grim",
          quantity: 1,
          section: "commander",
          scryfallId: "pdh-commander",
        },
        {
          name: "Downshifted Spell",
          quantity: 1,
          section: "main",
          scryfallId: "pdh-downshifted",
        },
      ],
      store,
      { format: "paupercommander", deviceId: "device-pdh-stale" },
    )

    expect(query).toHaveBeenCalledWith(expect.anything(), {
      game: "mtg",
      items: [{ key: "pdh-downshifted", scryfallId: "pdh-downshifted" }],
    })
    expect(action).toHaveBeenCalledTimes(1)
    expect(action).toHaveBeenCalledWith(expect.anything(), {
      scryfallIds: ["pdh-downshifted"],
      deviceId: "device-pdh-stale",
    })
    expect(readCardDetail("pdh-downshifted", store)).toMatchObject({
      pauperCommanderLegality: "legal",
    })
  })

  it("heals a locally cached stale card even when detailsBatch omits it, and does not loop if repair leaves it stale", async () => {
    const store = memoryStore()
    saveCardDetails(
      {
        "local-only-stale": {
          typeLine: "Artifact Creature — Borg Rebel",
          commanderEligibility: "ineligible",
          commanderLegality: "not_legal",
          commanderRulesUpdatedAt: "2026-01-01T00:00:00.000Z",
        },
        "still-stale": {
          typeLine: "Artifact",
          commanderEligibility: "ineligible",
          commanderLegality: "banned",
          commanderRulesUpdatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
      store,
    )
    const query = jest.fn(async () => [])
    const action = jest.fn(async () => [
      {
        scryfallId: "local-only-stale",
        details: {
          typeLine: "Artifact Creature — Borg Rebel",
          commanderEligibility: "ineligible",
          commanderLegality: "legal",
          commanderRulesUpdatedAt: new Date().toISOString(),
        },
      },
    ])
    const cards = [
      { name: "Free Borg Revolutionaries", quantity: 1, scryfallId: "local-only-stale" },
      { name: "Missing From Scryfall", quantity: 1, scryfallId: "still-stale" },
    ]

    const found = await fetchCardDetails({ query, action }, "mtg", cards, store, {
      format: "commander",
      deviceId: "device-missing",
    })

    expect(action).toHaveBeenCalledTimes(1)
    expect(readCardDetail("local-only-stale", store)).toMatchObject({ commanderLegality: "legal" })
    expect(found).toEqual([
      {
        key: "local-only-stale",
        details: expect.objectContaining({ commanderLegality: "legal" }),
      },
    ])

    await fetchCardDetails({ query, action }, "mtg", cards, store, {
      format: "commander",
      deviceId: "device-missing",
    })
    expect(query).toHaveBeenCalledTimes(1)
    expect(action).toHaveBeenCalledTimes(1)
  })

  it("re-verifies a cached legal card when a newer loaded Magic dataset disagrees on legality", async () => {
    const store = memoryStore()
    mockLoadedMagicCards = parseMagicCards(
      JSON.stringify({
        version: "2026-12-07T22:02:02.846+00:00",
        cards: [
          {
            scryfallId: "newly-banned-id",
            oracleId: "newly-banned-oracle",
            name: "Mana Crypt",
            commanderEligibility: "ineligible",
            commanderLegality: "banned",
            legalFormats: ["vintage"],
          },
          {
            scryfallId: "fresh-override-id",
            oracleId: "fresh-override-oracle",
            name: "Recently Unbanned",
            commanderEligibility: "ineligible",
            commanderLegality: "banned",
            legalFormats: ["vintage"],
          },
        ],
      }),
    )
    saveCardDetails(
      {
        "newly-banned-id": {
          typeLine: "Artifact",
          commanderEligibility: "ineligible",
          commanderLegality: "legal",
          commanderRulesUpdatedAt: "2026-01-01T00:00:00.000Z",
        },
        "fresh-override-id": {
          typeLine: "Artifact",
          commanderEligibility: "ineligible",
          commanderLegality: "legal",
          commanderRulesUpdatedAt: "2026-12-10T00:00:00.000Z",
        },
      },
      store,
    )
    const query = jest.fn(async () => [
      {
        key: "newly-banned-id",
        details: {
          typeLine: "Artifact",
          commanderEligibility: "ineligible",
          commanderLegality: "legal",
          commanderRulesUpdatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
    ])
    const action = jest.fn(async () => [
      {
        scryfallId: "newly-banned-id",
        details: {
          typeLine: "Artifact",
          commanderEligibility: "ineligible",
          commanderLegality: "banned",
          commanderRulesUpdatedAt: new Date().toISOString(),
        },
      },
    ])

    await fetchCardDetails(
      { query, action },
      "mtg",
      [
        { name: "Mana Crypt", quantity: 1, scryfallId: "newly-banned-id" },
        { name: "Recently Unbanned", quantity: 1, scryfallId: "fresh-override-id" },
      ],
      store,
      { format: "commander", deviceId: "device-banlist" },
    )

    expect(query).toHaveBeenCalledWith(expect.anything(), {
      game: "mtg",
      items: [{ key: "newly-banned-id", scryfallId: "newly-banned-id" }],
    })
    expect(action).toHaveBeenCalledTimes(1)
    expect(action).toHaveBeenCalledWith(expect.anything(), {
      scryfallIds: ["newly-banned-id"],
      deviceId: "device-banlist",
      minUpdatedAt: Date.parse("2026-12-07T22:02:02.846+00:00"),
    })
    expect(readCardDetail("newly-banned-id", store)).toMatchObject({
      commanderLegality: "banned",
    })
  })

  it("allows a repaired non-legal card to re-verify once its 24-hour freshness window expires", async () => {
    const store = memoryStore()
    const start = Date.parse("2026-12-10T12:00:00.000Z")
    const nowSpy = jest.spyOn(Date, "now").mockReturnValue(start)
    try {
      saveCardDetails(
        {
          "reverify-later": {
            typeLine: "Artifact",
            commanderEligibility: "ineligible",
            commanderLegality: "not_legal",
            commanderRulesUpdatedAt: "2026-12-01T00:00:00.000Z",
          },
        },
        store,
      )
      const query = jest.fn(async () => [
        {
          key: "reverify-later",
          details: readCardDetail("reverify-later", store)!,
        },
      ])
      const action = jest
        .fn()
        .mockResolvedValueOnce([
          {
            scryfallId: "reverify-later",
            details: {
              typeLine: "Artifact",
              commanderEligibility: "ineligible",
              commanderLegality: "not_legal",
              commanderRulesUpdatedAt: new Date(start).toISOString(),
            },
          },
        ])
        .mockResolvedValueOnce([
          {
            scryfallId: "reverify-later",
            details: {
              typeLine: "Artifact",
              commanderEligibility: "ineligible",
              commanderLegality: "legal",
              commanderRulesUpdatedAt: new Date(start + 25 * 60 * 60 * 1000).toISOString(),
            },
          },
        ])
      const cards = [{ name: "Preview Card", quantity: 1, scryfallId: "reverify-later" }]

      await fetchCardDetails({ query, action }, "mtg", cards, store, {
        format: "commander",
        deviceId: "device-ttl",
      })
      expect(action).toHaveBeenCalledTimes(1)
      expect(readCardDetail("reverify-later", store)?.commanderLegality).toBe("not_legal")

      nowSpy.mockReturnValue(start + 25 * 60 * 60 * 1000)
      await fetchCardDetails({ query, action }, "mtg", cards, store, {
        format: "commander",
        deviceId: "device-ttl",
      })
      expect(action).toHaveBeenCalledTimes(2)
      expect(readCardDetail("reverify-later", store)?.commanderLegality).toBe("legal")
    } finally {
      nowSpy.mockRestore()
    }
  })

  it("fires zero actions when opening a pre-#1257 cached 100-card Commander, Modern, or Standard deck", async () => {
    const store = memoryStore()
    const cards = Array.from({ length: 100 }, (_, index) => ({
      name: `Card ${index}`,
      quantity: 1,
      scryfallId: `00000000-0000-0000-0000-${String(index).padStart(12, "0")}`,
    }))
    saveCardDetails(
      Object.fromEntries(
        cards.map((card) => [
          card.scryfallId,
          {
            typeLine: "Creature",
            oracleText: "Flying",
            commanderEligibility: "ineligible",
            commanderLegality: "legal",
            commanderRulesUpdatedAt: "2026-01-01T00:00:00.000Z",
          },
        ]),
      ),
      store,
    )
    const query = jest.fn(async () => [])
    const action = jest.fn()
    for (const format of ["commander", "modern", "standard"]) {
      await fetchCardDetails({ query, action }, "mtg", cards, store, { format })
      await prefetchCardDetails(
        { query, action },
        { game: "mtg", format, versionId: `v-${format}`, revision: 1, cards },
        store,
      )
    }
    expect(query).not.toHaveBeenCalled()
    expect(action).not.toHaveBeenCalled()

    const coldStore = memoryStore()
    const coldQuery = jest.fn(async () =>
      cards.map((card) => ({
        key: card.scryfallId,
        details: { typeLine: "Creature", oracleText: "Flying" },
      })),
    )
    await fetchCardDetails({ query: coldQuery, action }, "mtg", cards, coldStore, {
      format: "commander",
    })
    expect(coldQuery).toHaveBeenCalledTimes(1)
    expect(action).not.toHaveBeenCalled()
  })

  it("chunks 100-card Pauper Commander healing into 75-card byIds batches and does not fail or loop when Scryfall omits legality", async () => {
    const store = memoryStore()
    const cards = Array.from({ length: 100 }, (_, index) => ({
      name: `Pauper Card ${index}`,
      quantity: 1,
      scryfallId: `11111111-1111-1111-1111-${String(index).padStart(12, "0")}`,
    }))
    const query = jest.fn(async () =>
      cards.map((card) => ({ key: card.scryfallId, details: { typeLine: "Instant" } })),
    )
    const action = jest.fn(async (...callArgs: unknown[]) => {
      const { scryfallIds } = callArgs[1] as { scryfallIds: string[]; deviceId?: string }
      return scryfallIds.slice(0, -1).map((scryfallId, index) => ({
        scryfallId,
        details:
          index === 0
            ? { typeLine: "Instant" }
            : { typeLine: "Instant", pauperCommanderLegality: "legal" },
      })) as never
    })
    await fetchCardDetails({ query, action }, "mtg", cards, store, {
      format: "paupercommander",
      deviceId: "device-pdh-0001",
    })
    expect(query).toHaveBeenCalledTimes(1)
    expect(action).toHaveBeenCalledTimes(2)
    expect(
      action.mock.calls.map(([, args]) => (args as { scryfallIds: string[] }).scryfallIds.length),
    ).toEqual([75, 25])
    expect(
      action.mock.calls.every(
        ([, args]) => (args as { deviceId?: string }).deviceId === "device-pdh-0001",
      ),
    ).toBe(true)

    await fetchCardDetails({ query, action }, "mtg", cards, store, {
      format: "paupercommander",
      deviceId: "device-pdh-0001",
    })
    expect(query).toHaveBeenCalledTimes(1)
    expect(action).toHaveBeenCalledTimes(2)
  })

  it("keeps healed Pauper Commander batches and stops when a later batch is refused", async () => {
    const store = memoryStore()
    const cards = Array.from({ length: 76 }, (_, index) => ({
      name: `Card ${index}`,
      quantity: 1,
      scryfallId: `22222222-2222-2222-2222-${String(index).padStart(12, "0")}`,
    }))
    const query = jest.fn(async () =>
      cards.map((card) => ({ key: card.scryfallId, details: { typeLine: "Enchantment" } })),
    )
    const action = jest
      .fn()
      .mockResolvedValueOnce(
        cards.slice(0, 75).map((card) => ({
          scryfallId: card.scryfallId,
          details: { typeLine: "Enchantment", pauperCommanderLegality: "banned" },
        })),
      )
      .mockRejectedValueOnce(new ConvexError({ code: "scryfall_rate_limited" }))
    const found = await fetchCardDetails({ query, action }, "mtg", cards, store, {
      format: "paupercommander",
      deviceId: "device-test-0002",
    })
    expect(action).toHaveBeenCalledTimes(2)
    expect(readCardDetail(cards[0].scryfallId, store)).toMatchObject({
      pauperCommanderLegality: "banned",
    })
    expect(readCardDetail(cards[75].scryfallId, store)).toMatchObject({ typeLine: "Enchantment" })
    expect(found).toHaveLength(76)
  })

  it("raises a refused Pauper Commander repair when nothing healed, so the caller can retry", async () => {
    const store = memoryStore()
    const query = jest.fn(async () => [{ key: "stale-a", details: { typeLine: "Enchantment" } }])
    const action = jest.fn(async () => {
      throw new ConvexError({ code: "scryfall_rate_limited" })
    })
    await expect(
      fetchCardDetails(
        { query, action },
        "mtg",
        [{ name: "Rhystic Study", quantity: 1, scryfallId: "stale-a" }],
        store,
        { format: "paupercommander", deviceId: "device-test-0003" },
      ),
    ).rejects.toMatchObject({ data: { code: "scryfall_rate_limited" } })
  })

  it("does not heal a fresh Magic cache entry the batch already served", async () => {
    const store = memoryStore()
    saveCardDetails({
      "fresh-id": { typeLine: "Artifact", pauperCommanderLegality: "not_legal" },
    })
    const query = jest.fn(async () => [
      { key: "fresh-id", details: { typeLine: "Artifact", pauperCommanderLegality: "not_legal" } },
    ])
    const action = jest.fn()
    await fetchCardDetails(
      { query, action },
      "mtg",
      [{ name: "Sol Ring", quantity: 1, scryfallId: "fresh-id" }],
      store,
    )
    expect(query).toHaveBeenCalledTimes(1)
    expect(action).not.toHaveBeenCalled()
  })

  it("warms uncached version cards with one batch and prefetches images to disk", async () => {
    const store = memoryStore()
    const query = jest.fn(async () => [
      {
        key: "ring-id",
        details: {
          ...solRing,
          imageUrl: "https://cards.scryfall.io/normal/ring.jpg",
          smallImageUrl: "https://cards.scryfall.io/small/ring.jpg",
        },
      },
    ])
    const cards = [
      { name: "Sol Ring", quantity: 1, scryfallId: "ring-id" },
      { name: "Nameless", quantity: 1 },
    ]
    await prefetchCardDetails(
      { query, action: jest.fn() },
      { game: "mtg", versionId: "version-1", revision: 2, cards },
      store,
    )
    expect(query).toHaveBeenCalledTimes(1)
    expect(query).toHaveBeenCalledWith(expect.anything(), {
      game: "mtg",
      items: [{ key: "ring-id", scryfallId: "ring-id" }],
    })
    expect(readCardDetail("ring-id", store)).toMatchObject(solRing)
    expect(mockPrefetch).toHaveBeenCalledTimes(1)
    expect(mockPrefetch).toHaveBeenCalledWith(
      ["https://cards.scryfall.io/normal/ring.jpg", "https://cards.scryfall.io/small/ring.jpg"],
      "disk",
    )

    await prefetchCardDetails(
      { query, action: jest.fn() },
      { game: "mtg", versionId: "version-1", revision: 2, cards },
      store,
    )
    expect(query).toHaveBeenCalledTimes(1)
  })

  it("splits uncached lookups past the server's 400-item batch cap", async () => {
    const store = memoryStore()
    const action = jest.fn(async () => ({ typeLine: "Artifact" }))
    const query = jest.fn(async (...args: unknown[]) => {
      const input = args[1] as { items: { key: string }[] }
      return input.items.map((item) => ({ key: item.key, details: { ...solRing } })) as never
    })
    const cards = Array.from({ length: 401 }, (_, index) => ({
      name: `Card ${index}`,
      quantity: 1,
      scryfallId: `id-${index}`,
    }))
    await fetchCardDetails({ query, action }, "mtg", cards, store)
    expect(query).toHaveBeenCalledTimes(2)
    const sizes = query.mock.calls.map(
      ([, input]) => (input as { items: { key: string }[] }).items.length,
    )
    expect(sizes).toEqual([400, 1])
    expect(readCardDetail("id-0", store)).toBeDefined()
    expect(readCardDetail("id-400", store)).toBeDefined()
  })

  it("keeps overlapping callers waiting on a healthy chunk when a sibling chunk rejects", async () => {
    const store = memoryStore()
    const action = jest.fn(async () => ({ typeLine: "Artifact" }))
    let release: (found: unknown) => void = () => {}
    const healthy = new Promise((resolve) => {
      release = resolve
    })
    const query = jest.fn(async (...args: unknown[]) => {
      const input = args[1] as { items: { key: string }[] }
      if (input.items.length >= 400) throw new Error("fast chunk failure")
      return (await healthy) as never
    })
    const cards = Array.from({ length: 401 }, (_, index) => ({
      name: `Card ${index}`,
      quantity: 1,
      scryfallId: `id-${index}`,
    }))

    const first = fetchCardDetails({ query, action }, "mtg", cards, store)
    let settled = false
    void first.then(
      () => {
        settled = true
      },
      () => {
        settled = true
      },
    )
    for (let ticks = 0; ticks < 10; ticks++) await Promise.resolve()
    expect(settled).toBe(false)

    const overlapping = fetchCardDetails({ query, action }, "mtg", [cards[400]], store)
    release([{ key: "id-400", details: { ...solRing } }])
    await expect(overlapping).resolves.toBeDefined()
    await expect(first).rejects.toThrow("fast chunk failure")
    expect(query).toHaveBeenCalledTimes(2)
    expect(readCardDetail("id-400", store)).toMatchObject(solRing)
  })

  it("saves slow sibling batches before surfacing a fast sibling's failure", async () => {
    const store = memoryStore()
    const action = jest.fn(async () => ({ typeLine: "Artifact" }))
    let release: (found: unknown) => void = () => {}
    const slow = new Promise((resolve) => {
      release = resolve
    })
    const query = jest.fn(async (...args: unknown[]) => {
      const input = args[1] as { items: { key: string }[] }
      if (input.items.length >= 400) return (await slow) as never
      throw new Error("fast chunk failure")
    })
    const cards = Array.from({ length: 401 }, (_, index) => ({
      name: `Card ${index}`,
      quantity: 1,
      scryfallId: `id-${index}`,
    }))

    const first = fetchCardDetails({ query, action }, "mtg", cards, store)
    let settled = false
    void first.then(
      () => {
        settled = true
      },
      () => {
        settled = true
      },
    )
    for (let ticks = 0; ticks < 10; ticks++) await Promise.resolve()
    expect(settled).toBe(false)
    expect(readCardDetail("id-0", store)).toBeUndefined()
    release([{ key: "id-0", details: { ...solRing } }])
    await expect(first).rejects.toThrow("fast chunk failure")
    expect(readCardDetail("id-0", store)).toMatchObject(solRing)
  })

  it("warms both faces and their images for offline detail viewing", async () => {
    const store = memoryStore()
    const faceDetails = JSON.stringify([
      { name: "Front", imageUrl: "https://cards/front.jpg" },
      { name: "Back", imageUrl: "https://cards/back.jpg" },
    ])
    const query = jest.fn(async () => [
      {
        key: "double-id",
        details: {
          imageUrl: "https://cards/front.jpg",
          faceDetails,
          pauperCommanderLegality: "not_legal",
        },
      },
    ])
    await prefetchCardDetails(
      { query, action: jest.fn() },
      {
        game: "mtg",
        versionId: "double-version",
        revision: 1,
        cards: [{ name: "Front // Back", quantity: 1, scryfallId: "double-id" }],
      },
      store,
    )
    expect(readCardDetail("double-id", store)?.faceDetails).toBe(faceDetails)
    expect(mockPrefetch).toHaveBeenCalledWith(
      ["https://cards/front.jpg", "https://cards/back.jpg"],
      "disk",
    )
  })

  it("retries after a failed warm and skips fully warmed versions", async () => {
    const store = memoryStore()
    const query = jest.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([])
    const cards = [{ name: "Sol Ring", quantity: 1, scryfallId: "ring-id" }]
    await prefetchCardDetails(
      { query, action: jest.fn() },
      { game: "mtg", versionId: "version-9", revision: 1, cards },
      store,
    )
    await prefetchCardDetails(
      { query, action: jest.fn() },
      { game: "mtg", versionId: "version-9", revision: 1, cards },
      store,
    )
    expect(query).toHaveBeenCalledTimes(2)
    await prefetchCardDetails(
      { query, action: jest.fn() },
      { game: "mtg", versionId: "version-9", revision: 1, cards },
      store,
    )
    expect(query).toHaveBeenCalledTimes(2)
  })

  it("refetches cached cards saved before facets for games whose deck rules read them", async () => {
    const store = memoryStore()
    const poro = { name: "Pouty Poro", quantity: 3, cardId: "pouty-poro" }
    const ring = { name: "Sol Ring", quantity: 1, scryfallId: "ring-id" }
    saveCardDetails(
      {
        "riftbound:pouty-poro:": { typeLine: "Unit" },
        "ring-id": { ...solRing, pauperCommanderLegality: "legal" },
      },
      store,
    )
    const facets = JSON.stringify([{ key: "domains", value: "Fury" }])
    const query = jest.fn(async () => [{ key: "riftbound:pouty-poro:", details: { facets } }])
    const action = jest.fn(async () => ({ ...solRing, pauperCommanderLegality: "legal" }))

    await fetchCardDetails({ query, action }, "riftbound", [poro], store)
    await fetchCardDetails({ query, action }, "riftbound", [poro], store)
    await fetchCardDetails({ query, action }, "mtg", [ring], store)

    expect(query).toHaveBeenCalledTimes(1)
    expect(query).toHaveBeenCalledWith(expect.anything(), {
      game: "riftbound",
      items: [{ key: "riftbound:pouty-poro:", catalogCardId: "pouty-poro" }],
    })
    expect(readCardDetail("riftbound:pouty-poro:", store)?.facets).toBe(facets)
  })

  it("refetches Magic details saved from the device's card file, which lack rules text", async () => {
    const store = memoryStore()
    const ring = { name: "Sol Ring", quantity: 1, scryfallId: "ring-id" }
    const full = {
      ...solRing,
      commanderEligibility: "ineligible",
      pauperCommanderLegality: "legal",
      commanderRulesUpdatedAt: "now",
    }
    saveCardDetails(
      {
        "ring-id": {
          typeLine: "Artifact",
          commanderEligibility: "ineligible",
          pauperCommanderLegality: "legal",
        },
      },
      store,
    )
    const query = jest.fn(async () => [{ key: "ring-id", details: full }])

    await fetchCardDetails({ query, action: jest.fn() }, "mtg", [ring], store)
    await fetchCardDetails({ query, action: jest.fn() }, "mtg", [ring], store)

    expect(query).toHaveBeenCalledTimes(1)
    expect(readCardDetail("ring-id", store)?.oracleText).toBe(solRing.oracleText)
  })

  it("waits for a card's details still loading instead of asking the server", async () => {
    const store = memoryStore()
    const ring = { name: "Sol Ring", quantity: 1, scryfallId: "ring-id" }
    let finish = (_details: typeof solRing) => {}
    const loading = completeCardDetails(
      "ring-id",
      () => new Promise((resolve) => (finish = resolve)),
      store,
    )
    const query = jest.fn(async () => [])
    const fetched = fetchCardDetails({ query, action: jest.fn() }, "mtg", [ring], store)
    finish(solRing)
    await Promise.all([loading, fetched])

    expect(query).not.toHaveBeenCalled()
    expect(readCardDetail("ring-id", store)).toEqual(solRing)
  })

  it("shares one load per card, and looks the card up again when that load fails", async () => {
    const store = memoryStore()
    const ring = { name: "Sol Ring", quantity: 1, scryfallId: "ring-id" }
    const full = { ...solRing, commanderEligibility: "ineligible", commanderRulesUpdatedAt: "now" }
    saveCardDetails(
      { "ring-id": { typeLine: "Artifact", commanderEligibility: "ineligible" } },
      store,
    )
    let fail = () => {}
    const loading = completeCardDetails(
      "ring-id",
      () => new Promise((_, reject) => (fail = () => reject(new Error("offline")))),
      store,
    )
    expect(completeCardDetails("ring-id", () => Promise.resolve(full), store)).toBe(loading)
    const query = jest.fn(async () => [{ key: "ring-id", details: full }])
    const fetched = fetchCardDetails({ query, action: jest.fn() }, "mtg", [ring], store)
    fail()

    await expect(loading).rejects.toThrow("offline")
    await fetched
    expect(query).toHaveBeenCalledTimes(1)
    expect(readCardDetail("ring-id", store)?.oracleText).toBe(solRing.oracleText)
  })

  it("refetches Lorcana text cached with its printed line wraps", async () => {
    const store = memoryStore()
    const hook = { name: "Fish Hook", quantity: 1, cardId: "fish-hook" }
    const necklace = { name: "Ursula's Shell Necklace", quantity: 1, cardId: "necklace" }
    const dodo = { name: "The Dodo", quantity: 1, cardId: "dodo" }
    const tamatoa = { name: "Tamatoa", quantity: 1, cardId: "tamatoa" }
    const fresh = new Date().toISOString()
    saveCardDetails(
      {
        "lorcana:fish-hook:": {
          oracleText: "Gets +3 ¤ until the start of your next\nturn.",
          facets: "[]",
          facetsUpdatedAt: fresh,
        },
        "lorcana:necklace:": {
          oracleText: "NOW, SING! Whenever you play a song, you may pay\n1 ⬡ to draw a card.",
          facets: "[]",
          facetsUpdatedAt: fresh,
        },
        "lorcana:dodo:": {
          oracleText: "EXTRAORDINARY SITUATION This character gets\n+1 ¤ for each 1 damage on him.",
          facets: "[]",
          facetsUpdatedAt: fresh,
        },
        "lorcana:tamatoa:": {
          oracleText: "Shift 4\nGRABBY When you play this character, draw a card.",
          facets: "[]",
          facetsUpdatedAt: fresh,
        },
      },
      store,
    )
    const query = jest.fn(async () => [
      {
        key: "lorcana:fish-hook:",
        details: { oracleText: "Gets +3 ¤ until the start of your next turn.", facets: "[]" },
      },
      {
        key: "lorcana:necklace:",
        details: {
          oracleText: "NOW, SING! Whenever you play a song, you may pay 1 ⬡ to draw a card.",
          facets: "[]",
        },
      },
      {
        key: "lorcana:dodo:",
        details: {
          oracleText: "EXTRAORDINARY SITUATION This character gets +1 ¤ for each 1 damage on him.",
          facets: "[]",
        },
      },
    ])

    await fetchCardDetails(
      { query, action: jest.fn() },
      "lorcana",
      [hook, necklace, dodo, tamatoa],
      store,
    )
    await fetchCardDetails(
      { query, action: jest.fn() },
      "lorcana",
      [hook, necklace, dodo, tamatoa],
      store,
    )

    expect(query).toHaveBeenCalledTimes(1)
    expect(query).toHaveBeenCalledWith(expect.anything(), {
      game: "lorcana",
      items: [
        { key: "lorcana:fish-hook:", catalogCardId: "fish-hook" },
        { key: "lorcana:necklace:", catalogCardId: "necklace" },
        { key: "lorcana:dodo:", catalogCardId: "dodo" },
      ],
    })
  })

  it("refreshes cached catalog legality facets after 24 hours so ban updates take effect", async () => {
    const store = memoryStore()
    const card = { name: "My Adventure Book", quantity: 1, cardId: "book-1" }
    saveCardDetails(
      {
        "lorcana:book-1:": {
          facets: JSON.stringify([{ key: "legality:core", value: "legal" }]),
          facetsUpdatedAt: new Date(Date.now() - 25 * 3_600_000).toISOString(),
        },
      },
      store,
    )
    const query = jest.fn(async () => [
      {
        key: "lorcana:book-1:",
        details: { facets: JSON.stringify([{ key: "legality:core", value: "banned" }]) },
      },
    ])

    await fetchCardDetails({ query, action: jest.fn() }, "lorcana", [card], store, {
      format: "core",
    })
    await fetchCardDetails({ query, action: jest.fn() }, "lorcana", [card], store, {
      format: "core",
    })

    expect(query).toHaveBeenCalledTimes(1)
    expect(readCardDetail("lorcana:book-1:", store)?.facets).toContain("banned")
  })

  it("heals Pauper Commander legality even when a format-less deck fetch started the shared request first", async () => {
    const store = memoryStore()
    const card = {
      name: "Rhystic Study",
      quantity: 1,
      scryfallId: "11111111-1111-4111-8111-111111111111",
    }
    const staleFromBatch = {
      typeLine: "Enchantment",
      oracleText:
        "Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.",
      commanderLegality: "legal",
      rarity: "common",
    }
    const healed = {
      ...staleFromBatch,
      pauperCommanderLegality: "banned",
    }
    let resolveBatch!: (value: { key: string; details: typeof staleFromBatch }[]) => void
    const query = jest.fn(
      () =>
        new Promise<{ key: string; details: typeof staleFromBatch }[]>((resolve) => {
          resolveBatch = resolve
        }),
    )
    const action = jest.fn(async () => [{ scryfallId: card.scryfallId, details: healed }])

    const analysisLoad = fetchCardDetails({ query, action }, "mtg", [card], store)
    const pdhLoad = fetchCardDetails({ query, action }, "mtg", [card], store, {
      format: "paupercommander",
      deviceId: "device-pdh",
    })
    resolveBatch([{ key: card.scryfallId, details: staleFromBatch }])
    await Promise.all([analysisLoad, pdhLoad])

    expect(action).toHaveBeenCalledTimes(1)
    expect(action).toHaveBeenCalledWith(expect.anything(), {
      scryfallIds: [card.scryfallId],
      deviceId: "device-pdh",
    })
    expect(readCardDetail(card.scryfallId, store)?.pauperCommanderLegality).toBe("banned")
  })

  it("coalesces concurrent Pauper Commander waiters behind a format-less fetch into one byIds repair", async () => {
    const store = memoryStore()
    const card = {
      name: "Rhystic Study",
      quantity: 1,
      scryfallId: "22222222-2222-4222-8222-222222222222",
    }
    const staleFromBatch = {
      typeLine: "Enchantment",
      oracleText:
        "Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.",
      commanderLegality: "legal",
      rarity: "common",
    }
    const healed = {
      ...staleFromBatch,
      pauperCommanderLegality: "banned",
    }
    let resolveBatch!: (value: { key: string; details: typeof staleFromBatch }[]) => void
    let resolveRepair!: (value: { scryfallId: string; details: typeof healed }[]) => void
    const query = jest.fn(
      () =>
        new Promise<{ key: string; details: typeof staleFromBatch }[]>((resolve) => {
          resolveBatch = resolve
        }),
    )
    const action = jest.fn(
      () =>
        new Promise<{ scryfallId: string; details: typeof healed }[]>((resolve) => {
          resolveRepair = resolve
        }),
    )

    const analysisLoad = fetchCardDetails({ query, action }, "mtg", [card], store)
    const validationLoad = fetchCardDetails({ query, action }, "mtg", [card], store, {
      format: "paupercommander",
      deviceId: "device-pdh",
    })
    const prefetchLoad = prefetchCardDetails(
      { query, action },
      {
        game: "mtg",
        format: "paupercommander",
        versionId: "v-coalesce",
        revision: 1,
        cards: [card],
        deviceId: "device-pdh",
      },
      store,
    )

    resolveBatch([{ key: card.scryfallId, details: staleFromBatch }])
    await analysisLoad
    await Promise.resolve()
    await Promise.resolve()

    expect(action).toHaveBeenCalledTimes(1)
    resolveRepair([{ scryfallId: card.scryfallId, details: healed }])
    await Promise.all([validationLoad, prefetchLoad])

    expect(action).toHaveBeenCalledTimes(1)
    expect(action).toHaveBeenCalledWith(expect.anything(), {
      scryfallIds: [card.scryfallId],
      deviceId: "device-pdh",
    })
    expect(readCardDetail(card.scryfallId, store)?.pauperCommanderLegality).toBe("banned")
  })
})
