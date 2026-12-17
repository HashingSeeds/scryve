import type { FunctionArgs } from "convex/server"

import { makeConvexTest, signedIn } from "../test/convexTest"
import { api } from "./_generated/api"

const card = {
  oracleId: "11111111-1111-1111-1111-111111111111",
  scryfallId: "22222222-2222-2222-2222-222222222222",
  name: "Sol Ring",
  quantity: 1,
  section: "main",
  board: "main" as const,
}

type Actor = Awaited<ReturnType<typeof signedIn>>

const signet = { ...card, name: "Arcane Signet", scryfallId: "3".repeat(36) }

async function catalog(t: ReturnType<typeof makeConvexTest>, ...cards: (typeof card)[]) {
  await t.run(async (ctx) => {
    for (const { oracleId, scryfallId, name } of cards)
      await ctx.db.insert("cardReferences", { oracleId, scryfallId, name, updatedAt: 0 })
  })
}

async function suggest(
  actor: Actor,
  token: string,
  cards: FunctionArgs<typeof api.deckSuggestions.submit>["cards"],
) {
  const shared = await actor.query(api.decks.shared, { token })
  return await actor.mutation(api.deckSuggestions.submit, {
    token,
    fingerprint: shared?.fingerprint ?? "",
    cards,
  })
}

describe("deck suggestions", () => {
  it("carries a suggestion from a signed-in viewer to the owner", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "suggest-owner", "Deck Owner")
    const viewer = await signedIn(t, "suggest-viewer", "Suggest Viewer")
    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Picard",
      format: "commander",
      cards: [card],
    })
    const { token } = await owner.mutation(api.decks.share, { deckId, mode: "suggest" })

    await suggest(viewer, token, [{ ...card, quantity: 2 }])

    const pending = await owner.query(api.deckSuggestions.list, { deckId })
    expect(pending).toHaveLength(1)
    expect(pending[0]).toEqual({
      _id: expect.any(String),
      cards: [expect.objectContaining({ name: "Sol Ring", quantity: 2 })],
      createdAt: expect.any(Number),
      base: [expect.objectContaining({ name: "Sol Ring", quantity: 1 })],
    })
  })

  it("keeps one pending suggestion per player, replaced by their latest", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "suggest-owner-13", "Deck Owner")
    const viewer = await signedIn(t, "suggest-viewer-13", "Suggest Viewer")
    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Revised",
      format: "commander",
      cards: [card],
    })
    const { token } = await owner.mutation(api.decks.share, { deckId, mode: "suggest" })

    const first = await suggest(viewer, token, [{ ...card, quantity: 2 }])
    const second = await suggest(viewer, token, [{ ...card, quantity: 3 }])

    expect(await owner.query(api.deckSuggestions.list, { deckId })).toEqual([
      expect.objectContaining({
        _id: second.suggestionId,
        cards: [expect.objectContaining({ quantity: 3 })],
      }),
    ])
    await expect(
      owner.mutation(api.deckSuggestions.setStatus, {
        suggestionId: first.suggestionId,
        status: "applied",
      }),
    ).rejects.toMatchObject({ data: { code: "suggestion_resolved" } })
  })

  it("refuses suggestions through a view-only link", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "suggest-owner-2", "Deck Owner")
    const viewer = await signedIn(t, "suggest-viewer-2", "Suggest Viewer")
    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Gandhi",
      format: "commander",
      cards: [card],
    })
    const { token } = await owner.mutation(api.decks.share, { deckId, mode: "view" })

    await expect(suggest(viewer, token, [card])).rejects.toMatchObject({
      data: { code: "shared_deck_not_found" },
    })
    expect(await owner.query(api.deckSuggestions.list, { deckId })).toEqual([])
  })

  it("lets the owner flip the mode of an existing link", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "suggest-owner-3", "Deck Owner")
    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Flip",
      format: "commander",
      cards: [card],
    })
    const first = await owner.mutation(api.decks.share, { deckId })
    await t.run(async (ctx) => {
      const link = await ctx.db
        .query("deckShares")
        .withIndex("by_token", (q) => q.eq("token", first.token))
        .unique()
      await ctx.db.patch(link!._id, { mode: undefined })
    })
    expect(await owner.query(api.decks.shared, { token: first.token })).not.toHaveProperty("mode")

    const again = await owner.mutation(api.decks.share, { deckId, mode: "suggest" })
    expect(again.token).toBe(first.token)
    expect(await owner.query(api.decks.shared, { token: again.token })).toMatchObject({
      mode: "suggest",
    })

    await owner.mutation(api.decks.share, { deckId, mode: "view" })
    expect(await owner.query(api.decks.shared, { token: again.token })).not.toHaveProperty("mode")
  })

  it("hides a blocked player's suggestions and refuses their new ones", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "suggest-owner-4", "Deck Owner")
    const viewer = await signedIn(t, "suggest-viewer-4", "Blocked Viewer")
    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Walls",
      format: "commander",
      cards: [card],
    })
    const { token } = await owner.mutation(api.decks.share, { deckId, mode: "suggest" })
    await suggest(viewer, token, [card])
    await t.run(async (ctx) => {
      const viewerRow = await ctx.db
        .query("users")
        .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", "suggest-viewer-4"))
        .unique()
      await ctx.db.insert("userBlocks", {
        blockerUserId: owner.userId,
        blockedUserId: viewerRow!._id,
        createdAt: 1,
      })
    })

    expect(await owner.query(api.deckSuggestions.list, { deckId })).toEqual([])
    await expect(suggest(viewer, token, [card])).rejects.toMatchObject({
      data: { code: "shared_deck_not_found" },
    })
  })

  it("applies to the version the viewer saw, once", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "suggest-owner-5", "Deck Owner")
    const viewer = await signedIn(t, "suggest-viewer-5", "Suggest Viewer")
    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Flow",
      format: "commander",
      cards: [card],
    })
    const { token } = await owner.mutation(api.decks.share, { deckId, mode: "suggest" })
    const shown = (await owner.query(api.decks.detail, { deckId })).version!._id
    await owner.mutation(api.decks.createVersion, { deckId, fromVersionId: shown, name: "Next" })
    await owner.mutation(api.decks.setBringingVersion, { deckId, versionId: shown })
    await catalog(t, signet)
    const suggested = [card, signet]
    const { suggestionId } = await suggest(viewer, token, suggested)
    expect(await owner.query(api.deckSuggestions.list, { deckId })).toMatchObject([
      { base: [expect.objectContaining({ name: "Sol Ring" })] },
    ])

    await owner.mutation(api.deckSuggestions.setStatus, { suggestionId, status: "applied" })
    const versions = await owner.query(api.decks.detail, { deckId, versionId: shown })
    expect(versions.cards.map((row) => row.name).sort()).toEqual(["Arcane Signet", "Sol Ring"])
    expect(await owner.query(api.deckSuggestions.list, { deckId })).toEqual([])
    await expect(
      owner.mutation(api.deckSuggestions.setStatus, { suggestionId, status: "dismissed" }),
    ).rejects.toMatchObject({ data: { code: "suggestion_resolved" } })
    await expect(
      viewer.mutation(api.deckSuggestions.setStatus, { suggestionId, status: "dismissed" }),
    ).rejects.toMatchObject({ data: { code: "deck_not_found" } })
  })

  it("takes card names from the deck and the catalog, never from the suggester", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "suggest-owner-15", "Deck Owner")
    const viewer = await signedIn(t, "suggest-viewer-15", "Suggest Viewer")
    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Named",
      format: "commander",
      cards: [card],
    })
    const { token } = await owner.mutation(api.decks.share, { deckId, mode: "suggest" })
    await catalog(t, signet)

    await suggest(viewer, token, [
      { ...card, name: "Made up" },
      { ...signet, name: "Also made up" },
    ])
    const [pending] = await owner.query(api.deckSuggestions.list, { deckId })
    expect(pending.cards.map((row) => row.name)).toEqual(["Sol Ring", "Arcane Signet"])

    await expect(
      suggest(viewer, token, [{ ...card, scryfallId: "4".repeat(36), name: "Not a card" }]),
    ).rejects.toMatchObject({ data: { code: "card_not_in_catalog" } })
    await expect(
      suggest(viewer, token, [{ ...card, section: undefined, board: "sideboard" }]),
    ).resolves.toBeTruthy()
    const standard = await owner.mutation(api.decks.importResolved, {
      name: "Standard",
      format: "standard",
      cards: [card],
    })
    const { token: standardToken } = await owner.mutation(api.decks.share, {
      deckId: standard,
      mode: "suggest",
    })
    await expect(
      suggest(viewer, standardToken, [{ ...card, section: undefined, board: "commander" }]),
    ).rejects.toMatchObject({ data: { code: "invalid_deck_section" } })
    await expect(suggest(viewer, token, [{ ...card, section: "Read this" }])).rejects.toMatchObject(
      { data: { code: "invalid_deck_section" } },
    )
  })

  it("checks other games' cards against their catalog", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "suggest-owner-16", "Deck Owner")
    const viewer = await signedIn(t, "suggest-viewer-16", "Suggest Viewer")
    const deckId = await owner.mutation(api.decks.create, {
      name: "Hero",
      game: "fab",
      format: "cc",
    })
    await owner.mutation(api.decks.saveVersion, { deckId, cards: [] })
    await t.run(async (ctx) => {
      await ctx.db.insert("gameCards", {
        game: "fab",
        identityNamespace: "fab-cube-card",
        cardId: "dorinthea",
        name: "Dorinthea",
        nameNormalized: "dorinthea",
        facets: [],
        updatedAt: 0,
      })
    })
    const { token } = await owner.mutation(api.decks.share, { deckId, mode: "suggest" })
    const fab = { game: "fab", identityNamespace: "fab-cube-card", section: "hero", quantity: 1 }

    await suggest(viewer, token, [{ ...fab, cardId: "dorinthea", name: "Made up" }])
    const [pending] = await owner.query(api.deckSuggestions.list, { deckId })
    expect(pending.cards).toEqual([
      expect.objectContaining({ cardId: "dorinthea", name: "Dorinthea" }),
    ])
    await expect(
      suggest(viewer, token, [{ ...fab, cardId: "nobody", name: "Nobody" }]),
    ).rejects.toMatchObject({ data: { code: "card_not_in_catalog" } })
  })

  it("refuses cards the owner's save would reject", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "suggest-owner-6", "Deck Owner")
    const viewer = await signedIn(t, "suggest-viewer-6", "Suggest Viewer")
    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Strict",
      format: "commander",
      cards: [card],
    })
    const { token } = await owner.mutation(api.decks.share, { deckId, mode: "suggest" })
    await expect(suggest(viewer, token, [{ ...card, quantity: 0 }])).rejects.toMatchObject({
      data: { code: "invalid_card_quantity" },
    })
  })

  it("refuses a snapshot edited from an older list", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "suggest-owner-7", "Deck Owner")
    const viewer = await signedIn(t, "suggest-viewer-7", "Suggest Viewer")
    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Moving",
      format: "commander",
      cards: [card],
    })
    const { token } = await owner.mutation(api.decks.share, { deckId, mode: "suggest" })
    const seen = (await viewer.query(api.decks.shared, { token }))!.fingerprint
    await owner.mutation(api.decks.saveVersion, { deckId, cards: [{ ...card, quantity: 2 }] })

    await expect(
      viewer.mutation(api.deckSuggestions.submit, { token, fingerprint: seen, cards: [card] }),
    ).rejects.toMatchObject({ data: { code: "suggestion_stale" } })
  })

  it("keeps links from clients that send no mode view-only", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "suggest-owner-8", "Deck Owner")
    const viewer = await signedIn(t, "suggest-viewer-8", "Suggest Viewer")
    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Legacy",
      format: "commander",
      cards: [card],
    })
    const { token } = await owner.mutation(api.decks.share, { deckId })
    expect(await owner.query(api.decks.shared, { token })).not.toHaveProperty("mode")
    await expect(suggest(viewer, token, [card])).rejects.toMatchObject({
      data: { code: "shared_deck_not_found" },
    })
  })

  it("dismisses a suggestion without touching the deck", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "suggest-owner-9", "Deck Owner")
    const viewer = await signedIn(t, "suggest-viewer-9", "Suggest Viewer")
    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Kept",
      format: "commander",
      cards: [card],
    })
    const { token } = await owner.mutation(api.decks.share, { deckId, mode: "suggest" })
    const { suggestionId } = await suggest(viewer, token, [{ ...card, quantity: 2 }])

    await owner.mutation(api.deckSuggestions.setStatus, { suggestionId, status: "dismissed" })

    expect(await owner.query(api.deckSuggestions.list, { deckId })).toEqual([])
    const { cards } = await owner.query(api.decks.detail, { deckId })
    expect(cards).toEqual([expect.objectContaining({ name: "Sol Ring", quantity: 1 })])
  })

  it("limits each player to 10 suggestions an hour", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "suggest-owner-10", "Deck Owner")
    const viewer = await signedIn(t, "suggest-viewer-10", "Suggest Viewer")
    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Busy",
      format: "commander",
      cards: [card],
    })
    const { token } = await owner.mutation(api.decks.share, { deckId, mode: "suggest" })
    for (let sent = 0; sent < 10; sent++) await suggest(viewer, token, [card])

    await expect(suggest(viewer, token, [card])).rejects.toMatchObject({
      data: { code: "rate_limited" },
    })
  })

  it("refuses to apply once the owner changed the deck, and still dismisses", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "suggest-owner-11", "Deck Owner")
    const viewer = await signedIn(t, "suggest-viewer-11", "Suggest Viewer")
    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Edited",
      format: "commander",
      cards: [card],
    })
    const { token } = await owner.mutation(api.decks.share, { deckId, mode: "suggest" })
    const { suggestionId } = await suggest(viewer, token, [{ ...card, quantity: 3 }])
    await owner.mutation(api.decks.saveVersion, { deckId, cards: [{ ...card, quantity: 2 }] })

    await expect(
      owner.mutation(api.deckSuggestions.setStatus, { suggestionId, status: "applied" }),
    ).rejects.toMatchObject({ data: { code: "suggestion_stale" } })
    const { cards } = await owner.query(api.decks.detail, { deckId })
    expect(cards).toEqual([expect.objectContaining({ quantity: 2 })])
    await owner.mutation(api.deckSuggestions.setStatus, { suggestionId, status: "dismissed" })
    expect(await owner.query(api.deckSuggestions.list, { deckId })).toEqual([])
  })

  it("hands a player their pending suggestion back until the deck changes", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "suggest-owner-14", "Deck Owner")
    const viewer = await signedIn(t, "suggest-viewer-14", "Suggest Viewer")
    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Drafted",
      format: "commander",
      cards: [card],
    })
    const { token } = await owner.mutation(api.decks.share, { deckId, mode: "suggest" })
    await suggest(viewer, token, [{ ...card, quantity: 3 }])

    expect((await viewer.query(api.decks.shared, { token }))?.suggestedCards).toEqual([
      expect.objectContaining({ quantity: 3 }),
    ])
    expect(await owner.query(api.decks.shared, { token })).not.toHaveProperty("suggestedCards")
    await owner.mutation(api.decks.saveVersion, { deckId, cards: [{ ...card, quantity: 2 }] })
    expect(await viewer.query(api.decks.shared, { token })).not.toHaveProperty("suggestedCards")
  })

  it("keeps a view-only link view-only when re-shared without a mode", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "suggest-owner-12", "Deck Owner")
    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Quiet",
      format: "commander",
      cards: [card],
    })
    const { token } = await owner.mutation(api.decks.share, { deckId, mode: "view" })
    await owner.mutation(api.decks.share, { deckId })
    expect(await owner.query(api.decks.shared, { token })).not.toHaveProperty("mode")
    await owner.mutation(api.decks.share, { deckId, mode: "suggest" })
    expect(await owner.query(api.decks.shared, { token })).toMatchObject({ mode: "suggest" })
  })
})
