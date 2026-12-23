import { makeConvexTest, signedIn } from "../test/convexTest"
import { api } from "./_generated/api"
import { SHARE_TOKEN } from "./lib/deckShares"
import {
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
      imported: [{ itemId: lightningBolt.id, quantity: 2, copyTracked: true }],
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
      imported: [{ itemId: lightningBolt.id, quantity: 2, copyTracked: true }],
    })

    expect(await owner.query(api.pullLists.myImportState, { token })).toEqual({
      imported: [{ itemId: lightningBolt.id, quantity: 2, copyTracked: true }],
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
      imported: [{ itemId: lightningBolt.id, quantity: 3, copyTracked: true }],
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
      imported: [{ itemId: lightningBolt.id, quantity: 2, copyTracked: true }],
    })
  })

  it("records, updates, removes, and trims exact pulled copies including replacements and additions", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "pull-owner-copies")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Exact copy scan",
      game: "mtg",
      items: [solRing, lightningBolt],
    })

    const matched = await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "match",
      itemId: solRing.id,
      copy: {
        id: "copy-sol-1",
        name: solRing.name,
        cardId: solRing.cardId,
        printingId: solRing.printingId,
        setCode: solRing.setCode,
        collectorNumber: solRing.collectorNumber,
        finish: "foil",
        condition: "LP",
        language: "en",
        imageUrl: solRing.imageUrl,
        smallImageUrl: solRing.smallImageUrl,
      },
    })
    expect(matched).toEqual({ status: "recorded", itemId: solRing.id, pulled: 1 })

    const replay = await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "match",
      itemId: solRing.id,
      copy: { id: "copy-sol-1", finish: "foil", condition: "LP" },
    })
    expect(replay).toEqual({ status: "recorded", itemId: solRing.id, pulled: 1 })

    const full = await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "match",
      itemId: solRing.id,
      copy: { id: "copy-sol-2", finish: "nonfoil" },
    })
    expect(full).toEqual({ status: "full", itemId: solRing.id, pulled: 1 })

    const updated = await t.mutation(api.pullLists.updatePulledCopy, {
      token,
      itemId: solRing.id,
      copyId: "copy-sol-1",
      patch: {
        printingId: "slc-100",
        setCode: "slc",
        collectorNumber: "100",
        finish: "etched",
        condition: "NM",
      },
    })
    expect(updated).toEqual({ updated: true })

    const replaced = await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "replace",
      itemId: lightningBolt.id,
      copy: {
        id: "copy-replace-1",
        name: "Chain Lightning",
        cardId: "oracle-chain",
        printingId: "dmr-113",
        setCode: "dmr",
        collectorNumber: "113",
        finish: "nonfoil",
        condition: "NM",
      },
    })
    expect(replaced).toEqual({ status: "recorded", itemId: lightningBolt.id, pulled: 1 })

    const addedFirst = await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "add",
      itemId: "offer-arcane",
      name: "Arcane Signet",
      copy: {
        id: "copy-offer-1",
        name: "Arcane Signet",
        cardId: "oracle-signet",
        printingId: "cmm-367",
        setCode: "cmm",
        collectorNumber: "367",
        finish: "foil",
        condition: "NM",
      },
    })
    expect(addedFirst).toEqual({ status: "recorded", itemId: "offer-arcane", pulled: 1 })

    await t.mutation(api.pullLists.updatePulledCopy, {
      token,
      itemId: "offer-arcane",
      copyId: "copy-offer-1",
      patch: {
        printingId: "slc-42",
        setCode: "slc",
        collectorNumber: "42",
        finish: "etched",
      },
    })
    const afterUpdate = await resolvePullList(t, token)
    const offeredRow = afterUpdate?.items.find((item) => item.id === "offer-arcane")
    expect(offeredRow).toMatchObject({
      offered: true,
      quantity: 1,
      pulled: 1,
      printingId: "slc-42",
      setCode: "slc",
      collectorNumber: "42",
    })
    expect(offeredRow).not.toHaveProperty("pulledCopies")
    expect(offeredRow?.copySummary).toEqual([
      expect.objectContaining({
        count: 1,
        setCode: "slc",
        collectorNumber: "42",
        finish: "etched",
      }),
    ])
    expect(await t.query(api.pullLists.itemCopies, { token, itemId: "offer-arcane" })).toEqual([
      expect.objectContaining({
        id: "copy-offer-1",
        printingId: "slc-42",
        finish: "etched",
      }),
    ])

    const addedSecond = await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "add",
      itemId: "offer-arcane",
      name: "Arcane Signet",
      copy: { id: "copy-offer-2", printingId: "cmm-367", setCode: "cmm", finish: "nonfoil" },
    })
    expect(addedSecond).toEqual({ status: "recorded", itemId: "offer-arcane", pulled: 2 })

    const removedOne = await t.mutation(api.pullLists.removePulledCopy, {
      token,
      itemId: "offer-arcane",
      copyId: "copy-offer-2",
    })
    expect(removedOne).toEqual({ removed: true, pulled: 1 })

    const removedLast = await t.mutation(api.pullLists.removePulledCopy, {
      token,
      itemId: "offer-arcane",
      copyId: "copy-offer-1",
    })
    expect(removedLast).toEqual({ removed: true, pulled: 0 })
    const afterRemoveOffer = await resolvePullList(t, token)
    expect(afterRemoveOffer?.items.some((item) => item.id === "offer-arcane")).toBe(false)

    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "add",
      itemId: "offer-temp",
      name: "Cultivate",
      copy: { id: "copy-temp-1", finish: "nonfoil" },
    })
    await t.mutation(api.pullLists.setPulled, { token, itemId: "offer-temp", pulled: 0 })
    await t.mutation(api.pullLists.setPulled, { token, itemId: lightningBolt.id, pulled: 0 })

    const afterTrim = await resolvePullList(t, token)
    expect(afterTrim?.items.some((item) => item.id === "offer-temp")).toBe(false)
    const boltRow = afterTrim?.items.find((item) => item.id === lightningBolt.id)
    expect(boltRow?.pulled).toBe(0)
    expect(boltRow).not.toHaveProperty("pulledCopies")
    expect(boltRow?.copySummary).toBeUndefined()
    expect(await t.query(api.pullLists.itemCopies, { token, itemId: lightningBolt.id })).toEqual([])
  })

  it("applies owner deck list updates for replacements in their original section and additions to main", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "pull-deck-sync-owner")
    const stranger = await signedIn(t, "pull-deck-sync-stranger")

    const boltOracle = "11111111-1111-4111-8111-111111111111"
    const boltPrinting = "22222222-2222-4222-8222-222222222222"
    const pyroblastOracle = "33333333-3333-4333-8333-333333333333"
    const pyroblastPrinting = "44444444-4444-4444-8444-444444444444"
    const chainOracle = "55555555-5555-4555-8555-555555555555"
    const chainPrinting = "66666666-6666-4666-8666-666666666666"
    const rebOracle = "77777777-7777-4777-8777-777777777777"
    const rebPrinting = "88888888-8888-4888-8888-888888888888"
    const signetOracle = "99999999-9999-4999-8999-999999999999"
    const signetPrinting = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"

    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Burn",
      format: "modern",
      cards: [
        {
          oracleId: boltOracle,
          scryfallId: boltPrinting,
          name: "Lightning Bolt",
          quantity: 4,
          section: "main",
          board: "main",
        },
        {
          oracleId: pyroblastOracle,
          scryfallId: pyroblastPrinting,
          name: "Pyroblast",
          quantity: 2,
          section: "sideboard",
          board: "sideboard",
        },
      ],
    })
    const deckDoc = await t.run((ctx) => ctx.db.get(deckId))
    const sourceDeckKey = deckDoc?.deckKey
    expect(sourceDeckKey).toBeTruthy()

    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Burn pulls",
      game: "mtg",
      sourceDeckKey,
      items: [lightningBolt],
    })

    await expect(
      t.mutation(api.pullLists.applyDeckListUpdates, { token, changes: [] }),
    ).rejects.toThrow("Authentication required")

    await expect(
      stranger.mutation(api.pullLists.applyDeckListUpdates, { token, changes: [] }),
    ).rejects.toThrow("Only the pull list owner")

    const result = await owner.mutation(api.pullLists.applyDeckListUpdates, {
      token,
      changes: [
        {
          kind: "replace",
          name: "Chain Lightning",
          quantity: 1,
          cardId: chainOracle,
          printingId: chainPrinting,
          replacedName: "Lightning Bolt",
          replacedCardId: boltOracle,
          replacedPrintingId: boltPrinting,
        },
        {
          kind: "replace",
          name: "Red Elemental Blast",
          quantity: 2,
          cardId: rebOracle,
          printingId: rebPrinting,
          replacedName: "Pyroblast",
          replacedCardId: pyroblastOracle,
        },
        {
          kind: "add",
          name: "Arcane Signet",
          quantity: 1,
          cardId: signetOracle,
          printingId: signetPrinting,
        },
        {
          kind: "add",
          name: "Malformed Card",
          quantity: 1,
          cardId: "not-a-uuid",
          printingId: "also-not-a-uuid",
        },
      ],
    })
    expect(result).toEqual({
      status: "updated",
      appliedCount: 3,
      skippedCount: 1,
      skippedIndexes: [3],
    })

    const latestCards = await t.run(async (ctx) => {
      const versions = await ctx.db
        .query("deckVersions")
        .withIndex("by_deck_and_version_number", (q) => q.eq("deckId", deckId))
        .order("asc")
        .collect()
      const latest = versions[versions.length - 1]
      if (!latest) return []
      return ctx.db
        .query("deckCards")
        .withIndex("by_deck_version", (q) => q.eq("deckVersionId", latest._id))
        .collect()
    })
    const summary = latestCards
      .map((card) => ({
        name: card.name,
        quantity: card.quantity,
        section: card.section ?? card.board,
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
    expect(summary).toEqual([
      { name: "Arcane Signet", quantity: 1, section: "main" },
      { name: "Chain Lightning", quantity: 1, section: "main" },
      { name: "Lightning Bolt", quantity: 3, section: "main" },
      { name: "Red Elemental Blast", quantity: 2, section: "sideboard" },
    ])
  })

  it("tracks claimed copyIds across devices and handles section splits, missing sources, and archived versions", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "pull-edge-cases-owner")

    const boltOracle = "11111111-1111-4111-8111-111111111111"
    const boltPrinting = "22222222-2222-4222-8222-222222222222"
    const chainOracle = "55555555-5555-4555-8555-555555555555"
    const chainPrinting = "66666666-6666-4666-8666-666666666666"
    const missingOracle = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    const missingPrinting = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"

    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Split Burn",
      format: "modern",
      cards: [
        {
          oracleId: boltOracle,
          scryfallId: boltPrinting,
          name: "Lightning Bolt",
          quantity: 1,
          section: "main",
          board: "main",
        },
        {
          oracleId: boltOracle,
          scryfallId: boltPrinting,
          name: "Lightning Bolt",
          quantity: 1,
          section: "sideboard",
          board: "sideboard",
        },
      ],
    })
    const deckDoc = await t.run((ctx) => ctx.db.get(deckId))

    await t.run(async (ctx) => {
      const existing = await ctx.db
        .query("deckVersions")
        .withIndex("by_deck_and_version_number", (q) => q.eq("deckId", deckId))
        .collect()
      const currentLatest = existing[existing.length - 1]!
      await ctx.db.patch(currentLatest._id, { versionNumber: 25 })
      for (let versionNumber = 1; versionNumber <= 24; versionNumber += 1) {
        await ctx.db.insert("deckVersions", {
          deckId,
          versionNumber,
          fingerprint: `archived-${versionNumber}`,
          createdAt: versionNumber,
          archivedAt: versionNumber + 100,
        })
      }
    })

    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Copy claim + deck edge cases",
      game: "mtg",
      sourceDeckKey: deckDoc?.deckKey,
      items: [lightningBolt],
    })

    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "match",
      itemId: lightningBolt.id,
      copy: { id: "c1", printingId: "fdn-123", finish: "foil" },
    })

    const claim1 = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-c1",
      requests: [{ itemId: lightningBolt.id, upToPulled: 1 }],
    })
    expect(claim1.granted).toEqual([
      {
        itemId: lightningBolt.id,
        quantity: 1,
        copyIds: ["c1"],
        copies: [{ id: "c1", name: "Lightning Bolt", printingId: "fdn-123", finish: "foil" }],
      },
    ])

    await t.mutation(api.pullLists.adjustItemPulled, {
      token,
      itemId: lightningBolt.id,
      delta: 1,
    })

    const claim2 = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-manual",
      requests: [{ itemId: lightningBolt.id, upToPulled: 2 }],
    })
    expect(claim2.granted).toEqual([{ itemId: lightningBolt.id, quantity: 1 }])
    expect(claim2.imported).toEqual([
      { itemId: lightningBolt.id, quantity: 2, copyTracked: true, copyIds: ["c1"] },
    ])

    const updateResult = await owner.mutation(api.pullLists.applyDeckListUpdates, {
      token,
      changes: [
        {
          kind: "replace",
          name: "Chain Lightning",
          quantity: 2,
          cardId: chainOracle,
          printingId: chainPrinting,
          replacedName: "Lightning Bolt",
          replacedCardId: boltOracle,
          replacedPrintingId: boltPrinting,
        },
        {
          kind: "replace",
          name: "Chain Lightning",
          quantity: 1,
          cardId: chainOracle,
          printingId: chainPrinting,
          replacedName: "Nonexistent Card",
          replacedCardId: missingOracle,
          replacedPrintingId: missingPrinting,
        },
      ],
    })
    expect(updateResult).toEqual({
      status: "updated",
      appliedCount: 1,
      skippedCount: 1,
      skippedIndexes: [1],
    })

    const latestCards = await t.run(async (ctx) => {
      const versions = (
        await ctx.db
          .query("deckVersions")
          .withIndex("by_deck_and_archived_at", (q) =>
            q.eq("deckId", deckId).eq("archivedAt", undefined),
          )
          .collect()
      ).sort((a, b) => a.versionNumber - b.versionNumber)
      const latest = versions[versions.length - 1]
      if (!latest) return []
      return ctx.db
        .query("deckCards")
        .withIndex("by_deck_version", (q) => q.eq("deckVersionId", latest._id))
        .collect()
    })
    const summary = latestCards
      .map((card) => ({
        name: card.name,
        quantity: card.quantity,
        section: card.section ?? card.board,
      }))
      .sort((a, b) => `${a.section}:${a.name}`.localeCompare(`${b.section}:${b.name}`))
    expect(summary).toEqual([
      { name: "Chain Lightning", quantity: 1, section: "main" },
      { name: "Chain Lightning", quantity: 1, section: "sideboard" },
    ])
  })

  it("preserves inferred legacy imported copy IDs across subsequent scans and claims", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "legacy-copy-owner")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Legacy copy tracking",
      game: "mtg",
      items: [lightningBolt],
    })

    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "match",
      itemId: lightningBolt.id,
      copy: { id: "c1", printingId: "fdn-1", finish: "nonfoil" },
    })
    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "match",
      itemId: lightningBolt.id,
      copy: { id: "c2", printingId: "fdn-2", finish: "foil" },
    })

    await t.run(async (ctx) => {
      const pullList = await ctx.db
        .query("pullLists")
        .withIndex("by_token", (q) => q.eq("token", token))
        .unique()
      if (!pullList) throw new Error("missing pull list")
      await ctx.db.insert("pullListImports", {
        ownerUserId: pullList.ownerUserId,
        token,
        imported: [{ itemId: lightningBolt.id, quantity: 1 }],
        recentOps: [],
        updatedAt: Date.now(),
      })
    })

    const claim2 = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-legacy-2",
      requests: [{ itemId: lightningBolt.id, upToPulled: 2 }],
    })
    expect(claim2.granted).toEqual([
      {
        itemId: lightningBolt.id,
        quantity: 1,
        copyIds: ["c2"],
        copies: [{ id: "c2", name: "Lightning Bolt", printingId: "fdn-2", finish: "foil" }],
      },
    ])
    expect(claim2.imported).toEqual([
      { itemId: lightningBolt.id, quantity: 2, copyTracked: true, copyIds: ["c1", "c2"] },
    ])

    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "match",
      itemId: lightningBolt.id,
      copy: { id: "c3", printingId: "fdn-3", finish: "etched" },
    })

    const claim3 = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-legacy-3",
      requests: [{ itemId: lightningBolt.id, upToPulled: 3 }],
    })
    expect(claim3.granted).toEqual([
      {
        itemId: lightningBolt.id,
        quantity: 1,
        copyIds: ["c3"],
        copies: [{ id: "c3", name: "Lightning Bolt", printingId: "fdn-3", finish: "etched" }],
      },
    ])
    expect(claim3.imported).toEqual([
      { itemId: lightningBolt.id, quantity: 3, copyTracked: true, copyIds: ["c1", "c2", "c3"] },
    ])
  })

  it("deduplicates deck updates by operationId and skips replacements that exceed row capacity", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "deck-idempotent-owner")
    const boltOracle = "11111111-1111-4111-8111-111111111111"
    const boltPrinting = "22222222-2222-4222-8222-222222222222"
    const fullOracle = "33333333-3333-4333-8333-333333333333"
    const fullPrinting = "44444444-4444-4444-8444-444444444444"
    const addedOracle = "55555555-5555-4555-8555-555555555555"
    const addedPrinting = "66666666-6666-4666-8666-666666666666"

    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Capacity & Idempotency Deck",
      format: "modern",
      cards: [
        {
          name: "Lightning Bolt",
          quantity: 2,
          section: "main",
          board: "main",
          oracleId: boltOracle,
          scryfallId: boltPrinting,
        },
        {
          name: "Mountain",
          quantity: 999,
          section: "main",
          board: "main",
          oracleId: fullOracle,
          scryfallId: fullPrinting,
        },
      ],
    })
    const deckDoc = await t.run(async (ctx) => ctx.db.get(deckId))
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Idempotency test",
      game: "mtg",
      sourceDeckKey: deckDoc?.deckKey,
      items: [lightningBolt],
    })

    const changes = [
      {
        kind: "replace" as const,
        name: "Mountain",
        quantity: 1,
        cardId: fullOracle,
        printingId: fullPrinting,
        replacedName: "Lightning Bolt",
        replacedCardId: boltOracle,
        replacedPrintingId: boltPrinting,
      },
      {
        kind: "add" as const,
        name: "Chain Lightning",
        quantity: 1,
        cardId: addedOracle,
        printingId: addedPrinting,
      },
    ]

    const first = await owner.mutation(api.pullLists.applyDeckListUpdates, {
      token,
      operationId: "deck-op-1",
      changes,
    })
    expect(first).toEqual({
      status: "updated",
      appliedCount: 1,
      skippedCount: 1,
      skippedIndexes: [0],
    })

    const replay = await owner.mutation(api.pullLists.applyDeckListUpdates, {
      token,
      operationId: "deck-op-1",
      changes,
    })
    expect(replay).toEqual(first)

    const latestCards = await t.run(async (ctx) => {
      const versions = (
        await ctx.db
          .query("deckVersions")
          .withIndex("by_deck_and_archived_at", (q) =>
            q.eq("deckId", deckId).eq("archivedAt", undefined),
          )
          .collect()
      ).sort((a, b) => a.versionNumber - b.versionNumber)
      const latest = versions[versions.length - 1]
      if (!latest) return []
      return ctx.db
        .query("deckCards")
        .withIndex("by_deck_version", (q) => q.eq("deckVersionId", latest._id))
        .collect()
    })
    const summary = latestCards
      .map((card) => ({ name: card.name, quantity: card.quantity }))
      .sort((a, b) => a.name.localeCompare(b.name))
    expect(summary).toEqual([
      { name: "Chain Lightning", quantity: 1 },
      { name: "Lightning Bolt", quantity: 2 },
      { name: "Mountain", quantity: 999 },
    ])
  })

  it("refreshes offered parent metadata on removal, skips caching not_found, and acks deck receipts", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "offered-refresh-owner")
    const boltOracle = "11111111-1111-4111-8111-111111111111"
    const boltPrinting = "22222222-2222-4222-8222-222222222222"

    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Offered refresh & ack test",
      game: "mtg",
      sourceDeckKey: "unsynced-deck-key",
      items: [lightningBolt],
    })

    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "add",
      itemId: "offer-signet",
      name: "Arcane Signet",
      copy: { id: "off-1", name: "Arcane Signet", printingId: "eld-331", finish: "nonfoil" },
    })
    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "add",
      itemId: "offer-signet",
      name: "Arcane Signet",
      copy: { id: "off-2", name: "Arcane Signet", printingId: "eld-331", finish: "foil" },
    })
    await t.mutation(api.pullLists.updatePulledCopy, {
      token,
      itemId: "offer-signet",
      copyId: "off-1",
      patch: { name: "Sol Ring", printingId: "cmm-410", setCode: "cmm", collectorNumber: "410" },
    })
    await t.mutation(api.pullLists.removePulledCopy, {
      token,
      itemId: "offer-signet",
      copyId: "off-2",
    })
    const refreshed = await owner.query(api.pullLists.resolveSharedLink, { token })
    const offeredRow =
      refreshed?.kind === "pullList"
        ? refreshed.pullList.items.find((item) => item.id === "offer-signet")
        : undefined
    expect(offeredRow?.name).toBe("Sol Ring")
    expect(offeredRow?.printingId).toBe("cmm-410")
    expect(offeredRow?.setCode).toBe("cmm")

    const notFoundResult = await owner.mutation(api.pullLists.applyDeckListUpdates, {
      token,
      operationId: "deck-op-not-found",
      changes: [
        {
          kind: "add",
          name: "Lightning Bolt",
          quantity: 1,
          cardId: boltOracle,
          printingId: boltPrinting,
        },
      ],
    })
    expect(notFoundResult).toEqual({ status: "not_found", appliedCount: 0, skippedCount: 1 })

    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Late Synced Deck",
      format: "modern",
      cards: [
        {
          name: "Mountain",
          quantity: 1,
          section: "main",
          board: "main",
          oracleId: "33333333-3333-4333-8333-333333333333",
          scryfallId: "44444444-4444-4444-8444-444444444444",
        },
      ],
    })
    await t.run(async (ctx) => {
      await ctx.db.patch(deckId, { deckKey: "unsynced-deck-key" })
    })

    const retriedAfterSync = await owner.mutation(api.pullLists.applyDeckListUpdates, {
      token,
      operationId: "deck-op-not-found",
      changes: [
        {
          kind: "add",
          name: "Lightning Bolt",
          quantity: 1,
          cardId: boltOracle,
          printingId: boltPrinting,
        },
      ],
    })
    expect(retriedAfterSync).toEqual({ status: "updated", appliedCount: 1, skippedCount: 0 })

    await owner.mutation(api.pullLists.ackImport, { token, operationId: "deck-op-not-found" })
    const importRecord = await t.run(async (ctx) => {
      const pullList = await ctx.db
        .query("pullLists")
        .withIndex("by_token", (q) => q.eq("token", token))
        .unique()
      if (!pullList) return null
      return ctx.db
        .query("pullListImports")
        .withIndex("by_owner_token", (q) =>
          q.eq("ownerUserId", pullList.ownerUserId).eq("token", token),
        )
        .unique()
    })
    expect(importRecord?.appliedDeckOps).toEqual([])
  })

  it("clears stale parent images when updatePulledCopy changes an offered item's printing without supplying new images", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "pull-image-clear-owner")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Image Clear Pulls",
      game: "mtg",
      items: [lightningBolt],
    })

    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "add",
      itemId: "offer-ring",
      name: "Sol Ring",
      copy: {
        id: "ring-1",
        name: "Sol Ring",
        printingId: "eld-1",
        setCode: "eld",
        collectorNumber: "1",
        imageUrl: "https://cards.scryfall.io/normal/eld-1.jpg",
        smallImageUrl: "https://cards.scryfall.io/small/eld-1-sm.jpg",
        finish: "nonfoil",
      },
    })

    await t.mutation(api.pullLists.updatePulledCopy, {
      token,
      itemId: "offer-ring",
      copyId: "ring-1",
      patch: {
        printingId: "cmm-410",
        setCode: "cmm",
        collectorNumber: "410",
      },
    })

    const refreshed = await owner.query(api.pullLists.resolveSharedLink, { token })
    const offeredRow =
      refreshed?.kind === "pullList"
        ? refreshed.pullList.items.find((item) => item.id === "offer-ring")
        : undefined
    expect(offeredRow?.printingId).toBe("cmm-410")
    expect(offeredRow?.imageUrl).toBeUndefined()
    expect(offeredRow?.smallImageUrl).toBeUndefined()
    expect(offeredRow).not.toHaveProperty("pulledCopies")
    const offeredCopies = await owner.query(api.pullLists.itemCopies, {
      token,
      itemId: "offer-ring",
    })
    expect(offeredCopies[0]?.imageUrl).toBeUndefined()
    expect(offeredCopies[0]?.smallImageUrl).toBeUndefined()

    const claim = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-claim-offered-name",
      requests: [{ itemId: "offer-ring", upToPulled: 1 }],
    })
    expect(claim.granted).toEqual([
      expect.objectContaining({
        itemId: "offer-ring",
        quantity: 1,
        copies: [
          expect.objectContaining({ id: "ring-1", name: "Sol Ring", printingId: "cmm-410" }),
        ],
      }),
    ])
  })

  it("claims rescanned copies after removing an imported copy and skips conflicting cardId name fallbacks", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "rescan-conflict-owner")
    const origOracle = "11111111-1111-4111-8111-111111111111"
    const otherOracle = "22222222-2222-4222-8222-222222222222"
    const newOracle = "33333333-3333-4333-8333-333333333333"
    const otherPrinting = "44444444-4444-4444-8444-444444444444"
    const newPrinting = "55555555-5555-4555-8555-555555555555"

    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Conflict Deck",
      format: "modern",
      cards: [
        {
          name: "Lightning Bolt",
          quantity: 1,
          section: "main",
          board: "main",
          oracleId: otherOracle,
          scryfallId: otherPrinting,
        },
      ],
    })
    await t.run(async (ctx) => {
      await ctx.db.patch(deckId, { deckKey: "conflict-deck-key" })
    })

    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Rescan & Conflict Pulls",
      game: "mtg",
      sourceDeckKey: "conflict-deck-key",
      items: [lightningBolt],
    })

    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "match",
      itemId: lightningBolt.id,
      copy: { id: "c-orig", name: "Lightning Bolt", printingId: "lea-161", finish: "nonfoil" },
    })

    const firstClaim = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-rescan-1",
      requests: [{ itemId: lightningBolt.id, upToPulled: 1 }],
    })
    expect(firstClaim.granted).toHaveLength(1)
    expect(firstClaim.granted[0]?.copies?.map((c) => c.id)).toEqual(["c-orig"])

    await t.mutation(api.pullLists.removePulledCopy, {
      token,
      itemId: lightningBolt.id,
      copyId: "c-orig",
    })
    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "match",
      itemId: lightningBolt.id,
      copy: { id: "c-replacement", name: "Lightning Bolt", printingId: "m11-149", finish: "foil" },
    })

    const secondClaim = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-rescan-2",
      requests: [{ itemId: lightningBolt.id, upToPulled: 1 }],
    })
    expect(secondClaim.granted).toEqual([
      expect.objectContaining({
        itemId: lightningBolt.id,
        quantity: 1,
        copies: [
          expect.objectContaining({
            id: "c-replacement",
            printingId: "m11-149",
            finish: "foil",
          }),
        ],
      }),
    ])

    const thirdClaim = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-rescan-3",
      requests: [{ itemId: lightningBolt.id, upToPulled: 1 }],
    })
    expect(thirdClaim.granted).toEqual([])

    const conflictResult = await owner.mutation(api.pullLists.applyDeckListUpdates, {
      token,
      operationId: "deck-op-conflict",
      changes: [
        {
          kind: "replace",
          name: "Chain Lightning",
          quantity: 1,
          cardId: newOracle,
          printingId: newPrinting,
          replacedCardId: origOracle,
          replacedName: "Lightning Bolt",
        },
      ],
    })
    expect(conflictResult).toEqual({
      status: "updated",
      appliedCount: 0,
      skippedCount: 1,
      skippedIndexes: [0],
    })
    const latestCards = await t.run(async (ctx) => {
      const versions = (
        await ctx.db
          .query("deckVersions")
          .withIndex("by_deck_and_archived_at", (q) =>
            q.eq("deckId", deckId).eq("archivedAt", undefined),
          )
          .collect()
      ).sort((a, b) => a.versionNumber - b.versionNumber)
      const latest = versions[versions.length - 1]
      if (!latest) return []
      return ctx.db
        .query("deckCards")
        .withIndex("by_deck_version", (q) => q.eq("deckVersionId", latest._id))
        .collect()
    })
    expect(latestCards.map((c) => ({ name: c.name, oracleId: c.oracleId }))).toEqual([
      { name: "Lightning Bolt", oracleId: otherOracle },
    ])
  })

  it("retains imported copy history in child records, blocks duplicate restored/unchecked imports, and isolates claim receipts", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "manual-rescan-history-owner")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Manual + Rescan Pulls",
      game: "mtg",
      items: [lightningBolt, solRing],
    })

    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "match",
      itemId: lightningBolt.id,
      copy: { id: "c1", name: "Lightning Bolt", printingId: "lea-161", finish: "nonfoil" },
    })
    await t.mutation(api.pullLists.adjustItemPulled, {
      token,
      itemId: lightningBolt.id,
      delta: 1,
    })

    const firstClaim = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-manual-rescan-1",
      requests: [{ itemId: lightningBolt.id, upToPulled: 2 }],
    })
    expect(firstClaim.granted).toHaveLength(1)
    expect(firstClaim.granted[0]?.quantity).toBe(2)
    expect(firstClaim.imported).toEqual([
      { itemId: lightningBolt.id, quantity: 2, copyTracked: true, copyIds: ["c1"] },
    ])

    await t.mutation(api.pullLists.setPulled, {
      token,
      itemId: lightningBolt.id,
      pulled: 0,
    })
    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "match",
      itemId: lightningBolt.id,
      copy: { id: "c2", name: "Lightning Bolt", printingId: "2x2-117", finish: "foil" },
    })

    const secondClaim = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-manual-rescan-2",
      requests: [{ itemId: lightningBolt.id, upToPulled: 1 }],
    })
    expect(secondClaim.granted).toEqual([
      expect.objectContaining({
        itemId: lightningBolt.id,
        quantity: 1,
        copies: [expect.objectContaining({ id: "c2", printingId: "2x2-117", finish: "foil" })],
      }),
    ])
    expect(secondClaim.imported).toEqual([
      { itemId: lightningBolt.id, quantity: 3, copyTracked: true, copyIds: ["c2"] },
    ])

    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "match",
      itemId: lightningBolt.id,
      copy: { id: "c1", name: "Lightning Bolt", printingId: "lea-161", finish: "nonfoil" },
    })
    const restoreClaim = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-restore-c1",
      requests: [{ itemId: lightningBolt.id, upToPulled: 2 }],
    })
    expect(restoreClaim.granted).toEqual([])
    expect(restoreClaim.imported).toEqual([
      { itemId: lightningBolt.id, quantity: 3, copyTracked: true, copyIds: ["c2", "c1"] },
    ])

    await t.mutation(api.pullLists.setPulled, {
      token,
      itemId: lightningBolt.id,
      pulled: 0,
    })
    await t.mutation(api.pullLists.setPulled, {
      token,
      itemId: lightningBolt.id,
      pulled: 2,
    })
    const recheckClaim = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-recheck",
      requests: [{ itemId: lightningBolt.id, upToPulled: 2 }],
    })
    expect(recheckClaim.granted).toEqual([])

    const dbState = await t.run(async (ctx) => {
      const pullList = await ctx.db
        .query("pullLists")
        .withIndex("by_token", (q) => q.eq("token", token))
        .unique()
      if (!pullList) throw new Error("missing pull list")
      const importDoc = await ctx.db
        .query("pullListImports")
        .withIndex("by_owner_token", (q) =>
          q.eq("ownerUserId", pullList.ownerUserId).eq("token", token),
        )
        .unique()
      const receipts = await ctx.db
        .query("pullListImportReceipts")
        .withIndex("by_ownerUserId_and_token", (q) =>
          q.eq("ownerUserId", pullList.ownerUserId).eq("token", token),
        )
        .collect()
      const importedCopies = await ctx.db
        .query("pullListImportedCopies")
        .withIndex("by_ownerUserId_and_token", (q) =>
          q.eq("ownerUserId", pullList.ownerUserId).eq("token", token),
        )
        .collect()
      return { importDoc, receipts, importedCopies }
    })
    expect(dbState.importDoc?.recentOps).toEqual([])
    expect(dbState.importDoc?.imported[0]?.copyIds).toBeUndefined()
    expect(dbState.receipts.map((r) => r.operationId).sort()).toEqual([
      "op-manual-rescan-1",
      "op-manual-rescan-2",
      "op-recheck",
      "op-restore-c1",
    ])
    expect(dbState.importedCopies.map((c) => c.copyId).sort()).toEqual(["c1", "c2"])

    const replaySecond = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-manual-rescan-2",
      requests: [{ itemId: lightningBolt.id, upToPulled: 1 }],
    })
    expect(replaySecond.granted).toEqual(secondClaim.granted)

    await owner.mutation(api.pullLists.ackImport, { token, operationId: "op-manual-rescan-2" })
    const remainingReceipts = await t.run(async (ctx) => {
      const pullList = await ctx.db
        .query("pullLists")
        .withIndex("by_token", (q) => q.eq("token", token))
        .unique()
      if (!pullList) return []
      return ctx.db
        .query("pullListImportReceipts")
        .withIndex("by_ownerUserId_and_token", (q) =>
          q.eq("ownerUserId", pullList.ownerUserId).eq("token", token),
        )
        .collect()
    })
    expect(remainingReceipts.map((r) => r.operationId)).not.toContain("op-manual-rescan-2")

    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "match",
      itemId: solRing.id,
      copy: { id: "ring-c1", name: "Sol Ring", printingId: "cmm-410", finish: "foil" },
    })
    await t.mutation(api.pullLists.updatePulledCopy, {
      token,
      itemId: solRing.id,
      copyId: "ring-c1",
      patch: { name: "Arcane Signet", finish: "foil" },
    })
    const updatedCopies = await owner.query(api.pullLists.itemCopies, {
      token,
      itemId: solRing.id,
    })
    const updatedCopy = updatedCopies[0]
    expect(updatedCopy?.name).toBe("Arcane Signet")
    expect(updatedCopy?.printingId).toBeUndefined()
    expect(updatedCopy?.setCode).toBeUndefined()
    expect(updatedCopy?.collectorNumber).toBeUndefined()
  })

  it("applies deck updates only to the bound sourceDeckVersionId when newer active versions exist", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "bound-version-owner")
    const boltOracle = "11111111-1111-4111-8111-111111111111"
    const boltPrinting = "22222222-2222-4222-8222-222222222222"
    const shockOracle = "33333333-3333-4333-8333-333333333333"
    const shockPrinting = "44444444-4444-4444-8444-444444444444"
    const ringOracle = "55555555-5555-4555-8555-555555555555"
    const ringPrinting = "66666666-6666-4666-8666-666666666666"

    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Versioned Deck",
      format: "modern",
      cards: [
        {
          name: "Lightning Bolt",
          quantity: 1,
          section: "main",
          board: "main",
          oracleId: boltOracle,
          scryfallId: boltPrinting,
        },
      ],
    })
    await t.run(async (ctx) => {
      await ctx.db.patch(deckId, { deckKey: "versioned-deck-key" })
    })
    const initialDetail = await owner.query(api.decks.detail, { deckId })
    const v1Id = initialDetail?.version?._id
    if (!v1Id) throw new Error("expected v1")

    const v2 = await owner.mutation(api.decks.createVersion, {
      deckId,
      fromVersionId: v1Id,
      name: "V2",
    })

    const { token } = await owner.mutation(api.pullLists.create, {
      title: "V1 Pulls",
      game: "mtg",
      sourceDeckKey: "versioned-deck-key",
      sourceDeckVersionId: v1Id,
      items: [lightningBolt],
    })

    const applied = await owner.mutation(api.pullLists.applyDeckListUpdates, {
      token,
      operationId: "op-v1-update",
      changes: [
        {
          kind: "replace",
          name: "Shock",
          quantity: 1,
          cardId: shockOracle,
          printingId: shockPrinting,
          replacedName: "Lightning Bolt",
          replacedCardId: boltOracle,
          replacedPrintingId: boltPrinting,
        },
        {
          kind: "add",
          name: "Sol Ring",
          quantity: 1,
          cardId: ringOracle,
          printingId: ringPrinting,
        },
      ],
    })
    expect(applied).toEqual({ status: "updated", appliedCount: 2, skippedCount: 0 })

    const v1After = await owner.query(api.decks.detail, { deckId, versionId: v1Id })
    const v2After = await owner.query(api.decks.detail, { deckId, versionId: v2 })
    expect(v1After?.cards.map((card) => card.name).sort()).toEqual(["Shock", "Sol Ring"])
    expect(v2After?.cards.map((card) => card.name)).toEqual(["Lightning Bolt"])

    await owner.mutation(api.decks.deleteVersion, { versionId: v1Id })
    const afterDelete = await owner.mutation(api.pullLists.applyDeckListUpdates, {
      token,
      operationId: "op-v1-deleted",
      changes: [
        {
          kind: "add",
          name: "Sol Ring",
          quantity: 1,
          cardId: ringOracle,
          printingId: ringPrinting,
        },
      ],
    })
    expect(afterDelete).toEqual({ status: "not_found", appliedCount: 0, skippedCount: 1 })
    const v2Untouched = await owner.query(api.decks.detail, { deckId, versionId: v2 })
    expect(v2Untouched?.cards.map((card) => card.name)).toEqual(["Lightning Bolt"])

    await expect(
      owner.mutation(api.pullLists.create, {
        title: "Archived version pull list",
        game: "mtg",
        sourceDeckKey: "versioned-deck-key",
        sourceDeckVersionId: v1Id,
        items: [lightningBolt],
      }),
    ).rejects.toThrow("Deck version not found")
  })

  it("stores pulled copies in child rows so large pull lists near 128 KiB can scan all copies", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "large-scan-owner")
    const largeItems = Array.from({ length: 300 }, (_, index) => ({
      id: `item-${index}`,
      name: `Card Name ${String(index).padStart(3, "0")} ${"x".repeat(15)}`,
      quantity: 1,
      cardId: `card-${String(index).padStart(3, "0")}-${"c".repeat(15)}`,
      printingId: `print-${String(index).padStart(3, "0")}-${"p".repeat(15)}`,
      setCode: "cmm",
      collectorNumber: String(index + 1),
      imageUrl: `https://cards.scryfall.io/normal/${"a".repeat(45)}/${index}.jpg`,
      smallImageUrl: `https://cards.scryfall.io/small/${"b".repeat(45)}/${index}.jpg`,
    }))
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Large 300-card pull list",
      game: "mtg",
      items: largeItems,
    })

    for (let index = 0; index < 50; index += 1) {
      const recorded = await t.mutation(api.pullLists.recordPulledCopy, {
        token,
        mode: "replace",
        itemId: `item-${index}`,
        copy: {
          id: `copy-${index}`,
          name: `Replacement Card ${index}`,
          cardId: `rep-card-${index}-${"r".repeat(40)}`,
          printingId: `rep-print-${index}-${"q".repeat(40)}`,
          setCode: "mh3",
          collectorNumber: String(index + 100),
          finish: "foil",
          condition: "NM",
          language: "en",
          imageUrl: `https://cards.scryfall.io/normal/replacement/${"z".repeat(80)}/${index}.jpg`,
          smallImageUrl: `https://cards.scryfall.io/small/replacement/${"y".repeat(80)}/${index}.jpg`,
        },
      })
      expect(recorded).toEqual({ status: "recorded", itemId: `item-${index}`, pulled: 1 })
    }

    await t.mutation(api.pullLists.updatePulledCopy, {
      token,
      itemId: "item-0",
      copyId: "copy-0",
      patch: { finish: "etched", condition: "LP" },
    })

    const resolved = await resolvePullList(owner, token)
    expect(resolved?.items.every((item) => !("pulledCopies" in item))).toBe(true)
    const item0Copies = await owner.query(api.pullLists.itemCopies, { token, itemId: "item-0" })
    expect(item0Copies[0]).toMatchObject({
      id: "copy-0",
      name: "Replacement Card 0",
      finish: "etched",
      condition: "LP",
      replacement: true,
    })
    const item49Copies = await owner.query(api.pullLists.itemCopies, { token, itemId: "item-49" })
    expect(item49Copies[0]?.id).toBe("copy-49")

    const page1 = await owner.query(api.pullLists.listPulledCopies, {
      token,
      paginationOpts: { numItems: 30, cursor: null },
    })
    expect(page1.page).toHaveLength(30)
    expect(page1.isDone).toBe(false)
    const page2 = await owner.query(api.pullLists.listPulledCopies, {
      token,
      paginationOpts: { numItems: 30, cursor: page1.continueCursor },
    })
    expect(page2.page).toHaveLength(20)
    expect(page2.isDone).toBe(true)

    await t.mutation(api.pullLists.setPulled, { token, itemId: "item-1", pulled: 0 })
    const afterTrim = await resolvePullList(owner, token)
    expect(afterTrim?.items[1]).not.toHaveProperty("pulledCopies")
    expect(afterTrim?.items[1]?.copySummary).toBeUndefined()
    expect(await owner.query(api.pullLists.itemCopies, { token, itemId: "item-1" })).toEqual([])

    const docId = await t.run(async (ctx) => {
      const doc = await ctx.db
        .query("pullLists")
        .withIndex("by_token", (q) => q.eq("token", token))
        .unique()
      if (!doc) throw new Error("missing doc")
      expect(doc.items.every((item) => item.pulledCopies === undefined)).toBe(true)
      return doc._id
    })

    await owner.mutation(api.pullLists.revoke, { token })
    const remainingCopies = await t.run((ctx) =>
      ctx.db
        .query("pullListCopies")
        .withIndex("by_pullListId", (q) => q.eq("pullListId", docId))
        .collect(),
    )
    expect(remainingCopies).toHaveLength(0)
  })

  it("keeps distinct non-MTG cards with matching names separate when printingId is absent", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "non-mtg-cardid-owner")

    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Pokemon Deck",
      format: "standard",
      game: "pokemon",
      cards: [
        {
          name: "Pikachu",
          quantity: 1,
          section: "main",
          board: "main",
          cardId: "sv1-001",
        },
      ],
    })
    await t.run(async (ctx) => {
      await ctx.db.patch(deckId, { deckKey: "pokemon-deck-key" })
    })

    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Pokemon Pulls",
      game: "pokemon",
      sourceDeckKey: "pokemon-deck-key",
      items: [{ id: "pika-1", name: "Pikachu", quantity: 1, cardId: "sv1-001" }],
    })

    const result = await owner.mutation(api.pullLists.applyDeckListUpdates, {
      token,
      operationId: "op-pokemon-distinct",
      changes: [
        {
          kind: "add",
          name: "Pikachu",
          quantity: 2,
          cardId: "sv2-062",
        },
        {
          kind: "add",
          name: "Pikachu",
          quantity: 1,
          cardId: "sv1-001",
        },
      ],
    })
    expect(result).toEqual({ status: "updated", appliedCount: 2, skippedCount: 0 })

    const detail = await owner.query(api.decks.detail, { deckId })
    expect(
      detail?.cards
        .map((card) => ({ name: card.name, cardId: card.cardId, quantity: card.quantity }))
        .sort((left, right) => (left.cardId ?? "").localeCompare(right.cardId ?? "")),
    ).toEqual([
      { name: "Pikachu", cardId: "sv1-001", quantity: 2 },
      { name: "Pikachu", cardId: "sv2-062", quantity: 2 },
    ])
  })

  it("updates printing identifiers as one consistent set in updatePulledCopy", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "printing-consistency-owner")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Printing Consistency",
      game: "mtg",
      items: [lightningBolt],
    })

    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "match",
      itemId: lightningBolt.id,
      copy: {
        id: "copy-1",
        name: "Lightning Bolt",
        printingId: "lea-161",
        setCode: "lea",
        collectorNumber: "161",
        finish: "nonfoil",
      },
    })

    await t.mutation(api.pullLists.updatePulledCopy, {
      token,
      itemId: lightningBolt.id,
      copyId: "copy-1",
      patch: { finish: "foil" },
    })
    let copies = await owner.query(api.pullLists.itemCopies, {
      token,
      itemId: lightningBolt.id,
    })
    expect(copies[0]).toMatchObject({
      printingId: "lea-161",
      setCode: "lea",
      collectorNumber: "161",
      finish: "foil",
    })

    await t.mutation(api.pullLists.updatePulledCopy, {
      token,
      itemId: lightningBolt.id,
      copyId: "copy-1",
      patch: { setCode: "2x2", collectorNumber: "117" },
    })
    copies = await owner.query(api.pullLists.itemCopies, { token, itemId: lightningBolt.id })
    const afterSetChange = copies[0]
    expect(afterSetChange?.setCode).toBe("2x2")
    expect(afterSetChange?.collectorNumber).toBe("117")
    expect(afterSetChange?.printingId).toBeUndefined()

    await t.mutation(api.pullLists.updatePulledCopy, {
      token,
      itemId: lightningBolt.id,
      copyId: "copy-1",
      patch: { printingId: "m11-149" },
    })
    copies = await owner.query(api.pullLists.itemCopies, { token, itemId: lightningBolt.id })
    const afterPrintingChange = copies[0]
    expect(afterPrintingChange?.printingId).toBe("m11-149")
    expect(afterPrintingChange?.setCode).toBeUndefined()
    expect(afterPrintingChange?.collectorNumber).toBeUndefined()
  })

  it("chunks oversized claimImport receipts, replays identically, and cleans chunks on ackImport", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "chunked-receipt-owner")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Chunked Receipt Pulls",
      game: "mtg",
      items: [
        { id: "big-item-1", name: "Lightning Bolt", quantity: 100 },
        { id: "big-item-2", name: "Sol Ring", quantity: 60 },
      ],
    })

    const pullListId = await t.run(async (ctx) => {
      const doc = await ctx.db
        .query("pullLists")
        .withIndex("by_token", (q) => q.eq("token", token))
        .unique()
      if (!doc) throw new Error("missing pull list")
      await ctx.db.patch(doc._id, {
        items: doc.items.map((item) => ({ ...item, pulled: item.quantity })),
      })
      for (let index = 0; index < 100; index += 1) {
        await ctx.db.insert("pullListCopies", {
          pullListId: doc._id,
          ownerUserId: doc.ownerUserId,
          itemId: "big-item-1",
          copyId: `bolt-${index}`,
          name: `Lightning Bolt ${index}`,
          cardId: `card-bolt-${index}-${"a".repeat(60)}`,
          printingId: `print-bolt-${index}-${"b".repeat(60)}`,
          setCode: "2x2",
          collectorNumber: String(index + 1),
          finish: "foil",
          imageUrl: `https://cards.scryfall.io/normal/${"c".repeat(450)}/${index}.jpg`,
          smallImageUrl: `https://cards.scryfall.io/small/${"d".repeat(450)}/${index}.jpg`,
          createdAt: index + 1,
        })
      }
      for (let index = 0; index < 60; index += 1) {
        await ctx.db.insert("pullListCopies", {
          pullListId: doc._id,
          ownerUserId: doc.ownerUserId,
          itemId: "big-item-2",
          copyId: `ring-${index}`,
          name: `Sol Ring ${index}`,
          cardId: `card-ring-${index}-${"e".repeat(60)}`,
          printingId: `print-ring-${index}-${"f".repeat(60)}`,
          setCode: "cmm",
          collectorNumber: String(index + 1),
          finish: "nonfoil",
          imageUrl: `https://cards.scryfall.io/normal/${"g".repeat(450)}/${index}.jpg`,
          smallImageUrl: `https://cards.scryfall.io/small/${"h".repeat(450)}/${index}.jpg`,
          createdAt: index + 101,
        })
      }
      return doc._id
    })
    expect(pullListId).toBeDefined()

    const firstClaim = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-oversized-1",
      requests: [
        { itemId: "big-item-1", upToPulled: 100 },
        { itemId: "big-item-2", upToPulled: 60 },
      ],
      supportsCopyGrants: true,
    })
    expect(firstClaim.granted).toHaveLength(2)
    expect(firstClaim.granted[0]?.copies).toHaveLength(100)
    expect(firstClaim.granted[0]?.copies?.[0]?.id).toBe("bolt-0")
    expect(firstClaim.granted[0]?.copies?.[99]?.id).toBe("bolt-99")
    expect(firstClaim.granted[1]?.copies).toHaveLength(60)
    expect(firstClaim.granted[1]?.copies?.[59]?.id).toBe("ring-59")

    const stored = await t.run(async (ctx) => {
      const receipts = await ctx.db.query("pullListImportReceipts").collect()
      const chunks = await ctx.db.query("pullListImportReceiptChunks").collect()
      return { receipts, chunks }
    })
    expect(stored.receipts).toHaveLength(1)
    expect(stored.receipts[0]?.chunked).toBe(true)
    expect(stored.receipts[0]?.granted).toEqual([])
    expect(stored.chunks.length).toBeGreaterThan(1)

    const replayed = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-oversized-1",
      requests: [
        { itemId: "big-item-1", upToPulled: 100 },
        { itemId: "big-item-2", upToPulled: 60 },
      ],
      supportsCopyGrants: true,
    })
    expect(replayed.granted).toEqual(firstClaim.granted)

    await owner.mutation(api.pullLists.ackImport, {
      token,
      operationId: "op-oversized-1",
    })
    const afterAck = await t.run(async (ctx) => ({
      receipts: await ctx.db.query("pullListImportReceipts").collect(),
      chunks: await ctx.db.query("pullListImportReceiptChunks").collect(),
    }))
    expect(afterAck.receipts).toHaveLength(0)
    expect(afterAck.chunks).toHaveLength(0)
  })

  it("hydrates legacy pull lists with more than 2000 copies without truncating later items", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "legacy-over-cap-owner")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Legacy Over-Cap List",
      game: "mtg",
      items: [
        { id: "bulk-1", name: "Plains", quantity: 1 },
        { id: "bulk-2", name: "Island", quantity: 1 },
        { id: "bulk-3", name: "Swamp", quantity: 1 },
        { id: "tail-4", name: "Sol Ring", quantity: 5 },
      ],
    })

    await t.run(async (ctx) => {
      const doc = await ctx.db
        .query("pullLists")
        .withIndex("by_token", (q) => q.eq("token", token))
        .unique()
      if (!doc) throw new Error("missing pull list")
      await ctx.db.patch(doc._id, {
        items: [
          { id: "bulk-1", name: "Plains", quantity: 700, pulled: 700 },
          { id: "bulk-2", name: "Island", quantity: 700, pulled: 700 },
          { id: "bulk-3", name: "Swamp", quantity: 600, pulled: 600 },
          { id: "tail-4", name: "Sol Ring", quantity: 5, pulled: 5 },
        ],
      })
      for (let index = 0; index < 700; index += 1) {
        await ctx.db.insert("pullListCopies", {
          pullListId: doc._id,
          ownerUserId: doc.ownerUserId,
          itemId: "bulk-1",
          copyId: `p-${index}`,
          name: "Plains",
          createdAt: index + 1,
        })
      }
      for (let index = 0; index < 700; index += 1) {
        await ctx.db.insert("pullListCopies", {
          pullListId: doc._id,
          ownerUserId: doc.ownerUserId,
          itemId: "bulk-2",
          copyId: `u-${index}`,
          name: "Island",
          createdAt: index + 701,
        })
      }
      for (let index = 0; index < 600; index += 1) {
        await ctx.db.insert("pullListCopies", {
          pullListId: doc._id,
          ownerUserId: doc.ownerUserId,
          itemId: "bulk-3",
          copyId: `b-${index}`,
          name: "Swamp",
          createdAt: index + 1401,
        })
      }
      for (let index = 0; index < 5; index += 1) {
        await ctx.db.insert("pullListCopies", {
          pullListId: doc._id,
          ownerUserId: doc.ownerUserId,
          itemId: "tail-4",
          copyId: `tail-${index}`,
          name: "Arcane Signet",
          replacement: true,
          createdAt: index + 2001,
        })
      }
    })

    const tailCopies = await owner.query(api.pullLists.itemCopies, { token, itemId: "tail-4" })
    expect(tailCopies.map((copy) => copy.id)).toEqual([
      "tail-0",
      "tail-1",
      "tail-2",
      "tail-3",
      "tail-4",
    ])
    expect(tailCopies.every((copy) => copy.replacement === true)).toBe(true)

    const legacyClientClaim = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-over-cap-legacy-client",
      requests: [{ itemId: "tail-4", upToPulled: 5 }],
    })
    expect(legacyClientClaim.granted).toEqual([])

    const claimed = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-over-cap-tail",
      requests: [{ itemId: "tail-4", upToPulled: 5 }],
      supportsCopyGrants: true,
    })
    expect(claimed.granted).toHaveLength(1)
    expect(claimed.granted[0]?.copies?.map((copy) => copy.id)).toEqual([
      "tail-0",
      "tail-1",
      "tail-2",
      "tail-3",
      "tail-4",
    ])
    expect(claimed.granted[0]?.copies?.every((copy) => copy.replacement === true)).toBe(true)
  })

  it("preserves installed-client create above 2000 quantity while reporting copy limit accurately on recordPulledCopy", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "expand-contract-create-owner")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "High Quantity List",
      game: "mtg",
      items: [
        { id: "q-1", name: "Plains", quantity: 700 },
        { id: "q-2", name: "Island", quantity: 700 },
        { id: "q-3", name: "Swamp", quantity: 700 },
      ],
    })
    expect(token).toBeTruthy()

    await t.run(async (ctx) => {
      const doc = await ctx.db
        .query("pullLists")
        .withIndex("by_token", (q) => q.eq("token", token))
        .unique()
      if (!doc) throw new Error("missing doc")
      await ctx.db.patch(doc._id, {
        items: [
          { id: "q-1", name: "Plains", quantity: 700, pulled: 700 },
          { id: "q-2", name: "Island", quantity: 700, pulled: 700 },
          { id: "q-3", name: "Swamp", quantity: 700, pulled: 600 },
        ],
      })
      for (let index = 0; index < 2000; index += 1) {
        await ctx.db.insert("pullListCopies", {
          pullListId: doc._id,
          ownerUserId: doc.ownerUserId,
          itemId: index < 700 ? "q-1" : index < 1400 ? "q-2" : "q-3",
          copyId: `copy-${index}`,
          name: index < 700 ? "Plains" : index < 1400 ? "Island" : "Swamp",
          createdAt: index + 1,
        })
      }
    })

    await expect(
      t.mutation(api.pullLists.recordPulledCopy, {
        token,
        mode: "add",
        itemId: "offer-over-copy-limit",
        name: "Sol Ring",
        copy: { id: "copy-2001", name: "Sol Ring" },
      }),
    ).rejects.toThrow("Pull list cannot exceed 2000 copies")
  })

  it("gates replacement grants on supportsCopyGrants so old clients never mis-import replacements", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "replacement-gate-owner")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Mixed Replacement Pulls",
      game: "mtg",
      items: [{ id: "bolt-mix", name: "Lightning Bolt", quantity: 2 }],
    })

    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "match",
      itemId: "bolt-mix",
      copy: { id: "c-normal", name: "Lightning Bolt", finish: "nonfoil" },
    })
    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "replace",
      itemId: "bolt-mix",
      copy: { id: "c-replace", name: "Chain Lightning", finish: "foil" },
    })

    const oldClientClaim = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-old-client",
      requests: [{ itemId: "bolt-mix", upToPulled: 2 }],
    })
    expect(oldClientClaim.granted).toEqual([
      expect.objectContaining({
        itemId: "bolt-mix",
        quantity: 1,
        copyIds: ["c-normal"],
      }),
    ])

    const stateAfterOld = await owner.query(api.pullLists.myImportState, { token })
    expect(stateAfterOld.unimportedCount).toBe(1)

    const newClientClaim = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-new-client",
      requests: [{ itemId: "bolt-mix", upToPulled: 2 }],
      supportsCopyGrants: true,
    })
    expect(newClientClaim.granted).toEqual([
      expect.objectContaining({
        itemId: "bolt-mix",
        quantity: 1,
        copies: [
          expect.objectContaining({ id: "c-replace", name: "Chain Lightning", replacement: true }),
        ],
      }),
    ])
  })

  it("claims and hydrates a 200-item 2000-copy pull list in one claim and replays cleanly", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "full-cap-claim-owner")
    const items = Array.from({ length: 200 }, (_, index) => ({
      id: `item-${index}`,
      name: `Card ${index}`,
      quantity: 10,
    }))
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "2000 Copy Pull List",
      game: "mtg",
      items,
    })

    await t.run(async (ctx) => {
      const doc = await ctx.db
        .query("pullLists")
        .withIndex("by_token", (q) => q.eq("token", token))
        .unique()
      if (!doc) throw new Error("missing pull list")
      await ctx.db.patch(doc._id, {
        items: doc.items.map((item) => ({ ...item, pulled: 10 })),
      })
      for (let itemIndex = 0; itemIndex < 200; itemIndex += 1) {
        for (let copyIndex = 0; copyIndex < 10; copyIndex += 1) {
          await ctx.db.insert("pullListCopies", {
            pullListId: doc._id,
            ownerUserId: doc.ownerUserId,
            itemId: `item-${itemIndex}`,
            copyId: `copy-${itemIndex}-${copyIndex}`,
            name: `Card ${itemIndex}`,
            finish: "nonfoil",
            createdAt: itemIndex * 10 + copyIndex + 1,
          })
        }
      }
    })

    const requests = items.map((item) => ({ itemId: item.id, upToPulled: 10 }))
    const claimed = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-full-2000",
      requests,
    })
    expect(claimed.granted).toHaveLength(200)
    expect(claimed.granted.reduce((sum, entry) => sum + entry.quantity, 0)).toBe(2000)
    expect(claimed.imported).toHaveLength(200)
    expect(claimed.imported[199]?.copyIds).toHaveLength(10)

    const state = await owner.query(api.pullLists.myImportState, { token })
    expect(state?.imported).toHaveLength(200)
    expect(state?.imported.reduce((sum, entry) => sum + (entry.copyIds?.length ?? 0), 0)).toBe(2000)

    const replayed = await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-full-2000",
      requests,
    })
    expect(replayed.granted).toEqual(claimed.granted)
    expect(replayed.imported).toHaveLength(200)
  })

  it("returns skippedIndexes for partially applied deck updates and replays them on duplicate operationId", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "partial-deck-update-owner")
    const boltOracle = "11111111-1111-4111-8111-111111111111"
    const boltPrinting = "22222222-2222-4222-8222-222222222222"
    const ringOracle = "33333333-3333-4333-8333-333333333333"
    const ringPrinting = "44444444-4444-4444-8444-444444444444"
    const missingOracle = "55555555-5555-4555-8555-555555555555"
    const missingPrinting = "66666666-6666-4666-8666-666666666666"

    const deckId = await owner.mutation(api.decks.importResolved, {
      name: "Partial Update Deck",
      format: "modern",
      cards: [
        {
          name: "Lightning Bolt",
          quantity: 1,
          section: "main",
          board: "main",
          oracleId: boltOracle,
          scryfallId: boltPrinting,
        },
      ],
    })
    await t.run(async (ctx) => {
      await ctx.db.patch(deckId, { deckKey: "partial-update-deck-key" })
    })
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Partial Pulls",
      game: "mtg",
      sourceDeckKey: "partial-update-deck-key",
      items: [{ id: "item-1", name: "Lightning Bolt", quantity: 1 }],
    })

    const changes = [
      {
        kind: "add" as const,
        name: "Sol Ring",
        quantity: 1,
        cardId: ringOracle,
        printingId: ringPrinting,
      },
      {
        kind: "replace" as const,
        name: "Arcane Signet",
        quantity: 1,
        cardId: missingOracle,
        printingId: missingPrinting,
        replacedName: "Absent Card",
      },
    ]

    const first = await owner.mutation(api.pullLists.applyDeckListUpdates, {
      token,
      operationId: "op-partial-1",
      changes,
    })
    expect(first).toEqual({
      status: "updated",
      appliedCount: 1,
      skippedCount: 1,
      skippedIndexes: [1],
    })

    const replayed = await owner.mutation(api.pullLists.applyDeckListUpdates, {
      token,
      operationId: "op-partial-1",
      changes,
    })
    expect(replayed).toEqual(first)
  })

  it("drops untrusted holder-supplied copy image hosts and keeps allowed card hosts", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "copy-host-owner")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Host Allowlist Pulls",
      game: "mtg",
      items: [lightningBolt],
    })

    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "add",
      itemId: "offer-untrusted",
      name: "Arcane Signet",
      copy: {
        id: "c-bad-host",
        name: "Arcane Signet",
        imageUrl: "https://tracker.example/pixel.png",
        smallImageUrl: "https://storage.googleapis.com/attacker-bucket/pixel.png",
        finish: "nonfoil",
      },
    })
    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "add",
      itemId: "offer-trusted",
      name: "Sol Ring",
      copy: {
        id: "c-good-host",
        name: "Sol Ring",
        imageUrl: "https://cards.scryfall.io/normal/front/sol-ring.jpg",
        smallImageUrl: "https://storage.googleapis.com/fabmaster/media/images/1HP371.png",
        finish: "nonfoil",
      },
    })

    const badCopies = await owner.query(api.pullLists.itemCopies, {
      token,
      itemId: "offer-untrusted",
    })
    expect(badCopies[0]?.imageUrl).toBeUndefined()
    expect(badCopies[0]?.smallImageUrl).toBeUndefined()

    const goodCopies = await owner.query(api.pullLists.itemCopies, {
      token,
      itemId: "offer-trusted",
    })
    const loaded = await owner.query(api.pullLists.resolveSharedLink, { token })
    const trustedItem =
      loaded?.kind === "pullList"
        ? loaded.pullList.items.find((item) => item.id === "offer-trusted")
        : undefined
    expect(trustedItem?.imageUrl).toBe("https://cards.scryfall.io/normal/front/sol-ring.jpg")
    expect(trustedItem?.smallImageUrl).toBe(
      "https://storage.googleapis.com/fabmaster/media/images/1HP371.png",
    )
    expect(goodCopies[0]?.id).toBe("c-good-host")
  })

  it("uses imported-copy history in myImportState when a restored offered item has no import entry", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "restored-offered-history-owner")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Restored Offered Pulls",
      game: "mtg",
      items: [lightningBolt],
    })

    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "add",
      itemId: "offer-ring",
      name: "Sol Ring",
      copy: { id: "offer-c1", name: "Sol Ring", finish: "nonfoil" },
    })
    await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-claim-offer-1",
      supportsCopyGrants: true,
      requests: [{ itemId: "offer-ring", upToPulled: 1 }],
    })
    await t.mutation(api.pullLists.removePulledCopy, {
      token,
      itemId: "offer-ring",
      copyId: "offer-c1",
    })
    await t.mutation(api.pullLists.setPulled, {
      token,
      itemId: lightningBolt.id,
      pulled: 1,
    })
    await owner.mutation(api.pullLists.claimImport, {
      token,
      operationId: "op-claim-bolt-1",
      supportsCopyGrants: true,
      requests: [{ itemId: lightningBolt.id, upToPulled: 1 }],
    })
    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "add",
      itemId: "offer-ring",
      name: "Sol Ring",
      copy: { id: "offer-c1", name: "Sol Ring", finish: "nonfoil" },
    })

    const state = await owner.query(api.pullLists.myImportState, { token })
    expect(state?.unimportedCount).toBeUndefined()
  })

  it("strips derived copySummary before rejecting a new offered item at the byte limit", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "summary-budget-owner")
    const paddedItems = Array.from({ length: 120 }, (_, index) => ({
      id: `item-${index}`,
      name: `Card ${index} ${"A".repeat(40)}`,
      quantity: 4,
      imageUrl: `https://cards.scryfall.io/normal/${"x".repeat(400)}/${index}.jpg`,
      smallImageUrl: `https://cards.scryfall.io/small/${"y".repeat(400)}/${index}.jpg`,
    }))
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Summary Budget Pulls",
      game: "mtg",
      items: paddedItems,
    })

    await t.run(async (ctx) => {
      const doc = await ctx.db
        .query("pullLists")
        .withIndex("by_token", (q) => q.eq("token", token))
        .unique()
      if (!doc) throw new Error("missing pull list")
      const withSummaries = doc.items.map((item) => ({
        ...item,
        copySummary: [
          {
            count: 1,
            name: `Summary ${"S".repeat(60)}`,
            setCode: "cmm",
            collectorNumber: "410",
            finish: "foil",
            condition: "near_mint",
          },
          {
            count: 1,
            name: `SummaryB ${"T".repeat(60)}`,
            setCode: "sld",
            collectorNumber: "999",
            finish: "etched",
            condition: "lightly_played",
          },
        ],
      }))
      await ctx.db.patch(doc._id, { items: withSummaries })
    })

    const added = await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "add",
      itemId: "offer-fits-without-summaries",
      name: "Sol Ring",
      copy: { id: "offer-fit-1", name: "Sol Ring", finish: "nonfoil" },
    })
    expect(added.status).toBe("recorded")
  })

  it("clears inherited printing metadata on a cardId-only updatePulledCopy patch", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "cardid-patch-owner")
    const { token } = await owner.mutation(api.pullLists.create, {
      title: "Pokemon Pulls",
      game: "pokemon",
      items: [
        {
          id: "item-pika",
          name: "Pikachu",
          cardId: "sv1-001",
          printingId: "sv1-print-001",
          setCode: "sv1",
          collectorNumber: "001",
          imageUrl: "https://images.pokemontcg.io/sv1/1_hires.png",
          smallImageUrl: "https://images.pokemontcg.io/sv1/1.png",
          quantity: 1,
        },
      ],
    })
    await t.mutation(api.pullLists.recordPulledCopy, {
      token,
      mode: "match",
      itemId: "item-pika",
      copy: {
        id: "pika-c1",
        name: "Pikachu",
        cardId: "sv1-001",
        printingId: "sv1-print-001",
        setCode: "sv1",
        collectorNumber: "001",
        imageUrl: "https://images.pokemontcg.io/sv1/1_hires.png",
        smallImageUrl: "https://images.pokemontcg.io/sv1/1.png",
        finish: "nonfoil",
      },
    })

    const updated = await t.mutation(api.pullLists.updatePulledCopy, {
      token,
      itemId: "item-pika",
      copyId: "pika-c1",
      patch: { cardId: "sv2-062" },
    })
    expect(updated.updated).toBe(true)

    const copies = await t.query(api.pullLists.itemCopies, { token, itemId: "item-pika" })
    expect(copies).toEqual([{ id: "pika-c1", cardId: "sv2-062", finish: "nonfoil" }])
  })
})
