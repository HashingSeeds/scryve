import { catalogDb } from "@/storage/catalogDb"
import * as analytics from "@/utils/analytics"

import { lookupPrintingPrice } from "./cardPricing"
import {
  artistOnCardBottom,
  catalogCardKingdomNames,
  catalogCardKingdomOutOfStock,
  catalogHasManaPoolPrices,
  catalogPricesAsOf,
  catalogVersion,
  catalogSplitCardIds,
  createScanCatalogLookup,
  ensureCatalogSynced,
  ensureCheckoutPricesFresh,
  resolveScannedPrinting,
  storeCatalogSetBorders,
  storeCatalogSetYears,
  scanHintForCard,
  syncCatalogPrintingsAndPrices,
} from "./catalogSync"
import { systemCommerceCapabilities } from "./systemCapabilities"
import { encodeFinishes, encodeRarity } from "../../../convex/lib/cardPricing"
import { cardTypeSection } from "../../../convex/lib/games/deckSections"
import type { CollectorHint } from "../decks/cardScan"
import {
  encodeFaceSignature,
  FACE_SIGNATURE_COLS,
  FACE_SIGNATURE_ROWS,
  quantizeFaceGrid,
} from "../decks/faceSignature"

describe("catalogSync", () => {
  beforeEach(() => {
    catalogDb.clearAll()
  })

  it("syncs printings and prices with ETag reuse and resolves scanned printings by set/collector", async () => {
    const mockFetch = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString()
      const ifNoneMatch = (init?.headers as Record<string, string> | undefined)?.["If-None-Match"]
      if (url.includes("/datasets/mtg/printings.json?")) {
        if (ifNoneMatch === '"p-v1"') return new Response(null, { status: 304 })
        return new Response(
          JSON.stringify({
            version: "2026-11-24",
            sets: { cmm: "Commander Masters", lea: "Limited Edition Alpha" },
            rows: [
              [
                "scry-cmm",
                "ora-sol",
                "Sol Ring",
                "cmm",
                "410",
                encodeRarity("uncommon"),
                encodeFinishes(["nonfoil", "foil"]),
                504123,
                "front/1/2/cmm.jpg",
              ],
              [
                "scry-lea",
                "ora-sol",
                "Sol Ring",
                "lea",
                "269",
                encodeRarity("uncommon"),
                encodeFinishes(["nonfoil"]),
                1001,
                "front/1/2/lea.jpg",
              ],
            ],
            splitCardIds: ["ora-fire-ice"],
          }),
          { status: 200, headers: { etag: '"p-v1"' } },
        )
      }
      if (url.endsWith("/datasets/mtg/prices.json")) {
        if (ifNoneMatch === '"pr-v1"') return new Response(null, { status: 304 })
        return new Response(
          JSON.stringify({
            version: "2026-11-24",
            asOf: 1_764_000_000_000,
            prices: {
              "scry-cmm": [
                199,
                550,
                null,
                150,
                null,
                249,
                649,
                110,
                300,
                180,
                null,
                900,
                2,
                null,
                3,
                null,
                249,
                1,
                199,
                3,
                169,
                null,
                215,
                120,
              ],
              "scry-lea": [45000, null, null, null, null, 49999, null, 25000],
            },
            ckOutOfStock: ["scry-lea"],
            ckNames: { "ora-wgp": "With Great Power..." },
          }),
          { status: 200, headers: { etag: '"pr-v1"' } },
        )
      }
      throw new Error(`Unexpected url: ${url}`)
    }) as unknown as typeof fetch

    const first = await syncCatalogPrintingsAndPrices("mtg", { fetcher: mockFetch, now: 1000 })
    expect(first).toEqual({ printingsUpdated: true, pricesUpdated: true })
    expect(catalogDb.hasPrintings("mtg")).toBe(true)
    expect(catalogSplitCardIds("mtg")).toEqual(new Set(["ora-fire-ice"]))
    expect(catalogCardKingdomOutOfStock("mtg")).toEqual(new Set(["scry-lea"]))
    expect(catalogCardKingdomNames("mtg")).toEqual(new Map([["ora-wgp", "With Great Power..."]]))
    expect(catalogPricesAsOf("mtg")).toBe(1_764_000_000_000)
    expect(catalogHasManaPoolPrices("mtg")).toBe(true)
    expect(
      catalogDb
        .getPricesForPrinting("mtg", "scry-cmm")
        .filter((row) => row.source === "manapool")
        .map(({ finish, retailCents }) => [finish, retailCents])
        .sort(),
    ).toEqual([
      ["etched", 900],
      ["nonfoil", 180],
    ])
    expect(
      catalogDb
        .getStoreConditionsForPrinting("mtg", "scry-cmm")
        .sort((a, b) => a.store.localeCompare(b.store)),
    ).toEqual([
      {
        game: "mtg",
        printingId: "scry-cmm",
        store: "cardkingdom",
        nmCents: 249,
        nmQty: 1,
        lpCents: 199,
        lpQty: 3,
        anyCents: 169,
      },
      {
        game: "mtg",
        printingId: "scry-cmm",
        store: "manapool",
        nmCents: 215,
        lpCents: 180,
        anyCents: 120,
        nmQty: 3,
        lpQty: 3,
        anyQty: 3,
      },
    ])

    const resolvedExact = resolveScannedPrinting("mtg", "Sol Ring", {
      setCode: "cmm",
      collectorNumber: "410",
      isFoilStar: true,
    })
    expect(resolvedExact.printing?.printingId).toBe("scry-cmm")
    expect(resolvedExact.price.retailCents).toBe(550)
    expect(resolvedExact.price.buylistCents).toBe(300)

    const resolvedLocked = resolveScannedPrinting("mtg", "Sol Ring", {}, { setLock: "lea" })
    expect(resolvedLocked.printing?.printingId).toBe("scry-lea")
    expect(resolvedLocked.price.retailCents).toBe(45000)

    const lockedOverridesFooter = resolveScannedPrinting(
      "mtg",
      "Sol Ring",
      { setCode: "cmm", collectorNumber: "410" },
      { setLock: "lea" },
    )
    expect(lockedOverridesFooter.printing?.printingId).toBe("scry-lea")

    const lockedMissingSet = resolveScannedPrinting(
      "mtg",
      "Sol Ring",
      { setCode: "cmm", collectorNumber: "410" },
      { setLock: "fdn" },
    )
    expect(lockedMissingSet.printing).toBeUndefined()

    const lpPrice = lookupPrintingPrice("mtg", "scry-cmm", "nonfoil", "LP")
    expect(lpPrice.retailCents).toBe(Math.round(199 * 0.85))
    expect(lookupPrintingPrice("mtg", "scry-lea", "foil", "NM").retailCents).toBeUndefined()
    expect(lookupPrintingPrice("mtg", "scry-lea", "foil", "NM").buylistCents).toBeUndefined()

    const second = await syncCatalogPrintingsAndPrices("mtg", {
      fetcher: mockFetch,
      now: 1000 + 8 * 86_400_000,
    })
    expect(second).toEqual({ printingsUpdated: false, pricesUpdated: false })
  })

  it("versions the prices ETag key and bypasses If-None-Match and HTTP cache when force is true", async () => {
    const sentUrls: string[] = []
    const sentEtags: (string | undefined)[] = []
    const sentCaches: (RequestCache | undefined)[] = []
    const mockFetch = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
      sentUrls.push(typeof input === "string" ? input : input.toString())
      const etag = (init?.headers as Record<string, string> | undefined)?.["If-None-Match"]
      sentEtags.push(etag)
      sentCaches.push(init?.cache)
      if (etag === '"pr-v2"') return new Response(null, { status: 304 })
      return new Response(
        JSON.stringify({
          version: "2026-12-07",
          asOf: 1_765_000_000_000,
          prices: { "scry-sol": [199] },
        }),
        { status: 200, headers: { etag: '"pr-v2"' } },
      )
    }) as unknown as typeof fetch

    catalogDb.replacePrices("mtg", [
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
    catalogDb.setMeta("mtg:prices_etag", '"stale-old-etag"')
    catalogDb.setMeta("mtg:prices_checked_at", String(1000))

    const first = await syncCatalogPrintingsAndPrices("mtg", {
      fetcher: mockFetch,
      pricesOnly: true,
      now: 1000,
    })
    expect(first).toEqual({ printingsUpdated: false, pricesUpdated: true })
    expect(sentEtags[0]).toBeUndefined()

    const staleHit = await syncCatalogPrintingsAndPrices("mtg", {
      fetcher: mockFetch,
      pricesOnly: true,
      now: 1000 + 13 * 3_600_000,
    })
    expect(staleHit).toEqual({ printingsUpdated: false, pricesUpdated: false })
    expect(sentEtags[1]).toBe('"pr-v2"')

    const forced = await syncCatalogPrintingsAndPrices("mtg", {
      fetcher: mockFetch,
      pricesOnly: true,
      force: true,
      now: 2000,
    })
    expect(forced).toEqual({ printingsUpdated: false, pricesUpdated: true })
    expect(sentEtags[2]).toBeUndefined()
    expect(sentCaches).toEqual([undefined, undefined, "reload"])
    expect(sentUrls[0]).toMatch(/\/datasets\/mtg\/prices\.json$/)
    expect(sentUrls[1]).toMatch(/\/datasets\/mtg\/prices\.json$/)
    expect(sentUrls[2]).toMatch(/\/datasets\/mtg\/prices\.json\?t=2000$/)
  })

  it("refetches the Pokémon pack past an earlier revision's fresh check and ETag", async () => {
    const revision = systemCommerceCapabilities("pokemon").printingsPackRevision
    const sent: { url: string; etag?: string }[] = []
    const mockFetch = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString()
      sent.push({
        url,
        etag: (init?.headers as Record<string, string> | undefined)?.["If-None-Match"],
      })
      if (url.includes("/prices.json")) return new Response(null, { status: 304 })
      return new Response(
        JSON.stringify({
          version: "v2",
          sets: { svp: "Scarlet & Violet Promos" },
          rows: [["svp-105", "svp-105", "Armarouge ex", "svp", "105/225", "c", 1, 0, ""]],
        }),
        { status: 200, headers: { etag: '"new"' } },
      )
    }) as unknown as typeof fetch
    const pikachu = {
      game: "pokemon",
      printingId: "old",
      cardId: "old",
      name: "Pikachu",
      nameNormalized: "pikachu",
      setCode: "svp",
      collectorNumber: "1",
      finishes: ["nonfoil" as const],
    }
    catalogDb.replacePrintings("pokemon", [pikachu], "v1")
    catalogDb.setMeta("pokemon:printings_signatures2_checked_at", "1000")
    catalogDb.setMeta("pokemon:printings_signatures2_etag", '"old"')

    await syncCatalogPrintingsAndPrices("pokemon", { fetcher: mockFetch, now: 2000 })

    expect(sent.find(({ url }) => url.includes("/printings.json"))).toEqual({
      url: expect.stringMatching(`printings\\.json\\?v=${revision}$`),
    })
    expect(catalogDb.getPrinting("pokemon", "svp-105")).toBeDefined()
    expect(catalogDb.getMeta(`pokemon:printings_${revision}_etag`)).toBe('"new"')
  })

  it("brings new prices with new printings, retrying a failed download, though prices were checked an hour ago", async () => {
    let pricesDown = true
    const mockFetch = jest.fn(async (input: string | URL | Request) => {
      if (String(input).includes("/prices.json")) {
        return pricesDown
          ? new Response(null, { status: 503 })
          : Response.json({ version: "v2", asOf: 2000, prices: { "tone-11": [30] } })
      }
      return Response.json({
        version: "v2",
        sets: { tone: "Phyrexia: All Will Be One Tokens" },
        rows: [["tone-11", "ora-mite", "Phyrexian Mite Token", "tone", "11", "c", 1, 0, ""]],
      })
    }) as unknown as typeof fetch
    const now = 100 * 86_400_000
    catalogDb.setMeta("mtg:prices_cond1_checked_at", String(now - 3_600_000))

    await expect(syncCatalogPrintingsAndPrices("mtg", { fetcher: mockFetch, now })).rejects.toThrow(
      "503",
    )
    pricesDown = false
    await expect(
      syncCatalogPrintingsAndPrices("mtg", { fetcher: mockFetch, now: now + 60_000 }),
    ).resolves.toEqual({ printingsUpdated: false, pricesUpdated: true })
    expect(lookupPrintingPrice("mtg", "tone-11").retailCents).toBe(30)
  })

  it("falls back to preview origin when prod returns 404 in prerelease builds", async () => {
    const requestedUrls: string[] = []
    const mockFetch = jest.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString()
      requestedUrls.push(url)
      if (url.startsWith("https://ygo-images.scryve.sow.care/")) {
        return new Response("Not found", { status: 404 })
      }
      if (url.includes("/datasets/mtg/printings.json?")) {
        return new Response(
          JSON.stringify({
            version: "2026-11-24",
            sets: { fdn: "Foundations" },
            rows: [
              [
                "scry-fdn",
                "ora-bolt",
                "Lightning Bolt",
                "fdn",
                "100",
                encodeRarity("uncommon"),
                encodeFinishes(["nonfoil"]),
                1234,
                "front/1/2/fdn.jpg",
              ],
            ],
          }),
          { status: 200 },
        )
      }
      return new Response(
        JSON.stringify({
          version: "2026-11-24",
          asOf: 1_764_000_000_000,
          prices: { "scry-fdn": [250] },
        }),
        { status: 200 },
      )
    }) as unknown as typeof fetch

    const synced = await syncCatalogPrintingsAndPrices("mtg", { fetcher: mockFetch, now: 1000 })
    expect(synced).toEqual({ printingsUpdated: true, pricesUpdated: true })
    expect(requestedUrls.some((url) => url.includes("multigame-preview"))).toBe(true)
    expect(catalogDb.getPrinting("mtg", "scry-fdn")?.setCode).toBe("fdn")
  })

  it("matches zero-padded stored collector numbers when queried without leading zeroes", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "fdn-0001",
          cardId: "ora-plains",
          name: "Plains",
          nameNormalized: "plains",
          setCode: "fdn",
          collectorNumber: "0001",
          finishes: ["nonfoil"],
        },
        {
          game: "mtg",
          printingId: "fdn-0002",
          cardId: "ora-plains",
          name: "Plains",
          nameNormalized: "plains",
          setCode: "fdn",
          collectorNumber: "0002",
          finishes: ["nonfoil"],
        },
      ],
      "v1",
    )

    const resolved = resolveScannedPrinting("mtg", "Plains", {
      setCode: "fdn",
      collectorNumber: "2",
    })
    expect(resolved.printing?.printingId).toBe("fdn-0002")
  })

  describe("old frames, which print no set code", () => {
    const swamp = (setCode: string, collectorNumber: string, artist: string) => ({
      game: "mtg",
      printingId: `${setCode}-${collectorNumber}`,
      cardId: "ora-swamp",
      name: "Swamp",
      nameNormalized: "swamp",
      setCode,
      collectorNumber,
      finishes: ["nonfoil"],
      artist,
    })
    beforeEach(() => {
      catalogDb.replacePrintings(
        "mtg",
        [
          swamp("10e", "372", "Dan Frazier"),
          swamp("mbs", "150", "Lars Grant-West"),
          swamp("som", "238", "Lars Grant-West"),
          swamp("zen", "238", "Jung Park"),
          swamp("zen", "239", "Jung Park"),
          swamp("ust", "214", "John Avon"),
          swamp("unh", "138", "John Avon"),
        ],
        "v1",
      )
    })

    it("pick the printing whose artist the scan read, even clipped or split", () => {
      // why: these are reads the iPhone 12 mini made of a 2011 Swamp, whose "150/155" never read.
      for (const lines of [
        ["Lars | Grant-Wes"],
        ["-Lars Grant-Wes", "2011 Wuards of the Coast LLC"],
      ]) {
        const hint = scanHintForCard("mtg", "Swamp", lines)
        expect(hint.artist).toBe("Lars Grant-West")
        expect(resolveScannedPrinting("mtg", "Swamp", hint).printing?.artist).toBe(
          "Lars Grant-West",
        )
      }
    })

    it("let a collector number read with the artist win over the artist alone", () => {
      const hint = { collectorNumber: "239", artist: "Lars Grant-West" }
      expect(resolveScannedPrinting("mtg", "Swamp", hint).printing?.printingId).toBe("zen-239")
    })

    it("let the artist read win over the finish setting", () => {
      catalogDb.replacePrintings(
        "mtg",
        [
          swamp("10e", "372", "Dan Frazier"),
          { ...swamp("p08", "1", "Brian Despain"), finishes: ["foil"] },
        ],
        "v1",
      )
      const hint = { artist: "Brian Despain" }
      expect(
        resolveScannedPrinting("mtg", "Swamp", hint, { finish: "nonfoil" }).printing?.printingId,
      ).toBe("p08-1")
    })

    it("take a foil listed with a starred number when the card prints it plain", () => {
      catalogDb.replacePrintings(
        "mtg",
        [
          swamp("10e", "64", "Dan Frazier"),
          { ...swamp("10e", "64★", "Dan Frazier"), finishes: ["foil"] },
        ],
        "v1",
      )
      const resolved = resolveScannedPrinting(
        "mtg",
        "Swamp",
        { collectorNumber: "64" },
        { setLock: "10e", finish: "foil" },
      )
      expect(resolved.printing?.collectorNumber).toBe("64★")
      const read = resolveScannedPrinting(
        "mtg",
        "Swamp",
        { setCode: "10e", collectorNumber: "64" },
        { finish: "foil" },
      )
      expect(read.printing?.collectorNumber).toBe("64★")
    })

    it("read a whole credit over the shared credit it starts", () => {
      const printings = ["Ron Spears", "Ron Spears & Post Malone"].map((artist) =>
        swamp("plst", "1", artist),
      )
      expect(artistOnCardBottom(printings, ["Illus. Ron Spears"])).toBe("Ron Spears")
    })

    it("read no artist from a few letters", () => {
      expect(scanHintForCard("mtg", "Swamp", ["Lars G"]).artist).toBeUndefined()
      expect(scanHintForCard("mtg", "Swamp", ["John"]).artist).toBeUndefined()
      expect(resolveScannedPrinting("mtg", "Swamp", {}).printing?.setCode).toBe("10e")
    })

    it("tell early basics apart by their tap wording and copyright year", () => {
      catalogDb.replacePrintings(
        "mtg",
        ["2ed", "30a", "3ed", "4ed", "cma", "lea"].map((set) => swamp(set, "1", "Dan Frazier")),
        "v1",
      )
      storeCatalogSetYears("mtg", { "2ed": 1993, "3ed": 1994, "4ed": 1995, "lea": 1993 })
      const set = (lines: string[], sessionSets?: string[]) =>
        resolveScannedPrinting("mtg", "Swamp", {
          ...scanHintForCard("mtg", "Swamp", lines),
          sessionSets,
        }).printing?.setCode
      const artist = "Illus. © Dan Frazier"
      expect(set([artist, "Tap to add * to", "your mana pool."])).toBe("2ed")
      expect(set([artist, "Tap to add * to"], ["lea"])).toBe("lea")
      expect(set(["2: Add * to", "your mana pool."])).toBe("3ed")
      expect(set([artist, "2: Add * to"], ["lea"])).toBe("3ed")
      expect(
        set([
          "Illus. Dan Frazier",
          "© 1995 Wizards of the Coast, Ine. All rights reserved.",
          "G: Add @ to your mana pool.",
        ]),
      ).toBe("4ed")
      expect(set([artist, "G: Add @ to your mana pool."])).toBe("4ed")
      expect(set([artist, "Add e to your maaa pool."])).toBe("4ed")
      expect(set([artist, "2: Add * to", "your mana pool."], ["4ed"])).toBe("3ed")
      expect(set([artist, "2: Add * to"], ["4ed"])).toBe("4ed")
      expect(set(["2: Add * to", "your mana pool.", "2: Add * to", artist], ["4ed"])).toBe("3ed")
      const year = (printed: string) =>
        scanHintForCard("mtg", "Swamp", [`© ${printed} Wizards of the Coast`]).copyrightYear
      expect(["1994", "1995", "1998", "1993-1999"].map(year)).toEqual([
        undefined,
        1995,
        1998,
        undefined,
      ])
    })

    it("let a border pick only among printings the text leaves open", () => {
      catalogDb.replacePrintings(
        "mtg",
        ["2ed", "3ed", "4ed", "cmm", "lea"].map((set, index) =>
          swamp(set, String(index + 1), "Dan Frazier"),
        ),
        "v1",
      )
      storeCatalogSetYears("mtg", { "4ed": 1995, "cmm": 2023, "lea": 1993 })
      storeCatalogSetBorders("mtg", { "2ed": ["white"], "4ed": ["white"], "lea": ["black"] })
      const set = (hint: CollectorHint) =>
        resolveScannedPrinting("mtg", "Swamp", hint).printing?.setCode
      expect(set({ border: "black", landWording: "tapWords" })).toBe("lea")
      expect(set({ border: "white", landWording: "tapWords" })).toBe("2ed")
      expect(set({ border: "black", copyrightYear: 1995 })).toBe("4ed")
      expect(set({ border: "white", candidateSetCodes: ["LEA"] })).toBe("lea")
      expect(set({ border: "white", collectorNumber: "5" })).toBe("lea")
    })

    it("guess an unread printing from the sets this scan already read", () => {
      catalogDb.replacePrintings(
        "mtg",
        [
          swamp("10e", "372", "Dan Frazier"),
          { ...swamp("40k", "181", "Jung Park"), finishes: ["foil"], tcgplayerId: 1 },
          swamp("zen", "238", "Jung Park"),
        ],
        "v1",
      )
      const guess = (hint: object, options?: object) =>
        resolveScannedPrinting("mtg", "Swamp", hint, options).printing?.setCode
      expect(guess({ sessionSets: ["fdn", "40k", "zen"] })).toBe("40k")
      expect(guess({ sessionSets: ["40k"], artist: "Dan Frazier" })).toBe("10e")
      expect(guess({ sessionSets: ["40k", "zen"] }, { finish: "nonfoil", finishKnown: true })).toBe(
        "zen",
      )
      expect(guess({ sessionSets: ["40k"] }, { finish: "nonfoil", finishKnown: true })).toBe("10e")
    })

    it("leave the artist out once a set code reads", () => {
      expect(scanHintForCard("mtg", "Swamp", ["238/249 L", "ZEN • EN Lars Grant-West"])).toEqual({
        setCode: "zen",
        collectorNumber: "238",
        language: "en",
      })
    })
  })

  it("prefers a printing supporting the requested finish and normalizes unsupported finishes", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "lea-sol",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "lea",
          collectorNumber: "269",
          finishes: ["nonfoil"],
        },
        {
          game: "mtg",
          printingId: "cmm-sol",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "cmm",
          collectorNumber: "410",
          finishes: ["nonfoil", "foil"],
        },
      ],
      "v1",
    )

    const foilScan = resolveScannedPrinting("mtg", "Sol Ring", {}, { finish: "foil" })
    expect(foilScan.printing?.printingId).toBe("cmm-sol")
    expect(foilScan.finish).toBe("foil")

    const lockedAlphaFoil = resolveScannedPrinting(
      "mtg",
      "Sol Ring",
      {},
      { setLock: "lea", finish: "foil" },
    )
    expect(lockedAlphaFoil.printing?.printingId).toBe("lea-sol")
    expect(lockedAlphaFoil.finish).toBe("nonfoil")

    const candidateMatch = resolveScannedPrinting("mtg", "Sol Ring", {
      candidateSetCodes: ["noise", "cmm"],
    })
    expect(candidateMatch.printing?.printingId).toBe("cmm-sol")

    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "10e-mind",
          cardId: "ora-mind",
          name: "Mind Stone",
          nameNormalized: "mind stone",
          setCode: "10e",
          collectorNumber: "335",
          finishes: ["nonfoil"],
        },
        {
          game: "mtg",
          printingId: "40k-mind",
          cardId: "ora-mind",
          name: "Mind Stone",
          nameNormalized: "mind stone",
          setCode: "40k",
          collectorNumber: "242",
          finishes: ["nonfoil"],
        },
      ],
      "v2",
    )
    const fuzzyMatch = resolveScannedPrinting("mtg", "Mind Stone", { setCode: "30k" })
    expect(fuzzyMatch.printing?.printingId).toBe("40k-mind")
  })

  it("keeps the catalog and retries later when a pack arrives empty", async () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "cmm-sol",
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
    const emptyPack = jest.fn(
      async () =>
        new Response(JSON.stringify({ version: "v2", sets: {}, rows: [] }), { status: 200 }),
    ) as unknown as typeof fetch

    await expect(
      syncCatalogPrintingsAndPrices("mtg", { fetcher: emptyPack, now: 1000 }),
    ).rejects.toThrow("empty")
    expect(catalogDb.getPrinting("mtg", "cmm-sol")).toBeDefined()
    expect(catalogDb.getMeta("mtg:printings_checked_at")).toBeUndefined()
  })

  it("stores low-stock counts, Mana Pool below-LP prices, and supports prices-only checkout refresh", async () => {
    const requested: string[] = []
    const mockFetch = jest.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString()
      requested.push(url)
      return new Response(
        JSON.stringify({
          version: "2026-12-03",
          asOf: 1_764_800_000_000,
          prices: {
            "scry-low": [
              100,
              null,
              null,
              null,
              null,
              249,
              null,
              null,
              null,
              180,
              null,
              null,
              2,
              null,
              1,
            ],
            "scry-mp": [
              500,
              null,
              null,
              null,
              null,
              600,
              null,
              null,
              null,
              null,
              null,
              null,
              null,
              null,
              2,
              348,
            ],
          },
        }),
        { status: 200, headers: { etag: '"pr-v2"' } },
      )
    }) as unknown as typeof fetch

    const synced = await syncCatalogPrintingsAndPrices("mtg", {
      fetcher: mockFetch,
      now: 10_000,
      pricesOnly: true,
      pricesMaxAgeMs: 2 * 3_600_000,
    })
    expect(synced).toEqual({ printingsUpdated: false, pricesUpdated: true })
    expect(requested).toHaveLength(1)
    expect(requested[0]).toContain("/datasets/mtg/prices.json")

    const lowRows = catalogDb.getPricesForPrinting("mtg", "scry-low")
    expect(lowRows.find((r) => r.source === "cardkingdom")?.stockQty).toBe(2)
    expect(lowRows.find((r) => r.source === "manapool")?.stockQty).toBe(1)

    const mpRows = catalogDb.getPricesForPrinting("mtg", "scry-mp")
    expect(mpRows.find((r) => r.source === "manapool_below_lp")).toMatchObject({
      retailCents: 348,
      stockQty: 2,
    })

    expect(
      await syncCatalogPrintingsAndPrices("mtg", {
        fetcher: mockFetch,
        now: 10_000 + 3_600_000,
        pricesOnly: true,
        pricesMaxAgeMs: 2 * 3_600_000,
      }),
    ).toEqual({ printingsUpdated: false, pricesUpdated: false })
    expect(requested).toHaveLength(1)
  })

  it("still runs the 2-hour checkout price refresh after an in-flight printings sync settles", async () => {
    const now = Date.now()
    catalogDb.setMeta("mtg:prices_cond1_checked_at", String(now - 3 * 3_600_000))
    let finishPrintings = () => {}
    const origFetch = global.fetch
    const mockFetch = jest.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString()
      if (url.includes("printings.json")) {
        await new Promise<void>((resolve) => {
          finishPrintings = resolve
        })
        return new Response(null, { status: 304 })
      }
      return new Response(
        JSON.stringify({
          version: "2026-12-03",
          asOf: now,
          prices: { "scry-sol": [150] },
        }),
        { status: 200 },
      )
    }) as unknown as typeof fetch
    global.fetch = mockFetch
    try {
      const general = ensureCatalogSynced("mtg")
      const checkout = ensureCheckoutPricesFresh("mtg", { fetcher: mockFetch, now })
      finishPrintings()
      await general
      expect(await checkout).toEqual({ printingsUpdated: false, pricesUpdated: true })
    } finally {
      global.fetch = origFetch
    }
  })

  it("serializes a general sync behind an in-flight checkout price refresh without double-fetching prices", async () => {
    const now = Date.now()
    catalogDb.setMeta("mtg:printings_borders1_checked_at", String(now))
    catalogDb.setMeta("mtg:prices_cond1_checked_at", String(now - 24 * 3_600_000))
    let finishCheckout = () => {}
    let priceFetches = 0
    const origFetch = global.fetch
    const mockFetch = jest.fn(async () => {
      priceFetches += 1
      await new Promise<void>((resolve) => {
        finishCheckout = resolve
      })
      return new Response(
        JSON.stringify({
          version: "2026-12-03",
          asOf: now,
          prices: { "scry-sol": [150] },
        }),
        { status: 200 },
      )
    }) as unknown as typeof fetch
    global.fetch = mockFetch
    try {
      const checkout = ensureCheckoutPricesFresh("mtg", { fetcher: mockFetch, now })
      const general = ensureCatalogSynced("mtg")
      finishCheckout()
      expect(await checkout).toEqual({ printingsUpdated: false, pricesUpdated: true })
      expect(await general).toEqual({ printingsUpdated: false, pricesUpdated: false })
      expect(priceFetches).toBe(1)
    } finally {
      global.fetch = origFetch
    }
  })

  it("disambiguates Pokémon printings by collector ratio denominator when no set code is read", () => {
    catalogDb.replacePrintings(
      "pokemon",
      [
        {
          game: "pokemon",
          printingId: "base1-58",
          cardId: "base1-58",
          name: "Pikachu",
          nameNormalized: "pikachu",
          setCode: "base1",
          setName: "Base Set",
          collectorNumber: "58/102",
          finishes: ["nonfoil"],
        },
        {
          game: "pokemon",
          printingId: "sv02-58",
          cardId: "sv02-58",
          name: "Pikachu",
          nameNormalized: "pikachu",
          setCode: "pal",
          setName: "Paldea Evolved",
          collectorNumber: "58/193",
          finishes: ["nonfoil", "reverse_holo"],
        },
      ],
      "v1",
    )

    const basePick = resolveScannedPrinting("pokemon", "Pikachu", {
      collectorNumber: "58",
      collectorDenominator: "102",
    })
    expect(basePick.printing?.printingId).toBe("base1-58")

    const palPick = resolveScannedPrinting("pokemon", "Pikachu", {
      collectorNumber: "58",
      collectorDenominator: "193",
    })
    expect(palPick.printing?.printingId).toBe("sv02-58")
  })

  it("uses Pokémon denominator-only hints, copyright year, and priced printings when the numerator is obscured", () => {
    catalogDb.replacePrintings(
      "pokemon",
      [
        {
          game: "pokemon",
          printingId: "xy7-52",
          cardId: "xy7-52",
          name: "Ralts",
          nameNormalized: "ralts",
          setCode: "aor",
          setName: "Ancient Origins",
          collectorNumber: "52/98",
          tcgplayerId: 1001,
          finishes: ["nonfoil", "reverse_holo"],
        },
        {
          game: "pokemon",
          printingId: "swsh10-060",
          cardId: "swsh10-060",
          name: "Ralts",
          nameNormalized: "ralts",
          setCode: "asr",
          setName: "Astral Radiance",
          collectorNumber: "060/189",
          tcgplayerId: 272261,
          finishes: ["nonfoil", "reverse_holo"],
        },
        {
          game: "pokemon",
          printingId: "30th-c-023",
          cardId: "30th-c-023",
          name: "M Gardevoir EX",
          nameNormalized: "m gardevoir ex",
          setCode: "30c",
          setName: "30th Classic Collection",
          collectorNumber: "023/30",
          finishes: ["nonfoil"],
        },
        {
          game: "pokemon",
          printingId: "xy11-112",
          cardId: "xy11-112",
          name: "M Gardevoir EX",
          nameNormalized: "m gardevoir ex",
          setCode: "sts",
          setName: "Steam Siege",
          collectorNumber: "112/114",
          tcgplayerId: 121236,
          finishes: ["foil"],
        },
      ],
      "v1",
    )
    catalogDb.setMeta("pokemon:set_years", JSON.stringify({ aor: 2015, asr: 2022 }))

    expect(
      resolveScannedPrinting("pokemon", "Ralts", { collectorDenominator: "189" }).printing
        ?.printingId,
    ).toBe("swsh10-060")
    expect(
      resolveScannedPrinting("pokemon", "Ralts", { copyrightYear: 2022 }).printing?.printingId,
    ).toBe("swsh10-060")
    expect(resolveScannedPrinting("pokemon", "M Gardevoir EX", {}).printing?.printingId).toBe(
      "xy11-112",
    )
  })

  it("keeps an art hash from a synced pack and uses it instead of the stored fallback", async () => {
    const mockFetch = jest.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString()
      if (url.includes("/datasets/mtg/printings.json")) {
        return new Response(
          JSON.stringify({
            version: "2026-12-15",
            sets: { cmm: "Commander Masters" },
            rows: [
              [
                "sol-base",
                "ora-sol",
                "Sol Ring",
                "cmm",
                "410",
                encodeRarity("uncommon"),
                encodeFinishes(["nonfoil"]),
                504123,
                "front/1/2/base.jpg",
                "",
                "",
                "0000000000000000",
              ],
              [
                "sol-alt",
                "ora-sol",
                "Sol Ring",
                "cmm",
                "410",
                encodeRarity("uncommon"),
                encodeFinishes(["nonfoil"]),
                0,
                "front/1/2/alt.jpg",
                "",
                "",
                "0000000000000003",
              ],
            ],
          }),
          { status: 200 },
        )
      }
      if (url.includes("/datasets/mtg/prices.json")) {
        return new Response(
          JSON.stringify({ version: "2026-12-15", asOf: 1, prices: { "sol-base": [100] } }),
          {
            status: 200,
          },
        )
      }
      throw new Error(`Unexpected url: ${url}`)
    }) as unknown as typeof fetch

    await syncCatalogPrintingsAndPrices("mtg", { fetcher: mockFetch, now: 1000 })

    expect(catalogDb.getPrinting("mtg", "sol-alt")?.artHash).toBe("0000000000000003")
    const fallback = resolveScannedPrinting("mtg", "Sol Ring", {
      setCode: "cmm",
      collectorNumber: "410",
    })
    expect(fallback.printing?.printingId).toBe("sol-base")
    expect(fallback.artHashSelected).toBe(false)
    const picked = resolveScannedPrinting(
      "mtg",
      "Sol Ring",
      { setCode: "cmm", collectorNumber: "410" },
      { artHash: "0000000000000003" },
    )
    expect(picked.printing?.printingId).toBe("sol-alt")
    expect(picked.artHashSelected).toBe(true)
    const tied = resolveScannedPrinting(
      "mtg",
      "Sol Ring",
      { setCode: "cmm", collectorNumber: "410" },
      { artHash: "0000000000000001" },
    )
    expect(tied.printing?.printingId).toBe("sol-base")
    expect(tied.artHashSelected).toBe(false)
  })

  it("picks a stamped sibling printing from the live face signature", () => {
    const cells = Array.from(
      { length: FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS },
      (_, i) => 80 + (i % FACE_SIGNATURE_COLS) * 4 + Math.floor(i / FACE_SIGNATURE_COLS) * 2,
    )
    const quantized = quantizeFaceGrid(cells)
    const minValue = Math.min(...quantized)
    const selected = quantized
      .map((value, index) => ({ value, index }))
      .filter((entry) => entry.value === minValue)
      .slice(0, 4)
      .map((entry) => entry.index)
    const liveSignature = cells.map((v) => v.toString(16).padStart(2, "0")).join("")
    const base = {
      game: "pokemon",
      printingId: "sv06-012",
      cardId: "sv06-012",
      name: "Phantump",
      nameNormalized: "phantump",
      setCode: "twm",
      collectorNumber: "012/167",
      finishes: ["nonfoil"],
      faceSignature: encodeFaceSignature(
        selected,
        selected.map(() => 15),
      ),
    }
    const stamped = {
      ...base,
      printingId: "tcg:570363",
      cardId: "tcg:570363",
      variant: "Trick or Trade 2024",
      faceSignature: encodeFaceSignature(
        selected,
        selected.map((index) => quantized[index] ?? 8),
      ),
    }
    catalogDb.replacePrintings("pokemon", [base, stamped], "v1")
    const hint = { setCode: "twm", collectorNumber: "012/167" }
    expect(resolveScannedPrinting("pokemon", "Phantump", hint).printing?.printingId).toBe(
      "sv06-012",
    )
    const picked = resolveScannedPrinting("pokemon", "Phantump", hint, {
      faceSignature: liveSignature,
    })
    expect(picked.printing?.printingId).toBe("tcg:570363")
    expect(picked.signatureSelected).toBe(true)
    expect(
      resolveScannedPrinting(
        "pokemon",
        "Phantump",
        { setCode: "twm" },
        { faceSignature: liveSignature },
      ).printing?.printingId,
    ).toBe("tcg:570363")
    expect(
      resolveScannedPrinting("pokemon", "Phantump", {}, { faceSignature: liveSignature }).printing
        ?.printingId,
    ).toBe("tcg:570363")
  })

  it("narrows face signature matching by copyright year and ratio before picking a stamp", () => {
    const liveSignature = Array.from(
      { length: FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS },
      () => "64",
    ).join("")
    const base = {
      game: "pokemon",
      printingId: "sv06-012",
      cardId: "sv06-012",
      name: "Phantump",
      nameNormalized: "phantump",
      setCode: "twm",
      collectorNumber: "012/167",
      finishes: ["nonfoil"],
      faceSignature: encodeFaceSignature([0, 1, 2, 3], [15, 15, 15, 15]),
    }
    const stamped = {
      ...base,
      printingId: "tcg:570363",
      cardId: "tcg:570363",
      variant: "Trick or Trade 2024",
      faceSignature: encodeFaceSignature([0, 1, 2, 3], [8, 8, 8, 8]),
    }
    const otherStamp = {
      ...base,
      printingId: "tcg:515647",
      cardId: "tcg:515647",
      setCode: "lor",
      collectorNumber: "016/196",
      variant: "Trick or Trade 2023",
      faceSignature: encodeFaceSignature([0, 1, 2, 3], [8, 8, 8, 8]),
    }
    catalogDb.replacePrintings("pokemon", [base, stamped, otherStamp], "v1")
    catalogDb.setMeta("pokemon:set_years", JSON.stringify({ twm: 2024, lor: 2023 }))
    const byYear = resolveScannedPrinting(
      "pokemon",
      "Phantump",
      { copyrightYear: 2024 },
      { faceSignature: liveSignature },
    )
    expect(byYear.printing?.printingId).toBe("tcg:570363")
    expect(byYear.signatureSelected).toBe(true)
    expect(
      resolveScannedPrinting(
        "pokemon",
        "Phantump",
        { collectorNumber: "012", collectorDenominator: "167" },
        { faceSignature: liveSignature },
      ).printing?.printingId,
    ).toBe("tcg:570363")
    expect(
      resolveScannedPrinting("pokemon", "Phantump", {}, { faceSignature: liveSignature })
        .signatureSelected,
    ).toBe(false)
  })

  it("reuses name candidates within one lookup and leaves locks, art, and face signatures unchanged", () => {
    const liveSignature = Array.from(
      { length: FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS },
      () => "64",
    ).join("")
    const base = {
      game: "pokemon",
      printingId: "sv06-012",
      cardId: "sv06-012",
      name: "Phantump",
      nameNormalized: "phantump",
      setCode: "twm",
      collectorNumber: "012/167",
      finishes: ["nonfoil"],
      faceSignature: encodeFaceSignature([0, 1, 2, 3], [15, 15, 15, 15]),
    }
    const stamped = {
      ...base,
      printingId: "tcg:570363",
      cardId: "tcg:570363",
      variant: "Trick or Trade 2024",
      faceSignature: encodeFaceSignature([0, 1, 2, 3], [8, 8, 8, 8]),
    }
    const sol = {
      game: "mtg",
      printingId: "sol-base",
      cardId: "ora-sol",
      name: "Sol Ring",
      nameNormalized: "sol ring",
      setCode: "cmm",
      collectorNumber: "410",
      finishes: ["nonfoil", "foil"],
      tcgplayerId: 1,
      artist: "Mark Tedin",
      artHash: "0000000000000000",
    }
    const alt = {
      ...sol,
      printingId: "sol-alt",
      tcgplayerId: 0,
      artHash: "0000000000000003",
    }
    const lea = {
      ...sol,
      printingId: "lea-sol",
      setCode: "lea",
      collectorNumber: "269",
      finishes: ["nonfoil"],
    }
    catalogDb.replacePrintings("pokemon", [base, stamped], "v1")
    catalogDb.replacePrintings("mtg", [sol, alt, lea], "v1")
    const directHint = scanHintForCard("mtg", "Sol Ring", ["Mark Tedin"])
    const resolveHint = { ...directHint, setCode: "cmm", collectorNumber: "410" }
    const directFirst = resolveScannedPrinting("mtg", "Sol Ring", resolveHint, {
      setLock: "cmm",
      finish: "nonfoil",
      artHash: alt.artHash,
    })
    const directFoil = resolveScannedPrinting("mtg", "Sol Ring", resolveHint, { finish: "foil" })
    const stampedHint = { setCode: "twm", collectorNumber: "012/167" }
    const directStamped = resolveScannedPrinting("pokemon", "Phantump", stampedHint, {
      faceSignature: liveSignature,
    })
    const byName = jest.spyOn(catalogDb, "findPrintingsByName")
    try {
      const lookup = createScanCatalogLookup()
      const hint = scanHintForCard("mtg", "Sol Ring", ["Mark Tedin"], lookup)
      expect(hint).toEqual(directHint)
      expect(hint.artist).toBe("Mark Tedin")
      const first = resolveScannedPrinting(
        "mtg",
        "Sol Ring",
        resolveHint,
        { setLock: "cmm", finish: "nonfoil", artHash: alt.artHash },
        lookup,
      )
      expect(first).toEqual(directFirst)
      expect(first).toMatchObject({ artHashSelected: true })
      expect(first.printing?.printingId).toBe("sol-alt")
      const foil = resolveScannedPrinting(
        "mtg",
        "Sol Ring",
        resolveHint,
        { finish: "foil" },
        lookup,
      )
      expect(foil).toEqual(directFoil)
      expect(foil.finish).toBe("foil")
      const locked = resolveScannedPrinting(
        "mtg",
        "Sol Ring",
        resolveHint,
        { setLock: "lea" },
        lookup,
      )
      expect(locked.printing?.printingId).toBe("lea-sol")
      expect(locked.finish).toBe("nonfoil")
      expect(byName).toHaveBeenCalledTimes(1)

      const stampedPick = resolveScannedPrinting(
        "pokemon",
        "Phantump",
        stampedHint,
        { faceSignature: liveSignature },
        lookup,
      )
      expect(stampedPick).toEqual(directStamped)
      expect(stampedPick.printing?.printingId).toBe("tcg:570363")
      expect(stampedPick.signatureSelected).toBe(true)
      expect(byName).toHaveBeenCalledTimes(2)

      const nextFrame = createScanCatalogLookup()
      resolveScannedPrinting("mtg", "Sol Ring", resolveHint, {}, nextFrame)
      expect(byName).toHaveBeenCalledTimes(3)
      resolveScannedPrinting("mtg", "Sol Ring", resolveHint, {})
      expect(byName).toHaveBeenCalledTimes(4)
    } finally {
      byName.mockRestore()
    }
  })

  it("keeps an exact unique collector match instead of scoring another sibling group", () => {
    const liveSignature = Array.from(
      { length: FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS },
      () => "64",
    ).join("")
    const unique = {
      game: "pokemon",
      printingId: "svp-085",
      cardId: "svp-085",
      name: "Pikachu",
      nameNormalized: "pikachu",
      setCode: "svp",
      collectorNumber: "085/091",
      finishes: ["nonfoil"],
    }
    const base = {
      ...unique,
      printingId: "svp-027",
      cardId: "svp-027",
      collectorNumber: "027/091",
      faceSignature: encodeFaceSignature([0, 1, 2, 3], [15, 15, 15, 15]),
    }
    const stamped = {
      ...base,
      printingId: "tcg:900027",
      cardId: "tcg:900027",
      variant: "Promo",
      faceSignature: encodeFaceSignature([0, 1, 2, 3], [8, 8, 8, 8]),
    }
    catalogDb.replacePrintings("pokemon", [unique, base, stamped], "v1")
    catalogDb.setMeta("pokemon:set_years", JSON.stringify({ svp: 2025 }))
    const picked = resolveScannedPrinting(
      "pokemon",
      "Pikachu",
      { collectorNumber: "085", collectorDenominator: "091", copyrightYear: 2025 },
      { faceSignature: liveSignature },
    )
    expect(picked.printing?.printingId).toBe("svp-085")
    expect(picked.signatureSelected).toBe(false)
  })

  it("keeps the base sibling when the live signature matches it", () => {
    const liveSignature = Array.from(
      { length: FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS },
      () => "64",
    ).join("")
    const base = {
      game: "pokemon",
      printingId: "sv06-012",
      cardId: "sv06-012",
      name: "Phantump",
      nameNormalized: "phantump",
      setCode: "twm",
      collectorNumber: "012/167",
      finishes: ["nonfoil"],
      faceSignature: encodeFaceSignature([0, 1, 2, 3], [8, 8, 8, 8]),
    }
    const stamped = {
      ...base,
      printingId: "tcg:570363",
      cardId: "tcg:570363",
      variant: "Trick or Trade 2024",
      faceSignature: encodeFaceSignature([0, 1, 2, 3], [15, 15, 15, 15]),
    }
    catalogDb.replacePrintings("pokemon", [base, stamped], "v1")
    const picked = resolveScannedPrinting(
      "pokemon",
      "Phantump",
      { collectorNumber: "012", collectorDenominator: "167" },
      { faceSignature: liveSignature },
    )
    expect(picked.printing?.printingId).toBe("sv06-012")
    expect(picked.signatureSelected).toBe(true)
  })

  it("resolves a One Piece pack by card code and files a leader by its local category", async () => {
    const printingsPack = {
      version: "v1",
      sets: { op01: "OP01: Romance Dawn" },
      rows: [
        [
          "tcg:453505",
          "OP01-002",
          "Trafalgar Law",
          "op01",
          "OP01-002",
          encodeRarity("L"),
          encodeFinishes(["nonfoil"]),
          453505,
          "https://tcgplayer-cdn.tcgplayer.com/product/453505_200w.jpg",
          "",
        ],
      ],
    }
    const pricesPack = { version: "v1", asOf: 1000, prices: { "tcg:453505": [125] } }
    const mockFetch = jest.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString()
      if (url.includes("/datasets/onepiece/printings.json")) {
        return new Response(JSON.stringify(printingsPack), { status: 200 })
      }
      if (url.includes("/datasets/onepiece/prices.json")) {
        return new Response(JSON.stringify(pricesPack), { status: 200 })
      }
      throw new Error(`Unexpected url: ${url}`)
    }) as unknown as typeof fetch

    await syncCatalogPrintingsAndPrices("onepiece", { fetcher: mockFetch, now: 1000 })
    await catalogDb.replaceLocalCardsAsync(
      "onepiece",
      [
        {
          cardId: "OP01-002",
          nameKey: "trafalgar law",
          json: JSON.stringify({
            cardId: "OP01-002",
            name: "Trafalgar Law",
            category: "Leader",
          }),
        },
      ],
      "v1",
    )

    const law = resolveScannedPrinting("onepiece", "Trafalgar Law", {
      setCode: "op01",
      collectorNumber: "OP01-002",
    })
    expect(law.printing?.printingId).toBe("tcg:453505")
    expect(catalogDb.getLocalCard("onepiece", "OP01-002")?.category).toBe("Leader")
    expect(cardTypeSection("onepiece", { category: "Leader" })).toBe("leader")
  })

  describe("Pokémon manifest", () => {
    const PRINTINGS_A = "a".repeat(32)
    const PRICES_A = "b".repeat(32)
    const PRICES_B = "c".repeat(32)
    const T = 1_000_000
    const printingsPack = {
      version: "v1",
      sets: { svp: "Scarlet & Violet Promos" },
      rows: [["svp-105", "svp-105", "Armarouge ex", "svp", "105/225", "c", 1, 0, ""]],
    }
    const pricesPack = (cents: number) => ({
      version: "v1",
      asOf: 1,
      prices: { "svp-105": [cents] },
    })

    function mirror(options: { manifest?: object; failPath?: string }) {
      const requested: string[] = []
      const fetcher = jest.fn(async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input.toString()
        const path = new URL(url).pathname
        requested.push(path + new URL(url).search)
        if (options.failPath && path.includes(options.failPath)) {
          return new Response(null, { status: 500 })
        }
        if (path.endsWith("/manifest.json")) {
          return options.manifest
            ? Response.json(options.manifest)
            : new Response(null, { status: 404 })
        }
        if (path.includes("/packs/printings-") || path.endsWith("/printings.json")) {
          return Response.json(printingsPack)
        }
        if (path.endsWith(`/packs/prices-${PRICES_B}.json`)) return Response.json(pricesPack(250))
        return Response.json(pricesPack(199))
      }) as unknown as typeof fetch
      return { fetcher, requested }
    }

    const price = () =>
      catalogDb.getPricesForPrinting("pokemon", "svp-105").find((row) => row.source === "tcgplayer")
        ?.retailCents

    it("downloads only packs whose id changed and keeps prices fresh without replacing rows", async () => {
      const first = mirror({
        manifest: { printings: PRINTINGS_A, prices: PRICES_A, pricesAsOf: 10 },
      })
      await expect(
        syncCatalogPrintingsAndPrices("pokemon", { fetcher: first.fetcher, now: T }),
      ).resolves.toEqual({ printingsUpdated: true, pricesUpdated: true })
      expect(first.requested).toEqual([
        "/datasets/pokemon/manifest.json",
        `/datasets/pokemon/packs/printings-${PRINTINGS_A}.json`,
        `/datasets/pokemon/packs/prices-${PRICES_A}.json`,
      ])
      expect(catalogPricesAsOf("pokemon")).toBe(10)

      await syncCatalogPrintingsAndPrices("pokemon", { fetcher: first.fetcher, now: T + 60_000 })
      expect(first.requested).toHaveLength(3)

      const version = catalogVersion("pokemon")
      const unchanged = mirror({
        manifest: { printings: PRINTINGS_A, prices: PRICES_A, pricesAsOf: 20 },
      })
      await expect(
        syncCatalogPrintingsAndPrices("pokemon", {
          fetcher: unchanged.fetcher,
          now: T + 16 * 60_000,
        }),
      ).resolves.toEqual({ printingsUpdated: false, pricesUpdated: false })
      expect(unchanged.requested).toEqual(["/datasets/pokemon/manifest.json"])
      expect(catalogVersion("pokemon")).toBe(version)
      expect(catalogPricesAsOf("pokemon")).toBe(20)

      const repriced = mirror({
        manifest: { printings: "d".repeat(32), prices: PRICES_B, pricesAsOf: 30 },
      })
      await expect(
        ensureCheckoutPricesFresh("pokemon", {
          force: true,
          fetcher: repriced.fetcher,
          now: T + 17 * 60_000,
        }),
      ).resolves.toEqual({ printingsUpdated: false, pricesUpdated: true })
      expect(repriced.requested).toEqual([
        `/datasets/pokemon/manifest.json?t=${T + 17 * 60_000}`,
        `/datasets/pokemon/packs/prices-${PRICES_B}.json`,
      ])
      expect(price()).toBe(250)
    })

    it("reads the legacy packs when the manifest is missing and asks again after the cooldown", async () => {
      const legacy = mirror({})
      await expect(
        syncCatalogPrintingsAndPrices("pokemon", { fetcher: legacy.fetcher, now: T }),
      ).resolves.toEqual({ printingsUpdated: true, pricesUpdated: true })
      expect([...new Set(legacy.requested.map((path) => path.split("?")[0]))]).toEqual([
        "/datasets/pokemon/manifest.json",
        "/datasets/pokemon/printings.json",
        "/datasets/pokemon/prices.json",
      ])

      const requestedBefore = legacy.requested.length
      await syncCatalogPrintingsAndPrices("pokemon", { fetcher: legacy.fetcher, now: T + 60_000 })
      expect(legacy.requested).toHaveLength(requestedBefore)

      const published = mirror({
        manifest: { printings: PRINTINGS_A, prices: PRICES_B, pricesAsOf: 40 },
      })
      await syncCatalogPrintingsAndPrices("pokemon", {
        fetcher: published.fetcher,
        now: T + 16 * 60_000,
      })
      expect(published.requested[0]).toBe("/datasets/pokemon/manifest.json")
      expect(price()).toBe(250)
    })

    it("keeps the catalog and falls back to the legacy pack when a manifest pack fails", async () => {
      const first = mirror({
        manifest: { printings: PRINTINGS_A, prices: PRICES_A, pricesAsOf: 10 },
      })
      await syncCatalogPrintingsAndPrices("pokemon", { fetcher: first.fetcher, now: T })
      expect(catalogDb.getMeta("pokemon:prices_pack_id")).toBe(PRICES_A)

      const broken = mirror({
        manifest: { printings: PRINTINGS_A, prices: PRICES_B, pricesAsOf: 40 },
        failPath: `/packs/prices-${PRICES_B}`,
      })
      await expect(
        ensureCheckoutPricesFresh("pokemon", {
          force: true,
          fetcher: broken.fetcher,
          now: T + 60_000,
        }),
      ).resolves.toMatchObject({ pricesUpdated: true })
      expect(broken.requested.map((path) => path.split("?")[0])).toContain(
        "/datasets/pokemon/prices.json",
      )
      expect(catalogDb.getPrinting("pokemon", "svp-105")).toBeDefined()
      expect(price()).toBe(199)
      expect(catalogDb.getMeta("pokemon:prices_pack_id")).toBe("")
    })
  })

  describe("catalog_sync_completed telemetry", () => {
    const PRINTINGS_A = "a".repeat(32)
    const PRICES_A = "b".repeat(32)
    const PRICES_B = "c".repeat(32)
    const T = 2_000_000
    const mtgPrintings = {
      version: "2026-12-20",
      sets: { cmm: "Commander Masters" },
      rows: [["scry-cmm", "ora-sol", "Sol Ring", "cmm", "410", "u", 1, 504123, ""]],
    }
    const mtgPrices = {
      version: "2026-12-20",
      asOf: T,
      prices: { "scry-cmm": [199] },
    }
    const pokemonPrintings = {
      version: "v1",
      sets: { svp: "Scarlet & Violet Promos" },
      rows: [["svp-105", "svp-105", "Armarouge ex", "svp", "105/225", "c", 1, 0, ""]],
    }
    const pokemonPrices = {
      version: "v1",
      asOf: T,
      prices: { "svp-105": [199] },
    }

    let captureSpy: jest.SpyInstance

    beforeEach(() => {
      analytics.setAnalyticsEnabled(true)
      captureSpy = jest.spyOn(analytics, "captureAnalytics").mockImplementation(() => undefined)
      captureSpy.mockClear()
    })

    afterEach(() => {
      captureSpy.mockRestore()
      analytics.setAnalyticsEnabled(false)
    })

    it("emits legacy telemetry on network syncs, stays silent on local short-circuits, and reports errors", async () => {
      const legacyFetch = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString()
        const etag = (init?.headers as Record<string, string> | undefined)?.["If-None-Match"]
        if (url.includes("/datasets/mtg/printings.json")) {
          if (etag === '"p1"') return new Response(null, { status: 304 })
          return new Response(JSON.stringify(mtgPrintings), {
            status: 200,
            headers: { etag: '"p1"' },
          })
        }
        if (url.endsWith("/datasets/mtg/prices.json")) {
          if (etag === '"pr1"') return new Response(null, { status: 304 })
          return new Response(JSON.stringify(mtgPrices), {
            status: 200,
            headers: { etag: '"pr1"' },
          })
        }
        throw new Error(`Unexpected url: ${url}`)
      }) as unknown as typeof fetch

      await syncCatalogPrintingsAndPrices("mtg", { fetcher: legacyFetch, now: T })
      expect(captureSpy).toHaveBeenCalledTimes(1)
      const [firstEvent, firstProps] = captureSpy.mock.calls[0]
      expect(firstEvent).toBe("catalog_sync_completed")
      expect(firstProps).toEqual({
        game: "mtg",
        mode: "legacy",
        printingsUpdated: true,
        pricesUpdated: true,
        fetchMs: expect.any(Number),
        sqliteMs: expect.any(Number),
        totalMs: expect.any(Number),
        outcome: "ok",
      })
      expect(firstProps.fetchMs).toBeGreaterThanOrEqual(0)
      expect(firstProps.sqliteMs).toBeGreaterThanOrEqual(0)
      expect(firstProps.totalMs).toBeGreaterThanOrEqual(0)

      const sanitized = analytics.analyticsProperties("catalog_sync_completed", {
        ...firstProps,
        userId: "should-strip",
        email: "user@example.com",
      })
      expect(sanitized).toMatchObject(firstProps)
      expect(sanitized).not.toHaveProperty("userId")
      expect(sanitized).not.toHaveProperty("email")

      captureSpy.mockClear()
      await syncCatalogPrintingsAndPrices("mtg", { fetcher: legacyFetch, now: T + 60_000 })
      expect(captureSpy).not.toHaveBeenCalled()

      await syncCatalogPrintingsAndPrices("mtg", {
        fetcher: legacyFetch,
        now: T + 13 * 3_600_000,
      })
      expect(captureSpy).toHaveBeenCalledTimes(1)
      expect(captureSpy).toHaveBeenCalledWith(
        "catalog_sync_completed",
        expect.objectContaining({
          game: "mtg",
          mode: "legacy",
          printingsUpdated: false,
          pricesUpdated: false,
          sqliteMs: 0,
          outcome: "ok",
        }),
      )

      captureSpy.mockClear()
      const failingFetch = jest.fn(
        async () => new Response("Internal error", { status: 500 }),
      ) as unknown as typeof fetch
      await expect(
        syncCatalogPrintingsAndPrices("mtg", {
          fetcher: failingFetch,
          now: T + 26 * 3_600_000,
        }),
      ).rejects.toThrow("Catalog fetch failed (500)")
      expect(captureSpy).toHaveBeenCalledTimes(1)
      expect(captureSpy).toHaveBeenCalledWith(
        "catalog_sync_completed",
        expect.objectContaining({
          game: "mtg",
          mode: "legacy",
          printingsUpdated: false,
          pricesUpdated: false,
          outcome: "error",
        }),
      )
    })

    it("emits manifest telemetry on network checks, stays silent within 15 minutes, and reports manifest errors", async () => {
      const manifestFetch = (options: { pricesId?: string; failPath?: string } = {}) =>
        jest.fn(async (input: string | URL | Request) => {
          const url = typeof input === "string" ? input : input.toString()
          const path = new URL(url).pathname
          if (options.failPath && path.includes(options.failPath)) {
            return new Response(null, { status: 500 })
          }
          if (path.endsWith("/manifest.json")) {
            return Response.json({
              printings: PRINTINGS_A,
              prices: options.pricesId ?? PRICES_A,
              pricesAsOf: T,
            })
          }
          if (path.includes("/packs/printings-") || path.endsWith("/printings.json")) {
            return Response.json(pokemonPrintings)
          }
          return Response.json(pokemonPrices)
        }) as unknown as typeof fetch

      await syncCatalogPrintingsAndPrices("pokemon", { fetcher: manifestFetch(), now: T })
      expect(captureSpy).toHaveBeenCalledTimes(1)
      expect(captureSpy).toHaveBeenCalledWith(
        "catalog_sync_completed",
        expect.objectContaining({
          game: "pokemon",
          mode: "manifest",
          printingsUpdated: true,
          pricesUpdated: true,
          outcome: "ok",
        }),
      )

      captureSpy.mockClear()
      await syncCatalogPrintingsAndPrices("pokemon", {
        fetcher: manifestFetch(),
        now: T + 5 * 60_000,
      })
      expect(captureSpy).not.toHaveBeenCalled()

      await syncCatalogPrintingsAndPrices("pokemon", {
        fetcher: manifestFetch(),
        now: T + 16 * 60_000,
      })
      expect(captureSpy).toHaveBeenCalledTimes(1)
      expect(captureSpy).toHaveBeenCalledWith(
        "catalog_sync_completed",
        expect.objectContaining({
          game: "pokemon",
          mode: "manifest",
          printingsUpdated: false,
          pricesUpdated: false,
          sqliteMs: 0,
          outcome: "ok",
        }),
      )

      captureSpy.mockClear()
      await ensureCheckoutPricesFresh("pokemon", {
        force: true,
        fetcher: manifestFetch({ pricesId: PRICES_B, failPath: `/packs/prices-${PRICES_B}` }),
        now: T + 17 * 60_000,
      })
      expect(captureSpy).toHaveBeenCalledTimes(2)
      expect(captureSpy).toHaveBeenNthCalledWith(
        1,
        "catalog_sync_completed",
        expect.objectContaining({
          game: "pokemon",
          mode: "manifest",
          printingsUpdated: false,
          pricesUpdated: false,
          outcome: "error",
        }),
      )
      expect(captureSpy).toHaveBeenNthCalledWith(
        2,
        "catalog_sync_completed",
        expect.objectContaining({
          game: "pokemon",
          mode: "legacy",
          printingsUpdated: false,
          pricesUpdated: true,
          outcome: "ok",
        }),
      )

      expect(
        analytics.analyticsProperties("catalog_sync_completed", {
          game: "pokemon-ja",
          mode: "manifest",
          printingsUpdated: false,
          pricesUpdated: true,
          fetchMs: 42.4,
          sqliteMs: 18.6,
          totalMs: 61,
          outcome: "ok",
        }),
      ).toMatchObject({
        game: "pokemon-ja",
        mode: "manifest",
        printingsUpdated: false,
        pricesUpdated: true,
        fetchMs: 42,
        sqliteMs: 19,
        totalMs: 61,
        outcome: "ok",
      })
    })

    it("suppresses telemetry when analytics consent is off or revoked mid-sync", async () => {
      const okFetch = jest.fn(async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input.toString()
        if (url.includes("/printings.json")) return Response.json(mtgPrintings)
        return Response.json(mtgPrices)
      }) as unknown as typeof fetch

      analytics.setAnalyticsEnabled(false)
      captureSpy.mockClear()
      await syncCatalogPrintingsAndPrices("mtg", { fetcher: okFetch, now: T })
      expect(captureSpy).not.toHaveBeenCalled()

      catalogDb.clearAll()
      analytics.setAnalyticsEnabled(true)
      captureSpy.mockClear()
      const revokingFetch = jest.fn(async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input.toString()
        analytics.setAnalyticsEnabled(false)
        if (url.includes("/printings.json")) return Response.json(mtgPrintings)
        return Response.json(mtgPrices)
      }) as unknown as typeof fetch

      await syncCatalogPrintingsAndPrices("mtg", { fetcher: revokingFetch, now: T })
      expect(captureSpy).not.toHaveBeenCalled()
    })
  })
})
