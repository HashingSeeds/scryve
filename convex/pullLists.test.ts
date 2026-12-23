import { makeConvexTest, signedIn } from "../test/convexTest"
import { api } from "./_generated/api"
import { SHARE_TOKEN } from "./lib/deckShares"
import {
  applyDeckCardUpdates,
  MAX_ACTIVE_PULL_LISTS_PER_USER,
  MAX_PULL_LIST_BYTES,
  MAX_PULL_LIST_ITEMS,
  MAX_PULL_LIST_QUANTITY,
} from "./lib/pullLists"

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

async function resolvePullList(
  actor: Pick<ReturnType<typeof makeConvexTest>, "query">,
  token: string,
) {
  const result = await actor.query(api.pullLists.resolveSharedLink, { token })
  return result.kind === "pullList" ? result.pullList : null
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
        title: "Quantity above cap",
        game: "mtg",
        items: [{ ...solRing, quantity: MAX_PULL_LIST_QUANTITY + 1 }],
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

    await expect(
      owner.mutation(api.pullLists.create, {
        title: "Payload over byte budget",
        game: "mtg",
        items: Array.from({ length: 100 }, (_, index) => ({
          id: `large-${index}`,
          name: `${"A".repeat(180)} ${index}`,
          cardId: "c".repeat(120),
          printingId: "p".repeat(120),
          setCode: "s".repeat(40),
          collectorNumber: "n".repeat(40),
          condition: "NM",
          imageUrl: `https://cards.scryfall.io/normal/${"x".repeat(400)}/${index}.jpg`,
          smallImageUrl: `https://cards.scryfall.io/small/${"y".repeat(400)}/${index}.jpg`,
          quantity: 1,
        })),
      }),
    ).rejects.toThrow("maximum size limit")

    const highQuantity = await owner.mutation(api.pullLists.create, {
      title: "Bulk basics",
      game: "mtg",
      items: [{ id: "bulk-1", name: "Island", quantity: MAX_PULL_LIST_QUANTITY }],
    })
    const loadedBulk = await resolvePullList(owner, highQuantity.token)
    expect(loadedBulk?.items[0].quantity).toBe(MAX_PULL_LIST_QUANTITY)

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

    const loaded = await resolvePullList(owner, created.token)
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

    expect(await resolvePullList(t, "not-a-valid-token")).toBeNull()
    expect(await resolvePullList(t, "z".repeat(43))).toBeNull()

    const anonymousView = await resolvePullList(t, token)
    expect(anonymousView).toMatchObject({
      token,
      title: "Atraxa missing",
      game: "mtg",
      isOwner: false,
    })
    expect(anonymousView).not.toHaveProperty("ownerUserId")
    expect(anonymousView).not.toHaveProperty("sourceDeckKey")

    const otherUserView = await resolvePullList(guest, token)
    expect(otherUserView?.isOwner).toBe(false)
    expect(otherUserView).not.toHaveProperty("ownerUserId")
    expect(otherUserView).not.toHaveProperty("sourceDeckKey")

    const ownerView = await resolvePullList(owner, token)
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
    const after = await resolvePullList(t, token)
    expect(after?.items.map((item) => [item.id, item.pulled])).toEqual([
      [solRing.id, 1],
      [lightningBolt.id, 2],
    ])

    await t.mutation(api.pullLists.setPulled, { token, itemId: solRing.id, pulled: 0 })
    const unchecked = await resolvePullList(t, token)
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
    expect(await resolvePullList(t, token)).not.toBeNull()

    await owner.mutation(api.pullLists.revoke, { token })
    expect(await resolvePullList(t, token)).toBeNull()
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

  it("applies concurrent relative pull adjustments atomically and clamps within bounds", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "pull-owner-adjust")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Concurrent pulls",
      game: "mtg",
      items: [lightningBolt],
    })

    await expect(
      t.mutation(api.pullLists.adjustItemPulled, {
        token,
        itemId: lightningBolt.id,
        delta: 0,
      }),
    ).rejects.toThrow("non-zero integer")

    await expect(
      t.mutation(api.pullLists.adjustItemPulled, {
        token,
        itemId: lightningBolt.id,
        delta: 1.5,
      }),
    ).rejects.toThrow("non-zero integer")

    await Promise.all([
      t.mutation(api.pullLists.adjustItemPulled, {
        token,
        itemId: lightningBolt.id,
        delta: 1,
      }),
      t.mutation(api.pullLists.adjustItemPulled, {
        token,
        itemId: lightningBolt.id,
        delta: 1,
      }),
    ])
    const afterConcurrent = await resolvePullList(t, token)
    expect(afterConcurrent?.items[0].pulled).toBe(2)

    const clampedHigh = await t.mutation(api.pullLists.adjustItemPulled, {
      token,
      itemId: lightningBolt.id,
      delta: 10,
    })
    expect(clampedHigh).toEqual({ itemId: lightningBolt.id, pulled: 4 })

    const decremented = await t.mutation(api.pullLists.adjustItemPulled, {
      token,
      itemId: lightningBolt.id,
      delta: -1,
    })
    expect(decremented).toEqual({ itemId: lightningBolt.id, pulled: 3 })

    const clampedLow = await t.mutation(api.pullLists.adjustItemPulled, {
      token,
      itemId: lightningBolt.id,
      delta: -10,
    })
    expect(clampedLow).toEqual({ itemId: lightningBolt.id, pulled: 0 })
  })

  it("resolves shared deck and pull list tokens through one typed query", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "resolve-link-owner")
    const viewer = await signedIn(t, "resolve-link-viewer")

    const pull = await owner.mutation(api.pullLists.create, {
      title: "Shared pull",
      game: "mtg",
      items: [solRing],
    })
    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Shared Commander",
      format: "commander",
      cards: [
        {
          oracleId: "11111111-1111-1111-1111-111111111111",
          scryfallId: "22222222-2222-2222-2222-222222222222",
          name: "Sol Ring",
          quantity: 1,
          section: "main",
          board: "main",
        },
      ],
    })
    const deckShare = await owner.mutation(api.decks.share, { deckId, mode: "view" })

    const resolvedPull = await viewer.query(api.pullLists.resolveSharedLink, {
      token: pull.token,
    })
    expect(resolvedPull).toMatchObject({
      kind: "pullList",
      pullList: {
        token: pull.token,
        title: "Shared pull",
        isOwner: false,
      },
    })

    const resolvedDeck = await viewer.query(api.pullLists.resolveSharedLink, {
      token: deckShare.token,
    })
    expect(resolvedDeck).toMatchObject({
      kind: "deck",
      deck: {
        name: "Shared Commander",
      },
    })

    expect(
      await viewer.query(api.pullLists.resolveSharedLink, { token: "not-a-valid-token" }),
    ).toEqual({ kind: "unavailable" })
    expect(await viewer.query(api.pullLists.resolveSharedLink, { token: "x".repeat(43) })).toEqual({
      kind: "unavailable",
    })

    await owner.mutation(api.pullLists.revoke, { token: pull.token })
    expect(await viewer.query(api.pullLists.resolveSharedLink, { token: pull.token })).toEqual({
      kind: "unavailable",
    })
  })

  it("claims synced pull-list imports idempotently across retries and second devices", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "claim-import-owner")
    const stranger = await signedIn(t, "claim-import-stranger")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Synced import run",
      game: "mtg",
      items: [solRing, lightningBolt],
    })

    expect(await t.query(api.pullLists.myImportState, { token })).toEqual({ imported: [] })
    expect(await owner.query(api.pullLists.myImportState, { token })).toEqual({ imported: [] })

    await t.mutation(api.pullLists.setPulled, { token, itemId: lightningBolt.id, pulled: 2 })

    await expect(
      t.mutation(api.pullLists.claimImport, {
        token,
        operationId: "op-unauth",
        requests: [{ itemId: lightningBolt.id, upToPulled: 2 }],
      }),
    ).rejects.toThrow("Authentication required")

    await expect(
      stranger.mutation(api.pullLists.claimImport, {
        token,
        operationId: "op-stranger",
        requests: [{ itemId: lightningBolt.id, upToPulled: 2 }],
      }),
    ).rejects.toThrow("Only the pull list owner")

    const firstClaim = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-device-1",
      requests: [
        { itemId: lightningBolt.id, upToPulled: 4 },
        { itemId: solRing.id, upToPulled: 1 },
      ],
    })
    expect(firstClaim).toEqual({
      operationId: "op-device-1",
      granted: [{ itemId: lightningBolt.id, quantity: 2 }],
      imported: [{ itemId: lightningBolt.id, quantity: 2 }],
    })

    const replayClaim = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-device-1",
      requests: [{ itemId: lightningBolt.id, upToPulled: 4 }],
    })
    expect(replayClaim).toEqual(firstClaim)

    const secondDeviceClaim = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-device-2",
      requests: [{ itemId: lightningBolt.id, upToPulled: 2 }],
    })
    expect(secondDeviceClaim).toEqual({
      operationId: "op-device-2",
      granted: [],
      imported: [{ itemId: lightningBolt.id, quantity: 2 }],
    })

    expect(await owner.query(api.pullLists.myImportState, { token })).toEqual({
      imported: [{ itemId: lightningBolt.id, quantity: 2 }],
    })

    await t.mutation(api.pullLists.setPulled, { token, itemId: lightningBolt.id, pulled: 3 })
    const deltaClaim = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-device-2-delta",
      requests: [{ itemId: lightningBolt.id, upToPulled: 3 }],
    })
    expect(deltaClaim).toEqual({
      operationId: "op-device-2-delta",
      granted: [{ itemId: lightningBolt.id, quantity: 1 }],
      imported: [{ itemId: lightningBolt.id, quantity: 3 }],
    })

    await owner.mutation(api.pullLists.revoke, { token })
    expect(await owner.query(api.pullLists.myImportState, { token })).toEqual({ imported: [] })
  })

  it("keeps per-user active pull-list storage well below Convex's 16 MiB transaction read limit", () => {
    const CONVEX_TRANSACTION_READ_LIMIT_BYTES = 16 * 1024 * 1024
    expect(MAX_ACTIVE_PULL_LISTS_PER_USER * MAX_PULL_LIST_BYTES).toBeLessThan(
      CONVEX_TRANSACTION_READ_LIMIT_BYTES / 2,
    )
  })

  it("acknowledges import receipts and rejects new claims instead of evicting unacknowledged ones", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "ack-import-owner")
    const stranger = await signedIn(t, "ack-import-stranger")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Ack receipt test",
      game: "mtg",
      items: [lightningBolt],
    })
    await t.mutation(api.pullLists.setPulled, { token, itemId: lightningBolt.id, pulled: 4 })

    const firstClaim = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-0",
      requests: [{ itemId: lightningBolt.id, upToPulled: 1 }],
    })
    expect(firstClaim.granted).toEqual([{ itemId: lightningBolt.id, quantity: 1 }])

    for (let index = 1; index < 32; index += 1) {
      await owner.mutation(api.pullLists.claimImport, {
        token,
        operationId: `op-${index}`,
        requests: [{ itemId: lightningBolt.id, upToPulled: 1 }],
      })
    }

    await expect(
      owner.mutation(api.pullLists.claimImport, {
        token,
        operationId: "op-overflow",
        requests: [{ itemId: lightningBolt.id, upToPulled: 2 }],
      }),
    ).rejects.toMatchObject({
      data: { code: "pull_list_too_many_pending_imports" },
    })

    const replayedFirst = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-0",
      requests: [{ itemId: lightningBolt.id, upToPulled: 1 }],
    })
    expect(replayedFirst).toEqual(firstClaim)

    await expect(
      t.mutation(api.pullLists.ackImport, { token, operationId: "op-0" }),
    ).rejects.toThrow("Authentication required")

    await stranger.mutation(api.pullLists.ackImport, { token, operationId: "op-0" })
    await expect(
      owner.mutation(api.pullLists.claimImport, {
        token,
        operationId: "op-overflow",
        requests: [{ itemId: lightningBolt.id, upToPulled: 2 }],
      }),
    ).rejects.toMatchObject({
      data: { code: "pull_list_too_many_pending_imports" },
    })

    expect(await owner.mutation(api.pullLists.ackImport, { token, operationId: "op-0" })).toBeNull()
    expect(await owner.mutation(api.pullLists.ackImport, { token, operationId: "op-0" })).toBeNull()

    const afterAck = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-after-ack",
      requests: [{ itemId: lightningBolt.id, upToPulled: 2 }],
    })
    expect(afterAck).toEqual({
      operationId: "op-after-ack",
      granted: [{ itemId: lightningBolt.id, quantity: 1 }],
      imported: [{ itemId: lightningBolt.id, quantity: 2 }],
    })
  })

  it("records, updates, and removes exact pulled copies while keeping pulled in sync", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "pulled-copies-owner")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Exact copies run",
      game: "mtg",
      items: [solRing, lightningBolt],
    })

    await expect(
      t.mutation(api.pullLists.recordPulledCopy, {
        token,
        itemId: lightningBolt.id,
        copy: { copyId: "   " },
      }),
    ).rejects.toThrow("Invalid pulled copy id")

    const first = await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      itemId: lightningBolt.id,
      copy: {
        copyId: "copy-1",
        printingId: "mh2-10",
        setCode: "mh2",
        collectorNumber: "10",
        finish: "foil",
        condition: "LP",
        language: "en",
        imageUrl: "https://cards.scryfall.io/normal/mh2-10.jpg",
        smallImageUrl: "javascript:alert(1)",
      },
    })
    expect(first).toEqual({
      itemId: lightningBolt.id,
      pulled: 1,
      copyId: "copy-1",
      recorded: true,
    })

    const replay = await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      itemId: lightningBolt.id,
      copy: { copyId: "copy-1", printingId: "mh2-10", finish: "foil" },
    })
    expect(replay).toEqual(first)

    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      itemId: lightningBolt.id,
      copy: {
        copyId: "copy-2",
        printingId: "fdn-123",
        setCode: "fdn",
        collectorNumber: "123",
        finish: "nonfoil",
        condition: "NM",
        language: "ja",
      },
    })

    let loaded = await resolvePullList(t, token)
    expect(loaded?.items[1].pulled).toBe(2)
    expect(loaded?.items[1].pulledCopies).toEqual([
      {
        copyId: "copy-1",
        printingId: "mh2-10",
        setCode: "mh2",
        collectorNumber: "10",
        finish: "foil",
        condition: "LP",
        language: "en",
        imageUrl: "https://cards.scryfall.io/normal/mh2-10.jpg",
      },
      {
        copyId: "copy-2",
        printingId: "fdn-123",
        setCode: "fdn",
        collectorNumber: "123",
        finish: "nonfoil",
        condition: "NM",
        language: "ja",
      },
    ])

    const updated = await t.mutation(api.pullLists.updatePulledCopy, {
      token,
      itemId: lightningBolt.id,
      copy: {
        copyId: "copy-1",
        printingId: "lea-161",
        setCode: "lea",
        collectorNumber: "161",
        finish: "etched",
        condition: "MP",
        language: "de",
      },
    })
    expect(updated).toEqual({ itemId: lightningBolt.id, copyId: "copy-1", updated: true })

    expect(
      await t.mutation(api.pullLists.updatePulledCopy, {
        token,
        itemId: lightningBolt.id,
        copy: { copyId: "missing-copy", finish: "foil" },
      }),
    ).toEqual({ itemId: lightningBolt.id, copyId: "missing-copy", updated: false })

    const removed = await t.mutation(api.pullLists.removePulledCopy, {
      token,
      itemId: lightningBolt.id,
      copyId: "copy-1",
    })
    expect(removed).toEqual({
      itemId: lightningBolt.id,
      pulled: 1,
      copyId: "copy-1",
      removed: true,
    })

    expect(
      await t.mutation(api.pullLists.removePulledCopy, {
        token,
        itemId: lightningBolt.id,
        copyId: "copy-1",
      }),
    ).toEqual({ itemId: lightningBolt.id, pulled: 1, copyId: "copy-1", removed: false })

    loaded = await resolvePullList(t, token)
    expect(loaded?.items[1].pulled).toBe(1)
    expect(loaded?.items[1].pulledCopies?.map((c) => c.copyId)).toEqual(["copy-2"])

    await t.mutation(api.pullLists.adjustItemPulled, {
      token,
      itemId: lightningBolt.id,
      delta: 1,
    })
    const afterRemovingLastCopy = await t.mutation(api.pullLists.removePulledCopy, {
      token,
      itemId: lightningBolt.id,
      copyId: "copy-2",
    })
    expect(afterRemovingLastCopy).toEqual({
      itemId: lightningBolt.id,
      pulled: 1,
      copyId: "copy-2",
      removed: true,
    })
    loaded = await resolvePullList(t, token)
    expect(loaded?.items[1].pulled).toBe(1)
    expect(loaded?.items[1].pulledCopies).toBeUndefined()

    const filledSol = await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      itemId: solRing.id,
      copy: { copyId: "sol-1", printingId: "cmm-410", finish: "foil" },
    })
    expect(filledSol).toEqual({ itemId: solRing.id, pulled: 1, copyId: "sol-1", recorded: true })

    const overflowSol = await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      itemId: solRing.id,
      copy: { copyId: "sol-2", printingId: "cmm-410", finish: "nonfoil" },
    })
    expect(overflowSol).toEqual({ itemId: solRing.id, pulled: 1, copyId: "sol-2", recorded: false })
  })

  it("trims trailing pulledCopies when setPulled or adjustItemPulled reduces pulled", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "trim-copies-owner")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Trim test",
      game: "mtg",
      items: [lightningBolt],
    })

    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      itemId: lightningBolt.id,
      copy: { copyId: "c1", finish: "foil" },
    })
    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      itemId: lightningBolt.id,
      copy: { copyId: "c2", finish: "etched" },
    })
    await t.mutation(api.pullLists.adjustItemPulled, {
      token,
      itemId: lightningBolt.id,
      delta: 1,
    })

    await t.mutation(api.pullLists.adjustItemPulled, {
      token,
      itemId: lightningBolt.id,
      delta: -1,
    })
    let loaded = await resolvePullList(t, token)
    expect(loaded?.items[0].pulled).toBe(2)
    expect(loaded?.items[0].pulledCopies?.map((c) => c.copyId)).toEqual(["c1", "c2"])

    await t.mutation(api.pullLists.adjustItemPulled, {
      token,
      itemId: lightningBolt.id,
      delta: -1,
    })
    loaded = await resolvePullList(t, token)
    expect(loaded?.items[0].pulled).toBe(1)
    expect(loaded?.items[0].pulledCopies?.map((c) => c.copyId)).toEqual(["c1"])

    await t.mutation(api.pullLists.setPulled, {
      token,
      itemId: lightningBolt.id,
      pulled: 0,
    })
    loaded = await resolvePullList(t, token)
    expect(loaded?.items[0].pulled).toBe(0)
    expect(loaded?.items[0].pulledCopies).toBeUndefined()
  })

  it("enforces MAX_PULL_LIST_BYTES when recording or updating pulledCopies", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "byte-budget-owner")
    const padUrl = `https://cards.scryfall.io/normal/${"x".repeat(450)}.jpg`
    const padSmallUrl = `https://cards.scryfall.io/small/${"y".repeat(450)}.jpg`
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Near byte cap",
      game: "mtg",
      items: Array.from({ length: 85 }, (_, index) => ({
        id: `row-${index}`,
        name: `${"A".repeat(160)} ${index}`,
        cardId: "c".repeat(100),
        printingId: "p".repeat(100),
        imageUrl: padUrl,
        smallImageUrl: padSmallUrl,
        quantity: 30,
      })),
    })

    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      itemId: "row-0",
      copy: { copyId: "short-copy" },
    })

    let hitLimit = false
    for (let index = 0; index < 30; index += 1) {
      try {
        await t.mutation(api.pullLists.recordPulledCopy, {
          token,
          itemId: "row-0",
          copy: {
            copyId: `copy-${index}`,
            printingId: "p".repeat(100),
            imageUrl: padUrl,
            smallImageUrl: padSmallUrl,
          },
        })
      } catch (error) {
        expect(String(error)).toContain("maximum size limit")
        hitLimit = true
        break
      }
    }
    expect(hitLimit).toBe(true)

    const loaded = await resolvePullList(t, token)
    const row0 = loaded?.items[0]
    expect(row0?.pulled).toBe(row0?.pulledCopies?.length)

    await expect(
      t.mutation(api.pullLists.updatePulledCopy, {
        token,
        itemId: "row-0",
        copy: {
          copyId: "short-copy",
          printingId: "p".repeat(120),
          imageUrl: padUrl,
          smallImageUrl: padSmallUrl,
        },
      }),
    ).rejects.toThrow("maximum size limit")
  })

  it("records, updates, and removes replacement copies on open pull-list items", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "replacement-copy-owner")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Replacement test",
      game: "mtg",
      items: [solRing, lightningBolt],
    })

    const recorded = await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      itemId: lightningBolt.id,
      copy: {
        copyId: "rep-1",
        name: "  Chain Lightning  ",
        cardId: "oracle-chain-lightning",
        printingId: "dmr-113",
        setCode: "dmr",
        collectorNumber: "113",
        finish: "foil",
        condition: "LP",
        language: "en",
        replacement: true,
      },
    })
    expect(recorded).toEqual({
      itemId: lightningBolt.id,
      pulled: 1,
      copyId: "rep-1",
      recorded: true,
    })

    let loaded = await resolvePullList(t, token)
    expect(loaded?.items[1].pulledCopies).toEqual([
      {
        copyId: "rep-1",
        name: "Chain Lightning",
        cardId: "oracle-chain-lightning",
        printingId: "dmr-113",
        setCode: "dmr",
        collectorNumber: "113",
        finish: "foil",
        condition: "LP",
        language: "en",
        replacement: true,
      },
    ])

    await t.mutation(api.pullLists.updatePulledCopy, {
      token,
      itemId: lightningBolt.id,
      copy: {
        copyId: "rep-1",
        name: "Chain Lightning",
        cardId: "oracle-chain-lightning",
        printingId: "leg-137",
        setCode: "leg",
        collectorNumber: "137",
        finish: "nonfoil",
        condition: "MP",
        language: "it",
        replacement: true,
      },
    })

    loaded = await resolvePullList(t, token)
    expect(loaded?.items[1].pulledCopies).toEqual([
      {
        copyId: "rep-1",
        name: "Chain Lightning",
        cardId: "oracle-chain-lightning",
        printingId: "leg-137",
        setCode: "leg",
        collectorNumber: "137",
        finish: "nonfoil",
        condition: "MP",
        language: "it",
        replacement: true,
      },
    ])

    const removed = await t.mutation(api.pullLists.removePulledCopy, {
      token,
      itemId: lightningBolt.id,
      copyId: "rep-1",
    })
    expect(removed).toEqual({
      itemId: lightningBolt.id,
      pulled: 0,
      copyId: "rep-1",
      removed: true,
    })
    loaded = await resolvePullList(t, token)
    expect(loaded?.items[1].pulled).toBe(0)
    expect(loaded?.items[1].pulledCopies).toBeUndefined()
  })

  it("adds, updates, removes, and restores offered off-list items while enforcing caps", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "offered-item-owner")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Offered test",
      game: "mtg",
      items: [solRing],
    })

    const added = await t.mutation(api.pullLists.addOfferedItem, {
      token,
      itemId: "offered-1",
      name: "  Brainstorm  ",
      cardId: "oracle-brainstorm",
      copy: {
        copyId: "off-copy-1",
        printingId: "2xm-44",
        setCode: "2xm",
        collectorNumber: "44",
        finish: "foil",
        condition: "NM",
        language: "en",
        replacement: true,
      },
    })
    expect(added).toEqual({ itemId: "offered-1", copyId: "off-copy-1", added: true })

    const retry = await t.mutation(api.pullLists.addOfferedItem, {
      token,
      itemId: "offered-1",
      name: "Brainstorm",
      cardId: "oracle-brainstorm",
      copy: { copyId: "off-copy-1", printingId: "2xm-44", finish: "foil" },
    })
    expect(retry).toEqual(added)

    await expect(
      t.mutation(api.pullLists.addOfferedItem, {
        token,
        itemId: solRing.id,
        name: "Ponder",
        copy: { copyId: "other-copy" },
      }),
    ).rejects.toThrow("Duplicate item id")

    let loaded = await resolvePullList(t, token)
    expect(loaded?.items).toHaveLength(2)
    expect(loaded?.items[1]).toEqual({
      id: "offered-1",
      name: "Brainstorm",
      quantity: 1,
      pulled: 1,
      offered: true,
      cardId: "oracle-brainstorm",
      pulledCopies: [
        {
          copyId: "off-copy-1",
          printingId: "2xm-44",
          setCode: "2xm",
          collectorNumber: "44",
          finish: "foil",
          condition: "NM",
          language: "en",
        },
      ],
    })

    await t.mutation(api.pullLists.updatePulledCopy, {
      token,
      itemId: "offered-1",
      copy: {
        copyId: "off-copy-1",
        printingId: "ice-61",
        setCode: "ice",
        collectorNumber: "61",
        finish: "nonfoil",
        condition: "LP",
        language: "en",
      },
    })
    loaded = await resolvePullList(t, token)
    expect(loaded?.items[1].pulledCopies?.[0]).toMatchObject({
      printingId: "ice-61",
      setCode: "ice",
      finish: "nonfoil",
      condition: "LP",
    })

    const removed = await t.mutation(api.pullLists.removePulledCopy, {
      token,
      itemId: "offered-1",
      copyId: "off-copy-1",
    })
    expect(removed).toEqual({
      itemId: "offered-1",
      pulled: 0,
      copyId: "off-copy-1",
      removed: true,
    })
    loaded = await resolvePullList(t, token)
    expect(loaded?.items).toHaveLength(1)

    await t.mutation(api.pullLists.addOfferedItem, {
      token,
      itemId: "offered-1",
      name: "Brainstorm",
      cardId: "oracle-brainstorm",
      copy: { copyId: "off-copy-1", printingId: "ice-61", finish: "nonfoil" },
    })
    loaded = await resolvePullList(t, token)
    expect(loaded?.items).toHaveLength(2)

    await t.mutation(api.pullLists.setPulled, {
      token,
      itemId: "offered-1",
      pulled: 0,
    })
    loaded = await resolvePullList(t, token)
    expect(loaded?.items).toHaveLength(1)

    const full = await owner.mutation(api.pullLists.create, {
      title: "Full list",
      game: "mtg",
      items: Array.from({ length: MAX_PULL_LIST_ITEMS }, (_, index) => ({
        id: `full-${index}`,
        name: `Card ${index}`,
        quantity: 1,
      })),
    })
    await expect(
      t.mutation(api.pullLists.addOfferedItem, {
        token: full.token,
        itemId: "offered-overflow",
        name: "Brainstorm",
        copy: { copyId: "overflow-copy" },
      }),
    ).rejects.toThrow("cannot exceed")
  })

  it("requires printingId for cross-card replacement copies while allowing same-card replacements", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "replacement-identity-owner")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Replacement identity",
      game: "mtg",
      items: [lightningBolt],
    })

    await expect(
      t.mutation(api.pullLists.recordPulledCopy, {
        token,
        itemId: lightningBolt.id,
        copy: {
          copyId: "bad-rep",
          name: "Chain Lightning",
          replacement: true,
        },
      }),
    ).rejects.toThrow("printingId")

    const sameCard = await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      itemId: lightningBolt.id,
      copy: {
        copyId: "same-rep",
        name: "Lightning Bolt",
        finish: "foil",
        replacement: true,
      },
    })
    expect(sameCard.recorded).toBe(true)

    await expect(
      t.mutation(api.pullLists.updatePulledCopy, {
        token,
        itemId: lightningBolt.id,
        copy: {
          copyId: "same-rep",
          name: "Chain Lightning",
          replacement: true,
        },
      }),
    ).rejects.toThrow("printingId")
  })

  it("applies owner-only deck list swaps in original sections, adds offered cards to main, and skips missing cards", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "deck-sync-owner")
    const stranger = await signedIn(t, "deck-sync-stranger")

    const boltOracle = "11111111-1111-1111-1111-111111111111"
    const boltScryfall = "11111111-1111-1111-1111-111111111112"
    const negateOracle = "22222222-2222-2222-2222-222222222221"
    const negateScryfall = "22222222-2222-2222-2222-222222222222"
    const chainOracle = "33333333-3333-3333-3333-333333333331"
    const chainScryfall = "33333333-3333-3333-3333-333333333332"
    const pierceOracle = "44444444-4444-4444-4444-444444444441"
    const pierceScryfall = "44444444-4444-4444-4444-444444444442"
    const brainstormOracle = "55555555-5555-5555-5555-555555555551"
    const brainstormScryfall = "55555555-5555-5555-5555-555555555552"

    const deckId = await owner.mutation(api.decks.importResolved, {
      deckKey: "burn-deck-key",
      name: "Burn",
      format: "modern",
      cards: [
        {
          oracleId: boltOracle,
          scryfallId: boltScryfall,
          name: "Lightning Bolt",
          quantity: 2,
          section: "main",
          board: "main",
        },
        {
          oracleId: negateOracle,
          scryfallId: negateScryfall,
          name: "Negate",
          quantity: 1,
          section: "sideboard",
          board: "sideboard",
        },
      ],
    })

    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Burn",
      game: "mtg",
      sourceDeckKey: "burn-deck-key",
      items: [lightningBolt],
    })

    await expect(
      t.mutation(api.pullLists.applyDeckListUpdates, {
        token,
        updates: [],
      }),
    ).rejects.toThrow("Authentication required")

    await expect(
      stranger.mutation(api.pullLists.applyDeckListUpdates, {
        token,
        updates: [],
      }),
    ).rejects.toThrow("Only the pull list owner")

    const beforeDetail = await owner.query(api.decks.detail, { deckId })
    const beforeSyncRev = beforeDetail.version?.syncRevision ?? 0

    const result = await owner.mutation(api.pullLists.applyDeckListUpdates, {
      token,
      updates: [
        {
          kind: "swap",
          replace: { name: "Lightning Bolt", cardId: boltOracle, printingId: boltScryfall },
          withCard: {
            name: "Chain Lightning",
            cardId: chainOracle,
            printingId: chainScryfall,
            oracleId: chainOracle,
            scryfallId: chainScryfall,
          },
          quantity: 1,
        },
        {
          kind: "swap",
          replace: { name: "Negate", cardId: negateOracle },
          withCard: {
            name: "Spell Pierce",
            cardId: pierceOracle,
            printingId: pierceScryfall,
            oracleId: pierceOracle,
            scryfallId: pierceScryfall,
          },
          quantity: 1,
        },
        {
          kind: "swap",
          replace: { name: "Counterspell" },
          withCard: {
            name: "Brainstorm",
            cardId: brainstormOracle,
            printingId: brainstormScryfall,
            oracleId: brainstormOracle,
            scryfallId: brainstormScryfall,
          },
          quantity: 1,
        },
        {
          kind: "add",
          card: {
            name: "Brainstorm",
            cardId: brainstormOracle,
            printingId: brainstormScryfall,
            oracleId: brainstormOracle,
            scryfallId: brainstormScryfall,
          },
          quantity: 2,
        },
      ],
    })

    expect(result).toEqual({
      status: "updated",
      appliedCount: 4,
      skippedCount: 1,
    })

    const afterDetail = await owner.query(api.decks.detail, { deckId })
    expect((afterDetail.version?.syncRevision ?? 0) > beforeSyncRev).toBe(true)
    expect(
      afterDetail.cards
        .map((card) => ({
          name: card.name,
          section: card.section,
          board: card.board,
          quantity: card.quantity,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    ).toEqual([
      { name: "Brainstorm", section: "main", board: "main", quantity: 2 },
      { name: "Chain Lightning", section: "main", board: "main", quantity: 1 },
      { name: "Lightning Bolt", section: "main", board: "main", quantity: 1 },
      { name: "Spell Pierce", section: "sideboard", board: "sideboard", quantity: 1 },
    ])
  })

  it("returns not_found when the source deck is missing or archived and skips unresolvable Magic cards", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "deck-sync-missing-owner")

    const { token: noDeckToken } = await owner.mutation(api.pullLists.create, {
      title: "To buy run",
      game: "mtg",
      items: [solRing],
    })
    expect(
      await owner.mutation(api.pullLists.applyDeckListUpdates, {
        token: noDeckToken,
        updates: [{ kind: "add", card: { name: "Brainstorm" }, quantity: 2 }],
      }),
    ).toEqual({ status: "not_found", appliedCount: 0, skippedCount: 2 })

    const boltOracle = "11111111-1111-1111-1111-111111111111"
    const boltScryfall = "11111111-1111-1111-1111-111111111112"
    const deckId = await owner.mutation(api.decks.importResolved, {
      deckKey: "archived-deck-key",
      name: "Archived Deck",
      format: "modern",
      cards: [
        {
          oracleId: boltOracle,
          scryfallId: boltScryfall,
          name: "Lightning Bolt",
          quantity: 1,
          section: "main",
          board: "main",
        },
      ],
    })
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Archived Deck",
      game: "mtg",
      sourceDeckKey: "archived-deck-key",
      items: [lightningBolt],
    })

    const skippedUnresolvable = await owner.mutation(api.pullLists.applyDeckListUpdates, {
      token,
      updates: [{ kind: "add", card: { name: "Unknown Promo Card" }, quantity: 1 }],
    })
    expect(skippedUnresolvable).toEqual({ status: "updated", appliedCount: 0, skippedCount: 1 })

    await owner.mutation(api.decks.archive, { deckId })
    expect(
      await owner.mutation(api.pullLists.applyDeckListUpdates, {
        token,
        updates: [{ kind: "add", card: { name: "Unknown Promo Card" }, quantity: 1 }],
      }),
    ).toEqual({ status: "not_found", appliedCount: 0, skippedCount: 1 })
  })

  it("keeps overlapping swaps in their original deck sections without consuming newly inserted copies", () => {
    const result = applyDeckCardUpdates(
      [
        {
          name: "Lightning Bolt",
          cardId: "oracle-bolt",
          printingId: "print-bolt",
          section: "main",
          board: "main",
          quantity: 1,
        },
        {
          name: "Negate",
          cardId: "oracle-negate",
          printingId: "print-negate",
          section: "sideboard",
          board: "sideboard",
          quantity: 1,
        },
      ],
      "mtg",
      [
        {
          kind: "swap",
          replace: { name: "Lightning Bolt", cardId: "oracle-bolt" },
          withCard: { name: "Negate", cardId: "oracle-negate", printingId: "print-negate" },
          quantity: 1,
        },
        {
          kind: "swap",
          replace: { name: "Negate", cardId: "oracle-negate" },
          withCard: {
            name: "Spell Pierce",
            cardId: "oracle-spell-pierce",
            printingId: "print-spell-pierce",
          },
          quantity: 1,
        },
      ],
    )

    expect(result.appliedCount).toBe(2)
    expect(result.skippedCount).toBe(0)
    expect(
      result.cards
        .map((card) => ({
          name: card.name,
          section: card.section,
          board: card.board,
          quantity: card.quantity,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    ).toEqual([
      { name: "Negate", section: "main", board: "main", quantity: 1 },
      { name: "Spell Pierce", section: "sideboard", board: "sideboard", quantity: 1 },
    ])
  })
})
