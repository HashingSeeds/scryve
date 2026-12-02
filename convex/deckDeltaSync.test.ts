import { type ConvexTestHarness, makeConvexTest, signedIn } from "../test/convexTest"
import { api } from "./_generated/api"

type Actor = Awaited<ReturnType<typeof signedIn>>

const card = {
  name: "Card",
  oracleId: "11111111-1111-4111-8111-111111111111",
  scryfallId: "22222222-2222-4222-8222-222222222222",
  quantity: 4,
}

function writeArgs(id: string, operationId: string, expectedRevision = 0, name = "Synced deck") {
  return {
    id,
    operationId,
    expectedRevision,
    name,
    format: "commander",
    game: "mtg",
    note: "",
    deleted: false,
  }
}

async function pull(actor: Actor, subject: string, since: number) {
  const page = await actor.query(api.decks.changesSince, {
    expectedOwnerId: subject,
    since,
    paginationOpts: { numItems: 100, cursor: null },
  })
  return { head: page.head, names: page.page.map((deck) => deck.name).sort(), page: page.page }
}

const head = (actor: Actor, subject: string) =>
  actor.query(api.decks.syncHead, { expectedOwnerId: subject })

async function setPro(t: ConvexTestHarness, actor: Actor) {
  await t.run(async (ctx) => {
    await ctx.db.insert("userEntitlements", {
      userId: actor.userId,
      feature: "pro_decks_limit",
      enabled: true,
      source: "test",
      updatedAt: 0,
    })
  })
}

describe("deck delta sync", () => {
  it("stamps writes from the existing deck mutations so a pull sends only what changed", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "old-client")
    expect(await head(owner, "old-client")).toBe(0)

    const kept = await owner.mutation(api.decks.create, { name: "Kept", format: "commander" })
    const edited = await owner.mutation(api.decks.create, { name: "Edited", format: "commander" })
    const bootstrap = await pull(owner, "old-client", 0)
    expect(bootstrap.names).toEqual(["Edited", "Kept"])
    expect(bootstrap.head).toBe(await head(owner, "old-client"))

    await owner.mutation(api.decks.update, { deckId: edited, name: "Renamed" })
    const renamed = await pull(owner, "old-client", bootstrap.head)
    expect(renamed.names).toEqual(["Renamed"])

    await owner.mutation(api.decks.saveVersion, { deckId: kept, cards: [card] })
    const saved = await pull(owner, "old-client", renamed.head)
    expect(saved.names).toEqual(["Kept"])

    // why: favorites live on the listMine shelf, not in synced metadata, so they leave the head alone.
    await owner.mutation(api.decks.setFavorite, { deckId: kept, favorite: true })
    expect(await head(owner, "old-client")).toBe(saved.head)

    await owner.mutation(api.decks.archive, { deckId: edited })
    expect((await pull(owner, "old-client", saved.head)).page).toMatchObject([
      { deckId: edited, deleted: true },
    ])
  })

  it("shows a new client's syncWrite to old clients on syncPage, and old writes to new clients", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "both-clients")
    const before = await head(owner, "both-clients")

    const created = await owner.mutation(
      api.decks.syncWrite,
      writeArgs("11111111-1111-4111-8111-111111111111", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
    )
    if ("status" in created) throw new Error("expected a successful sync write")
    const oldClient = await owner.query(api.decks.syncPage, {
      paginationOpts: { numItems: 100, cursor: null },
    })
    expect(oldClient.page).toEqual([created])
    const newClient = await pull(owner, "both-clients", before)
    expect(newClient.page).toEqual([created])

    await owner.mutation(api.decks.update, { deckId: created.deckId, name: "From an old client" })
    expect((await pull(owner, "both-clients", newClient.head)).page).toMatchObject([
      { deckId: created.deckId, name: "From an old client", revision: 2 },
    ])
  })

  it("sends decks written before stamping shipped on a full pull only", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "legacy-owner")
    await t.run(async (ctx) => {
      const now = Date.now()
      await ctx.db.insert("decks", {
        ownerUserId: owner.userId,
        deckKey: "legacy-key",
        name: "Legacy",
        format: "commander",
        createdAt: now,
        updatedAt: now,
      })
    })
    await owner.mutation(api.decks.create, { name: "New", format: "commander" })

    expect((await pull(owner, "legacy-owner", 0)).names).toEqual(["Legacy", "New"])
    expect((await pull(owner, "legacy-owner", 0)).head).toBe(1)
    expect((await pull(owner, "legacy-owner", 1)).names).toEqual([])
  })

  it("syncs a free account's decks and still holds it to the free deck limit", async () => {
    const t = makeConvexTest()
    const free = await signedIn(t, "free-owner")
    await free.mutation(
      api.decks.syncWrite,
      writeArgs("11111111-1111-4111-8111-111111111111", "abababab-abab-4bab-8bab-abababababab"),
    )
    await free.mutation(
      api.decks.syncWrite,
      writeArgs("22222222-2222-4222-8222-222222222222", "acacacac-acac-4cac-8cac-acacacacacac"),
    )
    await expect(
      free.mutation(
        api.decks.syncWrite,
        writeArgs("33333333-3333-4333-8333-333333333333", "adadadad-adad-4dad-8dad-adadadadadad"),
      ),
    ).rejects.toMatchObject({ data: { code: "deck_limit_reached" } })

    expect(await head(free, "free-owner")).toBeGreaterThan(0)
    expect((await pull(free, "free-owner", 0)).page).toHaveLength(2)
    // why: the collection stays Pro, so the shared head row does not open it.
    await expect(
      free.query(api.sync.head, { expectedOwnerId: "free-owner" }),
    ).rejects.toMatchObject({ data: { code: "pro_required" } })
  })

  it("counts deck and collection writes apart in the one head row", async () => {
    const t = makeConvexTest()
    const pro = await signedIn(t, "pro-owner")
    await setPro(t, pro)
    await pro.mutation(api.decks.create, { name: "Deck", format: "commander" })
    await pro.mutation(api.sync.push, {
      expectedOwnerId: "pro-owner",
      records: [
        { type: "binder", id: "binder-1", updatedAt: 1, kind: "binder", name: "Box", createdAt: 1 },
      ],
    })
    await pro.mutation(api.decks.create, { name: "Second", format: "commander" })

    expect(await pro.query(api.sync.head, { expectedOwnerId: "pro-owner" })).toBe(1)
    expect(await head(pro, "pro-owner")).toBe(2)
  })

  it("refuses another account, no account, and oversized pages", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "guarded-owner")
    await expect(head(owner, "someone-else")).rejects.toMatchObject({
      data: { code: "sync_owner_changed" },
    })
    await expect(pull(owner, "someone-else", 0)).rejects.toMatchObject({
      data: { code: "sync_owner_changed" },
    })
    await expect(
      t.query(api.decks.syncHead, { expectedOwnerId: "guarded-owner" }),
    ).rejects.toThrow()
    await expect(
      owner.query(api.decks.changesSince, {
        expectedOwnerId: "guarded-owner",
        since: 0,
        paginationOpts: { numItems: 101, cursor: null },
      }),
    ).rejects.toMatchObject({ data: { code: "invalid_page_size" } })
  })
})
