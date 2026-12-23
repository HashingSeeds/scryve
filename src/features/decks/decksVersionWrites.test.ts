import type { ConvexReactClient } from "convex/react"
import { ConvexError } from "convex/values"

import { LOCAL_COLLECTION_SCOPE } from "@/features/collection/collectionStore"
import * as storage from "@/utils/storage"

import {
  appendUnresolvedLostCards,
  loadUnresolvedLostCards,
  migrateUnresolvedLostCards,
  saveUnresolvedLostCards,
} from "./deckScanLostCards"
import { scopedOwnerId } from "./decksSync"
import {
  DECK_VERSION_CONFLICT_REASON,
  DECK_VERSION_QUEUE_CONFLICT_REASON,
  DECK_VERSION_REJECTED_REASON,
  DeckVersionWriteController,
  getDeckVersionWriteController,
  type PendingVersionWrite,
  type VersionCardPayload,
  versionWriteOutbox,
} from "./decksVersionWrites"
import { DeckVersionCacheRepository, isProvisionalVersionId } from "./deckVersionsCache"
import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { MAX_DECK_CARDS } from "../../../convex/lib/policy"
import { convexClientFor, makeConvexTest, type ConvexTestHarness } from "../../../test/convexTest"
import { MemoryStorage } from "../../../test/support/memoryStorage"

const deckId = "deck-1" as Id<"decks">
const versionId = "version-1" as Id<"deckVersions">
const pendingWrite = (): PendingVersionWrite => ({
  schemaVersion: 1,
  ownerId: "owner",
  deckId,
  versionId,
  operationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  expectedRevision: 0,
  cards: [{ name: "Sol Ring", quantity: 1 }],
  queuedAt: 1,
  attempts: 0,
})

const cachedRemoteCard = {
  _id: "card-remote" as Id<"deckCards">,
  _creationTime: 0,
  deckVersionId: versionId,
  name: "Sol Ring",
  quantity: 1,
}

const versionSnapshot = (revision: number) => ({
  deckId,
  versionId,
  revision,
  versionNumber: 1,
  name: "Main",
  note: "",
  fingerprint: `f${revision}`,
  cardCount: 1,
  cardQuantity: 1,
  deleted: false,
  updatedAt: revision,
})

const flush = () => new Promise(setImmediate)

async function parkFailure(
  action: PendingVersionWrite,
  reason: string,
  local: MemoryStorage,
  deploymentUrl?: string,
) {
  const outbox = versionWriteOutbox("owner", local, deploymentUrl, {
    send: () => Promise.reject(new Error(reason)),
    rejectReason: () => reason,
  })
  outbox.enqueue(action)
  const stop = outbox.start()
  await flush()
  stop()
}

const solRing = {
  name: "Sol Ring",
  quantity: 1,
  oracleId: "11111111-1111-4111-8111-111111111111",
  scryfallId: "22222222-2222-4222-8222-222222222222",
}

async function seedVersion(actor: ReturnType<ConvexTestHarness["withIdentity"]>, name: string) {
  const id = await actor.mutation(api.decks.create, { name, format: "commander" })
  await actor.mutation(api.decks.saveVersion, { deckId: id, cards: [solRing] })
  const page = await actor.query(api.decks.versionsPull, {
    deckId: id,
    paginationOpts: { numItems: 100, cursor: null },
  })
  return page.page[0]
}

describe("deck version card writes", () => {
  it("keeps pending and failed card writes inside their account and Convex deployment", async () => {
    const local = new MemoryStorage()
    const oldUrl = "https://old-deployment.convex.cloud"
    const action = pendingWrite()
    await parkFailure(action, "Rejected", local, oldUrl)
    versionWriteOutbox("owner", local, oldUrl).enqueue({
      ...action,
      operationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      cards: [{ name: "Kept offline", quantity: 3 }],
    })

    const reopened = () => versionWriteOutbox("owner", local, oldUrl).getState()
    expect(reopened().failures).toHaveLength(1)
    expect(reopened().pending).toMatchObject([{ cards: [{ name: "Kept offline" }] }])

    expect(versionWriteOutbox("someone-else", local).getState()).toMatchObject({
      pending: [],
      failures: [],
    })

    const mutation = jest.fn()
    const controller = new DeckVersionWriteController(
      { mutation } as unknown as ConvexReactClient,
      "owner",
      { storage: local, deploymentUrl: "https://new-deployment.convex.cloud" },
    )
    const stop = controller.start()
    await flush()
    expect(mutation).not.toHaveBeenCalled()
    expect(reopened().failures).toHaveLength(1)
    expect(reopened().pending).toMatchObject([{ cards: [{ name: "Kept offline" }] }])
    stop()
  })

  it("chains quick edits onto the in-flight revision while keeping each payload intact", async () => {
    const local = new MemoryStorage()
    const mutation = jest.fn().mockRejectedValue(new Error("connection stalled"))
    const controller = new DeckVersionWriteController(
      { mutation } as unknown as ConvexReactClient,
      "owner",
      { storage: local, now: () => 1 },
    )
    controller.update(deckId, versionId, [{ name: "Sol Ring", quantity: 2 }], 0)
    controller.update(deckId, versionId, [{ name: "Sol Ring", quantity: 5 }], 0)
    expect(controller.getSnapshot().pending.map((action) => action.expectedRevision)).toEqual([
      0, 1,
    ])
    expect(controller.getSnapshot().pending[0].cards[0].quantity).toBe(2)
    expect(controller.getSnapshot().pending[1].cards[0].quantity).toBe(5)
  })

  it("queues two offline saves of a max-size deck and parks both when the first conflicts", async () => {
    const fullDeck = (quantity: number) =>
      Array.from({ length: MAX_DECK_CARDS }, (_, index) => {
        const id = `${index.toString(16).padStart(8, "0")}-1a6c-4c0a-8d21-18f7d7350b68`
        return {
          game: "mtg",
          identityNamespace: "scryfall-oracle",
          cardId: id,
          oracleId: id,
          printingId: id,
          providerCardId: id,
          scryfallId: id,
          entryKind: "card",
          section: "main",
          board: "main" as const,
          name: `Card ${index}`,
          imageUrl: `https://cards.scryfall.io/normal/front/1/3/${id}.jpg?1783909041`,
          smallImageUrl: `https://cards.scryfall.io/small/front/1/3/${id}.jpg?1783909041`,
          quantity,
        }
      })
    expect(JSON.stringify(fullDeck(1)).length).toBeGreaterThan(128 * 1024)
    const local = new MemoryStorage()
    const client = {
      mutation: jest
        .fn()
        .mockResolvedValueOnce({ status: "conflict" as const, version: versionSnapshot(4) }),
    } as unknown as ConvexReactClient
    const controller = new DeckVersionWriteController(client, "owner", {
      storage: local,
      now: () => 1,
    })

    controller.update(deckId, versionId, fullDeck(1), 3)
    controller.update(deckId, versionId, fullDeck(2), 4)
    expect(controller.getSnapshot().pending.map((action) => action.cards[0].quantity)).toEqual([
      1, 2,
    ])

    const stop = controller.start()
    await flush()
    stop()
    expect(controller.getSnapshot()).toMatchObject({ pending: [], capacityBlocked: false })
    expect(controller.getSnapshot().failures.map((failure) => failure.reason)).toEqual([
      DECK_VERSION_CONFLICT_REASON,
      DECK_VERSION_QUEUE_CONFLICT_REASON,
    ])
  })

  it("keeps fixed revisions and the exact operation through an uncertain retry", async () => {
    const local = new MemoryStorage()
    const sent: object[] = []
    const client = {
      mutation: jest.fn(async (_reference, args) => {
        sent.push(args)
        if (sent.length === 1) throw new Error("connection lost after send")
        return { revision: 1 }
      }),
    } as unknown as ConvexReactClient
    const controller = new DeckVersionWriteController(client, "owner", { storage: local })
    const stop = controller.start()

    controller.update(deckId, versionId, [{ name: "Sol Ring", quantity: 2 }], 0)
    await flush()
    const pending = controller.getSnapshot().pending[0]
    expect(pending).toMatchObject({ expectedRevision: 0, attempts: 1 })

    await controller.drain()
    expect(sent).toHaveLength(2)
    expect(sent[1]).toEqual(sent[0])
    expect(controller.getSnapshot()).toMatchObject({ pending: [], failures: [] })
    stop()
  })

  it("parks a returned conflict and lets reapply replay against the reported revision", async () => {
    const local = new MemoryStorage()
    const cache = new DeckVersionCacheRepository("owner", local)
    const client = {
      mutation: jest
        .fn()
        .mockResolvedValueOnce({ status: "conflict" as const, version: versionSnapshot(4) })
        .mockResolvedValueOnce({ ...versionSnapshot(5), revision: 5 }),
    } as unknown as ConvexReactClient
    const controller = new DeckVersionWriteController(client, "owner", { storage: local })
    const stop = controller.start()

    controller.update(deckId, versionId, [{ name: "Sol Ring", quantity: 2 }], 3)
    await flush()
    expect(jest.mocked(client.mutation).mock.calls[0][1]).toMatchObject({ returnConflict: true })
    expect(controller.getSnapshot()).toMatchObject({
      pending: [],
      failures: [{ reason: DECK_VERSION_CONFLICT_REASON }],
    })
    expect(cache.loadVersions(deckId)).toMatchObject([{ versionId, revision: 4 }])
    expect(cache.loadCards(versionId)).toBeUndefined()

    const failedId = controller.getSnapshot().failures[0].action.operationId
    controller.reapplyFailure(failedId)
    await flush()
    expect(jest.mocked(client.mutation).mock.calls[1][1]).toMatchObject({
      deckId,
      versionId,
      expectedRevision: 4,
      cards: [{ name: "Sol Ring", quantity: 2 }],
    })
    expect(controller.getSnapshot()).toMatchObject({ pending: [], failures: [] })
    const cached = cache.loadCards(versionId)
    expect(cached).toMatchObject({ revision: 5 })
    stop()
  })

  it("recovers a guarded tail after restart by keeping mine with the latest payload", async () => {
    const local = new MemoryStorage()
    const cache = new DeckVersionCacheRepository("owner", local)
    cache.mergeVersions(deckId, [versionSnapshot(1)])
    const client = {
      mutation: jest
        .fn()
        .mockResolvedValueOnce({ status: "conflict" as const, version: versionSnapshot(1) })
        .mockResolvedValue({ ...versionSnapshot(2), revision: 2 }),
    } as unknown as ConvexReactClient
    const first = new DeckVersionWriteController(client, "owner", { storage: local, now: () => 1 })
    const stopFirst = first.start()
    first.update(deckId, versionId, [{ name: "Sol Ring", quantity: 2 }], 0)
    first.update(deckId, versionId, [{ name: "Sol Ring", quantity: 5 }], 1)
    await flush()
    stopFirst()
    expect(client.mutation).toHaveBeenCalledTimes(1)
    expect(first.getSnapshot()).toMatchObject({
      pending: [],
      failures: [
        { reason: DECK_VERSION_CONFLICT_REASON },
        { reason: DECK_VERSION_QUEUE_CONFLICT_REASON, action: { cards: [{ quantity: 5 }] } },
      ],
    })

    const restarted = new DeckVersionWriteController(client, "owner", { storage: local })
    const stopRestarted = restarted.start()
    expect(restarted.getSnapshot()).toMatchObject({
      pending: [],
      failures: [{ action: { expectedRevision: 0 } }, { action: { expectedRevision: 1 } }],
    })
    restarted.reapplyFailure(restarted.getSnapshot().failures[0].action.operationId)
    await flush()
    stopRestarted()
    const replayedCalls = jest.mocked(client.mutation).mock.calls
    expect(replayedCalls).toHaveLength(2)
    expect(replayedCalls[1][1]).toMatchObject({
      expectedRevision: 1,
      cards: [{ name: "Sol Ring", quantity: 5 }],
    })
    expect(restarted.getSnapshot()).toMatchObject({ pending: [], failures: [] })
    expect(cache.loadCards(versionId)).toMatchObject({ revision: 2 })
  })

  it("discards a rejected card edit without poisoning the confirmed cache", async () => {
    const local = new MemoryStorage()
    const cache = new DeckVersionCacheRepository("owner", local)
    cache.mergeVersions(deckId, [versionSnapshot(2)])
    cache.saveCards(versionId, 2, [cachedRemoteCard])
    const client = {
      mutation: jest
        .fn()
        .mockResolvedValueOnce({ status: "conflict" as const, version: versionSnapshot(3) }),
    } as unknown as ConvexReactClient
    const controller = new DeckVersionWriteController(client, "owner", { storage: local })
    controller.update(deckId, versionId, [{ name: "Sol Ring", quantity: 9 }], 2)
    const stop = controller.start()
    await flush()
    stop()

    const operationId = controller.getSnapshot().failures[0].action.operationId
    controller.discardFailure(operationId)
    expect(controller.getSnapshot()).toMatchObject({ pending: [], failures: [] })
    expect(cache.loadCards(versionId)).toMatchObject({ revision: 2 })
    expect(cache.loadVersions(deckId)).toMatchObject([{ versionId, revision: 3 }])
  })

  it("does not accept more edits while a card edit is rejected", async () => {
    const local = new MemoryStorage()
    await parkFailure(pendingWrite(), DECK_VERSION_CONFLICT_REASON, local)
    const controller = new DeckVersionWriteController(
      { mutation: jest.fn() } as unknown as ConvexReactClient,
      "owner",
      { storage: local },
    )
    expect(() => controller.update(deckId, versionId, [], 3)).toThrow(
      "Resolve the saved card edit before making another change",
    )
  })

  it("leaves no version row in the cache when the offline queue rejects a create", () => {
    const local = new MemoryStorage()
    const controller = new DeckVersionWriteController(
      { mutation: jest.fn() } as unknown as ConvexReactClient,
      "owner",
      { storage: local },
    )
    const pastQueueBudget = [{ ...cachedRemoteCard, name: "x".repeat(600 * 1024) }]
    expect(() => controller.createVersion(deckId, "Offline Draft", "", pastQueueBudget)).toThrow(
      /offline card queue is full/i,
    )
    expect(new DeckVersionCacheRepository("owner", local).loadVersions(deckId)).toEqual([])
    expect(controller.getSnapshot().pending).toEqual([])
  })

  it("lands queued card edits under the mapped server id when a created draft syncs", async () => {
    const local = new MemoryStorage()
    const serverVersionId = "server-1"
    const syncedResult = (
      revision: number,
      cards: readonly { name: string; quantity: number }[],
    ) => ({
      deckId,
      versionId: serverVersionId,
      revision,
      versionNumber: 2,
      name: "Offline Draft",
      note: "",
      fingerprint: "f" + revision,
      cardCount: cards.length,
      cardQuantity: cards.reduce((total, card) => total + card.quantity, 0),
      deleted: false,
      updatedAt: 2 + revision,
    })
    const client = {
      mutation: async (
        _reference: unknown,
        args: {
          name?: string
          cards?: readonly { name: string; quantity: number }[]
          expectedRevision?: number
        },
      ) =>
        args.expectedRevision === undefined
          ? syncedResult(1, args.cards ?? [])
          : syncedResult((args.expectedRevision ?? 0) + 1, args.cards ?? []),
    } as unknown as ConvexReactClient
    const cache = new DeckVersionCacheRepository("owner", local)
    const controller = new DeckVersionWriteController(client, "owner", { storage: local })
    const stop = controller.start()
    const provisionalId = controller.createVersion(deckId, "Offline Draft", "", [
      { name: "Sol Ring", quantity: 1 },
    ])
    controller.update(deckId, provisionalId, [{ name: "Kept offline", quantity: 3 }], 1)
    await flush()
    stop()

    expect(cache.mappedVersionId(provisionalId)).toBe(serverVersionId)
    expect(isProvisionalVersionId(provisionalId)).toBe(true)
    expect(cache.loadCards(provisionalId)).toBeUndefined()
    const confirmed = cache.loadCards(serverVersionId)
    expect(confirmed).toMatchObject({ revision: 2 })
    expect(confirmed?.cards).toEqual([{ name: "Kept offline", quantity: 3 }])
    const versions = cache.loadVersions(deckId)
    expect(versions.find((version) => version.versionId === serverVersionId)).toMatchObject({
      revision: 2,
      cardCount: 1,
    })
  })

  it("reapplies a conflicted tail after its offline create mapped to the server id", async () => {
    const local = new MemoryStorage()
    const serverVersionId = "server-1"
    const syncedResult = (revision: number) => ({
      deckId,
      versionId: serverVersionId,
      revision,
      versionNumber: 2,
      name: "Offline Draft",
      note: "",
      fingerprint: "f" + revision,
      cardCount: 1,
      cardQuantity: 3,
      deleted: false,
      updatedAt: 2 + revision,
    })
    const sent: Array<{ versionId?: string; expectedRevision?: number }> = []
    const client = {
      mutation: jest.fn(async (_reference: unknown, args: { expectedRevision?: number }) => {
        sent.push(args)
        if (sent.length === 1) return syncedResult(1)
        if (sent.length === 2) return { status: "conflict" as const, version: syncedResult(4) }
        return syncedResult(5)
      }),
    } as unknown as ConvexReactClient
    const cache = new DeckVersionCacheRepository("owner", local)
    const controller = new DeckVersionWriteController(client, "owner", { storage: local })
    const stop = controller.start()
    const provisionalId = controller.createVersion(deckId, "Offline Draft", "", [
      { name: "Sol Ring", quantity: 1 },
    ])
    controller.update(deckId, provisionalId, [{ name: "Kept offline", quantity: 3 }], 1)
    await flush()

    expect(cache.mappedVersionId(provisionalId)).toBe(serverVersionId)
    expect(controller.getSnapshot()).toMatchObject({
      pending: [],
      failures: [{ reason: DECK_VERSION_CONFLICT_REASON }],
    })

    const failedId = controller.getSnapshot().failures[0].action.operationId
    expect(() => controller.reapplyFailure(failedId)).not.toThrow()
    expect(controller.getSnapshot().pending[0]).toMatchObject({
      versionId: provisionalId,
      expectedRevision: 4,
    })
    await flush()

    expect(sent[2]).toMatchObject({ versionId: serverVersionId, expectedRevision: 4 })
    expect(controller.getSnapshot()).toMatchObject({ pending: [], failures: [] })
    expect(cache.loadCards(serverVersionId)).toMatchObject({ revision: 5 })
    stop()
  })

  it("keeps account-only queued writes pending and unreplayed across sessions", async () => {
    const local = new MemoryStorage()
    const mutation = jest
      .fn()
      .mockRejectedValue(new ConvexError({ code: "sync_owner_changed", message: "unauthorized" }))
    const controller = new DeckVersionWriteController(
      { mutation } as unknown as ConvexReactClient,
      "owner",
      { storage: local },
    )
    controller.update(deckId, versionId, [{ name: "Offline Draft", quantity: 1 }], 0)
    controller.renameVersion(deckId, versionId, { name: "Renamed" }, 1)
    controller.createVersion(deckId, "Offline Version", "", [{ name: "Sol Ring", quantity: 1 }])
    const stop = controller.start()
    await flush()
    stop()
    await controller.drain()
    expect(mutation).toHaveBeenCalledTimes(1)
    expect(controller.getSnapshot()).toMatchObject({
      pending: [{ cards: [{ name: "Offline Draft" }] }, { op: "create" }, { op: "rename" }],
      failures: [],
    })
    expect(versionWriteOutbox("other-owner", local).getState().pending).toEqual([])
  })

  it("replays the same persisted operation against the real backend after acknowledgement loss", async () => {
    const t = makeConvexTest()
    const actor = t.withIdentity({ subject: "owner" })
    await actor.mutation(api.users.syncCurrent, { displayName: "Owner" })
    const version = await seedVersion(actor, "Original")
    expect(isProvisionalVersionId(version.versionId)).toBe(false)
    const local = new MemoryStorage()
    let lost = true
    const client = {
      mutation: async (
        reference: typeof api.decks.syncVersionWrite,
        args: Parameters<typeof actor.mutation>[1],
      ) => {
        const result = await actor.mutation(reference, args)
        if (lost) {
          lost = false
          throw new Error("acknowledgement lost")
        }
        return result
      },
    } as unknown as ConvexReactClient
    const controller = new DeckVersionWriteController(client, "owner", { storage: local })
    const stop = controller.start()

    controller.update(
      version.deckId,
      version.versionId,
      [{ ...solRing, quantity: 4 }],
      version.revision,
    )
    await flush()
    const operationId = controller.getSnapshot().pending[0].operationId
    stop()

    const restarted = new DeckVersionWriteController(client, "owner", { storage: local })
    expect(restarted.getSnapshot().pending[0].operationId).toBe(operationId)
    const stopRestarted = restarted.start()
    await flush()
    stopRestarted()

    expect(restarted.getSnapshot().pending).toEqual([])
    const stored = await t.run(async (ctx) => ctx.db.get(version.versionId))
    expect(stored).toMatchObject({ syncRevision: version.revision + 1 })
    const cards = await t.run(async (ctx) =>
      ctx.db
        .query("deckCards")
        .withIndex("by_deck_version", (q) => q.eq("deckVersionId", version.versionId))
        .take(10),
    )
    for (const card of cards) expect(card).toMatchObject({ name: "Sol Ring", quantity: 4 })
    const cache = new DeckVersionCacheRepository("owner", local)
    const cached = cache.loadCards(version.versionId)
    expect(cached).toMatchObject({ revision: version.revision + 1 })
  })

  it("keeps the server revision on an actual no-op acknowledgement and rebases a queued tail", async () => {
    const t = makeConvexTest()
    const actor = t.withIdentity({ subject: "owner" })
    await actor.mutation(api.users.syncCurrent, { displayName: "Owner" })
    const version = await seedVersion(actor, "Original")
    const local = new MemoryStorage()
    const sent: unknown[] = []
    let releaseFirst: (() => void) | undefined
    const firstGate = new Promise((release) => {
      releaseFirst = release as () => void
    })
    const client = convexClientFor(actor, async (send, args) => {
      if (sent.length === 0) await firstGate
      sent.push(args)
      return send()
    })
    const controller = new DeckVersionWriteController(client, "owner", { storage: local })
    const stop = controller.start()
    controller.update(version.deckId, version.versionId, [solRing], version.revision)
    await flush()
    controller.update(
      version.deckId,
      version.versionId,
      [{ ...solRing, quantity: 7 }],
      version.revision + 1,
    )
    releaseFirst?.()
    await flush()
    await flush()
    await flush()
    stop()

    expect(controller.getSnapshot()).toMatchObject({ pending: [], failures: [] })
    expect(sent[0]).toMatchObject({ expectedRevision: version.revision })
    expect(sent[1]).toMatchObject({
      expectedRevision: version.revision,
      cards: [{ name: "Sol Ring", quantity: 7 }],
    })
    const stored = await t.run(async (ctx) => ctx.db.get(version.versionId))
    expect(stored).toMatchObject({ syncRevision: version.revision + 1 })
    const cache = new DeckVersionCacheRepository("owner", local)
    const cached = cache.loadCards(version.versionId)
    expect(cached).toMatchObject({ revision: version.revision + 1 })
  })

  it("drains from the shared controller after detail unmount while the session stays mounted", async () => {
    const client = {
      mutation: jest.fn().mockResolvedValue({ ...versionSnapshot(1), revision: 1 }),
      url: "http://localhost:3210",
      query: jest.fn(),
      watchQuery: jest.fn(),
    } as unknown as ConvexReactClient
    const controller = getDeckVersionWriteController(client, "lifetime-owner")
    const stopSession = controller.start()
    const stopDetail = controller.start()
    stopDetail()

    controller.update(deckId, versionId, [{ name: "After detail unmount", quantity: 3 }], 0)
    await flush()

    expect(client.mutation).toHaveBeenCalledTimes(1)
    expect(controller.getSnapshot()).toMatchObject({ pending: [], failures: [] })
    stopSession()
  })

  it("scopes default write controllers to the client's deployment URL", () => {
    const client = (url: string) =>
      ({
        url,
        mutation: jest.fn(),
        query: jest.fn(),
        watchQuery: jest.fn(),
      }) as unknown as ConvexReactClient
    const oldUrl = "http://localhost:3210"
    const controller = getDeckVersionWriteController(client(oldUrl), "factory-write-owner")
    controller.update(deckId, versionId, [{ name: "Offline cards", quantity: 1 }], 0)

    expect(controller.getSnapshot().pending).toHaveLength(1)
    expect(
      getDeckVersionWriteController(
        client("http://localhost:3211"),
        "factory-write-owner",
      ).getSnapshot().pending,
    ).toEqual([])
  })
  it("drops card fields the server doesn't know before syncing a queued write", async () => {
    const t = makeConvexTest()
    const actor = t.withIdentity({ subject: "owner" })
    await actor.mutation(api.users.syncCurrent, { displayName: "Owner" })
    const version = await seedVersion(actor, "Original")
    const local = new MemoryStorage()
    const cardFromAnotherBuild = { ...solRing, quantity: 4, foil: true }
    const controller = new DeckVersionWriteController(convexClientFor(actor), "owner", {
      storage: local,
    })
    const stop = controller.start()

    controller.update(version.deckId, version.versionId, [cardFromAnotherBuild], version.revision)
    await flush()
    await flush()
    stop()

    expect(controller.getSnapshot()).toMatchObject({ pending: [], failures: [] })
    const cards = await t.run(async (ctx) =>
      ctx.db
        .query("deckCards")
        .withIndex("by_deck_version", (q) => q.eq("deckVersionId", version.versionId))
        .take(10),
    )
    expect(cards).toHaveLength(1)
    expect(cards[0]).toMatchObject({ name: "Sol Ring", quantity: 4 })
    expect(cards[0]).not.toHaveProperty("foil")
  })

  it("fails a write the server validator rejects and keeps draining the writes behind it", async () => {
    const t = makeConvexTest()
    const actor = t.withIdentity({ subject: "owner" })
    await actor.mutation(api.users.syncCurrent, { displayName: "Owner" })
    const rejected = await seedVersion(actor, "Rejected")
    const later = await seedVersion(actor, "Later")
    const local = new MemoryStorage()
    const boardFromNewerBuild = { ...solRing, board: "maybeboard" } as unknown as VersionCardPayload
    const controller = new DeckVersionWriteController(convexClientFor(actor), "owner", {
      storage: local,
    })
    const stop = controller.start()

    controller.update(rejected.deckId, rejected.versionId, [boardFromNewerBuild], rejected.revision)
    controller.update(later.deckId, later.versionId, [{ ...solRing, quantity: 2 }], later.revision)
    await flush()
    await flush()
    await flush()
    stop()

    expect(controller.getSnapshot()).toMatchObject({
      pending: [],
      failures: [
        {
          reason: DECK_VERSION_REJECTED_REASON,
          action: { versionId: rejected.versionId },
        },
      ],
    })
    const stored = await t.run(async (ctx) => ctx.db.get(later.versionId))
    expect(stored).toMatchObject({ syncRevision: later.revision + 1 })
  })

  it("migrates pending scan lost cards when a provisional version receives its server id", async () => {
    const local = new MemoryStorage()
    const serverVersionId = "version-server-migrated" as Id<"deckVersions">
    const scope = scopedOwnerId("owner")
    const client = {
      mutation: jest.fn(async () => ({
        deckId,
        versionId: serverVersionId,
        versionNumber: 2,
        name: "Offline Draft",
        note: "",
        revision: 1,
        cardCount: 1,
        cardQuantity: 1,
        updatedAt: 100,
      })),
    } as unknown as ConvexReactClient
    const controller = new DeckVersionWriteController(client, "owner", { storage: local })
    const provisionalId = controller.createVersion(deckId, "Offline Draft", "", [
      { name: "Sol Ring", quantity: 1 },
    ])
    const provisionalKey = `synced:${deckId}:${provisionalId}`
    const serverKey = `synced:${deckId}:${serverVersionId}`
    saveUnresolvedLostCards(provisionalKey, [{ name: "Lightning Bolt", quantity: 1 }], scope)

    const stop = controller.start()
    await flush()
    stop()

    expect(loadUnresolvedLostCards(provisionalKey, scope)).toEqual({
      ok: true,
      cards: [{ name: "Lightning Bolt", quantity: 1 }],
    })
    expect(loadUnresolvedLostCards(serverKey, scope)).toEqual({
      ok: true,
      cards: [{ name: "Lightning Bolt", quantity: 1 }],
    })
    saveUnresolvedLostCards(
      provisionalKey,
      [
        { name: "Lightning Bolt", quantity: 1 },
        { name: "Counterspell", quantity: 1 },
      ],
      scope,
    )
    expect(loadUnresolvedLostCards(serverKey, scope)).toEqual({
      ok: true,
      cards: [
        { name: "Lightning Bolt", quantity: 1 },
        { name: "Counterspell", quantity: 1 },
      ],
    })
    saveUnresolvedLostCards(serverKey, [], scope)
  })

  it("keeps durable source lost cards when migration write fails and retries idempotently", () => {
    const scope = scopedOwnerId("owner-retry")
    const fromKey = `synced:${deckId}:local:provisional-fail`
    const toKey = `synced:${deckId}:server-retry-dest`
    saveUnresolvedLostCards(fromKey, [{ name: "Path to Exile", quantity: 1 }], scope)

    const realSave = storage.saveString
    const spy = jest.spyOn(storage, "saveString").mockImplementation((key, value) => {
      if (key.includes(toKey)) return false
      return realSave(key, value)
    })
    try {
      migrateUnresolvedLostCards(fromKey, toKey, scope)
      expect(loadUnresolvedLostCards(toKey, scope)).toEqual({
        ok: true,
        cards: [{ name: "Path to Exile", quantity: 1 }],
      })
      expect(loadUnresolvedLostCards(toKey, scope)).toEqual({
        ok: true,
        cards: [{ name: "Path to Exile", quantity: 1 }],
      })
    } finally {
      spy.mockRestore()
    }

    expect(loadUnresolvedLostCards(toKey, scope)).toEqual({
      ok: true,
      cards: [{ name: "Path to Exile", quantity: 1 }],
    })
    expect(storage.loadString(`deckScan.lostCards.${scope}.${fromKey}`)).toBeNull()
    saveUnresolvedLostCards(toKey, [], scope)
  })

  it("preserves both pre-existing failed target fallback cards and pending source cards across recovery", () => {
    const scope = scopedOwnerId("owner-target-fallback")
    const fromKey = `synced:${deckId}:local:provisional-merge`
    const toKey = `synced:${deckId}:server-merge-dest`
    saveUnresolvedLostCards(fromKey, [{ name: "Swords to Plowshares", quantity: 1 }], scope)

    const realSave = storage.saveString
    const spy = jest.spyOn(storage, "saveString").mockImplementation((key, value) => {
      if (key.includes(toKey)) return false
      return realSave(key, value)
    })
    try {
      expect(saveUnresolvedLostCards(toKey, [{ name: "Brainstorm", quantity: 1 }], scope)).toBe(
        false,
      )
      migrateUnresolvedLostCards(fromKey, toKey, scope)
      expect(loadUnresolvedLostCards(toKey, scope)).toEqual({
        ok: true,
        cards: [
          { name: "Brainstorm", quantity: 1 },
          { name: "Swords to Plowshares", quantity: 1 },
        ],
      })
    } finally {
      spy.mockRestore()
    }

    expect(loadUnresolvedLostCards(toKey, scope)).toEqual({
      ok: true,
      cards: [
        { name: "Brainstorm", quantity: 1 },
        { name: "Swords to Plowshares", quantity: 1 },
      ],
    })
    expect(storage.loadString(`deckScan.lostCards.${scope}.${fromKey}`)).toBeNull()
    saveUnresolvedLostCards(toKey, [], scope)
  })

  it("does not duplicate source cards after a failed target save while still merging newer sources", () => {
    const scope = scopedOwnerId("owner-no-dup-source")
    const source1 = `synced:${deckId}:local:provisional-s1`
    const source2 = `synced:${deckId}:local:provisional-s2`
    const toKey = `synced:${deckId}:server-no-dup-dest`
    saveUnresolvedLostCards(source1, [{ name: "Counterspell", quantity: 1 }], scope)

    const realSave = storage.saveString
    const spy = jest.spyOn(storage, "saveString").mockImplementation((key, value) => {
      if (key.includes(toKey)) return false
      return realSave(key, value)
    })
    try {
      migrateUnresolvedLostCards(source1, toKey, scope)
      const firstLoaded = loadUnresolvedLostCards(toKey, scope)
      expect(firstLoaded).toEqual({
        ok: true,
        cards: [{ name: "Counterspell", quantity: 1 }],
      })

      expect(saveUnresolvedLostCards(toKey, firstLoaded.ok ? firstLoaded.cards : [], scope)).toBe(
        false,
      )
      expect(loadUnresolvedLostCards(toKey, scope)).toEqual({
        ok: true,
        cards: [{ name: "Counterspell", quantity: 1 }],
      })
      expect(storage.loadString(`deckScan.lostCards.${scope}.${source1}`)).not.toBeNull()

      saveUnresolvedLostCards(source2, [{ name: "Ponder", quantity: 1 }], scope)
      migrateUnresolvedLostCards(source2, toKey, scope)
      expect(loadUnresolvedLostCards(toKey, scope)).toEqual({
        ok: true,
        cards: [
          { name: "Counterspell", quantity: 1 },
          { name: "Ponder", quantity: 1 },
        ],
      })
    } finally {
      spy.mockRestore()
    }

    expect(loadUnresolvedLostCards(toKey, scope)).toEqual({
      ok: true,
      cards: [
        { name: "Counterspell", quantity: 1 },
        { name: "Ponder", quantity: 1 },
      ],
    })
    expect(storage.loadString(`deckScan.lostCards.${scope}.${source1}`)).toBeNull()
    expect(storage.loadString(`deckScan.lostCards.${scope}.${source2}`)).toBeNull()
    saveUnresolvedLostCards(toKey, [], scope)
  })

  it("does not duplicate cards on replayed migration, preserves unread destination on read failure, and supports cross-scope migration", () => {
    const scope = scopedOwnerId("owner-replay-and-read-fail")
    const sourceReplay = `synced:${deckId}:local:provisional-replay`
    const targetReplay = `synced:${deckId}:server-replay-dest`
    saveUnresolvedLostCards(sourceReplay, [{ name: "Dark Ritual", quantity: 1 }], scope)

    const realSave = storage.saveString
    const saveSpy = jest.spyOn(storage, "saveString").mockImplementation((key, value) => {
      if (key.includes(targetReplay)) return false
      return realSave(key, value)
    })
    try {
      migrateUnresolvedLostCards(sourceReplay, targetReplay, scope)
      const loaded = loadUnresolvedLostCards(targetReplay, scope)
      expect(loaded).toEqual({
        ok: true,
        cards: [{ name: "Dark Ritual", quantity: 1 }],
      })
      expect(saveUnresolvedLostCards(targetReplay, loaded.ok ? loaded.cards : [], scope)).toBe(
        false,
      )
    } finally {
      saveSpy.mockRestore()
    }
    migrateUnresolvedLostCards(sourceReplay, targetReplay, scope)
    expect(loadUnresolvedLostCards(targetReplay, scope)).toEqual({
      ok: true,
      cards: [{ name: "Dark Ritual", quantity: 1 }],
    })
    saveUnresolvedLostCards(targetReplay, [], scope)

    const sourceReadFail = `synced:${deckId}:local:provisional-read-fail`
    const targetReadFail = `synced:${deckId}:server-read-fail-dest`
    saveUnresolvedLostCards(targetReadFail, [{ name: "Brainstorm", quantity: 1 }], scope)
    saveUnresolvedLostCards(sourceReadFail, [{ name: "Swords to Plowshares", quantity: 1 }], scope)

    const realGet = storage.storage.getString.bind(storage.storage)
    const getSpy = jest.spyOn(storage.storage, "getString").mockImplementation((key) => {
      if (key.includes(targetReadFail)) throw new Error("read failure")
      return realGet(key)
    })
    try {
      migrateUnresolvedLostCards(sourceReadFail, targetReadFail, scope)
      expect(loadUnresolvedLostCards(targetReadFail, scope)).toEqual({ ok: false })
      expect(appendUnresolvedLostCards(targetReadFail, [{ name: "Opt", quantity: 1 }], scope)).toBe(
        false,
      )
    } finally {
      getSpy.mockRestore()
    }

    expect(loadUnresolvedLostCards(targetReadFail, scope)).toEqual({
      ok: true,
      cards: [
        { name: "Brainstorm", quantity: 1 },
        { name: "Opt", quantity: 1 },
        { name: "Swords to Plowshares", quantity: 1 },
      ],
    })
    saveUnresolvedLostCards(targetReadFail, [], scope)

    const guestKey = `guest:local-guest-1:v1`
    const syncedKey = `synced:${deckId}:server-from-guest`
    saveUnresolvedLostCards(guestKey, [{ name: "Fatal Push", quantity: 1 }], LOCAL_COLLECTION_SCOPE)
    expect(migrateUnresolvedLostCards(guestKey, syncedKey, scope, LOCAL_COLLECTION_SCOPE)).toBe(
      true,
    )
    expect(loadUnresolvedLostCards(syncedKey, scope)).toEqual({
      ok: true,
      cards: [{ name: "Fatal Push", quantity: 1 }],
    })
    expect(loadUnresolvedLostCards(guestKey, LOCAL_COLLECTION_SCOPE)).toEqual({
      ok: true,
      cards: [],
    })
    saveUnresolvedLostCards(syncedKey, [], scope)

    const sourceQueued = `synced:${deckId}:local:provisional-src-queue`
    const targetQueued = `synced:${deckId}:server-src-queue-dest`
    saveUnresolvedLostCards(sourceQueued, [{ name: "Lightning Bolt", quantity: 1 }], scope)
    const getSpySrc = jest.spyOn(storage.storage, "getString").mockImplementation((key) => {
      if (key.includes(sourceQueued)) throw new Error("source read failure")
      return realGet(key)
    })
    try {
      expect(appendUnresolvedLostCards(sourceQueued, [{ name: "Opt", quantity: 1 }], scope)).toBe(
        false,
      )
    } finally {
      getSpySrc.mockRestore()
    }
    expect(migrateUnresolvedLostCards(sourceQueued, targetQueued, scope)).toBe(true)
    expect(loadUnresolvedLostCards(targetQueued, scope)).toEqual({
      ok: true,
      cards: [
        { name: "Lightning Bolt", quantity: 1 },
        { name: "Opt", quantity: 1 },
      ],
    })
    saveUnresolvedLostCards(targetQueued, [], scope)

    const crossGuest = `guest:local-guest-retry:v1`
    const crossSynced = `synced:${deckId}:server-cross-retry`
    saveUnresolvedLostCards(
      crossGuest,
      [{ name: "Thoughtseize", quantity: 1 }],
      LOCAL_COLLECTION_SCOPE,
    )
    const crossSaveSpy = jest.spyOn(storage, "saveString").mockImplementation((key, value) => {
      if (key.includes(crossSynced)) return false
      return realSave(key, value)
    })
    try {
      expect(
        migrateUnresolvedLostCards(crossGuest, crossSynced, scope, LOCAL_COLLECTION_SCOPE),
      ).toBe(false)
      expect(
        migrateUnresolvedLostCards(crossGuest, crossSynced, scope, LOCAL_COLLECTION_SCOPE),
      ).toBe(false)
    } finally {
      crossSaveSpy.mockRestore()
    }
    expect(migrateUnresolvedLostCards(crossGuest, crossSynced, scope, LOCAL_COLLECTION_SCOPE)).toBe(
      true,
    )
    expect(loadUnresolvedLostCards(crossSynced, scope)).toEqual({
      ok: true,
      cards: [{ name: "Thoughtseize", quantity: 1 }],
    })
    expect(loadUnresolvedLostCards(crossGuest, LOCAL_COLLECTION_SCOPE)).toEqual({
      ok: true,
      cards: [],
    })
    saveUnresolvedLostCards(crossSynced, [], scope)
  })
})
