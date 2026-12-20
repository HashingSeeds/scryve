import { makeConvexTest, signedIn } from "../test/convexTest"
import { api } from "./_generated/api"
import { SHARE_TOKEN } from "./lib/deckShares"
import { MAX_ACTIVE_PULL_LISTS_PER_USER, MAX_PULL_LIST_ITEMS } from "./lib/pullLists"

const solRing = {
  id: "item-1",
  name: "Sol Ring",
  quantity: 1,
  cardId: "oracle-sol-ring",
  printingId: "cmm-410",
  setCode: "cmm",
  collectorNumber: "410",
  condition: "NM",
  imageUrl: "https://cards.scryfall.io/normal/front/sol-ring.jpg",
  smallImageUrl: "https://cards.scryfall.io/small/front/sol-ring.jpg",
}

const lightningBolt = {
  id: "item-2",
  name: "Lightning Bolt",
  quantity: 4,
  cardId: "oracle-bolt",
  printingId: "fdn-123",
  setCode: "fdn",
  collectorNumber: "123",
}

describe("pull lists", () => {
  it("requires authentication to create and validates inputs and bounds", async () => {
    const t = makeConvexTest()
    await expect(
      t.mutation(api.pullLists.create, {
        title: "Store run",
        game: "mtg",
        items: [solRing],
      }),
    ).rejects.toThrow("Authentication required")

    const owner = await signedIn(t, "pull-owner-validation")

    await expect(
      owner.mutation(api.pullLists.create, {
        title: "   ",
        game: "mtg",
        items: [solRing],
      }),
    ).rejects.toThrow("Pull list title is invalid")

    await expect(
      owner.mutation(api.pullLists.create, {
        title: "Bad game",
        game: "unknown-game",
        items: [solRing],
      }),
    ).rejects.toThrow("Game system is invalid")

    await expect(
      owner.mutation(api.pullLists.create, {
        title: "Empty",
        game: "mtg",
        items: [],
      }),
    ).rejects.toThrow("at least one card")

    await expect(
      owner.mutation(api.pullLists.create, {
        title: "Duplicate ids",
        game: "mtg",
        items: [solRing, { ...lightningBolt, id: solRing.id }],
      }),
    ).rejects.toThrow("Duplicate item id")

    await expect(
      owner.mutation(api.pullLists.create, {
        title: "Zero quantity",
        game: "mtg",
        items: [{ ...solRing, quantity: 0 }],
      }),
    ).rejects.toThrow("Quantity must be between")

    await expect(
      owner.mutation(api.pullLists.create, {
        title: "Too many items",
        game: "mtg",
        items: Array.from({ length: MAX_PULL_LIST_ITEMS + 1 }, (_, index) => ({
          id: `row-${index}`,
          name: `Card ${index}`,
          quantity: 1,
        })),
      }),
    ).rejects.toThrow("cannot exceed")

    const created = await owner.mutation(api.pullLists.create, {
      title: "  Friday LGS  ",
      game: "mtg",
      sourceDeckKey: "deck-key-1",
      items: [
        {
          ...solRing,
          imageUrl: "javascript:alert(1)",
        },
        lightningBolt,
      ],
    })
    expect(SHARE_TOKEN.test(created.token)).toBe(true)

    const loaded = await owner.query(api.pullLists.byToken, { token: created.token })
    expect(loaded).toMatchObject({
      token: created.token,
      title: "Friday LGS",
      game: "mtg",
      sourceDeckKey: "deck-key-1",
      isOwner: true,
    })
    expect(loaded?.items[0].pulled).toBe(0)
    expect(loaded?.items[0].imageUrl).toBeUndefined()
    expect(loaded?.items[0].smallImageUrl).toBe(solRing.smallImageUrl)
  })

  it("reads by token without leaking ownerUserId or sourceDeckKey to non-owners", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "pull-owner-read")
    const guest = await signedIn(t, "pull-other-viewer")

    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Atraxa missing",
      game: "mtg",
      sourceDeckKey: "deck-atraxa",
      items: [solRing],
    })

    expect(await t.query(api.pullLists.byToken, { token: "not-a-valid-token" })).toBeNull()
    expect(await t.query(api.pullLists.byToken, { token: "z".repeat(43) })).toBeNull()

    const anonymousView = await t.query(api.pullLists.byToken, { token })
    expect(anonymousView).toMatchObject({
      token,
      title: "Atraxa missing",
      game: "mtg",
      isOwner: false,
    })
    expect(anonymousView).not.toHaveProperty("ownerUserId")
    expect(anonymousView).not.toHaveProperty("sourceDeckKey")

    const otherUserView = await guest.query(api.pullLists.byToken, { token })
    expect(otherUserView?.isOwner).toBe(false)
    expect(otherUserView).not.toHaveProperty("ownerUserId")
    expect(otherUserView).not.toHaveProperty("sourceDeckKey")

    const ownerView = await owner.query(api.pullLists.byToken, { token })
    expect(ownerView).toMatchObject({
      isOwner: true,
      sourceDeckKey: "deck-atraxa",
    })
    expect(ownerView).not.toHaveProperty("ownerUserId")
  })

  it("allows unauthenticated link holders to set pulled counts idempotently and rejects invalid updates", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "pull-owner-set")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Counter pull",
      game: "mtg",
      items: [solRing, lightningBolt],
    })

    await expect(
      t.mutation(api.pullLists.setPulled, { token: "short", itemId: solRing.id, pulled: 1 }),
    ).rejects.toThrow("no longer available")

    await expect(
      t.mutation(api.pullLists.setPulled, { token, itemId: "missing-id", pulled: 1 }),
    ).rejects.toThrow("Card not found")

    await expect(
      t.mutation(api.pullLists.setPulled, { token, itemId: lightningBolt.id, pulled: -1 }),
    ).rejects.toThrow("out of range")

    await expect(
      t.mutation(api.pullLists.setPulled, { token, itemId: lightningBolt.id, pulled: 5 }),
    ).rejects.toThrow("out of range")

    await expect(
      t.mutation(api.pullLists.setPulled, { token, itemId: lightningBolt.id, pulled: 1.5 }),
    ).rejects.toThrow("out of range")

    const first = await t.mutation(api.pullLists.setPulled, {
      token,
      itemId: lightningBolt.id,
      pulled: 2,
    })
    expect(first).toEqual({ itemId: lightningBolt.id, pulled: 2 })

    const repeat = await t.mutation(api.pullLists.setPulled, {
      token,
      itemId: lightningBolt.id,
      pulled: 2,
    })
    expect(repeat).toEqual({ itemId: lightningBolt.id, pulled: 2 })

    await t.mutation(api.pullLists.setPulled, { token, itemId: solRing.id, pulled: 1 })
    const after = await t.query(api.pullLists.byToken, { token })
    expect(after?.items.map((item) => [item.id, item.pulled])).toEqual([
      [solRing.id, 1],
      [lightningBolt.id, 2],
    ])

    await t.mutation(api.pullLists.setPulled, { token, itemId: solRing.id, pulled: 0 })
    const unchecked = await t.query(api.pullLists.byToken, { token })
    expect(unchecked?.items[0].pulled).toBe(0)
  })

  it("restricts revoke to the owner and invalidates the token immediately", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "pull-owner-revoke")
    const stranger = await signedIn(t, "pull-stranger-revoke")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Temporary list",
      game: "mtg",
      items: [solRing],
    })

    await expect(t.mutation(api.pullLists.revoke, { token })).rejects.toThrow(
      "Authentication required",
    )
    await expect(stranger.mutation(api.pullLists.revoke, { token })).rejects.toThrow(
      "Pull list not found",
    )
    expect(await t.query(api.pullLists.byToken, { token })).not.toBeNull()

    await owner.mutation(api.pullLists.revoke, { token })
    expect(await t.query(api.pullLists.byToken, { token })).toBeNull()
    await expect(
      t.mutation(api.pullLists.setPulled, { token, itemId: solRing.id, pulled: 1 }),
    ).rejects.toThrow("no longer available")
  })

  it("caps active pull lists per user by removing the oldest ones", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "pull-owner-cap")
    await t.run(async (ctx) => {
      for (let index = 0; index < MAX_ACTIVE_PULL_LISTS_PER_USER; index += 1) {
        await ctx.db.insert("pullLists", {
          ownerUserId: owner.userId,
          token: `${String(index).padStart(3, "0")}${"a".repeat(40)}`,
          title: `List ${index}`,
          game: "mtg",
          items: [{ ...solRing, pulled: 0 }],
          createdAt: index + 1,
          updatedAt: index + 1,
        })
      }
    })

    const created = await owner.mutation(api.pullLists.create, {
      title: "Newest list",
      game: "mtg",
      items: [solRing],
    })
    const docs = await t.run((ctx) =>
      ctx.db
        .query("pullLists")
        .withIndex("by_owner", (q) => q.eq("ownerUserId", owner.userId))
        .collect(),
    )
    expect(docs).toHaveLength(MAX_ACTIVE_PULL_LISTS_PER_USER)
    expect(docs.some((doc) => doc.token === created.token)).toBe(true)
    expect(docs.some((doc) => doc.title === "List 0")).toBe(false)
  })
})
