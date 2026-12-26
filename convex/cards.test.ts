import { makeConvexTest } from "../test/convexTest"
import { stepClock } from "../test/steppingClock"
import { api, internal } from "./_generated/api"
import { deckRateLimiter } from "./lib/deckRateLimits"
import { normalizeScryfallCatalogCard } from "./lib/games/magic"
import { normalizePokemonCards } from "./lib/games/pokemon"
import rushCards from "./lib/games/rushCards.json"

function response(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  )
}

function stallFetchUntilTimeout() {
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  const timeoutSpy = jest.spyOn(AbortSignal, "timeout").mockImplementation(() => timeout(10))
  jest
    .spyOn(global, "fetch")
    .mockImplementation(
      (_input, init) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
        ),
    )
  return timeoutSpy
}

const pokemonCard = {
  id: "base1-4",
  localId: "4",
  name: "Charizard",
  category: "Pokemon",
  image: "https://assets.tcgdex.net/en/base/base1/4",
  set: { id: "base1" },
}

describe("card provider caching and health", () => {
  afterEach(() => jest.restoreAllMocks())

  it("gives up on a stalled Scryfall search as unavailable", async () => {
    const timeoutSpy = stallFetchUntilTimeout()
    await expect(
      makeConvexTest().action(api.cards.search, { query: "Llanowar Elves" }),
    ).rejects.toMatchObject({ data: { code: "scryfall_unavailable" } })
    expect(timeoutSpy).toHaveBeenCalledWith(10_000)
  })

  it("answers a Magic name search from saved cards while Scryfall is paused", async () => {
    const shivan = {
      id: "11111111-1111-1111-1111-111111111111",
      oracle_id: "22222222-2222-2222-2222-222222222222",
      name: "Shivan Dragon",
      type_line: "Creature — Dragon",
      color_identity: ["R"],
    }
    jest
      .spyOn(global, "fetch")
      .mockImplementationOnce(() => response({ data: [shivan] }))
      .mockImplementationOnce(() => response({ object: "error" }, 429))
    const t = makeConvexTest()
    const catalogOnly = [
      ...Array.from({ length: 20 }, (_, n) => ({
        id: `catalog-only-${n}`,
        oracle_id: `catalog-only-oracle-${n}`,
        name: `Dragon Whelp ${n}`,
      })),
      { ...shivan, id: "33333333-3333-3333-3333-333333333333" },
    ].flatMap((card) => normalizeScryfallCatalogCard(card) ?? [])
    await t.mutation(internal.cardCatalog.cacheMany, { cards: catalogOnly })
    await t.action(api.cards.search, { query: "Shivan" })
    await expect(t.action(api.cards.search, { query: "Ancestral" })).rejects.toMatchObject({
      data: { code: "scryfall_unavailable" },
    })

    await expect(t.action(api.cards.search, { query: "Dragon" })).resolves.toEqual([
      expect.objectContaining({ scryfallId: shivan.id, name: "Shivan Dragon" }),
    ])
    for (const query of ["Dragon id<=r", "-Dragon", "Dragon Angel"])
      await expect(t.action(api.cards.search, { query })).rejects.toMatchObject({
        data: { code: "scryfall_rate_limited" },
      })
  })

  it("does not count a queued Scryfall search that a 429 cooldown stops before sending", async () => {
    let answer = () => {}
    const fetchSpy = jest
      .spyOn(global, "fetch")
      .mockImplementation(
        () => new Promise((resolve) => (answer = () => resolve(response({}, 429)))),
      )
    const t = makeConvexTest()
    const usage = () => t.run((ctx) => ctx.db.query("scryfallUsage").collect())
    const searches = Promise.allSettled([
      t.action(api.cards.search, { query: "Llanowar Elves" }),
      t.action(api.cards.search, { query: "Shivan Dragon" }),
    ])
    while (!fetchSpy.mock.calls.length || (await usage())[0]?.requests !== 2)
      await new Promise((resolve) => setTimeout(resolve, 5))
    answer()

    expect((await searches).map((result) => result.status)).toEqual(["rejected", "rejected"])
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(await usage()).toEqual([
      expect.objectContaining({ endpoint: "/cards/search", requests: 1, rateLimited: 1 }),
    ])
  })

  it("serves Rush card text from its own catalog and never sends Rush IDs to YGOPRODeck", async () => {
    const t = makeConvexTest()
    const fetchSpy = jest.spyOn(global, "fetch").mockRejectedValue(new Error("unexpected provider"))
    const card = { ...rushCards[0], game: "ygo" as const }
    await t.mutation(internal.cardCatalog.cacheMany, { cards: [card] })
    const result = await t.action(api.cards.byCatalogId, { game: "ygo", cardId: card.cardId })
    expect(result).toMatchObject({ identityNamespace: "konami-rush", name: card.name })
    expect(result.text).toBeTruthy()
    await expect(
      t.action(api.cards.byCatalogId, { game: "ygo", cardId: "rush:missing" }),
    ).rejects.toMatchObject({
      data: { code: "card_not_found", message: "Rush Duel card is not in the catalog" },
    })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("enriches legacy Magic references once and serves Commander metadata in batches", async () => {
    const id = "11111111-1111-1111-1111-111111111111"
    const t = makeConvexTest()
    await t.mutation(internal.cards.cache, {
      scryfallId: id,
      oracleId: id,
      name: "Sai, Master Thopterist",
      setName: "Core Set 2019",
      commanderEligibility: "eligible",
      commanderLegality: "legal",
      pauperCommanderLegality: "not_legal",
      colorIdentity: "U",
    })
    const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(() =>
      response({
        id,
        oracle_id: id,
        name: "Sai, Master Thopterist",
        set_name: "Core Set 2019",
        type_line: "Legendary Creature — Human Artificer",
        color_identity: ["U"],
        legalities: { commander: "legal", paupercommander: "not_legal" },
        keywords: ["Flying", "Ward"],
        power: "1",
        toughness: "4",
      }),
    )
    const metadata = {
      commanderEligibility: "eligible",
      commanderLegality: "legal",
      pauperCommanderLegality: "not_legal",
      colorIdentity: "U",
      keywords: "Flying\nWard",
      power: "1",
    }
    await expect(t.action(api.cards.byId, { scryfallId: id })).resolves.toMatchObject(metadata)
    await expect(t.action(api.cards.byId, { scryfallId: id })).resolves.toMatchObject(metadata)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(
      await t.query(api.cards.detailsBatch, { game: "mtg", items: [{ key: id, scryfallId: id }] }),
    ).toEqual([{ key: id, details: expect.objectContaining(metadata) }])
  })

  it("refreshes Magic references cached before Pauper Commander legality shipped", async () => {
    const id = "11111111-1111-1111-1111-111111111111"
    const t = makeConvexTest()
    await t.mutation(internal.cards.cache, {
      scryfallId: id,
      oracleId: id,
      name: "Rhystic Study",
      setName: "Prophecy",
      commanderEligibility: "eligible",
      commanderLegality: "legal",
      colorIdentity: "U",
      keywords: ["Ward"].join("\n"),
    })
    const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(() =>
      response({
        id,
        oracle_id: id,
        name: "Rhystic Study",
        set_name: "Prophecy",
        type_line: "Enchantment",
        color_identity: ["U"],
        legalities: { commander: "legal", paupercommander: "banned" },
        keywords: [],
      }),
    )
    // why: detailsBatch keeps serving rows to older installed clients; the client detects the missing field and repairs through byId.
    expect(
      await t.query(api.cards.detailsBatch, { game: "mtg", items: [{ key: id, scryfallId: id }] }),
    ).toEqual([
      { key: id, details: expect.not.objectContaining({ pauperCommanderLegality: "banned" }) },
    ])
    await expect(t.action(api.cards.byId, { scryfallId: id })).resolves.toMatchObject({
      pauperCommanderLegality: "banned",
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(
      await t.query(api.cards.detailsBatch, { game: "mtg", items: [{ key: id, scryfallId: id }] }),
    ).toEqual([
      { key: id, details: expect.objectContaining({ pauperCommanderLegality: "banned" }) },
    ])
  })

  it("batch-heals a 100-card PDH deck via byIds in two collection requests without exhausting guest quota or failing on omitted PDH legality", async () => {
    const t = makeConvexTest()
    const ids = Array.from(
      { length: 100 },
      (_, index) => `aaaaaaaa-aaaa-aaaa-aaaa-${String(index).padStart(12, "0")}`,
    )
    for (const id of ids) {
      await t.mutation(internal.cards.cache, {
        scryfallId: id,
        oracleId: id,
        name: `Card ${id}`,
        setName: "Commander Masters",
        commanderEligibility: "ineligible",
        commanderLegality: "legal",
        colorIdentity: "U",
        keywords: "",
      })
    }
    const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { identifiers: { id: string }[] }
      return response({
        object: "list",
        data: body.identifiers.map(({ id }, index) => ({
          id,
          oracle_id: id,
          name: `Card ${id}`,
          set_name: "Commander Masters",
          type_line: "Instant",
          color_identity: ["U"],
          legalities:
            index === 0 ? { commander: "legal" } : { commander: "legal", paupercommander: "legal" },
          keywords: [],
        })),
      })
    })

    const first = await t.action(api.cards.byIds, {
      scryfallIds: ids.slice(0, 75),
      deviceId: "guest-device-0001",
    })
    const second = await t.action(api.cards.byIds, {
      scryfallIds: ids.slice(75),
      deviceId: "guest-device-0001",
    })
    expect(first).toHaveLength(75)
    expect(second).toHaveLength(25)
    expect(first[0].details.pauperCommanderLegality).toBe("not_legal")
    expect(first[1].details.pauperCommanderLegality).toBe("legal")
    expect(fetchSpy).toHaveBeenCalledTimes(2)

    const cached = await t.action(api.cards.byIds, {
      scryfallIds: ids.slice(0, 75),
      deviceId: "guest-device-0002",
    })
    expect(cached).toHaveLength(75)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it("refreshes expired Commander metadata in byIds while keeping fresh cards cached", async () => {
    const t = makeConvexTest()
    const expiredId = "bbbbbbbb-bbbb-4bbb-8bbb-000000000001"
    const freshId = "bbbbbbbb-bbbb-4bbb-8bbb-000000000002"
    for (const [id, name] of [
      [expiredId, "Expired Candidate"],
      [freshId, "Fresh Candidate"],
    ]) {
      await t.mutation(internal.cards.cache, {
        scryfallId: id,
        oracleId: id,
        name,
        setName: "Commander",
        commanderEligibility: "eligible",
        commanderLegality: "legal",
        pauperCommanderLegality: "not_legal",
        colorIdentity: "U",
        keywords: "",
      })
    }
    const oldUpdatedAt = Date.now() - 25 * 60 * 60 * 1000
    await t.run(async (ctx) => {
      const expired = await ctx.db
        .query("cardReferences")
        .withIndex("by_scryfall_id", (q) => q.eq("scryfallId", expiredId))
        .unique()
      if (!expired) throw new Error("Missing reference")
      await ctx.db.patch(expired._id, { updatedAt: oldUpdatedAt })
    })
    const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { identifiers: { id: string }[] }
      return response({
        object: "list",
        data: body.identifiers.map(({ id }) => ({
          id,
          oracle_id: id,
          name: "Expired Candidate",
          set_name: "Commander",
          type_line: "Legendary Creature — Human",
          color_identity: ["U"],
          legalities: { commander: "banned", paupercommander: "not_legal" },
          keywords: [],
        })),
      })
    })

    const results = await t.action(api.cards.byIds, {
      scryfallIds: [expiredId, freshId],
      deviceId: "guest-device-0003",
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(results).toEqual([
      expect.objectContaining({
        scryfallId: expiredId,
        details: expect.objectContaining({ commanderLegality: "banned" }),
      }),
      expect.objectContaining({
        scryfallId: freshId,
        details: expect.objectContaining({ commanderLegality: "legal" }),
      }),
    ])
  })

  it("bypasses server cache rows older than minUpdatedAt in byIds and byId while keeping newer rows cached", async () => {
    const t = makeConvexTest()
    const olderId = "cccccccc-cccc-4ccc-8ccc-000000000001"
    const newerId = "cccccccc-cccc-4ccc-8ccc-000000000002"
    const singleId = "cccccccc-cccc-4ccc-8ccc-000000000003"
    const now = Date.now()
    const boundary = now - 2 * 60 * 60 * 1000
    for (const [id, name, updatedAt] of [
      [olderId, "Older Cached", now - 4 * 60 * 60 * 1000],
      [newerId, "Newer Cached", now - 60 * 60 * 1000],
      [singleId, "Single Cached", now - 4 * 60 * 60 * 1000],
    ] as const) {
      await t.mutation(internal.cards.cache, {
        scryfallId: id,
        oracleId: id,
        name,
        setName: "Commander",
        commanderEligibility: "ineligible",
        commanderLegality: "legal",
        pauperCommanderLegality: "not_legal",
        colorIdentity: "",
        keywords: "",
      })
      await t.run(async (ctx) => {
        const row = await ctx.db
          .query("cardReferences")
          .withIndex("by_scryfall_id", (q) => q.eq("scryfallId", id))
          .unique()
        if (!row) throw new Error("Missing reference")
        await ctx.db.patch(row._id, { updatedAt })
      })
    }
    const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (url.endsWith("/cards/collection")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { identifiers: { id: string }[] }
        return response({
          object: "list",
          data: body.identifiers.map(({ id }) => ({
            id,
            oracle_id: id,
            name: "Older Cached",
            set_name: "Commander",
            type_line: "Artifact",
            color_identity: [],
            legalities: { commander: "banned", paupercommander: "not_legal" },
            keywords: [],
          })),
        })
      }
      return response({
        id: singleId,
        oracle_id: singleId,
        name: "Single Cached",
        set_name: "Commander",
        type_line: "Artifact",
        color_identity: [],
        legalities: { commander: "banned", paupercommander: "not_legal" },
        keywords: [],
      })
    })

    const batch = await t.action(api.cards.byIds, {
      scryfallIds: [olderId, newerId],
      deviceId: "guest-device-boundary",
      minUpdatedAt: boundary,
    })
    expect(batch).toEqual([
      expect.objectContaining({
        scryfallId: olderId,
        details: expect.objectContaining({ commanderLegality: "banned" }),
      }),
      expect.objectContaining({
        scryfallId: newerId,
        details: expect.objectContaining({ commanderLegality: "legal" }),
      }),
    ])
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))).toEqual({
      identifiers: [{ id: olderId }],
    })

    const single = await t.action(api.cards.byId, {
      scryfallId: singleId,
      deviceId: "guest-device-boundary",
      minUpdatedAt: boundary,
    })
    expect(single.commanderLegality).toBe("banned")
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it("refreshes Commander metadata older than a day and reports its cache timestamp", async () => {
    const id = "11111111-1111-1111-1111-111111111111"
    const t = makeConvexTest()
    await t.mutation(internal.cards.cache, {
      scryfallId: id,
      oracleId: id,
      name: "Candidate",
      setName: "Commander",
      commanderEligibility: "eligible",
      commanderLegality: "legal",
      pauperCommanderLegality: "not_legal",
      colorIdentity: "U",
    })
    const oldUpdatedAt = Date.now() - 25 * 60 * 60 * 1000
    await t.run(async (ctx) => {
      const cached = await ctx.db
        .query("cardReferences")
        .withIndex("by_scryfall_id", (q) => q.eq("scryfallId", id))
        .unique()
      if (!cached) throw new Error("Missing reference")
      await ctx.db.patch(cached._id, { updatedAt: oldUpdatedAt })
    })
    const oldDetails = await t.query(api.cards.detailsBatch, {
      game: "mtg",
      items: [{ key: id, scryfallId: id }],
    })
    expect(oldDetails[0].details.commanderRulesUpdatedAt).toBe(new Date(oldUpdatedAt).toISOString())
    const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(() =>
      response({
        id,
        oracle_id: id,
        name: "Candidate",
        set_name: "Commander",
        type_line: "Legendary Creature — Human",
        color_identity: ["U"],
        legalities: { commander: "banned", paupercommander: "not_legal" },
        keywords: [],
      }),
    )
    const refreshed = await t.action(api.cards.byId, { scryfallId: id })
    expect(refreshed.commanderLegality).toBe("banned")
    expect(Date.parse(refreshed.commanderRulesUpdatedAt ?? "")).toBeGreaterThan(oldUpdatedAt)
    const cached = await t.action(api.cards.byId, { scryfallId: id })
    expect(cached.commanderRulesUpdatedAt).toEqual(expect.any(String))
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it.each([503, 429])(
    "keeps stale card details and their timestamp when refresh returns %s",
    async (status) => {
      const id = "11111111-1111-1111-1111-111111111111"
      const t = makeConvexTest()
      await t.mutation(internal.cards.cache, {
        scryfallId: id,
        oracleId: id,
        name: "Candidate",
        setName: "Commander",
        oracleText: "Flying",
        imageUrl: "https://cards.scryfall.io/normal/candidate.jpg",
        commanderEligibility: "eligible",
        commanderLegality: "legal",
        pauperCommanderLegality: "not_legal",
        colorIdentity: "U",
      })
      const oldUpdatedAt = Date.now() - 25 * 60 * 60 * 1000
      await t.run(async (ctx) => {
        const cached = await ctx.db
          .query("cardReferences")
          .withIndex("by_scryfall_id", (q) => q.eq("scryfallId", id))
          .unique()
        if (!cached) throw new Error("Missing reference")
        await ctx.db.patch(cached._id, { updatedAt: oldUpdatedAt })
      })
      jest.spyOn(global, "fetch").mockImplementation(() => response({}, status))
      await expect(t.action(api.cards.byId, { scryfallId: id })).resolves.toMatchObject({
        oracleText: "Flying",
        imageUrl: "https://cards.scryfall.io/normal/candidate.jpg",
        commanderRulesUpdatedAt: new Date(oldUpdatedAt).toISOString(),
      })
      const cached = await t.query(internal.cards.cachedById, { scryfallId: id })
      expect(cached?.updatedAt).toBe(oldUpdatedAt)
      await expect(
        t.action(api.cards.byId, { scryfallId: "22222222-2222-2222-2222-222222222222" }),
      ).rejects.toMatchObject({
        data: { code: status === 429 ? "scryfall_rate_limited" : "scryfall_unavailable" },
      })
    },
  )

  it("upgrades a text-only cache after image access is enabled", async () => {
    const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(() => response([pokemonCard]))
    const t = makeConvexTest()
    const actor = t.withIdentity({ subject: "pokemon-searcher" })

    await t.mutation(internal.integrationManifest.setCapabilityOverride, {
      game: "pokemon",
      capability: "images",
      release: "disabled",
    })
    const textOnly = await actor.action(api.cards.search, {
      game: "pokemon",
      query: "charizard",
    })
    expect(textOnly).toMatchObject([{ name: "Charizard" }])
    expect(textOnly[0]).not.toHaveProperty("imageUrl")
    const cachedTextOnly = await t.query(internal.cardCatalog.searchCached, {
      game: "pokemon",
      query: "charizard",
      limit: 20,
    })
    expect(cachedTextOnly[0]).not.toHaveProperty("imageUrl")

    await t.mutation(internal.integrationManifest.setCapabilityOverride, {
      game: "pokemon",
      capability: "images",
      release: "enabled",
    })
    const withImages = await actor.action(api.cards.search, {
      game: "pokemon",
      query: "charizard",
    })
    expect(withImages[0]).toMatchObject({
      imageUrl: "https://assets.tcgdex.net/en/base/base1/4/high.webp",
    })

    await actor.action(api.cards.search, { game: "pokemon", query: "charizard" })
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it.each([
    {
      game: "pokemon",
      provider: "tcgdex",
      cardId: "missing-card",
      body: {},
      httpStatus: 404,
      code: "card_not_found",
      status: "healthy",
    },
    {
      game: "ygo",
      provider: "ygoprodeck",
      cardId: "12345678",
      body: { data: [] },
      httpStatus: 200,
      code: "card_not_found",
      status: "healthy",
    },
    {
      game: "pokemon",
      provider: "tcgdex",
      cardId: "base1-4",
      body: {},
      httpStatus: 503,
      code: "card_provider_unavailable",
      status: "unavailable",
    },
  ])(
    "records a $game $httpStatus lookup as $code with $status provider health",
    async ({ game, provider, cardId, body, httpStatus, code, status }) => {
      jest.spyOn(global, "fetch").mockImplementation(() => response(body, httpStatus))
      const t = makeConvexTest()
      const actor = t.withIdentity({ subject: `${game}-lookup` })

      await expect(actor.action(api.cards.byCatalogId, { game, cardId })).rejects.toMatchObject({
        data: { code },
      })
      await expect(
        actor.query(api.providerHealth.current, { game, provider, operation: "card-lookup" }),
      ).resolves.toMatchObject({ status, httpStatus })
    },
  )

  it("records unmatched Pokemon references as healthy card-not-found responses", async () => {
    const fetchSpy = jest.spyOn(global, "fetch")
    const t = makeConvexTest()
    const actor = t.withIdentity({ subject: "pokemon-reference-lookup" })

    await expect(
      actor.action(api.cards.byPokemonReference, {
        name: "Charizard",
        originalReference: "not-a-set-reference",
      }),
    ).rejects.toMatchObject({ data: { code: "card_not_found" } })
    expect(fetchSpy).not.toHaveBeenCalled()
    await expect(
      actor.query(api.providerHealth.current, {
        game: "pokemon",
        provider: "tcgdex",
        operation: "card-reference-lookup",
      }),
    ).resolves.toMatchObject({ status: "healthy", httpStatus: 404 })
  })

  it("reports a Pokemon reference search 404 as card-not-found rather than provider failure", async () => {
    jest.spyOn(global, "fetch").mockImplementation(() => response({}, 404))
    const t = makeConvexTest()
    const actor = t.withIdentity({ subject: "pokemon-reference-404" })
    await expect(
      actor.action(api.cards.byPokemonReference, {
        name: "Riolu",
        originalReference: "MEG 76",
      }),
    ).rejects.toMatchObject({ data: { code: "card_not_found" } })
  })

  it("reports Scryfall 404 lookups as card-not-found", async () => {
    jest.spyOn(global, "fetch").mockImplementation(() => response({}, 404))
    const t = makeConvexTest()
    const actor = t.withIdentity({ subject: "magic-lookup" })

    await expect(
      actor.action(api.cards.byCatalogId, { game: "mtg", cardId: "missing-card" }),
    ).rejects.toMatchObject({ data: { code: "card_not_found" } })
    await expect(
      actor.action(api.cards.byId, {
        scryfallId: "11111111-1111-1111-1111-111111111111",
      }),
    ).rejects.toMatchObject({ data: { code: "card_not_found" } })
  })
})

describe("image fallback candidates", () => {
  afterEach(() => jest.restoreAllMocks())

  it.each(["Card", "Printing"])(
    "pauses Scryfall lookups with a typed error when %s lookup is rate limited",
    async (lookup) => {
      const id = "11111111-1111-1111-1111-111111111111"
      const fetchSpy = jest.spyOn(global, "fetch")
      if (lookup === "Printing") fetchSpy.mockImplementationOnce(() => response({ oracle_id: id }))
      fetchSpy.mockImplementationOnce(() => response({ object: "error" }, 429))
      const t = makeConvexTest()
      await expect(
        t.action(api.cards.imageFallbacks, { game: "mtg", cardId: id }),
      ).rejects.toMatchObject({
        data: { code: "scryfall_rate_limited", retryAfterMs: 30_000 },
      })
      await expect(
        t.action(api.cards.imageFallbacks, { game: "mtg", cardId: id }),
      ).rejects.toMatchObject({ data: { code: "scryfall_rate_limited" } })
      expect(fetchSpy).toHaveBeenCalledTimes(lookup === "Printing" ? 2 : 1)
    },
  )

  it("reports a failed lookup as unavailable without pausing Scryfall", async () => {
    const id = "11111111-1111-1111-1111-111111111111"
    const fetchSpy = jest
      .spyOn(global, "fetch")
      .mockImplementationOnce(() => response({ object: "error" }, 500))
      .mockImplementationOnce(() => response({ oracle_id: id }))
      .mockImplementationOnce(() =>
        response({
          data: [
            {
              id: "alternate",
              oracle_id: id,
              name: "Same card",
              image_uris: { normal: "working" },
            },
          ],
        }),
      )
    const t = makeConvexTest()
    await expect(
      t.action(api.cards.imageFallbacks, { game: "mtg", cardId: id }),
    ).rejects.toMatchObject({
      data: {
        code: "scryfall_unavailable",
        message: `Card lookup failed (Scryfall HTTP 500, card ${id})`,
      },
    })
    expect(await t.action(api.cards.imageFallbacks, { game: "mtg", cardId: id })).toEqual([
      "working",
    ])
    expect(fetchSpy).toHaveBeenCalledTimes(3)
  })

  it("finds Magic artwork by oracle identity without changing the stored printing", async () => {
    const id = "11111111-1111-1111-1111-111111111111"
    const fetchSpy = jest
      .spyOn(global, "fetch")
      .mockImplementationOnce(() => response({ oracle_id: id }))
      .mockImplementationOnce(() =>
        response({
          data: [
            {
              id: "other",
              oracle_id: "wrong",
              name: "Wrong card",
              image_uris: { normal: "wrong" },
            },
            {
              id: "alternate",
              oracle_id: id,
              name: "Same card",
              image_uris: { normal: "working" },
            },
          ],
        }),
      )
    const t = makeConvexTest()
    expect(await t.action(api.cards.imageFallbacks, { game: "mtg", cardId: id })).toEqual([
      "working",
    ])
    expect(String(fetchSpy.mock.calls[1][0])).toContain("unique=prints")
    await t.run(async (ctx) => expect(await ctx.db.query("cardPrintings").take(1)).toEqual([]))
  })

  it("reuses Magic artwork for every printing of a known card without asking Scryfall again", async () => {
    const oracleId = "22222222-2222-2222-2222-222222222222"
    const printings = [
      "33333333-3333-3333-3333-333333333333",
      "44444444-4444-4444-4444-444444444444",
    ]
    const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(() =>
      response({
        data: [
          {
            id: printings[1],
            oracle_id: oracleId,
            name: "Same card",
            image_uris: { normal: "art" },
          },
        ],
      }),
    )
    const t = makeConvexTest()
    await t.mutation(internal.cards.cacheMany, {
      cards: printings.map((scryfallId) => ({ scryfallId, oracleId, name: "Same card" })),
    })
    for (const cardId of [...printings, printings[0]])
      expect(await t.action(api.cards.imageFallbacks, { game: "mtg", cardId })).toEqual(["art"])
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(String(fetchSpy.mock.calls[0][0])).toContain("/cards/search")
  })

  it("uses Yu-Gi-Oh alternate artwork through the existing mirror", async () => {
    jest
      .spyOn(global, "fetch")
      .mockImplementation(() =>
        response({ data: [{ id: 1, name: "Same card", card_images: [{ id: 1 }, { id: 2 }] }] }),
      )
    const t = makeConvexTest()
    expect(await t.action(api.cards.imageFallbacks, { game: "ygo", cardId: "1" })).toEqual([
      "https://ygo-images.scryve.sow.care/images/yugioh/cards/1.jpg",
      "https://ygo-images.scryve.sow.care/images/yugioh/cards/2.jpg",
    ])
  })

  it("matches Pokemon gameplay, rejecting different HP, attack costs, and Pocket cards", async () => {
    const original = {
      id: "me05-039",
      name: "Dhelmise",
      category: "Pokemon",
      hp: 140,
      stage: "Basic",
      types: ["Psychic"],
      attacks: [
        { name: "Vengeful Anchor", cost: ["Psychic"], damage: "30+", effect: "Same rules" },
      ],
    }
    const base = "https://assets.tcgdex.net/en/me/me05/"
    const candidates = [
      { ...original, id: "hp", hp: 90, image: `${base}1` },
      {
        ...original,
        id: "cost",
        attacks: [{ ...original.attacks[0], cost: ["Colorless"] }],
        image: `${base}2`,
      },
      { ...original, id: "pocket", image: "https://assets.tcgdex.net/en/tcgp/A1/1" },
      { ...original, id: "match", image: `${base}091` },
    ]
    const fetchSpy = jest.spyOn(global, "fetch").mockImplementation((input) => {
      const url = String(input)
      if (url.includes("/cards?")) return response(candidates)
      return response(
        url.endsWith(original.id) ? original : candidates.find((card) => url.endsWith(card.id)),
      )
    })
    stepClock()
    const t = makeConvexTest()
    expect(
      await t.action(api.cards.imageFallbacks, { game: "pokemon", cardId: original.id }),
    ).toEqual([`${base}091/high.webp`])
    expect(fetchSpy.mock.calls.some(([url]) => String(url).endsWith("/pocket"))).toBe(false)
  })

  it("returns no candidates for bundled Rush cards and rejects invalid identities", async () => {
    const fetchSpy = jest.spyOn(global, "fetch")
    const t = makeConvexTest()
    expect(await t.action(api.cards.imageFallbacks, { game: "ygo", cardId: "rush:15150" })).toEqual(
      [],
    )
    await expect(
      t.action(api.cards.imageFallbacks, { game: "pokemon", cardId: " " }),
    ).rejects.toMatchObject({ data: { code: "invalid_card_identifier" } })
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

it("does not fetch fallback images when image access is disabled", async () => {
  const t = makeConvexTest()
  const fetchSpy = jest.spyOn(global, "fetch")
  try {
    await t.mutation(internal.integrationManifest.setCapabilityOverride, {
      game: "pokemon",
      capability: "images",
      release: "disabled",
    })
    await expect(
      t.action(api.cards.imageFallbacks, { game: "pokemon", cardId: "me05-039" }),
    ).rejects.toThrow()
    expect(fetchSpy).not.toHaveBeenCalled()
  } finally {
    fetchSpy.mockRestore()
  }
})

it.each([
  {
    category: "Trainer",
    trainerType: "Item",
    effect: "Put a Pokémon or a Basic Energy card from your discard pile into your hand.",
  },
  { category: "Energy", energyType: "Normal" },
])("upgrades cached Pokemon summaries and preserves full $category details", async (details) => {
  const summary = {
    id: "me02.5-196",
    name: details.category === "Trainer" ? "Night Stretcher" : "Basic Psychic Energy",
    image: "https://assets.tcgdex.net/en/me/me02.5/196",
  }
  const full = { ...summary, ...details }
  const t = makeConvexTest()
  const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(() => response(full))
  try {
    await t.mutation(internal.cardCatalog.cacheMany, { cards: normalizePokemonCards(summary) })
    const args = { game: "pokemon", cardId: summary.id }
    const result = await t.action(api.cards.byCatalogId, args)
    expect(result.typeLabel).toContain(details.category)
    expect(result.text).toBe("effect" in details ? details.effect : undefined)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    await t.mutation(internal.cardCatalog.cacheMany, { cards: normalizePokemonCards(summary) })
    const cached = await t.action(api.cards.byCatalogId, args)
    expect(cached.typeLabel).toBe(result.typeLabel)
    expect(cached.text).toBe(result.text)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  } finally {
    fetchSpy.mockRestore()
  }
})

it("caps Pokemon fallback detail requests and prioritizes the original set", async () => {
  const original = {
    id: "me05-039",
    name: "Dhelmise",
    category: "Pokemon",
    hp: 140,
    attacks: [{ name: "Vengeful Anchor" }],
  }
  const candidates = Array.from({ length: 19 }, (_, i) => ({
    id: `older-${i}`,
    name: original.name,
  }))
  candidates.push({ id: "me05-091", name: original.name })
  const calls: string[] = []
  const fetchSpy = jest.spyOn(global, "fetch").mockImplementation((input) => {
    const url = String(input)
    calls.push(url)
    if (url.includes("/cards?")) return response(candidates)
    if (url.endsWith(original.id)) return response(original)
    if (url.endsWith("me05-091"))
      return response({
        ...original,
        id: "me05-091",
        image: "https://assets.tcgdex.net/en/me/me05/091",
      })
    return response({ ...original, hp: 90 })
  })
  const nowSpy = stepClock()
  try {
    const t = makeConvexTest()
    expect(
      await t.action(api.cards.imageFallbacks, { game: "pokemon", cardId: original.id }),
    ).toEqual(["https://assets.tcgdex.net/en/me/me05/091/high.webp"])
    expect(calls).toHaveLength(10)
    expect(calls[2]).toContain("me05-091")
  } finally {
    fetchSpy.mockRestore()
    nowSpy.mockRestore()
  }
})

it("allows guest card searches and enforces the shared guest quota", async () => {
  const nowSpy = jest.spyOn(Date, "now").mockReturnValue(1_000_000)
  const t = makeConvexTest()
  const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(() => response([pokemonCard]))
  try {
    await expect(
      t.action(api.cards.search, { game: "pokemon", query: "charizard" }),
    ).resolves.toMatchObject([{ name: "Charizard", cardId: "base1-4" }])
    await t.run(async (ctx) => {
      await deckRateLimiter.limit(ctx, "guestShare", { count: 19 })
    })
    await expect(
      t.action(api.cards.search, { game: "pokemon", query: "charizard" }),
    ).resolves.toMatchObject([{ name: "Charizard" }])
    await expect(
      t.action(api.cards.search, { game: "pokemon", query: "pikachu" }),
    ).rejects.toMatchObject({ data: { code: "rate_limited" } })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  } finally {
    fetchSpy.mockRestore()
    nowSpy.mockRestore()
  }
})

it("caps provider lookups per signed-in caller without touching cached cards or other callers", async () => {
  const cachedId = "33333333-3333-3333-3333-333333333333"
  const uncachedId = (index: number) =>
    `${String(index).padStart(8, "0")}-4444-4444-4444-444444444444`
  const t = makeConvexTest()
  await t.mutation(internal.cards.cache, {
    scryfallId: cachedId,
    oracleId: cachedId,
    name: "Sol Ring",
    setName: "Commander 2021",
    commanderEligibility: "ineligible",
    commanderLegality: "legal",
    pauperCommanderLegality: "not_legal",
    colorIdentity: "",
    keywords: "",
  })
  const fetchSpy = jest.spyOn(global, "fetch").mockImplementation((input) => {
    const id = String(input).split("/").pop() ?? ""
    return response({ id, oracle_id: id, name: "Avenge", set_name: "Test" })
  })
  try {
    const drainer = t.withIdentity({
      subject: "card-drainer",
      tokenIdentifier: "test|card-drainer",
    })
    await t.run(async (ctx) => {
      await deckRateLimiter.limit(ctx, "cardLookup", { key: "test|card-drainer", count: 19 })
    })
    await drainer.action(api.cards.byId, { scryfallId: uncachedId(0) })
    const callsAtLimit = fetchSpy.mock.calls.length
    await expect(
      drainer.action(api.cards.byId, { scryfallId: uncachedId(20) }),
    ).rejects.toMatchObject({ data: { code: "rate_limited", retryAfterMs: expect.any(Number) } })
    await expect(
      drainer.action(api.cards.search, { game: "mtg", query: "avenge" }),
    ).rejects.toMatchObject({ data: { code: "rate_limited" } })
    await expect(
      drainer.action(api.cards.imageFallbacks, { game: "mtg", cardId: uncachedId(21) }),
    ).rejects.toMatchObject({ data: { code: "rate_limited" } })
    expect(fetchSpy).toHaveBeenCalledTimes(callsAtLimit)
    await expect(drainer.action(api.cards.byId, { scryfallId: cachedId })).resolves.toMatchObject({
      name: "Sol Ring",
    })

    const other = t.withIdentity({ subject: "card-other" })
    await expect(
      other.action(api.cards.byId, { scryfallId: uncachedId(30) }),
    ).resolves.toMatchObject({ name: "Avenge" })
    await expect(t.action(api.cards.byId, { scryfallId: uncachedId(31) })).resolves.toMatchObject({
      name: "Avenge",
    })
  } finally {
    fetchSpy.mockRestore()
  }
})

it("gives each guest device its own lookup budget inside one budget all guests share", async () => {
  // why: buckets refill once per second, so a frozen clock keeps a slow runner from refilling them.
  const nowSpy = jest.spyOn(Date, "now").mockReturnValue(1_000_000)
  const t = makeConvexTest()
  const fetchSpy = jest.spyOn(global, "fetch").mockImplementation((input) => {
    const id = String(input).split("/").pop() ?? ""
    return response({ ...pokemonCard, id, localId: id.split("-").pop(), hp: 120 })
  })
  const lookup = (cardId: string, deviceId?: string) =>
    t.action(api.cards.byCatalogId, { game: "pokemon", cardId, deviceId })
  try {
    await expect(lookup("base1-1")).resolves.toMatchObject({ cardId: "base1-1" })
    const drained = "device_drained01"
    await t.run(async (ctx) => {
      await deckRateLimiter.limit(ctx, "guestCardLookup", { key: `device:${drained}`, count: 20 })
    })
    const fetches = fetchSpy.mock.calls.length
    await expect(lookup("base1-2", drained)).rejects.toMatchObject({
      data: { code: "rate_limited", retryAfterMs: expect.any(Number) },
    })
    expect(fetchSpy).toHaveBeenCalledTimes(fetches)
    await expect(lookup("base1-1", drained)).resolves.toMatchObject({ cardId: "base1-1" })
    expect(fetchSpy).toHaveBeenCalledTimes(fetches)

    await expect(lookup("base1-3", "device_fresh0001")).resolves.toMatchObject({
      cardId: "base1-3",
    })
    // why: base1-1 and base1-3 each spent one shared token, so 18 more empties it.
    await t.run(async (ctx) => {
      await deckRateLimiter.limit(ctx, "guestShare", { count: 18 })
    })
    for (const deviceId of [undefined, "bad id", "device_fresh0001", "device_minted01"])
      await expect(lookup("base1-4", deviceId)).rejects.toMatchObject({
        data: { code: "rate_limited" },
      })
    await expect(
      t.withIdentity({ subject: "signed-in" }).action(api.cards.byCatalogId, {
        game: "pokemon",
        cardId: "base1-5",
      }),
    ).resolves.toMatchObject({ cardId: "base1-5" })
  } finally {
    fetchSpy.mockRestore()
    nowSpy.mockRestore()
  }
})

it("keeps catalog capability restrictions for guest searches", async () => {
  const t = makeConvexTest()
  await t.mutation(internal.integrationManifest.setCapabilityOverride, {
    game: "pokemon",
    capability: "cardCatalog",
    release: "disabled",
  })
  await expect(
    t.action(api.cards.search, { game: "pokemon", query: "charizard" }),
  ).rejects.toMatchObject({ data: { code: "capability_unavailable" } })
})

describe("card details batch", () => {
  afterEach(() => jest.restoreAllMocks())

  it("serves cached reference and catalog details without provider calls", async () => {
    const fetchSpy = jest.spyOn(global, "fetch").mockRejectedValue(new Error("unexpected fetch"))
    const t = makeConvexTest()
    const scryfallId = "22222222-2222-2222-2222-222222222222"
    await t.mutation(internal.cards.cache, {
      scryfallId,
      oracleId: "11111111-1111-1111-1111-111111111111",
      name: "Sol Ring",
      oracleText: "{T}: Add {C}{C}.",
      typeLine: "Artifact",
      setName: "Commander",
      pauperCommanderLegality: "not_legal",
    })
    const card = { ...rushCards[0], game: "ygo" as const }
    await t.mutation(internal.cardCatalog.cacheMany, { cards: [card] })
    expect(
      await t.query(api.cards.detailsBatch, {
        game: "mtg",
        items: [
          { key: "mtg:sol-ring", scryfallId },
          { key: "mtg:missing", scryfallId: "33333333-3333-3333-3333-333333333333" },
        ],
      }),
    ).toEqual([
      {
        key: "mtg:sol-ring",
        details: {
          oracleText: "{T}: Add {C}{C}.",
          typeLine: "Artifact",
          setName: "Commander",
          pauperCommanderLegality: "not_legal",
        },
      },
    ])
    expect(
      await t.query(api.cards.detailsBatch, {
        game: "ygo",
        items: [{ key: "ygo:rush", catalogCardId: card.cardId }],
      }),
    ).toEqual([
      {
        key: "ygo:rush",
        details: expect.objectContaining({
          typeLine: expect.any(String),
          facets: JSON.stringify(card.facets),
        }),
      },
    ])
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("refetches a cached Pokémon whose category and HP a brief result erased", async () => {
    const t = makeConvexTest()
    const full = { ...pokemonCard, stage: "Stage 2", types: ["Fire"], hp: 120 }
    const { category: _erased, ...damaged } = normalizePokemonCards(full)[0]
    await t.mutation(internal.cardCatalog.cacheMany, { cards: [{ ...damaged, facets: [] }] })
    const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(() => response(full))

    await expect(
      t.action(api.cards.byCatalogId, { game: "pokemon", cardId: "base1-4" }),
    ).resolves.toMatchObject({
      category: "Pokemon",
      facets: expect.arrayContaining([{ key: "hp", value: "120" }]),
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it("keeps catalog capability restrictions for batched details", async () => {
    const t = makeConvexTest()
    await t.mutation(internal.integrationManifest.setCapabilityOverride, {
      game: "pokemon",
      capability: "cardCatalog",
      release: "disabled",
    })
    await expect(
      t.query(api.cards.detailsBatch, {
        game: "pokemon",
        items: [{ key: "pokemon:charizard", catalogCardId: "base1-4" }],
      }),
    ).rejects.toMatchObject({ data: { code: "capability_unavailable" } })
  })

  it("rejects oversize detail batches", async () => {
    const t = makeConvexTest()
    await expect(
      t.query(api.cards.detailsBatch, {
        game: "mtg",
        items: Array.from({ length: 401 }, (_, index) => ({ key: `mtg:${index}` })),
      }),
    ).rejects.toMatchObject({ data: { code: "details_batch_too_large" } })
  })
})

describe("keyword abilities catalog", () => {
  afterEach(() => jest.restoreAllMocks())

  it("loads the provider catalog without signing in", async () => {
    const t = makeConvexTest()
    const fetchSpy = jest
      .spyOn(global, "fetch")
      .mockImplementation(() => response({ object: "catalog", data: ["Flying", "Ward", "Flying"] }))
    await expect(t.action(api.cards.keywordAbilities, {})).resolves.toEqual(["Flying", "Ward"])
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://api.scryfall.com/catalog/keyword-abilities",
      expect.any(Object),
    )
  })

  it.each([
    { object: "list", data: ["Flying"] },
    { object: "catalog", data: [] },
    { object: "catalog", data: [123] },
    { object: "catalog", data: ["Flying\nWard"] },
    { object: "catalog", data: Array(1025).fill("Flying") },
  ])("rejects malformed or unbounded catalogs", async (payload) => {
    const t = makeConvexTest()
    jest.spyOn(global, "fetch").mockImplementation(() => response(payload))
    await expect(t.action(api.cards.keywordAbilities, {})).rejects.toMatchObject({
      data: { code: "scryfall_invalid_response" },
    })
  })

  it("reports provider outages", async () => {
    const t = makeConvexTest()
    jest.spyOn(global, "fetch").mockImplementation(() => response({}, 503))
    await expect(t.action(api.cards.keywordAbilities, {})).rejects.toMatchObject({
      data: { code: "scryfall_unavailable" },
    })
  })
})

describe("card name catalog", () => {
  afterEach(() => jest.restoreAllMocks())

  function scryfall() {
    return jest.spyOn(global, "fetch").mockImplementation((input) =>
      response(
        String(input).endsWith("/catalog/card-names")
          ? { object: "catalog", data: ["Sol Ring", "Acidic Slime"] }
          : {
              object: "list",
              has_more: false,
              data: [{ name: "Acidic Slime", flavor_name: "Marauding Mutagen" }],
            },
      ),
    )
  }

  it("returns real names and printed alternate names", async () => {
    const t = makeConvexTest()
    scryfall()
    await expect(t.action(api.cards.cardNameCatalog, {})).resolves.toEqual({
      names: "Sol Ring\nAcidic Slime",
      alternateNames: "Marauding Mutagen\tAcidic Slime",
      fetchedAt: expect.any(Number),
    })
  })

  it("serves every device from one cached copy for a day", async () => {
    const t = makeConvexTest()
    const fetchSpy = scryfall()
    await t.action(api.cards.cardNameCatalog, { deviceId: "a" })
    const calls = fetchSpy.mock.calls.length
    await t.action(api.cards.cardNameCatalog, { deviceId: "b" })
    expect(fetchSpy.mock.calls.length).toBe(calls)
  })

  it("serves a stale copy with its own fetch time when a refresh is refused", async () => {
    const t = makeConvexTest()
    const storedAt = Date.now()
    await t.mutation(internal.cards.storeNameCatalog, {
      game: "mtg",
      names: "Sol Ring",
      alternateNames: "",
    })
    jest.useFakeTimers({ advanceTimers: true, now: storedAt + 2 * 86_400_000 })
    try {
      jest.spyOn(global, "fetch").mockImplementation(() => response({}, 429))
      const served = await t.action(api.cards.cardNameCatalog, {})
      expect(served).toMatchObject({ names: "Sol Ring", alternateNames: "" })
      expect(served.fetchedAt).toBeLessThan(storedAt + 86_400_000)
    } finally {
      jest.useRealTimers()
    }
  })

  it("lets one caller refresh a stale copy while the others serve it", async () => {
    const t = makeConvexTest()
    await t.mutation(internal.cards.storeNameCatalog, {
      game: "mtg",
      names: "Sol Ring",
      alternateNames: "",
    })
    jest.useFakeTimers({ advanceTimers: true, now: Date.now() + 2 * 86_400_000 })
    try {
      await expect(
        t.mutation(internal.cards.claimNameCatalogRefresh, { game: "mtg" }),
      ).resolves.toBe(true)
      const fetchSpy = jest.spyOn(global, "fetch").mockRejectedValue(new Error("unexpected fetch"))
      await expect(t.action(api.cards.cardNameCatalog, {})).resolves.toMatchObject({
        names: "Sol Ring",
        alternateNames: "",
      })
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      jest.useRealTimers()
    }
  })

  function alternateNamePages(pages: { flavor: string; next?: string }[]) {
    return jest.spyOn(global, "fetch").mockImplementation((input) => {
      const url = String(input)
      if (url.endsWith("/catalog/card-names"))
        return response({ object: "catalog", data: ["Sol Ring", "Acidic Slime"] })
      const index = Number(new URL(url).searchParams.get("page") ?? "1") - 1
      const page = pages[index]
      return response({
        object: "list",
        has_more: page.next !== undefined,
        ...(page.next ? { next_page: page.next } : {}),
        data: [{ name: "Acidic Slime", flavor_name: page.flavor }],
      })
    })
  }

  it("follows Scryfall's next pages for printed names", async () => {
    const t = makeConvexTest()
    stepClock()
    alternateNamePages([
      {
        flavor: "Marauding Mutagen",
        next: "https://api.scryfall.com/cards/search?q=has%3Aflavorname&unique=prints&page=2",
      },
      { flavor: "Slime Time" },
    ])
    await expect(t.action(api.cards.cardNameCatalog, {})).resolves.toMatchObject({
      alternateNames: "Marauding Mutagen\tAcidic Slime\nSlime Time\tAcidic Slime",
    })
  })

  it.each([
    ["a next page on another host", "https://api.scryfall.com.example.net/cards/search?page=2"],
    ["more pages than it will follow", "https://api.scryfall.com/cards/search?q=x&page=2"],
  ])("refuses to cache a partial printed-name list from %s", async (_, next) => {
    const t = makeConvexTest()
    stepClock()
    alternateNamePages(Array.from({ length: 11 }, () => ({ flavor: "Marauding Mutagen", next })))
    await expect(t.action(api.cards.cardNameCatalog, {})).rejects.toMatchObject({
      data: { code: "scryfall_invalid_response" },
    })
  })

  it("reports an outage when there is no cached copy to fall back on", async () => {
    const t = makeConvexTest()
    jest.spyOn(global, "fetch").mockImplementation(() => response({}, 503))
    await expect(t.action(api.cards.cardNameCatalog, {})).rejects.toMatchObject({
      data: { code: "scryfall_unavailable" },
    })
  })

  it("rejects a malformed name list", async () => {
    const t = makeConvexTest()
    jest
      .spyOn(global, "fetch")
      .mockImplementation(() => response({ object: "catalog", data: ["Sol\nRing"] }))
    await expect(t.action(api.cards.cardNameCatalog, {})).rejects.toMatchObject({
      data: { code: "scryfall_invalid_response" },
    })
  })
})

describe("card lookup by names", () => {
  afterEach(() => jest.restoreAllMocks())

  const solRing = {
    scryfallId: "22222222-2222-2222-2222-222222222222",
    oracleId: "33333333-3333-3333-3333-333333333333",
    name: "Sol Ring",
    setName: "Commander Masters",
    pauperCommanderLegality: "not_legal",
  }

  it("looks up every uncached name in one Scryfall request", async () => {
    const t = makeConvexTest()
    const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(() => response({ data: [] }))
    await t.action(api.cards.byNames, { names: ["Sol Ring", "Acidic Slime", "Sol Ring"] })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://api.scryfall.com/cards/collection",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ identifiers: [{ name: "Sol Ring" }, { name: "Acidic Slime" }] }),
      }),
    )
  })

  it("looks up a two-part name by its front face", async () => {
    const t = makeConvexTest()
    const fetchSpy = jest
      .spyOn(global, "fetch")
      .mockImplementation(() =>
        response({ data: [{ id: "44444444-4444-4444-4444-444444444444", name: "Fire // Ice" }] }),
      )
    await expect(t.action(api.cards.byNames, { names: ["Fire // Ice"] })).resolves.toMatchObject({
      cards: [{ name: "Fire // Ice" }],
      lookupFailed: false,
    })
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://api.scryfall.com/cards/collection",
      expect.objectContaining({ body: JSON.stringify({ identifiers: [{ name: "Fire" }] }) }),
    )
  })

  it("serves cards it has seen before without calling Scryfall", async () => {
    const t = makeConvexTest()
    await t.mutation(internal.cards.cache, solRing)
    const fetchSpy = jest.spyOn(global, "fetch").mockRejectedValue(new Error("unexpected fetch"))
    await expect(t.action(api.cards.byNames, { names: ["Sol Ring"] })).resolves.toMatchObject({
      cards: [{ name: "Sol Ring", scryfallId: solRing.scryfallId }],
      lookupFailed: false,
    })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("treats a Scryfall answer without a card list as a failed lookup", async () => {
    const t = makeConvexTest()
    await t.mutation(internal.cards.cache, solRing)
    jest.spyOn(global, "fetch").mockImplementation(() => response({}))
    await expect(
      t.action(api.cards.byNames, { names: ["Sol Ring", "Acidic Slime"] }),
    ).resolves.toMatchObject({ cards: [{ name: "Sol Ring" }], lookupFailed: true })
  })

  it("rejects more names than one Scryfall request can hold", async () => {
    const t = makeConvexTest()
    const names = Array.from({ length: 76 }, (_, index) => `Card ${index}`)
    await expect(t.action(api.cards.byNames, { names })).rejects.toMatchObject({
      data: { code: "too_many_names" },
    })
  })

  it("still returns cached cards when Scryfall refuses the rest", async () => {
    const t = makeConvexTest()
    await t.mutation(internal.cards.cache, solRing)
    jest.spyOn(global, "fetch").mockImplementation(() => response({}, 429))
    await expect(
      t.action(api.cards.byNames, { names: ["Sol Ring", "Acidic Slime"] }),
    ).resolves.toMatchObject({ cards: [{ name: "Sol Ring" }], lookupFailed: true })
  })

  it("refreshes a cached card whose non-legal Commander status expired and caches the updated legality", async () => {
    const t = makeConvexTest()
    const id = "317704a8-a3c2-400c-bbe0-2cbc6fe10710"
    await t.mutation(internal.cards.cache, {
      scryfallId: id,
      oracleId: "1397e7d5-4aa4-4c8d-8957-845579b775f7",
      name: "Tactical Officer",
      setName: "Star Trek",
      commanderEligibility: "ineligible",
      commanderLegality: "not_legal",
      pauperCommanderLegality: "not_legal",
    })
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("cardReferences")
        .withIndex("by_scryfall_id", (q) => q.eq("scryfallId", id))
        .unique()
      if (!row) throw new Error("Missing reference")
      await ctx.db.patch(row._id, { updatedAt: Date.now() - 25 * 60 * 60 * 1000 })
    })
    const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(() =>
      response({
        object: "list",
        data: [
          {
            id,
            oracle_id: "1397e7d5-4aa4-4c8d-8957-845579b775f7",
            name: "Tactical Officer",
            set_name: "Star Trek",
            type_line: "Creature — Human Officer",
            color_identity: ["W"],
            legalities: { commander: "legal", paupercommander: "legal" },
            keywords: [],
          },
        ],
      }),
    )

    await expect(
      t.action(api.cards.byNames, { names: ["Tactical Officer"] }),
    ).resolves.toMatchObject({
      cards: [{ scryfallId: id, commanderLegality: "legal", pauperCommanderLegality: "legal" }],
      lookupFailed: false,
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(
      await t.query(api.cards.detailsBatch, { game: "mtg", items: [{ key: id, scryfallId: id }] }),
    ).toEqual([{ key: id, details: expect.objectContaining({ commanderLegality: "legal" }) }])
  })

  it("falls back to a stale non-legal cached card without failing when Scryfall is unavailable", async () => {
    const t = makeConvexTest()
    const id = "6711e910-e5a8-4602-9559-de5374bffff2"
    await t.mutation(internal.cards.cache, {
      scryfallId: id,
      oracleId: "28914782-92f4-407f-beb6-5e290a49000c",
      name: "Free Borg Revolutionaries",
      setName: "Star Trek",
      commanderEligibility: "ineligible",
      commanderLegality: "not_legal",
    })
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query("cardReferences")
        .withIndex("by_scryfall_id", (q) => q.eq("scryfallId", id))
        .unique()
      if (!row) throw new Error("Missing reference")
      await ctx.db.patch(row._id, { updatedAt: Date.now() - 25 * 60 * 60 * 1000 })
    })
    jest.spyOn(global, "fetch").mockImplementation(() => response({}, 503))

    await expect(
      t.action(api.cards.byNames, { names: ["Free Borg Revolutionaries"] }),
    ).resolves.toMatchObject({
      cards: [{ scryfallId: id, commanderLegality: "not_legal" }],
      lookupFailed: false,
    })
  })
})

describe("card search query limits", () => {
  afterEach(() => jest.restoreAllMocks())

  it("sends combined commander filters unchanged to Scryfall", async () => {
    const t = makeConvexTest()
    const query =
      '(Atraxa, Grand Unifier) is:commander f:commander (id>=wubg or o:"choose a color") kw:"Flying" kw:"Vigilance" kw:"Deathtouch" kw:"Lifelink"'
    const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(() => response({ data: [] }))
    await expect(t.action(api.cards.search, { query })).resolves.toEqual([])
    expect(fetchSpy).toHaveBeenCalledWith(
      `https://api.scryfall.com/cards/search?q=${encodeURIComponent(query)}&unique=cards&order=name`,
      expect.any(Object),
    )
  })

  it("pages a search by popularity until a name is typed, and says how many cards match", async () => {
    const t = makeConvexTest()
    const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(() =>
      response({
        total_cards: 60,
        has_more: true,
        data: Array.from({ length: 30 }, (_, i) => ({ id: `id-${i}`, name: `Card ${i}` })),
      }),
    )
    const query = 'id=w (kw:"first strike" or o:"draw a card")'
    const second = await t.action(api.cards.searchPage, { query, page: 2 })
    expect(second).toMatchObject({ total: 60, hasMore: true })
    expect(second.cards).toHaveLength(30)
    await t.action(api.cards.searchPage, { query: "(bolt) id=r", page: 1 })
    expect(fetchSpy.mock.calls.map(([url]) => String(url).split("&unique=cards")[1])).toEqual([
      "&order=edhrec&page=2",
      "&order=name",
    ])
  })

  it.each([undefined, "mtg"])(
    "rejects oversized Magic queries for game %s before fetching",
    async (game) => {
      const t = makeConvexTest()
      const fetchSpy = jest.spyOn(global, "fetch").mockRejectedValue(new Error("unexpected fetch"))
      await expect(
        t.action(api.cards.search, { query: "x".repeat(1025), ...(game ? { game } : {}) }),
      ).rejects.toMatchObject({
        data: { code: "query_too_long", message: "Choose fewer filters or shorten your search." },
      })
      expect(fetchSpy).not.toHaveBeenCalled()
    },
  )

  it.each(["pokemon", "ygo"])("retains the 120 character query limit for %s", async (game) => {
    const t = makeConvexTest()
    const fetchSpy = jest.spyOn(global, "fetch").mockRejectedValue(new Error("unexpected fetch"))
    await expect(t.action(api.cards.search, { game, query: "x".repeat(121) })).resolves.toEqual([])
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe("cached physical card faces", () => {
  afterEach(() => jest.restoreAllMocks())
  const id = "11111111-1111-1111-1111-111111111111"
  const metadata = {
    scryfallId: id,
    oracleId: id,
    name: "Front // Back",
    setName: "Test",
    commanderEligibility: "eligible" as const,
    commanderLegality: "legal",
    pauperCommanderLegality: "not_legal",
    colorIdentity: "U",
    keywords: "",
  }

  it.each([false, true])(
    "upgrades a legacy multiface cache once, including shared image %s",
    async (sharedImage) => {
      const t = makeConvexTest()
      await t.mutation(internal.cards.cache, metadata)
      const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(() =>
        response({
          id,
          oracle_id: id,
          name: metadata.name,
          set_name: "Test",
          color_identity: ["U"],
          keywords: [],
          legalities: { commander: "legal", paupercommander: "not_legal" },
          ...(sharedImage ? { image_uris: { normal: "shared.jpg" } } : {}),
          card_faces: [
            {
              name: "Front",
              type_line: "Legendary Creature",
              oracle_text: "Front rules",
              image_uris: { normal: "front.jpg" },
            },
            {
              name: "Back",
              type_line: "Creature",
              oracle_text: "Back rules",
              image_uris: { normal: "back.jpg" },
            },
          ],
        }),
      )
      const refreshed = await t.action(api.cards.byId, { scryfallId: id })
      expect(JSON.parse(refreshed.faceDetails ?? "null")).toEqual(
        sharedImage
          ? []
          : [
              {
                name: "Front",
                typeLine: "Legendary Creature",
                oracleText: "Front rules",
                imageUrl: "front.jpg",
              },
              {
                name: "Back",
                typeLine: "Creature",
                oracleText: "Back rules",
                imageUrl: "back.jpg",
              },
            ],
      )
      expect((await t.action(api.cards.byId, { scryfallId: id })).faceDetails).toBe(
        refreshed.faceDetails,
      )
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      expect(
        await t.query(api.cards.detailsBatch, {
          game: "mtg",
          items: [{ key: id, scryfallId: id }],
        }),
      ).toEqual([
        { key: id, details: expect.objectContaining({ faceDetails: refreshed.faceDetails }) },
      ])
    },
  )

  it("accepts complete single-faced references without face metadata", async () => {
    const t = makeConvexTest()
    await t.mutation(internal.cards.cache, { ...metadata, name: "Single" })
    const fetchSpy = jest.spyOn(global, "fetch").mockRejectedValue(new Error("unexpected fetch"))
    await expect(t.action(api.cards.byId, { scryfallId: id })).resolves.toMatchObject({
      name: "Single",
    })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("retains legacy combined metadata when upgrading faces fails", async () => {
    const t = makeConvexTest()
    await t.mutation(internal.cards.cache, {
      ...metadata,
      oracleText: "Front rules\n—\nBack rules",
    })
    jest.spyOn(global, "fetch").mockImplementation(() => response({}, 503))
    await expect(t.action(api.cards.byId, { scryfallId: id })).resolves.toMatchObject({
      name: metadata.name,
      oracleText: "Front rules\n—\nBack rules",
    })
  })
})

describe("search by printed name", () => {
  afterEach(() => jest.restoreAllMocks())

  const requestUrl = (input: Parameters<typeof fetch>[0]) =>
    decodeURIComponent(input instanceof Request ? input.url : input.toString())

  it("finds Magic cards by a Japanese name and returns their English printings", async () => {
    const scryfallCard = (id: string, oracleId: string, name: string, printed?: string) => ({
      id,
      oracle_id: oracleId,
      name,
      ...(printed ? { printed_name: printed, lang: "ja" } : { lang: "en" }),
    })
    const arc = "00000000-0000-4000-8000-00000000000a"
    const bolt = "00000000-0000-4000-8000-00000000000b"
    const collectionBodies: unknown[] = []
    jest.spyOn(global, "fetch").mockImplementation((input, init) => {
      const url = requestUrl(input)
      if (url.includes("/cards/collection")) {
        collectionBodies.push(JSON.parse(String(init?.body)))
        return response({
          data: [
            scryfallCard(arc, "oracle-arc", "Arc Lightning"),
            scryfallCard(bolt, "oracle-bolt", "Lightning Bolt"),
          ],
        })
      }
      if (!url.includes("lang:any")) return response({ object: "error" }, 404)
      return response({
        data: [
          scryfallCard(
            "10000000-0000-4000-8000-00000000000a",
            "oracle-arc",
            "Arc Lightning",
            "弧状の稲妻",
          ),
          scryfallCard(
            "10000000-0000-4000-8000-00000000000b",
            "oracle-bolt",
            "Lightning Bolt",
            "稲妻",
          ),
        ],
      })
    })

    const cards = await makeConvexTest().action(api.cards.search, {
      query: "(稲妻) is:commander f:commander",
    })

    expect(cards.map((card) => [card.name, "scryfallId" in card && card.scryfallId])).toEqual([
      ["Lightning Bolt", bolt],
      ["Arc Lightning", arc],
    ])
    expect(collectionBodies).toEqual([
      { identifiers: [{ oracle_id: "oracle-bolt" }, { oracle_id: "oracle-arc" }] },
    ])
  })

  it("searches Scryfall once when an English name finds nothing", async () => {
    const fetchSpy = jest
      .spyOn(global, "fetch")
      .mockImplementation(() => response({ object: "error" }, 404))

    await expect(
      makeConvexTest().action(api.cards.search, { query: "Lightnig Bolt" }),
    ).resolves.toEqual([])
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it("finds Yu-Gi-Oh cards typed in hiragana without ・ and stores their English names", async () => {
    const urls: string[] = []
    jest.spyOn(global, "fetch").mockImplementation((input) => {
      const url = requestUrl(input)
      urls.push(url)
      if (url.includes("language=ja") && !url.includes("%"))
        return response({ error: "No card" }, 400)
      return url.includes("language=ja")
        ? response({
            data: [
              { id: 21296502, name: "トゥーン・ブラック・マジシャン" },
              { id: 46986414, name: "ブラック・マジシャン" },
            ],
          })
        : response({
            data: [
              { id: 21296502, name: "Toon Dark Magician" },
              { id: 46986414, name: "Dark Magician" },
            ],
          })
    })

    const cards = await makeConvexTest().action(api.cards.search, {
      game: "ygo",
      query: "ぶらっくまじしゃん",
    })

    expect(cards.map((card) => card.name)).toEqual(["Dark Magician", "Toon Dark Magician"])
    expect(urls[1]).toContain("fname=ぶ%ら%っ%く%ま%じ%し%ゃ%ん&")
    expect(urls[2]).toContain("id=46986414,21296502")
  })

  it("finds bundled Rush Duel cards without the ・ separator while YGOPRODeck is down", async () => {
    jest.spyOn(global, "fetch").mockImplementation(() => response({}, 503))
    const rush = rushCards[0]

    const cards = await makeConvexTest().action(api.cards.search, {
      game: "ygo",
      query: rush.name.replace(/・/g, ""),
    })

    expect(cards).toMatchObject([{ cardId: rush.cardId, name: rush.name }])
  })
})

describe("cards.rulings", () => {
  afterEach(() => jest.restoreAllMocks())

  it("returns only Wizards of the Coast's rulings for a card", async () => {
    const id = "4bd3014b-94bb-4a9f-92cf-239a2dcc7e97"
    const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(() =>
      response({
        object: "list",
        data: [
          {
            source: "wotc",
            published_at: "2009-10-01",
            comment: "Protection from Demons applies.",
          },
          { source: "scryfall", published_at: "2020-01-01", comment: "A Scryfall note." },
        ],
      }),
    )
    await expect(makeConvexTest().action(api.cards.rulings, { scryfallId: id })).resolves.toEqual([
      { publishedAt: "2009-10-01", comment: "Protection from Demons applies." },
    ])
    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(`https://api.scryfall.com/cards/${id}/rulings`)
  })
})
