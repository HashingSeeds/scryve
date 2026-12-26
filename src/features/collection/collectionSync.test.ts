import type { FunctionReference } from "convex/server"
import { ConvexError } from "convex/values"

import type { ClaimDecision } from "./collectionClaim"
import type { SyncClient } from "./collectionSync"
import { api } from "../../../convex/_generated/api"
import { type ConvexTestHarness, makeConvexTest, signedIn } from "../../../test/convexTest"

type Actor = ReturnType<ConvexTestHarness["withIdentity"]>
type Query = FunctionReference<"query">
type Mutation = FunctionReference<"mutation">

interface Device {
  claim: typeof import("./collectionClaim")
  store: typeof import("./collectionStore")
  outbox: typeof import("./collectionOutbox")
  sync: typeof import("./collectionSync")
  row: typeof import("./CollectionEntryRow")
  catalogDb: typeof import("@/storage/catalogDb").catalogDb
  localCardDb: typeof import("@/storage/localDb").localCardDb
  values: typeof import("convex/values")
}

function newDevice(): Device {
  let device: Device | undefined
  jest.isolateModules(() => {
    device = {
      claim: require("./collectionClaim"),
      store: require("./collectionStore"),
      outbox: require("./collectionOutbox"),
      sync: require("./collectionSync"),
      row: require("./CollectionEntryRow"),
      catalogDb: require("@/storage/catalogDb").catalogDb,
      localCardDb: require("@/storage/localDb").localCardDb,
      values: require("convex/values"),
    }
  })
  if (!device) throw new Error("device did not load")
  return device
}

const solRing = {
  game: "mtg",
  cardId: "oracle-sol",
  printingId: "fdn-259",
  name: "Sol Ring",
  setCode: "FDN",
  collectorNumber: "259",
}
const bolt = { ...solRing, cardId: "oracle-bolt", printingId: "2xm-141", name: "Lightning Bolt" }

async function backend() {
  const t = makeConvexTest()
  const watchers = new Set<() => Promise<void>>()
  const refresh = async () => {
    await Promise.all([...watchers].map((watcher) => watcher()))
  }

  async function account(subject: string) {
    const actor = await signedIn(t, subject)
    const setPro = (enabled: boolean) =>
      t.run(async (ctx) => {
        const existing = await ctx.db
          .query("userEntitlements")
          .withIndex("by_user_and_feature", (q) =>
            q.eq("userId", actor.userId).eq("feature", "pro_decks_limit"),
          )
          .unique()
        if (existing) await ctx.db.patch(existing._id, { enabled })
        else
          await ctx.db.insert("userEntitlements", {
            userId: actor.userId,
            feature: "pro_decks_limit",
            enabled,
            source: "test",
            updatedAt: 0,
          })
      })
    await setPro(true)
    const records = async () =>
      (
        await actor.query(api.sync.changesSince, {
          expectedOwnerId: subject,
          since: 0,
          paginationOpts: { numItems: 500, cursor: null },
        })
      ).page
    return { subject, actor, setPro, records }
  }

  function connect(signedInAs: Actor, device: Device) {
    // why: each device loads its own convex/values, so the backend's ConvexError is rebuilt as the device's own or its error codes read as unknown.
    const rethrow = (error: unknown): never => {
      throw error instanceof ConvexError ? new device.values.ConvexError(error.data) : error
    }
    const connection = {
      actor: signedInAs,
      mutations: 0,
      watching: true,
      beforeMutation: () => {},
      client: {
        query: (reference: Query, args: Record<string, unknown>) =>
          connection.actor.query(reference, args).catch(rethrow),
        mutation: async (reference: Mutation, args: Record<string, unknown>) => {
          connection.mutations += 1
          connection.beforeMutation()
          try {
            return await connection.actor.mutation(reference, args).catch(rethrow)
          } finally {
            await refresh()
          }
        },
        watchQuery: (reference: Query, args: Record<string, unknown>) => {
          let result: { value?: unknown; error?: unknown } = {}
          const listeners = new Set<() => void>()
          const watcher = async () => {
            if (!connection.watching) return
            try {
              result = { value: await connection.actor.query(reference, args).catch(rethrow) }
            } catch (error) {
              result = { error }
            }
            for (const listener of listeners) listener()
          }
          watchers.add(watcher)
          void watcher()
          return {
            onUpdate: (listener: () => void) => {
              listeners.add(listener)
              return () => {
                listeners.delete(listener)
                watchers.delete(watcher)
              }
            },
            localQueryResult: () => {
              if (result.error) throw result.error
              return result.value
            },
          }
        },
      } as unknown as SyncClient,
    }
    return connection
  }

  return { account, connect, refresh }
}

// why: switches to the account's collection scope, answers the claim prompt the way a player would, then syncs as the session does.
function startSync(
  device: Device,
  client: SyncClient,
  subject: string,
  scope: string,
  decision: ClaimDecision = "add",
) {
  device.store.setCollectionScope(scope)
  let stop: (() => void) | undefined
  device.claim.offerCollectionClaim(scope, () => {
    stop = device.sync.startCollectionSync(client, subject, scope)
  })
  const claim = device.claim.currentCollectionClaim()
  if (claim) device.claim.decideCollectionClaim(claim, decision)
  return () => stop?.()
}

const settle = async () => {
  for (let tick = 0; tick < 10; tick += 1) await jest.advanceTimersByTimeAsync(1_000)
}

const shelf = (device: Device) => ({
  binders: device.store
    .listBinders()
    .map(({ id, name }) => ({ id, name }))
    .sort((left, right) => left.id.localeCompare(right.id)),
  entries: device.store
    .listCollectionEntries()
    .map(({ id, name, quantity, binderId }) => ({ id, name, quantity, binderId }))
    .sort((left, right) => left.id.localeCompare(right.id)),
})

// why: compiling the device modules on a cold cache takes seconds, past the first test's timeout.
beforeAll(() => {
  newDevice()
}, 30_000)

beforeEach(() => {
  jest.useFakeTimers({ now: 1_000_000 })
})

afterEach(() => {
  jest.useRealTimers()
})

describe("collection sync", () => {
  it("uploads each device's existing collection on first sync and converges both", async () => {
    const server = await backend()
    const owner = await server.account("owner-a")

    const phone = newDevice()
    const binder = phone.store.createBinder({ kind: "binder", name: "Trade binder", game: "mtg" })
    phone.store.addCollectionCard({ ...solRing, binderId: binder.id })
    const gone = phone.store.addCollectionCard(bolt)
    phone.store.removeCollectionEntry(gone.id)
    expect(phone.outbox.pendingSyncRecords("scope-a", 10)).toEqual([])

    const phoneLink = server.connect(owner.actor, phone)
    startSync(phone, phoneLink.client, owner.subject, "scope-a")
    await settle()
    // why: the removed card never reached the account, so its tombstone stays home.
    expect((await owner.records()).map((record) => record.type).sort()).toEqual([
      "binder",
      "collectionEntry",
    ])

    const tablet = newDevice()
    tablet.store.addCollectionCard({ ...bolt, quantity: 2 })
    startSync(tablet, server.connect(owner.actor, tablet).client, owner.subject, "scope-a")
    await settle()

    expect(shelf(tablet)).toEqual(shelf(phone))
    expect(
      shelf(phone)
        .entries.map((entry) => entry.name)
        .sort(),
    ).toEqual(["Lightning Bolt", "Sol Ring"])
  })

  it("uploads a first collection larger than one page without missing a card", async () => {
    const server = await backend()
    const owner = await server.account("owner-a")
    const phone = newDevice()
    phone.store.setCollectionScope("scope-a")
    phone.store.addCollectionCards(
      Array.from({ length: 1_100 }, (_, index) => ({ ...bolt, printingId: `bolt-${index}` })),
    )
    startSync(phone, server.connect(owner.actor, phone).client, owner.subject, "scope-a")
    await settle()

    const head = await owner.actor.query(api.sync.head, { expectedOwnerId: owner.subject })
    expect(head).toBe(3)
    expect(phone.outbox.pendingSyncRecords("scope-a", 10)).toEqual([])
    const tablet = newDevice()
    startSync(tablet, server.connect(owner.actor, tablet).client, owner.subject, "scope-a")
    await settle()
    expect(shelf(tablet)).toEqual(shelf(phone))
    expect(shelf(tablet).entries).toHaveLength(1_100)
  })

  it("resumes a first download cut short instead of starting over", async () => {
    const server = await backend()
    const owner = await server.account("owner-a")
    const card = { ...bolt, finish: "nonfoil", condition: "NM", language: "en", quantity: 1 }
    for (const [push, size] of [500, 500, 1].entries())
      await owner.actor.mutation(api.sync.push, {
        expectedOwnerId: owner.subject,
        records: Array.from({ length: size }, (_, index) => ({
          ...card,
          type: "collectionEntry" as const,
          id: `${push}-${index}`,
          createdAt: 1,
          updatedAt: 1,
        })),
      })

    const tablet = newDevice()
    const own = tablet.store.addCollectionCard(solRing)
    const link = server.connect(owner.actor, tablet)
    const pulls: number[] = []
    const query = link.client.query.bind(link.client)
    link.client.query = ((reference: Query, args: { since: number }) => {
      pulls.push(args.since)
      if (pulls.length === 3) stop()
      return query(reference, args as never)
    }) as unknown as SyncClient["query"]
    const stop = startSync(tablet, link.client, owner.subject, "scope-a")
    await settle()
    expect(tablet.outbox.readSyncState("scope-a")).toMatchObject({ cursor: 0, uploaded: false })

    startSync(tablet, link.client, owner.subject, "scope-a")
    await settle()
    expect(pulls.slice(0, 3)).toEqual([0, 0, 0])
    expect(Math.min(...pulls.slice(3))).toBeGreaterThan(0)
    const { entries } = shelf(tablet)
    expect(entries).toHaveLength(1_002)
    expect(entries.map(({ id }) => id)).toContain(own.id)
    const head = await owner.actor.query(api.sync.head, { expectedOwnerId: owner.subject })
    expect(head).toBe(4)
  })

  it("sends a card deleted before the first sync when the account still has it", async () => {
    const server = await backend()
    const owner = await server.account("owner-a")
    const phone = newDevice()
    const card = phone.store.addCollectionCard(bolt)
    startSync(phone, server.connect(owner.actor, phone).client, owner.subject, "scope-a")
    await settle()

    const tablet = newDevice()
    tablet.store.setCollectionScope("scope-a")
    tablet.localCardDb.upsertCollectionEntry(
      { ...phone.store.listCollectionEntries()[0], updatedAt: 2_000_000, deletedAt: 2_000_000 },
      "scope-a",
    )
    startSync(tablet, server.connect(owner.actor, tablet).client, owner.subject, "scope-a")
    await settle()
    expect(shelf(tablet).entries).toEqual([])
    expect(shelf(phone).entries.map(({ id }) => id)).not.toContain(card.id)
  })

  it("pushes edits and deletes in one batch, and the newest edit wins everywhere", async () => {
    const server = await backend()
    const owner = await server.account("owner-a")
    const phone = newDevice()
    const tablet = newDevice()
    const box = phone.store.createBinder({ kind: "binder", name: "Box", game: "mtg" })
    const ring = phone.store.addCollectionCard({ ...solRing, binderId: box.id })
    const kept = phone.store.addCollectionCard(bolt)
    const phoneLink = server.connect(owner.actor, phone)
    startSync(phone, phoneLink.client, owner.subject, "scope-a")
    await settle()
    startSync(tablet, server.connect(owner.actor, tablet).client, owner.subject, "scope-a")
    await settle()
    expect(shelf(tablet)).toEqual(shelf(phone))

    const now = Date.now()
    const before = phoneLink.mutations
    phone.store.updateCollectionEntry(ring.id, { quantity: 3 }, now + 10)
    phone.store.removeCollectionEntry(kept.id, now + 10)
    tablet.store.updateCollectionEntry(ring.id, { quantity: 5 }, now + 20)
    tablet.store.deleteBinderKeepingCards(box.id, undefined, now + 20)
    await settle()

    expect(phoneLink.mutations - before).toBe(1)
    expect(shelf(phone)).toEqual(shelf(tablet))
    expect(shelf(phone)).toEqual({
      binders: [],
      entries: [{ id: ring.id, name: "Sol Ring", quantity: 5, binderId: undefined }],
    })
  })

  it("still pulls another device's write after its own push is wholly rejected", async () => {
    const server = await backend()
    const owner = await server.account("owner-a")
    const phone = newDevice()
    const tablet = newDevice()
    const ring = phone.store.addCollectionCard(solRing)
    const phoneLink = server.connect(owner.actor, phone)
    startSync(phone, phoneLink.client, owner.subject, "scope-a")
    await settle()
    startSync(tablet, server.connect(owner.actor, tablet).client, owner.subject, "scope-a")
    await settle()

    phoneLink.watching = false
    const now = Date.now()
    tablet.store.updateCollectionEntry(ring.id, { quantity: 5 }, now)
    const added = tablet.store.addCollectionCard({ ...bolt, now })
    await settle()
    phone.store.updateCollectionEntry(ring.id, { quantity: 2 }, now - 1_000)
    await settle()
    phoneLink.watching = true
    await server.refresh()
    await settle()

    expect(shelf(phone)).toEqual(shelf(tablet))
    expect(phone.store.getCollectionEntry(added.id)).toBeDefined()
  })

  it("isolates collections and outboxes across accounts, and preserves offline edits until the original account returns", async () => {
    const server = await backend()
    const first = await server.account("owner-a")
    const second = await server.account("owner-b")
    const phone = newDevice()
    const ring = phone.store.addCollectionCard(solRing)
    const link = server.connect(first.actor, phone)
    const stopFirst = startSync(phone, link.client, first.subject, "scope-a")
    await settle()

    link.beforeMutation = () => {
      link.actor = second.actor
    }
    phone.store.updateCollectionEntry(ring.id, { quantity: 4 })
    await settle()

    expect(link.mutations).toBe(2)
    expect(await second.records()).toEqual([])
    expect(phone.outbox.pendingSyncRecords("scope-a", 10)).toMatchObject([
      { id: ring.id, quantity: 4 },
    ])

    stopFirst()
    phone.store.setCollectionScope(phone.store.LOCAL_COLLECTION_SCOPE)
    expect(shelf(phone).entries).toEqual([])
    phone.store.addCollectionCard({ ...bolt, quantity: 2 })
    expect(phone.outbox.pendingSyncRecords("scope-a", 10)).toHaveLength(1)

    link.beforeMutation = () => {}
    const stopSecond = startSync(phone, link.client, second.subject, "scope-b", "keep")
    await settle()
    expect(shelf(phone).entries).toEqual([])
    expect(link.mutations).toBe(2)
    expect(await second.records()).toEqual([])
    expect(phone.outbox.pendingSyncRecords("scope-a", 10)).toMatchObject([
      { id: ring.id, quantity: 4 },
    ])

    stopSecond()
    link.actor = first.actor
    startSync(phone, link.client, first.subject, "scope-a")
    await settle()
    // why: the prompt asks again on return and Add adopts the signed-out card without resetting the cursor.
    expect(await first.records()).toMatchObject([
      { id: ring.id, quantity: 4 },
      { name: "Lightning Bolt", quantity: 2 },
    ])
    expect(shelf(phone).entries).toMatchObject([
      { id: ring.id, quantity: 4 },
      { name: "Lightning Bolt", quantity: 2 },
    ])

    phone.store.setCollectionScope(phone.store.LOCAL_COLLECTION_SCOPE)
    expect(shelf(phone).entries).toEqual([])
  })

  it("uploads a free account's existing scoped cards without prompting once it upgrades to Pro", async () => {
    const server = await backend()
    const owner = await server.account("owner-a")
    const phone = newDevice()
    phone.store.setCollectionScope("scope-a")
    const ring = phone.store.addCollectionCard(solRing)
    expect(phone.outbox.pendingSyncRecords("scope-a", 10)).toEqual([])

    const link = server.connect(owner.actor, phone)
    phone.claim.offerCollectionClaim("scope-a", () => {
      phone.sync.startCollectionSync(link.client, owner.subject, "scope-a")
    })
    expect(phone.claim.currentCollectionClaim()).toBeUndefined()
    await settle()

    expect(await owner.records()).toMatchObject([{ id: ring.id, name: "Sol Ring", quantity: 1 }])
  })

  it("keeps a record too large to sync on the device without holding up the rest", async () => {
    const server = await backend()
    const owner = await server.account("owner-a")
    const phone = newDevice()
    const link = server.connect(owner.actor, phone)
    startSync(phone, link.client, owner.subject, "scope-a")
    await settle()

    const long = phone.store.addCollectionCard({ ...solRing, notes: "x".repeat(5_000) })
    const box = phone.store.createBinder({ kind: "binder", name: "x".repeat(5_000), game: "mtg" })
    const plain = phone.store.addCollectionCard(bolt)
    await settle()

    expect(link.mutations).toBe(1)
    expect((await owner.records()).map((record) => record.id)).toEqual([plain.id])
    expect(phone.store.getCollectionEntry(long.id)).toBeDefined()

    phone.store.renameBinder(box.id, "Box")
    await settle()
    expect(await owner.records()).toMatchObject([{ id: plain.id }, { id: box.id, name: "Box" }])
    expect(phone.outbox.pendingSyncRecords("scope-a", 10)).toEqual([])
  })

  it("keeps another device's rename when a card is scanned into the place offline", async () => {
    const server = await backend()
    const owner = await server.account("owner-a")
    const phone = newDevice()
    const tablet = newDevice()
    startSync(phone, server.connect(owner.actor, phone).client, owner.subject, "scope-a")
    await settle()
    const box = phone.store.createBinder({ kind: "binder", name: "Box", game: "mtg" })
    await settle()
    const tabletLink = server.connect(owner.actor, tablet)
    startSync(tablet, tabletLink.client, owner.subject, "scope-a")
    await settle()

    tabletLink.watching = false
    phone.store.renameBinder(box.id, "Trade box")
    await settle()
    tablet.store.addCollectionCard({ ...solRing, binderId: box.id })
    await settle()
    tabletLink.watching = true
    await server.refresh()
    await settle()

    expect(shelf(tablet)).toEqual(shelf(phone))
    expect(shelf(phone).binders).toEqual([{ id: box.id, name: "Trade box" }])
  })

  it("stops when Pro lapses, keeps the cards, and catches up when Pro returns", async () => {
    const server = await backend()
    const owner = await server.account("owner-a")
    const phone = newDevice()
    const ring = phone.store.addCollectionCard(solRing)
    const link = server.connect(owner.actor, phone)
    startSync(phone, link.client, owner.subject, "scope-a")
    await settle()

    await owner.setPro(false)
    await server.refresh()
    phone.store.updateCollectionEntry(ring.id, { quantity: 2 })
    await settle()
    expect(link.mutations).toBe(1)
    expect(phone.store.listCollectionEntries()).toMatchObject([{ id: ring.id, quantity: 2 }])

    await owner.setPro(true)
    await server.refresh()
    await settle()
    expect(await owner.records()).toMatchObject([{ id: ring.id, quantity: 2 }])
  })

  it("syncs a deck added to collection (deck box and cards) in one batch to another device", async () => {
    const server = await backend()
    const owner = await server.account("owner-a")
    const phone = newDevice()
    const tablet = newDevice()
    const phoneLink = server.connect(owner.actor, phone)
    startSync(phone, phoneLink.client, owner.subject, "scope-a")
    await settle()
    startSync(tablet, server.connect(owner.actor, tablet).client, owner.subject, "scope-a")
    await settle()

    const before = phoneLink.mutations
    phone.store.addCardsToDeck({ deckKey: "precon-1", name: "Sultai Arisen", game: "mtg" }, [
      { ...solRing, quantity: 1 },
      { ...bolt, quantity: 4 },
    ])
    await settle()

    expect(phoneLink.mutations - before).toBe(1)
    expect(shelf(tablet)).toEqual(shelf(phone))
    expect(shelf(tablet).binders).toEqual([{ id: "precon-1", name: "Sultai Arisen" }])
    expect(shelf(tablet).entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Sol Ring", quantity: 1, binderId: "precon-1" }),
        expect.objectContaining({ name: "Lightning Bolt", quantity: 4, binderId: "precon-1" }),
      ]),
    )
  })

  it("keeps image URLs on push for older runtimes while hydrating and resolving URL-less pulled entries from catalogDb", async () => {
    const server = await backend()
    const owner = await server.account("owner-a")
    const phone = newDevice()
    const tablet = newDevice()
    const solPrinting = {
      game: "mtg",
      printingId: "fdn-259",
      cardId: "oracle-sol",
      name: "Sol Ring",
      nameNormalized: "sol ring",
      setCode: "fdn",
      collectorNumber: "259",
      finishes: ["nonfoil"],
      imageUrl: "https://cards.scryfall.io/normal/fdn-259.jpg",
      smallImageUrl: "https://cards.scryfall.io/small/fdn-259.jpg",
    }
    const ygoPrinting = {
      game: "yugioh",
      printingId: "ygo-89631139",
      cardId: "ygo-89631139",
      name: "Blue-Eyes White Dragon",
      nameNormalized: "blue eyes white dragon",
      setCode: "lob",
      collectorNumber: "001",
      finishes: ["nonfoil"],
      imageUrl: "https://ygo-images.scryve.sow.care/images/yugioh/cards/89631139.jpg",
    }
    const jaPokemonPrinting = {
      game: "pokemon-ja",
      printingId: "sv1s-001",
      cardId: "pk-sv1s-001",
      name: "ピカチュウ",
      nameNormalized: "ピカチュウ",
      setCode: "sv1s",
      collectorNumber: "001",
      finishes: ["nonfoil"],
      imageUrl: "https://images.scryve.sow.care/pokemon-ja/sv1s-001.jpg",
      smallImageUrl: "https://images.scryve.sow.care/pokemon-ja/sv1s-001-sm.jpg",
    }
    phone.catalogDb.replacePrintings("mtg", [solPrinting], "v1")
    phone.catalogDb.replacePrintings("yugioh", [ygoPrinting], "v1")
    phone.catalogDb.replacePrintings("pokemon-ja", [jaPokemonPrinting], "v1")

    const catalogMatched = phone.store.addCollectionCard({
      ...solRing,
      imageUrl: solPrinting.imageUrl,
      smallImageUrl: solPrinting.smallImageUrl,
    })
    const urlLessMtg = phone.store.addCollectionCard({
      ...solRing,
      condition: "HP",
    })
    const urlLessYgo = phone.store.addCollectionCard({
      game: "yugioh",
      cardId: ygoPrinting.cardId,
      printingId: ygoPrinting.printingId,
      name: ygoPrinting.name,
      setCode: ygoPrinting.setCode,
      collectorNumber: ygoPrinting.collectorNumber,
    })
    const urlLessJa = phone.store.addCollectionCard({
      game: "pokemon",
      cardId: jaPokemonPrinting.cardId,
      printingId: jaPokemonPrinting.printingId,
      name: jaPokemonPrinting.name,
      setCode: jaPokemonPrinting.setCode,
      collectorNumber: jaPokemonPrinting.collectorNumber,
      language: "ja",
    })
    const customFallback = phone.store.addCollectionCard({
      ...bolt,
      printingId: "unmatched-bolt",
      imageUrl: "https://custom.example/bolt.jpg",
      smallImageUrl: "https://custom.example/bolt-small.jpg",
    })
    const customImageOnly = phone.store.addCollectionCard({
      ...solRing,
      condition: "MP",
      imageUrl: "https://custom.example/sol-only.jpg",
    })

    startSync(phone, server.connect(owner.actor, phone).client, owner.subject, "scope-a")
    await settle()

    const pushed = await owner.records()
    const byId = new Map(pushed.map((record) => [record.id, record]))
    expect(byId.get(catalogMatched.id)).toMatchObject({
      imageUrl: solPrinting.imageUrl,
      smallImageUrl: solPrinting.smallImageUrl,
    })
    expect(byId.get(urlLessMtg.id)).not.toHaveProperty("imageUrl")
    expect(byId.get(urlLessMtg.id)).not.toHaveProperty("smallImageUrl")
    expect(byId.get(customFallback.id)).toMatchObject({
      imageUrl: "https://custom.example/bolt.jpg",
      smallImageUrl: "https://custom.example/bolt-small.jpg",
    })
    expect(byId.get(customImageOnly.id)).toMatchObject({
      imageUrl: "https://custom.example/sol-only.jpg",
    })
    expect(byId.get(customImageOnly.id)).not.toHaveProperty("smallImageUrl")

    startSync(tablet, server.connect(owner.actor, tablet).client, owner.subject, "scope-a")
    await settle()

    const pulledBeforePack = tablet.store.getCollectionEntry(urlLessMtg.id)!
    expect(pulledBeforePack.imageUrl).toBeUndefined()
    expect(pulledBeforePack.smallImageUrl).toBeUndefined()
    expect(tablet.row.resolveCollectionEntryThumbnail(pulledBeforePack)).toBeUndefined()
    expect(
      tablet.row.resolveCollectionEntryThumbnail(
        tablet.store.getCollectionEntry(customFallback.id)!,
      ),
    ).toBe("https://custom.example/bolt-small.jpg")

    tablet.catalogDb.replacePrintings("mtg", [solPrinting], "v1")
    tablet.catalogDb.replacePrintings("yugioh", [ygoPrinting], "v1")
    tablet.catalogDb.replacePrintings("pokemon-ja", [jaPokemonPrinting], "v1")
    expect(tablet.row.resolveCollectionEntryThumbnail(pulledBeforePack)).toBe(
      solPrinting.smallImageUrl,
    )
    expect(
      tablet.row.resolveCollectionEntryThumbnail(tablet.store.getCollectionEntry(urlLessYgo.id)!),
    ).toBe(ygoPrinting.imageUrl)
    expect(
      tablet.row.resolveCollectionEntryThumbnail(tablet.store.getCollectionEntry(urlLessJa.id)!),
    ).toBe(jaPokemonPrinting.smallImageUrl)

    const desktop = newDevice()
    desktop.catalogDb.replacePrintings("mtg", [solPrinting], "v1")
    desktop.catalogDb.replacePrintings("yugioh", [ygoPrinting], "v1")
    desktop.catalogDb.replacePrintings("pokemon-ja", [jaPokemonPrinting], "v1")
    startSync(desktop, server.connect(owner.actor, desktop).client, owner.subject, "scope-a")
    await settle()

    expect(desktop.store.getCollectionEntry(urlLessMtg.id)).toMatchObject({
      imageUrl: solPrinting.imageUrl,
      smallImageUrl: solPrinting.smallImageUrl,
    })
    expect(desktop.store.getCollectionEntry(urlLessYgo.id)).toMatchObject({
      imageUrl: ygoPrinting.imageUrl,
    })
    expect(desktop.store.getCollectionEntry(urlLessJa.id)).toMatchObject({
      imageUrl: jaPokemonPrinting.imageUrl,
      smallImageUrl: jaPokemonPrinting.smallImageUrl,
    })
    const pulledCustomOnly = desktop.store.getCollectionEntry(customImageOnly.id)!
    expect(pulledCustomOnly.imageUrl).toBe("https://custom.example/sol-only.jpg")
    expect(pulledCustomOnly.smallImageUrl).toBeUndefined()
    expect(desktop.row.resolveCollectionEntryThumbnail(pulledCustomOnly)).toBe(
      "https://custom.example/sol-only.jpg",
    )
  })
})

describe("collection claim", () => {
  it("asks nothing on Decide later while the account still syncs, uploading nothing adopted", async () => {
    const server = await backend()
    const owner = await server.account("owner-a")
    const phone = newDevice()
    phone.store.addCollectionCard({ ...solRing, quantity: 3 })
    const link = server.connect(owner.actor, phone)

    startSync(phone, link.client, owner.subject, "scope-a", "later")
    await settle()
    const decided = jest.fn()
    phone.claim.offerCollectionClaim("scope-a", decided)

    expect(phone.claim.currentCollectionClaim()).toBeUndefined()
    // why: deciding later must not stall an already-synced account, so the session still starts.
    expect(decided).toHaveBeenCalled()
    // why: nothing was adopted on Decide later, so no records leave the device.
    expect(link.mutations).toBe(0)
    expect(shelf(phone).entries).toEqual([])
  })

  it("keeps signed-out cards in local on Keep while still syncing the account and later cards", async () => {
    const server = await backend()
    const owner = await server.account("owner-a")
    const tablet = newDevice()
    const theirs = tablet.store.addCollectionCard(bolt)
    startSync(tablet, server.connect(owner.actor, tablet).client, owner.subject, "scope-a")
    await settle()

    const phone = newDevice()
    const ring = phone.store.addCollectionCard(solRing)
    startSync(phone, server.connect(owner.actor, phone).client, owner.subject, "scope-a", "keep")
    await settle()
    expect(shelf(phone).entries.map((entry) => entry.name)).toEqual(["Lightning Bolt"])

    const added = phone.store.addCollectionCard(solRing)
    await settle()

    expect(added.id).not.toBe(ring.id)
    expect((await owner.records()).map((record) => record.id).sort()).toEqual(
      [theirs.id, added.id].sort(),
    )

    phone.store.setCollectionScope(phone.store.LOCAL_COLLECTION_SCOPE)
    expect(shelf(phone).entries).toMatchObject([{ id: ring.id, name: "Sol Ring", quantity: 1 }])
  })

  it("asks each account once while signed-out cards remain local, and stops once claimed", async () => {
    const server = await backend()
    const first = await server.account("owner-a")
    const phone = newDevice()
    phone.store.addCollectionCard(solRing)
    startSync(phone, server.connect(first.actor, phone).client, first.subject, "scope-a", "keep")()

    const decided = jest.fn()
    phone.store.setCollectionScope("scope-b")
    phone.claim.offerCollectionClaim("scope-b", decided)
    const claim = phone.claim.currentCollectionClaim()
    expect(claim).toMatchObject({ scope: "scope-b", cards: 1 })
    expect(decided).not.toHaveBeenCalled()
    if (claim) phone.claim.decideCollectionClaim(claim, "add")
    expect(decided).toHaveBeenCalledTimes(1)

    for (const scope of ["scope-a", "scope-b", "scope-c"]) {
      const again = jest.fn()
      phone.store.setCollectionScope(scope)
      phone.claim.offerCollectionClaim(scope, again)
      expect(again).toHaveBeenCalled()
      expect(phone.claim.currentCollectionClaim()).toBeUndefined()
    }
  })

  it.each(["source", "destination"])(
    "keeps both copies when another device edits the %s offline during a move",
    async (edited) => {
      const server = await backend()
      const owner = await server.account("owner-a")
      const phone = newDevice()
      const tablet = newDevice()
      const box = phone.store.createBinder({ kind: "binder", name: "Trade", game: "mtg" })
      const source = phone.store.addCollectionCard(solRing)
      const destination = phone.store.addCollectionCard({ ...solRing, binderId: box.id })
      const connect = (device: Device) =>
        startSync(device, server.connect(owner.actor, device).client, owner.subject, "scope-a")
      const stopPhone = connect(phone)
      await settle()
      const stopTablet = connect(tablet)
      await settle()
      stopPhone()
      stopTablet()

      phone.store.moveCollectionEntries([source.id], box.id, Date.now() + 10)
      expect(phone.store.getCollectionEntry(source.id)?.binderId).toBe(box.id)
      const entry = edited === "source" ? source : destination
      tablet.store.updateCollectionEntry(entry.id, { condition: "LP" }, Date.now() + 20)
      connect(phone)
      await settle()
      connect(tablet)
      await settle()

      expect(shelf(phone)).toEqual(shelf(tablet))
      expect(tablet.store.getCollectionEntry(entry.id)).toMatchObject({ condition: "LP" })
      expect(shelf(tablet).entries.reduce((sum, copy) => sum + copy.quantity, 0)).toBe(2)
    },
  )
})
