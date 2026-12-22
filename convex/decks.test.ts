import { type ConvexTestHarness, makeConvexTest, signedIn } from "../test/convexTest"
import { api, internal } from "./_generated/api"
import { addDeckResult } from "./lib/deckResults"

const inviteToken = "t".repeat(43)
const hostDeviceId = "device-host-0001"

describe("premium deck tracking", () => {
  it.each([
    { account: "free", used: 1, limit: 2, premium: false, canCreate: true },
    { account: "Pro", used: 3, limit: 100, premium: true, canCreate: true },
    { account: "over-limit", used: 3, limit: 2, premium: false, canCreate: false },
  ])(
    "returns the same capacity as listMine for a $account account",
    async ({ account, ...expected }) => {
      const t = makeConvexTest()
      const clerkUserId = `capacity-${account}`
      const actor = await signedIn(t, clerkUserId, "Capacity Owner")
      await t.mutation(internal.entitlements.setUserFeature, {
        clerkUserId,
        feature: "pro_decks_limit",
        enabled: true,
        source: "test",
      })
      for (let index = 0; index < expected.used; index++) {
        await actor.mutation(api.decks.create, { name: `Deck ${index}`, format: "commander" })
      }
      await t.mutation(internal.entitlements.setUserFeature, {
        clerkUserId,
        feature: "pro_decks_limit",
        enabled: expected.premium,
        source: "test",
      })

      const capacity = await actor.query(api.decks.capacity)
      expect(capacity).toEqual(expected)
      expect(capacity).toEqual((await actor.query(api.decks.listMine, {})).capacity)
    },
  )

  it("requires authentication to query deck capacity", async () => {
    const t = makeConvexTest()
    await expect(t.query(api.decks.capacity)).rejects.toMatchObject({
      data: { code: "unauthenticated" },
    })
  })

  it("preserves a commander's chosen color through imports, version saves, and queued sync", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "commander-color-owner", "Commander Player")
    const card = {
      oracleId: "11111111-1111-1111-1111-111111111111",
      scryfallId: "22222222-2222-2222-2222-222222222222",
      name: "The Prismatic Piper",
      quantity: 1,
      section: "commander",
      board: "commander" as const,
      commanderColor: "U" as const,
    }
    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Piper",
      format: "commander",
      cards: [card],
    })
    const detail = await owner.query(api.decks.detail, { deckId })
    expect(detail.cards).toMatchObject([{ commanderColor: "U" }])
    const versionId = detail.versions[0]._id
    await owner.mutation(api.decks.saveVersion, {
      deckId,
      versionId,
      cards: [{ ...card, commanderColor: "G" }],
    })
    expect((await owner.query(api.decks.detail, { deckId })).cards).toMatchObject([
      { commanderColor: "G" },
    ])
    await owner.mutation(api.decks.syncVersionWrite, {
      deckId,
      versionId,
      operationId: "33333333-3333-4333-8333-333333333333",
      expectedRevision: 2,
      cards: [{ ...card, commanderColor: "R" }],
    })
    expect((await owner.query(api.decks.detail, { deckId })).cards).toMatchObject([
      { commanderColor: "R" },
    ])
    const imported = await owner.mutation(api.decks.importGuest, {
      name: "Guest Piper",
      format: "commander",
      cards: [card],
      localId: "44444444-4444-4444-8444-444444444444",
      localUpdatedAt: 123,
    })
    if (imported.status !== "imported") throw new Error("Expected guest import")
    expect((await owner.query(api.decks.detail, { deckId: imported.deckId })).cards).toMatchObject([
      { commanderColor: "U" },
    ])
  })

  it("lets a player clear a deck only when the lobby makes decks optional", async () => {
    const t = makeConvexTest()
    const optionalHost = await signedIn(t, "optional-host", "Optional Host")
    const deckId = await optionalHost.mutation(api.decks.create, {
      name: "Optional Deck",
      format: "commander",
    })
    const deckVersionId = await optionalHost.mutation(api.decks.saveVersion, {
      deckId,
      cards: [],
    })
    const optionalLobby = await optionalHost.mutation(api.games.createLobby, {
      publicId: "optional-deck-public-1234",
      playerCount: 2,
      startingLife: 40,
      ruleset: "commander",
      deckRequired: false,
      inviteToken,
      manualCodeCandidates: ["OPT234"],
      hostDisplayName: "Optional Host",
      hostColor: "#7C3AED",
      deviceId: hostDeviceId,
    })
    await optionalHost.mutation(api.decks.update, { deckId, format: "vintage" })
    await expect(
      optionalHost.mutation(api.decks.selectForSeat, {
        publicId: optionalLobby.publicId,
        seat: 1,
        deckVersionId,
      }),
    ).rejects.toMatchObject({ data: { code: "deck_format_mismatch" } })
    await optionalHost.mutation(api.decks.update, { deckId, format: "commander" })
    await optionalHost.mutation(api.decks.selectForSeat, {
      publicId: optionalLobby.publicId,
      seat: 1,
      deckVersionId,
    })
    await optionalHost.mutation(api.decks.selectForSeat, {
      publicId: optionalLobby.publicId,
      seat: 1,
    })
    const projection = await optionalHost.query(api.games.lobbyProjection, {
      publicId: optionalLobby.publicId,
      deviceId: hostDeviceId,
    })
    expect(projection.players.find((player) => player.seat === 1)?.deckVersionId).toBeUndefined()

    const requiredHost = await signedIn(t, "required-host", "Required Host")
    const requiredLobby = await requiredHost.mutation(api.games.createLobby, {
      publicId: "required-deck-public-1234",
      playerCount: 2,
      startingLife: 40,
      ruleset: "commander",
      deckRequired: true,
      inviteToken: "r".repeat(43),
      manualCodeCandidates: ["REQ234"],
      hostDisplayName: "Required Host",
      hostColor: "#2563EB",
      deviceId: "device-required-0001",
    })
    await expect(
      requiredHost.mutation(api.decks.selectForSeat, {
        publicId: requiredLobby.publicId,
        seat: 1,
      }),
    ).rejects.toMatchObject({ data: { code: "deck_required" } })
  })

  it("creates an imported deck and its first version atomically", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "import-owner", "Import Owner")
    const deckId = await actor.mutation(api.decks.importResolved, {
      name: "Imported Commander",
      format: "commander",
      cards: [
        {
          oracleId: "11111111-1111-1111-1111-111111111111",
          scryfallId: "22222222-2222-2222-2222-222222222222",
          name: "Imported Card",
          imageUrl: "https://cards.scryfall.io/example.jpg",
          smallImageUrl: "https://cards.scryfall.io/small/example.jpg",
          quantity: 1,
          board: "commander",
        },
      ],
    })
    await expect(actor.query(api.decks.detail, { deckId })).resolves.toMatchObject({
      deck: { name: "Imported Commander", format: "commander" },
      version: { versionNumber: 1 },
      cards: [
        {
          name: "Imported Card",
          board: "commander",
          quantity: 1,
          imageUrl: "https://cards.scryfall.io/example.jpg",
          smallImageUrl: "https://cards.scryfall.io/small/example.jpg",
        },
      ],
    })
    await expect(actor.query(api.decks.listMine, {})).resolves.toMatchObject({
      decks: [{ coverImageUrl: "https://cards.scryfall.io/small/example.jpg" }],
    })
  })

  it("imports guest decks once per owner and preserves archived receipts", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "guest-owner", "Guest Owner")
    const other = await signedIn(t, "guest-other", "Guest Other")
    const localId = "11111111-1111-4111-8111-111111111111"
    const args = { localId, localUpdatedAt: 123, name: "Scratch", format: "commander", cards: [] }
    const imported = await owner.mutation(api.decks.importGuest, args)
    expect(imported).toMatchObject({ status: "imported", localUpdatedAt: 123 })
    if (imported.status !== "imported") throw new Error("Expected guest import")
    await expect(
      owner.mutation(api.decks.importGuest, { ...args, name: "Changed", localUpdatedAt: 456 }),
    ).resolves.toMatchObject({
      status: "already_imported",
      deckId: imported.deckId,
      localUpdatedAt: 123,
    })
    await owner.mutation(api.decks.archive, { deckId: imported.deckId })
    await expect(owner.mutation(api.decks.importGuest, args)).resolves.toMatchObject({
      status: "already_imported",
      deckId: imported.deckId,
    })
    await expect(
      owner.mutation(api.decks.importGuest, {
        ...args,
        localId: "33333333-3333-4333-8333-333333333333",
        cards: [{ name: "Invalid", quantity: 1 }],
      }),
    ).rejects.toMatchObject({ data: { code: "invalid_card" } })
    await owner.mutation(api.decks.create, { name: "Another", format: "commander" })
    await owner.mutation(api.decks.create, { name: "Full", format: "commander" })
    await expect(owner.mutation(api.decks.importGuest, args)).resolves.toMatchObject({
      status: "already_imported",
      deckId: imported.deckId,
      localUpdatedAt: 123,
    })
    await expect(other.mutation(api.decks.importGuest, args)).resolves.toMatchObject({
      status: "imported",
    })
    const otherDecks = await other.query(api.decks.listMine, {})
    await expect(
      owner.query(api.decks.detail, { deckId: otherDecks.decks[0]._id }),
    ).rejects.toMatchObject({ data: { code: "deck_not_found" } })
    await expect(owner.query(api.decks.listMine, {})).resolves.toMatchObject({
      capacity: { used: 2, limit: 2 },
    })
  })

  it("returns guest capacity without writing when a free account is full", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "guest-full", "Guest Full")
    await owner.mutation(api.decks.create, { name: "First", format: "commander" })
    await owner.mutation(api.decks.create, { name: "Second", format: "commander" })
    await expect(
      owner.mutation(api.decks.importGuest, {
        localId: "22222222-2222-4222-8222-222222222222",
        localUpdatedAt: 1,
        name: "Third",
        format: "commander",
        cards: [],
      }),
    ).resolves.toMatchObject({
      status: "limit_reached",
      capacity: { used: 2, limit: 2, premium: false },
    })
  })

  it("imports a Yu-Gi-Oh! catalog deck without crossing system identities", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "catalog-owner", "Catalog Owner")
    const catalogDeckId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("deckCatalogs", {
        game: "ygo",
        source: "ygoprodeck-decks",
        externalId: "catalog-example",
        kind: "top",
        name: "Catalog Example",
        format: "advanced",
        fetchedAt: Date.now(),
      })
      await ctx.db.insert("deckCatalogCards", {
        catalogDeckId: id,
        game: "ygo",
        identityNamespace: "ygoprodeck-card",
        cardId: "46986414",
        providerCardId: "46986414",
        printingId: "46986414",
        name: "Dark Magician",
        quantity: 3,
        section: "main",
        entryKind: "card",
        originalReference: "46986414",
      })
      return id
    })

    const deckId = await actor.mutation(api.decks.importCatalog, { catalogDeckId })

    await expect(actor.query(api.decks.detail, { deckId })).resolves.toMatchObject({
      deck: { game: "ygo", format: "advanced", name: "Catalog Example" },
      cards: [
        {
          game: "ygo",
          identityNamespace: "ygoprodeck-card",
          cardId: "46986414",
          section: "main",
          name: "Dark Magician",
          quantity: 3,
        },
      ],
    })
  })

  it("filters cached Top Decks by the selected format", async () => {
    const t = makeConvexTest()
    await t.run(async (ctx) => {
      for (const format of ["advanced", "traditional"] as const) {
        await ctx.db.insert("deckCatalogs", {
          game: "ygo",
          source: "fixture",
          externalId: format,
          kind: "top",
          name: `${format} deck`,
          format,
          fetchedAt: Date.now(),
        })
      }
    })

    await expect(
      t.query(api.deckCatalogs.search, { game: "ygo", query: "", format: "traditional" }),
    ).resolves.toMatchObject([{ name: "traditional deck", format: "traditional" }])
  })

  it("blocks imports immediately when the legal release state is disabled", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "gated-owner", "Gated Owner")
    await t.mutation(internal.integrationManifest.setCapabilityOverride, {
      game: "ygo",
      capability: "deckImport",
      release: "disabled",
      note: "Preview gate test",
    })

    await expect(
      actor.mutation(api.decks.importResolved, {
        name: "Gated deck",
        game: "ygo",
        format: "advanced",
        cards: [
          {
            game: "ygo",
            identityNamespace: "ygoprodeck-card",
            cardId: "46986414",
            providerCardId: "46986414",
            printingId: "46986414",
            section: "main",
            entryKind: "card",
            originalReference: "46986414",
            name: "Dark Magician",
            quantity: 1,
          },
        ],
      }),
    ).rejects.toMatchObject({ data: { code: "capability_unavailable" } })
  })

  it.each([undefined, "46986414:0"])(
    "restores missing mirror URLs with printing %s",
    async (printingId) => {
      const t = makeConvexTest()
      const actor = await signedIn(t, "mirror-owner", "Mirror Owner")
      const catalogDeckId = await t.run(async (ctx) => {
        const id = await ctx.db.insert("deckCatalogs", {
          game: "ygo",
          source: "ygoprodeck-decks",
          externalId: "missing-images",
          kind: "top",
          name: "Dark Magician",
          format: "advanced",
          fetchedAt: Date.now(),
        })
        await ctx.db.insert("deckCatalogCards", {
          catalogDeckId: id,
          game: "ygo",
          cardId: "46986414",
          printingId,
          name: "Dark Magician",
          quantity: 3,
          section: "main",
          entryKind: "card",
        })
        return id
      })
      const imageUrl = "https://ygo-images.scryve.sow.care/images/yugioh/cards/46986414.jpg"
      const catalog = await t.query(api.deckCatalogs.detail, { catalogDeckId })
      expect(catalog.entries[0]).toMatchObject({ imageUrl, smallImageUrl: imageUrl })
      const deckId = await actor.mutation(api.decks.importCatalog, { catalogDeckId })
      const detail = await actor.query(api.decks.detail, { deckId })
      expect(detail.cards[0]).toMatchObject({ imageUrl, smallImageUrl: imageUrl })
    },
  )

  it("keeps card text available while an image release gate is disabled", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "image-gate-owner", "Image Gate Owner")
    const catalogDeckId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("deckCatalogs", {
        game: "ygo",
        source: "ygoprodeck-decks",
        externalId: "image-gate-example",
        kind: "top",
        name: "Text-only Example",
        format: "advanced",
        fetchedAt: Date.now(),
      })
      await ctx.db.insert("deckCatalogCards", {
        catalogDeckId: id,
        game: "ygo",
        cardId: "46986414",
        name: "Dark Magician",
        quantity: 3,
        section: "main",
        entryKind: "card",
        imageUrl: "https://example.test/card.jpg",
        smallImageUrl: "https://example.test/card-small.jpg",
      })
      return id
    })
    await t.mutation(internal.integrationManifest.setCapabilityOverride, {
      game: "ygo",
      capability: "images",
      release: "disabled",
      note: "Preview gate test",
    })

    await expect(t.query(api.deckCatalogs.detail, { catalogDeckId })).resolves.toMatchObject({
      entries: [{ name: "Dark Magician" }],
    })
    const catalog = await t.query(api.deckCatalogs.detail, { catalogDeckId })
    expect(catalog.entries[0].imageUrl).toBeUndefined()
    expect(catalog.entries[0].smallImageUrl).toBeUndefined()

    const deckId = await actor.mutation(api.decks.importCatalog, { catalogDeckId })
    const detail = await actor.query(api.decks.detail, { deckId })
    expect(detail.cards[0]).not.toHaveProperty("imageUrl")
    expect(detail.cards[0]).not.toHaveProperty("smallImageUrl")
    const decks = await actor.query(api.decks.listMine, {})
    expect(decks.decks[0]).not.toHaveProperty("coverImageUrl")
  })

  it("keeps two decks free and unlocks additional decks through server entitlements", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "deck-owner", "Deck Owner")
    await expect(
      actor.mutation(api.decks.create, { name: "First", format: "commander" }),
    ).resolves.toBeDefined()
    await expect(
      actor.mutation(api.decks.create, { name: "Second", format: "commander" }),
    ).resolves.toBeDefined()
    await expect(actor.query(api.decks.listMine, {})).resolves.toMatchObject({
      capacity: { used: 2, limit: 2, premium: false, canCreate: false },
    })
    await expect(
      actor.mutation(api.decks.create, { name: "Third", format: "commander" }),
    ).rejects.toMatchObject({
      data: { code: "deck_limit_reached", message: "Premium is required for additional decks" },
    })
    await t.mutation(internal.entitlements.setUserFeature, {
      clerkUserId: "deck-owner",
      feature: "unlimited_decks",
      enabled: true,
      source: "test",
    })
    await expect(
      actor.mutation(api.decks.create, { name: "Third", format: "commander" }),
    ).resolves.toBeDefined()
    await expect(actor.query(api.decks.listMine, {})).resolves.toMatchObject({
      decks: [{ game: "mtg" }, { game: "mtg" }, { game: "mtg" }],
      capacity: { used: 3, limit: 100, premium: true, canCreate: true },
    })
  })

  it("uses canonical entitlement precedence while accepting legacy stored records", async () => {
    const t = makeConvexTest()
    const legacy = await signedIn(t, "legacy-entitlement", "Legacy Entitlement")
    const userId = await t.run(async (ctx) => {
      const user = await ctx.db
        .query("users")
        .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", "legacy-entitlement"))
        .unique()
      return user!._id
    })
    await t.run(async (ctx) => {
      await ctx.db.insert("userEntitlements", {
        userId,
        feature: "unlimited_decks",
        enabled: true,
        source: "legacy",
        updatedAt: Date.now(),
      })
    })
    await expect(legacy.query(api.decks.listMine, {})).resolves.toMatchObject({
      capacity: { premium: true, limit: 100 },
    })
    await t.run(async (ctx) => {
      await ctx.db.insert("userEntitlements", {
        userId,
        feature: "pro_decks_limit",
        enabled: false,
        source: "revoked",
        updatedAt: Date.now(),
      })
    })
    await expect(legacy.query(api.decks.listMine, {})).resolves.toMatchObject({
      capacity: { premium: false, limit: 2 },
    })
    await t.mutation(internal.entitlements.setUserFeature, {
      clerkUserId: "legacy-entitlement",
      feature: "unlimited_decks",
      enabled: true,
      source: "new-writer",
    })
    await t.mutation(internal.entitlements.setUserFeature, {
      clerkUserId: "legacy-entitlement",
      feature: "pro_decks_limit",
      enabled: false,
      source: "new-writer-revocation",
    })
    await expect(legacy.query(api.decks.listMine, {})).resolves.toMatchObject({
      capacity: { premium: false, limit: 2 },
    })
    await t.mutation(internal.entitlements.setUserFeature, {
      clerkUserId: "legacy-entitlement",
      feature: "unlimited_decks",
      enabled: true,
      source: "legacy-writer-reenable",
    })
    await expect(legacy.query(api.decks.listMine, {})).resolves.toMatchObject({
      capacity: { premium: true, limit: 100 },
    })
    const deckEntitlements = await t.run(
      async (ctx) =>
        await ctx.db
          .query("userEntitlements")
          .withIndex("by_user_and_feature", (q) => q.eq("userId", userId))
          .take(10),
    )
    expect(deckEntitlements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ feature: "unlimited_decks", enabled: true }),
        expect.objectContaining({ feature: "pro_decks_limit", enabled: true }),
      ]),
    )
    await expect(legacy.query(api.entitlements.current)).resolves.toMatchObject({
      proDecksLimit: true,
      unlimitedDecks: true,
    })
  })

  it("frees capacity when a deck is deleted and refuses further edits", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "archive-owner", "Archive Owner")
    const deckId = await actor.mutation(api.decks.create, { name: "Retired", format: "commander" })
    await expect(actor.mutation(api.decks.archive, { deckId })).resolves.toBeNull()
    await expect(actor.query(api.decks.listMine, {})).resolves.toMatchObject({
      decks: [],
      capacity: { used: 0, canCreate: true },
    })
    await expect(actor.mutation(api.decks.archive, { deckId })).rejects.toMatchObject({
      data: { code: "deck_already_archived" },
    })
    await expect(
      actor.mutation(api.decks.saveVersion, {
        deckId,
        cards: [
          {
            oracleId: "11111111-1111-1111-1111-111111111111",
            scryfallId: "22222222-2222-2222-2222-222222222222",
            name: "Retired Card",
            quantity: 1,
            board: "commander",
          },
        ],
      }),
    ).rejects.toMatchObject({ data: { code: "deck_archived" } })
  })

  it("lists active decks behind more than 100 newer deleted decks", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "many-deleted-owner", "Many Deleted Owner")
    const deckId = await actor.mutation(api.decks.create, { name: "Keeper", format: "commander" })
    await t.run(async (ctx) => {
      const deck = await ctx.db.get(deckId)
      if (!deck) throw new Error("missing deck")
      for (let index = 0; index < 101; index++)
        await ctx.db.insert("decks", {
          deckKey: `deleted-${index}`,
          ownerUserId: deck.ownerUserId,
          name: `Deleted ${index}`,
          format: "commander",
          createdAt: deck.updatedAt + index + 1,
          updatedAt: deck.updatedAt + index + 1,
          archivedAt: deck.updatedAt + index + 1,
        })
    })

    await expect(actor.query(api.decks.listMine, {})).resolves.toMatchObject({
      decks: [{ _id: deckId, name: "Keeper" }],
      capacity: { used: 1 },
    })
  })

  it("snapshots a selected deck version and records an explicit winning result", async () => {
    const t = makeConvexTest()
    const host = await signedIn(t, "host", "Host")
    const joiner = await signedIn(t, "joiner", "Joiner")
    const deckId = await host.mutation(api.decks.create, { name: "Dragons", format: "commander" })
    const deckVersionId = await host.mutation(api.decks.saveVersion, {
      deckId,
      cards: [
        {
          oracleId: "11111111-1111-1111-1111-111111111111",
          scryfallId: "22222222-2222-2222-2222-222222222222",
          name: "Dragon Test Card",
          quantity: 1,
          board: "commander",
        },
      ],
    })
    const created = await host.mutation(api.games.createLobby, {
      publicId: "deck-game-public-1234",
      playerCount: 2,
      startingLife: 40,
      ruleset: "commander",
      inviteToken,
      manualCodeCandidates: ["ABC234"],
      hostDisplayName: "Host",
      hostColor: "#7C3AED",
      deviceId: hostDeviceId,
    })
    await joiner.mutation(api.games.claimSeat, {
      token: inviteToken,
      displayName: "Joiner",
      color: "#2563EB",
    })
    await host.mutation(api.decks.selectForSeat, {
      publicId: created.publicId,
      seat: 1,
      deckVersionId,
    })
    const lobby = await host.query(api.games.lobbyProjection, {
      publicId: created.publicId,
      deviceId: hostDeviceId,
    })
    const hostPlayer = lobby.players.find((player) => player.seat === 1)!
    await host.mutation(api.games.startGame, { publicId: created.publicId })
    await host.mutation(api.games.finishGame, {
      publicId: created.publicId,
      result: { kind: "win", winnerPlayerIds: [hostPlayer.playerId] },
    })
    const summary = await host.query(api.games.connectedSummary, { publicId: created.publicId })
    expect(summary?.players.find((player) => player.seat === 1)).toMatchObject({
      deckId,
      deckVersionId,
      deckNameAtFinish: "Dragons",
      deckVersionNumber: 1,
      outcome: "win",
    })
    expect(summary?.players.find((player) => player.seat === 2)?.outcome).toBe("loss")
    await expect(host.query(api.decks.stats, { deckId })).resolves.toMatchObject({
      locked: false,
      games: 1,
      wins: 1,
      losses: 0,
      byVersion: [{ deckVersionId, versionNumber: 1, games: 1, wins: 1, losses: 0 }],
    })
    await expect(host.query(api.decks.detail, { deckId })).resolves.toMatchObject({
      record: { games: 1, wins: 1 },
      versions: [{ record: { games: 1, wins: 1 } }],
    })
  })

  it("serves legacy stats from the owner's deck key totals", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "key-owner", "Owner")
    await signedIn(t, "key-other", "Other")
    const deckId = await owner.mutation(api.decks.create, { name: "Burn", format: "modern" })
    const [empty] = (await owner.query(api.decks.listMine, {})).decks
    expect(empty.record).toMatchObject({ games: 0, wins: 0 })
    expect(empty.keyRecord).toEqual(empty.record)
    expect(empty.lastPlayedAt).toBeUndefined()
    expect((await owner.query(api.decks.detail, { deckId })).record).toEqual(empty.record)
    expect(await owner.query(api.decks.stats, { deckId })).toMatchObject(empty.record!)
    await t.run(async (ctx) => {
      const deck = (await ctx.db.get(deckId))!
      const other = (await ctx.db
        .query("users")
        .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", "key-other"))
        .unique())!
      await ctx.db.insert("deckStats", {
        deckId,
        games: 99,
        wins: 99,
        losses: 0,
        draws: 0,
        unknown: 0,
        updatedAt: 1,
      })
      const result = {
        userId: deck.ownerUserId,
        deckKey: deck.deckKey,
        kind: "game" as const,
        source: "local" as const,
        outcome: "win" as const,
        deltas: { games: { total: 1, wins: 1, losses: 0, draws: 0, unknown: 0 } },
      }
      await addDeckResult(ctx, { ...result, resultId: "newest", finishedAt: 20 })
      await addDeckResult(ctx, { ...result, resultId: "older", finishedAt: 10 })
      await addDeckResult(ctx, {
        ...result,
        resultId: "other-owner",
        userId: other._id,
        finishedAt: 30,
      })
      await addDeckResult(ctx, {
        ...result,
        resultId: "other-key",
        deckKey: "unrelated",
        finishedAt: 40,
      })
    })
    const [listed] = (await owner.query(api.decks.listMine, {})).decks
    expect(listed.record).toMatchObject({ games: 2, wins: 2 })
    expect(listed.keyRecord).toEqual(listed.record)
    expect(listed.lastPlayedAt).toBe(20)
    expect((await owner.query(api.decks.detail, { deckId })).record).toEqual(listed.record)
    expect(await owner.query(api.decks.stats, { deckId })).toMatchObject({
      ...listed.record,
      byVersion: [{ games: 0 }],
    })
  })

  it("returns manual match counters beside Scryve games without changing the game fields", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "manual-owner", "Owner")
    const deckId = await owner.mutation(api.decks.create, { name: "Burn", format: "modern" })
    const deckVersionId = await owner.mutation(api.decks.saveVersion, { deckId, cards: [] })
    const finishedAt = Date.UTC(2026, 9, 3)
    await owner.mutation(api.matches.recordManualMatch, {
      publicId: "manual-match-stats-01",
      bestOf: 3,
      finishedAt,
      me: { seat: 1, deckVersionId, gamesWon: 2, outcome: "win" },
      opponents: [{ seat: 2, displayName: "Bob", gamesWon: 1, outcome: "loss" }],
    })
    await owner.mutation(api.matches.recordManualMatch, {
      publicId: "manual-match-stats-02",
      bestOf: 3,
      finishedAt,
      me: { seat: 1, deckVersionId, outcome: "loss" },
      opponents: [{ seat: 2, displayName: "Cat", outcome: "win" }],
    })
    const manual = {
      matches: { total: 2, wins: 1, losses: 1, draws: 0, unknown: 0 },
      games: { total: 3, wins: 2, losses: 1, draws: 0, unknown: 0 },
    }
    const scryve = { games: 0, wins: 0, losses: 0, draws: 0, unknown: 0 }
    const connected = { games: { total: 0, wins: 0, losses: 0, draws: 0, unknown: 0 } }
    const record = { ...scryve, connected, manual }
    const detail = await owner.query(api.decks.detail, { deckId })
    expect(detail).toMatchObject({ record, versions: [{ record }] })
    expect(detail.record?.connected).toEqual(connected)
    await expect(owner.query(api.decks.stats, { deckId })).resolves.toMatchObject({
      locked: false,
      ...record,
      byVersion: [{ deckVersionId, ...record }],
    })
    await expect(owner.query(api.decks.listMine, {})).resolves.toMatchObject({
      decks: [{ _id: deckId, record, lastPlayedAt: finishedAt }],
    })
  })

  it("shows other players a neutral label for a deck name that fails the name filter", async () => {
    const t = makeConvexTest()
    const host = await signedIn(t, "host", "Host")
    const joiner = await signedIn(t, "joiner", "Joiner")
    const deckId = await host.mutation(api.decks.create, {
      name: "Shitty Dragons",
      format: "commander",
    })
    const deckVersionId = await host.mutation(api.decks.saveVersion, {
      deckId,
      cards: [
        {
          oracleId: "11111111-1111-1111-1111-111111111111",
          scryfallId: "22222222-2222-2222-2222-222222222222",
          name: "Dragon Test Card",
          quantity: 1,
          board: "commander",
        },
      ],
    })
    const created = await host.mutation(api.games.createLobby, {
      publicId: "deck-game-public-5678",
      playerCount: 2,
      startingLife: 40,
      ruleset: "commander",
      inviteToken,
      manualCodeCandidates: ["ABC234"],
      hostDisplayName: "Host",
      hostColor: "#7C3AED",
      deviceId: hostDeviceId,
    })
    await joiner.mutation(api.games.claimSeat, {
      token: inviteToken,
      displayName: "Joiner",
      color: "#2563EB",
    })
    await host.mutation(api.decks.selectForSeat, {
      publicId: created.publicId,
      seat: 1,
      deckVersionId,
    })
    await host.mutation(api.games.startGame, { publicId: created.publicId })
    await host.mutation(api.games.finishGame, {
      publicId: created.publicId,
      result: { kind: "unknown" },
    })

    const ownerSummary = await host.query(api.games.connectedSummary, {
      publicId: created.publicId,
    })
    expect(ownerSummary?.players[0].deckNameAtFinish).toBe("Shitty Dragons")
    const ownerHistory = await host.query(api.games.connectedHistory, {
      paginationOpts: { cursor: null, numItems: 10 },
    })
    expect(ownerHistory.page[0].players[0].deckNameAtFinish).toBe("Shitty Dragons")
    const joinerSummary = await joiner.query(api.games.connectedSummary, {
      publicId: created.publicId,
    })
    expect(joinerSummary?.players[0]).toMatchObject({
      deckNameAtFinish: "Deck",
      deckVersionNumber: 1,
    })
    const joinerHistory = await joiner.query(api.games.connectedHistory, {
      paginationOpts: { cursor: null, numItems: 10 },
    })
    expect(JSON.stringify([joinerSummary, joinerHistory])).not.toContain("Shitty")
  })

  it.each(["deleted version", "changed format", "deleted deck"])(
    "drops an invalid selection at start: %s",
    async (reason) => {
      const t = makeConvexTest()
      const host = await signedIn(t, "stale-host", "Host")
      const joiner = await signedIn(t, "stale-joiner", "Joiner")
      const deckId = await host.mutation(api.decks.create, { name: "Goblins", format: "commander" })
      const firstVersionId = await host.mutation(api.decks.saveVersion, {
        deckId,
        cards: [
          {
            oracleId: "11111111-1111-1111-1111-111111111111",
            scryfallId: "22222222-2222-2222-2222-222222222222",
            name: "Goblin Test Card",
            quantity: 1,
            board: "commander",
          },
        ],
      })
      await t.mutation(internal.entitlements.setUserFeature, {
        clerkUserId: "stale-host",
        feature: "deck_versions",
        enabled: true,
        source: "test",
      })
      await host.mutation(api.decks.createVersion, { deckId, name: "Version 2" })
      const created = await host.mutation(api.games.createLobby, {
        publicId: "stale-deck-public-1234",
        playerCount: 2,
        startingLife: 40,
        ruleset: "commander",
        inviteToken,
        manualCodeCandidates: ["ABC235"],
        hostDisplayName: "Host",
        hostColor: "#7C3AED",
        deviceId: hostDeviceId,
      })
      await joiner.mutation(api.games.claimSeat, {
        token: inviteToken,
        displayName: "Joiner",
        color: "#2563EB",
      })
      await host.mutation(api.decks.selectForSeat, {
        publicId: created.publicId,
        seat: 1,
        deckVersionId: firstVersionId,
      })
      if (reason === "deleted version") {
        await host.mutation(api.decks.deleteVersion, { versionId: firstVersionId })
      } else if (reason === "changed format") {
        await host.mutation(api.decks.update, { deckId, format: "vintage" })
      } else {
        await host.mutation(api.decks.archive, { deckId })
      }

      const lobby = await host.query(api.games.lobbyProjection, {
        publicId: created.publicId,
        deviceId: hostDeviceId,
      })
      const hostPlayer = lobby.players.find((player) => player.seat === 1)!
      expect(hostPlayer.deckVersionId).toBeUndefined()
      const joinerLobby = await joiner.query(api.games.lobbyProjection, {
        publicId: created.publicId,
      })
      expect(joinerLobby.players.find((player) => player.seat === 1)?.deckVersionId).toBeUndefined()
      await host.mutation(api.games.startGame, { publicId: created.publicId })
      await host.mutation(api.games.finishGame, {
        publicId: created.publicId,
        result: { kind: "win", winnerPlayerIds: [hostPlayer.playerId] },
      })

      const summary = await host.query(api.games.connectedSummary, { publicId: created.publicId })
      expect(summary?.players.find((player) => player.seat === 1)?.deckVersionId).toBeUndefined()
      await expect(host.query(api.decks.stats, { deckId })).resolves.toMatchObject({
        locked: false,
        games: 0,
      })
    },
  )

  it("accepts authoritative Clerk username projections", async () => {
    const t = makeConvexTest()
    await t.mutation(internal.users.syncFromClerk, {
      clerkUserId: "clerk-user",
      displayName: "Ada Lovelace",
      username: "ada_lovelace",
      avatarUrl: "https://example.test/ada.png",
    })
    const user = await t.run(
      async (ctx) =>
        await ctx.db
          .query("users")
          .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", "clerk-user"))
          .unique(),
    )
    expect(user).toMatchObject({
      displayName: "Ada Lovelace",
      username: "ada_lovelace",
      usernameNormalized: "ada_lovelace",
    })
  })

  it("lets non-Pro users page past 10 connected games", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "history-owner", "History Owner")
    await t.run(async (ctx) => {
      const user = await ctx.db
        .query("users")
        .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", "history-owner"))
        .unique()
      for (let index = 0; index < 11; index += 1) {
        const gameId = await ctx.db.insert("games", {
          publicId: `history-game-${String(index).padStart(16, "0")}`,
          hostUserId: user!._id,
          mode: "connected",
          status: "finished",
          playerCount: 2,
          startingLife: 20,
          ruleset: "standard",
          createdAt: index,
          updatedAt: index,
        })
        const summaryId = await ctx.db.insert("gameSummaries", {
          gameId,
          publicId: `history-game-${String(index).padStart(16, "0")}`,
          terminalStatus: "finished",
          startingLife: 20,
          ruleset: "standard",
          eventCount: 0,
          finishedAt: index,
          players: [],
        })
        await ctx.db.insert("gameHistoryEntries", {
          userId: user!._id,
          gameId,
          summaryId,
          finishedAt: index,
          outcome: "unknown",
        })
      }
    })
    const first = await actor.query(api.games.connectedHistory, {
      paginationOpts: { cursor: null, numItems: 10 },
    })
    expect(first.page).toHaveLength(10)
    expect(first).toMatchObject({ premium: false, hasLockedHistory: false, isDone: false })
    const second = await actor.query(api.games.connectedHistory, {
      paginationOpts: { cursor: first.continueCursor, numItems: 10 },
    })
    expect(second.page).toHaveLength(1)
    expect(second.isDone).toBe(true)
  })
})

function uuid(seed: string) {
  return `${seed.padEnd(8, "0").slice(0, 8)}-0000-0000-0000-000000000000`
}

function testCard(name: string, seed: string, board: "main" | "sideboard" | "commander" = "main") {
  return {
    oracleId: uuid(seed),
    scryfallId: uuid(`${seed}f`),
    name,
    quantity: 1,
    board,
  }
}

async function premiumVersions(t: ConvexTestHarness, clerkUserId: string) {
  await t.mutation(internal.entitlements.setUserFeature, {
    clerkUserId,
    feature: "deck_versions",
    enabled: true,
    source: "test",
  })
}

describe("deck versions", () => {
  it("starts every new deck with one named version and room for another", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "slot-owner", "Slot Owner")
    const deckId = await actor.mutation(api.decks.create, { name: "Slots", format: "commander" })
    await expect(actor.query(api.decks.detail, { deckId })).resolves.toMatchObject({
      versions: [{ versionNumber: 1, name: "Current", cardCount: 0 }],
      capacity: { used: 1, limit: 2, premium: false, canCreate: true },
    })
  })

  it("edits a version in place instead of appending history", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "edit-owner", "Edit Owner")
    const deckId = await actor.mutation(api.decks.create, { name: "Edits", format: "commander" })
    const first = await actor.mutation(api.decks.saveVersion, {
      deckId,
      cards: [testCard("First Card", "aaaaaaa1")],
    })
    const second = await actor.mutation(api.decks.saveVersion, {
      deckId,
      cards: [testCard("First Card", "aaaaaaa1"), testCard("Second Card", "aaaaaaa2")],
    })
    expect(second).toBe(first)
    const detail = await actor.query(api.decks.detail, { deckId })
    expect(detail.versions).toHaveLength(1)
    expect(detail.versions[0]).toMatchObject({ versionNumber: 1, cardCount: 2, cardQuantity: 2 })
    expect(detail.cards).toHaveLength(2)
  })

  it("persists metadata-only card changes", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "metadata-owner", "Metadata Owner")
    const deckId = await actor.mutation(api.decks.create, { name: "Metadata", format: "commander" })
    const card = testCard("Original Name", "aaaaaaa3")
    await actor.mutation(api.decks.saveVersion, { deckId, cards: [card] })

    await actor.mutation(api.decks.saveVersion, {
      deckId,
      cards: [
        {
          ...card,
          name: "Updated Name",
          category: "Creature",
          originalReference: "original-reference",
          imageUrl: "https://cards.scryfall.io/updated.jpg",
          smallImageUrl: "https://cards.scryfall.io/small/updated.jpg",
        },
      ],
    })

    await expect(actor.query(api.decks.detail, { deckId })).resolves.toMatchObject({
      cards: [
        {
          name: "Updated Name",
          category: "Creature",
          originalReference: "original-reference",
          imageUrl: "https://cards.scryfall.io/updated.jpg",
          smallImageUrl: "https://cards.scryfall.io/small/updated.jpg",
        },
      ],
    })
  })

  it("treats reorder-only saves as no-ops", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "reorder-owner", "Reorder Owner")
    const deckId = await actor.mutation(api.decks.create, { name: "Reorder", format: "commander" })
    const cards = [testCard("First Card", "aaaaaaa4"), testCard("Second Card", "aaaaaaa5")]
    await actor.mutation(api.decks.saveVersion, { deckId, cards })
    const before = await actor.query(api.decks.detail, { deckId })

    await actor.mutation(api.decks.saveVersion, { deckId, cards: [...cards].reverse() })
    const after = await actor.query(api.decks.detail, { deckId })

    expect(after.cards.map((card) => card._id)).toEqual(before.cards.map((card) => card._id))
  })

  it("gives free decks two versions, keeps more premium and caps them at five", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "version-owner", "Version Owner")
    const deckId = await actor.mutation(api.decks.create, { name: "Tuning", format: "commander" })
    await actor.mutation(api.decks.createVersion, { deckId, name: "vs Control" })
    await expect(
      actor.mutation(api.decks.createVersion, { deckId, name: "vs Aggro" }),
    ).rejects.toMatchObject({
      data: {
        code: "version_limit_reached",
        message: "Premium is required for extra deck versions",
      },
    })
    await premiumVersions(t, "version-owner")
    for (const name of ["vs Aggro", "Budget", "Spicy"])
      await expect(actor.mutation(api.decks.createVersion, { deckId, name })).resolves.toBeDefined()
    await expect(
      actor.mutation(api.decks.createVersion, { deckId, name: "One too many" }),
    ).rejects.toMatchObject({ data: { code: "version_limit_reached" } })
    await expect(actor.query(api.decks.detail, { deckId })).resolves.toMatchObject({
      capacity: { used: 5, limit: 5, premium: true, canCreate: false },
    })
  })

  it("seeds a new version from the version it was branched off", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "branch-owner", "Branch Owner")
    await premiumVersions(t, "branch-owner")
    const deckId = await actor.mutation(api.decks.create, { name: "Branch", format: "commander" })
    const mainVersionId = await actor.mutation(api.decks.saveVersion, {
      deckId,
      cards: [testCard("Shared Card", "bbbbbbb1")],
    })
    const branchId = await actor.mutation(api.decks.createVersion, {
      deckId,
      fromVersionId: mainVersionId,
      name: "vs Control",
      note: "Swapping in the sweepers",
    })
    const branch = await actor.query(api.decks.detail, { deckId, versionId: branchId })
    expect(branch.version?._id).toBe(branchId)
    expect(branch.cards).toMatchObject([{ name: "Shared Card" }])
    expect(branch.versions.find((version) => version._id === branchId)).toMatchObject({
      name: "vs Control",
      note: "Swapping in the sweepers",
      versionNumber: 2,
    })
    await actor.mutation(api.decks.saveVersion, {
      deckId,
      versionId: branchId,
      cards: [testCard("Shared Card", "bbbbbbb1"), testCard("Sweeper", "bbbbbbb2", "sideboard")],
    })
    await expect(
      actor.query(api.decks.detail, { deckId, versionId: mainVersionId }),
    ).resolves.toMatchObject({
      cards: [{ name: "Shared Card" }],
    })
  })

  it("archives a version without disturbing the last one standing", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "prune-owner", "Prune Owner")
    await premiumVersions(t, "prune-owner")
    const deckId = await actor.mutation(api.decks.create, { name: "Prune", format: "commander" })
    const extraId = await actor.mutation(api.decks.createVersion, { deckId, name: "Experiment" })
    await expect(
      actor.mutation(api.decks.deleteVersion, { versionId: extraId }),
    ).resolves.toBeNull()
    const detail = await actor.query(api.decks.detail, { deckId })
    expect(detail.versions).toHaveLength(1)
    await expect(
      actor.mutation(api.decks.deleteVersion, { versionId: detail.versions[0]._id }),
    ).rejects.toMatchObject({ data: { code: "last_version" } })
    await expect(
      actor.mutation(api.decks.updateVersion, { versionId: extraId, name: "Revived" }),
    ).rejects.toMatchObject({ data: { code: "deck_version_not_found" } })
  })

  it("rejects a save to a deleted version instead of recreating it", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "stray-owner", "Stray Owner")
    await premiumVersions(t, "stray-owner")
    const deckId = await actor.mutation(api.decks.create, { name: "Stray", format: "commander" })
    const deletedId = await actor.mutation(api.decks.createVersion, { deckId, name: "Experiment" })
    await actor.mutation(api.decks.deleteVersion, { versionId: deletedId })

    await expect(
      actor.mutation(api.decks.saveVersion, {
        deckId,
        versionId: deletedId,
        cards: [testCard("Late Edit", "ccccccc1")],
      }),
    ).rejects.toMatchObject({ data: { code: "deck_version_not_found" } })
    await expect(actor.query(api.decks.detail, { deckId })).resolves.toMatchObject({
      versions: [{ versionNumber: 1, name: "Current", cardCount: 0 }],
      cards: [],
    })
  })

  it("round-trips deck and version notes", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "note-owner", "Note Owner")
    const deckId = await actor.mutation(api.decks.create, {
      name: "Notes",
      format: "commander",
      note: "Ramp into big spells",
    })
    const detail = await actor.query(api.decks.detail, { deckId })
    expect(detail.deck.note).toBe("Ramp into big spells")
    await actor.mutation(api.decks.update, { deckId, format: "modern", note: "New plan" })
    await actor.mutation(api.decks.updateVersion, {
      versionId: detail.versions[0]._id,
      name: "Sleeved list",
      note: "Cut the fast mana",
    })
    await expect(actor.query(api.decks.detail, { deckId })).resolves.toMatchObject({
      deck: { format: "modern", note: "New plan" },
      versions: [{ name: "Sleeved list", note: "Cut the fast mana" }],
    })
  })

  it("remembers the version a player brings until they clear it or delete that version", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "bring-owner", "Bring Owner")
    await premiumVersions(t, "bring-owner")
    const deckId = await actor.mutation(api.decks.create, { name: "Bring", format: "commander" })
    const pickedId = await actor.mutation(api.decks.createVersion, { deckId, name: "Spicy" })
    await actor.mutation(api.decks.createVersion, { deckId, name: "Newest" })
    const bringing = async () => ({
      list: (await actor.query(api.decks.listMine, {})).decks[0].bringingVersionId,
      detail: (await actor.query(api.decks.detail, { deckId })).deck.bringingVersionId,
    })
    expect(await bringing()).toEqual({ list: undefined, detail: undefined })

    const before = (await actor.query(api.decks.listMine, {})).decks[0].updatedAt
    await actor.mutation(api.decks.setBringingVersion, { deckId, versionId: pickedId })
    expect(await bringing()).toEqual({ list: pickedId, detail: pickedId })
    expect((await actor.query(api.decks.listMine, {})).decks[0].updatedAt).toBe(before)

    await actor.mutation(api.decks.setBringingVersion, { deckId, versionId: null })
    expect(await bringing()).toEqual({ list: undefined, detail: undefined })

    await actor.mutation(api.decks.setBringingVersion, { deckId, versionId: pickedId })
    await actor.mutation(api.decks.deleteVersion, { versionId: pickedId })
    expect(await bringing()).toEqual({ list: undefined, detail: undefined })
    await expect(
      actor.mutation(api.decks.setBringingVersion, { deckId, versionId: pickedId }),
    ).rejects.toMatchObject({ data: { code: "deck_version_not_found" } })
  })

  it("lets only the owner pick a version, and only one of that deck's", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "bring-authz-owner", "Owner")
    const other = await signedIn(t, "bring-authz-other", "Other")
    const deckId = await owner.mutation(api.decks.create, { name: "Mine", format: "commander" })
    const otherDeckId = await other.mutation(api.decks.create, {
      name: "Theirs",
      format: "commander",
    })
    const [mine] = (await owner.query(api.decks.detail, { deckId })).versions
    const [theirs] = (await other.query(api.decks.detail, { deckId: otherDeckId })).versions

    await expect(
      other.mutation(api.decks.setBringingVersion, { deckId, versionId: mine._id }),
    ).rejects.toMatchObject({ data: { code: "deck_not_found" } })
    await expect(
      owner.mutation(api.decks.setBringingVersion, { deckId, versionId: theirs._id }),
    ).rejects.toMatchObject({ data: { code: "deck_version_not_found" } })
    await expect(
      t.mutation(api.decks.setBringingVersion, { deckId, versionId: null }),
    ).rejects.toMatchObject({ data: { code: "unauthenticated" } })
    expect((await owner.query(api.decks.detail, { deckId })).deck.bringingVersionId).toBeUndefined()
  })

  it("favorites and unfavorites an owned deck without changing its content order", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "favorite-owner", "Favorite Owner")
    const deckId = await actor.mutation(api.decks.create, {
      name: "Favorite me",
      format: "commander",
    })
    const before = await actor.query(api.decks.listMine, {})

    await actor.mutation(api.decks.setFavorite, { deckId, favorite: true })
    const favorite = await actor.query(api.decks.listMine, {})
    expect(favorite.decks[0]).toMatchObject({ _id: deckId, name: "Favorite me" })
    expect(favorite.decks[0].favoritedAt).toEqual(expect.any(Number))
    expect(favorite.decks[0].updatedAt).toBe(before.decks[0].updatedAt)

    await actor.mutation(api.decks.setFavorite, { deckId, favorite: false })
    expect((await actor.query(api.decks.listMine, {})).decks[0].favoritedAt).toBeUndefined()
  })

  it("accepts released systems and rejects unknown system or format pairs", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "game-owner", "Game Owner")
    await expect(
      actor.mutation(api.decks.create, { name: "Duel", format: "advanced", game: "other" }),
    ).rejects.toMatchObject({ data: { code: "unknown_game" } })
    await expect(
      actor.mutation(api.decks.create, {
        name: "Wrong format",
        format: "advanced",
        game: "pokemon",
      }),
    ).rejects.toMatchObject({ data: { code: "unknown_format" } })
    await expect(
      actor.mutation(api.decks.create, { name: "Duel", format: "advanced", game: "ygo" }),
    ).resolves.toBeDefined()
  })
})

it("imports Magic catalog examples into the existing deck and version model", async () => {
  const t = makeConvexTest()
  await t.mutation(internal.deckCatalogs.seedMagicExamples, {})
  const [catalogDeck] = await t.query(api.deckCatalogs.search, {
    game: "mtg",
    format: "pauper",
    query: "",
  })
  await expect(
    t.mutation(api.decks.importCatalog, { catalogDeckId: catalogDeck._id }),
  ).rejects.toMatchObject({ data: { code: "unauthenticated" } })
  const actor = await signedIn(t, "magic-catalog-owner", "Magic Catalog Owner")
  const deckId = await actor.mutation(api.decks.importCatalog, { catalogDeckId: catalogDeck._id })
  const detail = await actor.query(api.decks.detail, { deckId })
  expect(detail.deck.format).toBe("pauper")
  expect(
    detail.cards
      .filter((card) => card.board === "main")
      .reduce((sum, card) => sum + card.quantity, 0),
  ).toBe(60)
  expect(
    detail.cards
      .filter((card) => card.board === "sideboard")
      .reduce((sum, card) => sum + card.quantity, 0),
  ).toBe(15)
  expect(detail.cards.every((card) => card.oracleId && card.scryfallId)).toBe(true)
})

async function heroVersions(t: ConvexTestHarness, heroes: { cardId: string; health: string }[]) {
  const clerkUserId = "fab-owner"
  const actor = await signedIn(t, clerkUserId)
  await t.mutation(internal.entitlements.setUserFeature, {
    clerkUserId,
    feature: "deck_versions",
    enabled: true,
    source: "test",
  })
  const deckId = await actor.mutation(api.decks.create, {
    name: "Heroes",
    game: "fab",
    format: "cc",
  })
  const versionIds = [await actor.mutation(api.decks.saveVersion, { deckId, cards: [] })]
  for (const { cardId } of heroes.slice(1))
    versionIds.push(await actor.mutation(api.decks.createVersion, { deckId, name: cardId }))
  await t.run(async (ctx) => {
    for (const [index, { cardId, health }] of heroes.entries()) {
      await ctx.db.insert("gameCards", {
        game: "fab",
        identityNamespace: "fab-cube-card",
        cardId,
        name: cardId,
        nameNormalized: cardId,
        facets: [{ key: "health", value: health }],
        updatedAt: 0,
      })
      await ctx.db.insert("deckCards", {
        deckVersionId: versionIds[index],
        game: "fab",
        identityNamespace: "fab-cube-card",
        cardId,
        name: cardId,
        section: "hero",
        quantity: 1,
      })
    }
  })
  return { actor, deckId, versionIds }
}

it("gives each version its own hero's life, and listMine reads only the brought and latest", async () => {
  const t = makeConvexTest()
  const { actor, deckId, versionIds } = await heroVersions(t, [
    { cardId: "dorinthea", health: "40" },
    { cardId: "katsu", health: "38" },
    { cardId: "rhinar", health: "36" },
  ])
  await actor.mutation(api.decks.setBringingVersion, { deckId, versionId: versionIds[0] })

  const [deck] = (await actor.query(api.decks.listMine, {})).decks
  const { versions } = await actor.query(api.decks.detail, { deckId })

  expect(deck.versions.map((version) => version.startingValue)).toEqual([40, undefined, 36])
  expect(deck.startingValue).toBe(36)
  expect(versions.map((version) => version.startingValue)).toEqual([40, 38, 36])
})

describe("listMine compact shape and coverImageUrl cache", () => {
  it("strips legacy-only fields in compact mode while keeping listMine({}) unchanged for installed clients", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "compact-owner", "CompactOwner")
    const deckId = await actor.mutation(api.decks.importResolved, {
      name: "Atraxa",
      format: "commander",
      note: "Keep ramp hands",
      cards: [
        {
          oracleId: "11111111-1111-4111-8111-111111111111",
          scryfallId: "11111111-1111-4111-8111-111111111111",
          name: "Atraxa",
          imageUrl: "https://cards.scryfall.io/normal/front/a/t/atraxa.jpg",
          quantity: 1,
          board: "commander",
        },
      ],
    })

    const legacy = await actor.query(api.decks.listMine, {})
    const compact = await actor.query(api.decks.listMine, { compact: true })

    expect(legacy.analyticsLocked).toBe(false)
    expect(legacy.decks[0]).toMatchObject({
      _id: deckId,
      note: "Keep ramp hands",
      coverImageUrl: "https://cards.scryfall.io/normal/front/a/t/atraxa.jpg",
      record: { games: 0, wins: 0 },
      keyRecord: { games: 0, wins: 0 },
    })

    expect("analyticsLocked" in compact).toBe(false)
    expect("note" in compact.decks[0]).toBe(false)
    expect("ownerUserId" in compact.decks[0]).toBe(false)
    expect("keyRecord" in compact.decks[0]).toBe(false)
    expect("record" in compact.decks[0]).toBe(false)
    expect(compact.decks[0]).toMatchObject({
      _id: deckId,
      name: "Atraxa",
      format: "commander",
      coverImageUrl: "https://cards.scryfall.io/normal/front/a/t/atraxa.jpg",
      versionCount: 1,
      cardQuantity: 1,
    })
  })

  it("falls back to deckCards scan for pre-rollout versions without cached coverImageUrl", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "legacy-cover-owner", "LegacyCover")
    const deckId = await actor.mutation(api.decks.importResolved, {
      name: "Legacy Cover",
      format: "commander",
      cards: [
        {
          oracleId: "22222222-2222-4222-8222-222222222222",
          scryfallId: "22222222-2222-4222-8222-222222222222",
          name: "Commander",
          imageUrl: "https://cards.scryfall.io/normal/front/c/o/commander.jpg",
          quantity: 1,
          board: "commander",
        },
      ],
    })

    await t.run(async (ctx) => {
      const version = (await ctx.db
        .query("deckVersions")
        .withIndex("by_deck_and_version_number", (q) => q.eq("deckId", deckId))
        .first())!
      expect(version.coverImageUrl).toBe("https://cards.scryfall.io/normal/front/c/o/commander.jpg")
      await ctx.db.patch(version._id, { coverImageUrl: undefined })
    })

    const listed = await actor.query(api.decks.listMine, { compact: true })
    expect(listed.decks[0].coverImageUrl).toBe(
      "https://cards.scryfall.io/normal/front/c/o/commander.jpg",
    )

    await t.run(async (ctx) => {
      const version = (await ctx.db
        .query("deckVersions")
        .withIndex("by_deck_and_version_number", (q) => q.eq("deckId", deckId))
        .first())!
      await ctx.db.patch(version._id, { coverImageUrl: null })
    })

    const cachedNone = await actor.query(api.decks.listMine, { compact: true })
    expect(cachedNone.decks[0].coverImageUrl).toBeUndefined()
  })

  it("falls back to imageUrl when smallImageUrl is empty", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "empty-small-cover-owner", "EmptySmallCover")
    await actor.mutation(api.decks.importResolved, {
      name: "Empty Small Cover",
      format: "commander",
      cards: [
        {
          oracleId: "33333333-3333-4333-8333-333333333333",
          scryfallId: "33333333-3333-4333-8333-333333333333",
          name: "Commander",
          smallImageUrl: "",
          imageUrl: "https://cards.scryfall.io/normal/front/e/m/empty-small.jpg",
          quantity: 1,
          board: "commander",
        },
      ],
    })

    const listed = await actor.query(api.decks.listMine, { compact: true })
    expect(listed.decks[0].coverImageUrl).toBe(
      "https://cards.scryfall.io/normal/front/e/m/empty-small.jpg",
    )
  })

  it("backfills coverImageUrl on legacy versions in resumable batches and skips on rerun", async () => {
    const t = makeConvexTest()
    const actor = await signedIn(t, "cover-backfill-owner", "CoverBackfill")
    await t.mutation(internal.entitlements.setUserFeature, {
      clerkUserId: "cover-backfill-owner",
      feature: "pro_decks_limit",
      enabled: true,
      source: "test",
    })

    const withDeepCommander = await actor.mutation(api.decks.importResolved, {
      name: "Deep Commander",
      format: "commander",
      cards: [
        ...Array.from({ length: 22 }, (_, index) => ({
          oracleId: `44444444-4444-4444-8444-${String(index).padStart(12, "0")}`,
          scryfallId: `44444444-4444-4444-8444-${String(index).padStart(12, "0")}`,
          name: `Filler ${index}`,
          smallImageUrl: `https://cards.scryfall.io/small/front/f/i/filler-${index}.jpg`,
          quantity: 1,
          board: "main" as const,
        })),
        {
          oracleId: "55555555-5555-4555-8555-555555555555",
          scryfallId: "55555555-5555-4555-8555-555555555555",
          name: "Deep Commander",
          smallImageUrl: "https://cards.scryfall.io/small/front/d/e/deep-commander.jpg",
          quantity: 1,
          board: "commander",
        },
      ],
    })
    const withoutArt = await actor.mutation(api.decks.importResolved, {
      name: "No Art",
      format: "commander",
      cards: [
        {
          oracleId: "66666666-6666-4666-8666-666666666666",
          scryfallId: "66666666-6666-4666-8666-666666666666",
          name: "Text Only",
          quantity: 1,
          board: "main",
        },
      ],
    })
    const archived = await actor.mutation(api.decks.create, {
      name: "Archived",
      format: "commander",
    })
    await actor.mutation(api.decks.archive, { deckId: archived })

    await t.run(async (ctx) => {
      for (const version of await ctx.db.query("deckVersions").collect()) {
        await ctx.db.patch(version._id, { coverImageUrl: undefined })
      }
    })

    await expect(
      t.mutation(internal.decks.backfillDeckCoverImages, { cursor: null, batchSize: 0 }),
    ).rejects.toThrow("Batch size must be 1–10")
    await expect(
      t.mutation(internal.decks.backfillDeckCoverImages, { cursor: null, batchSize: 11 }),
    ).rejects.toThrow("Batch size must be 1–10")

    let cursor: string | null = null
    let totalPatched = 0
    let batches = 0
    for (;;) {
      const batch: { patched: number; isDone: boolean; continueCursor: string } = await t.mutation(
        internal.decks.backfillDeckCoverImages,
        { cursor, batchSize: 1 },
      )
      totalPatched += batch.patched
      batches += 1
      if (batch.isDone) break
      cursor = batch.continueCursor
    }

    expect(batches).toBeGreaterThanOrEqual(3)
    expect(totalPatched).toBe(2)

    const rerun = await t.mutation(internal.decks.backfillDeckCoverImages, {
      cursor: null,
      batchSize: 10,
    })
    expect(rerun.patched).toBe(0)
    expect(rerun.isDone).toBe(true)

    const versionsByDeck = await t.run(async (ctx) => {
      const deep = await ctx.db
        .query("deckVersions")
        .withIndex("by_deck_and_version_number", (q) => q.eq("deckId", withDeepCommander))
        .first()
      const plain = await ctx.db
        .query("deckVersions")
        .withIndex("by_deck_and_version_number", (q) => q.eq("deckId", withoutArt))
        .first()
      const gone = await ctx.db
        .query("deckVersions")
        .withIndex("by_deck_and_version_number", (q) => q.eq("deckId", archived))
        .first()
      return { deep, plain, gone }
    })

    expect(versionsByDeck.deep?.coverImageUrl).toBe(
      "https://cards.scryfall.io/small/front/d/e/deep-commander.jpg",
    )
    expect(versionsByDeck.plain?.coverImageUrl).toBeNull()
    expect(versionsByDeck.gone?.coverImageUrl).toBeUndefined()

    const listed = await actor.query(api.decks.listMine, { compact: true })
    expect(listed.decks.find((deck) => deck._id === withDeepCommander)?.coverImageUrl).toBe(
      "https://cards.scryfall.io/small/front/d/e/deep-commander.jpg",
    )
    expect(listed.decks.find((deck) => deck._id === withoutArt)?.coverImageUrl).toBeUndefined()
  })
})
