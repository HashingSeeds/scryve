import type { ConvexReactClient } from "convex/react"
import { ConvexError } from "convex/values"

import {
  DeckSyncController,
  DeckSyncRepository,
  getDeckSyncController,
  isDeckSyncEnabled,
  setDeckSyncEnabled,
} from "./decksSync"
import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { MemoryStorage } from "../../../test/support/memoryStorage"
import { storage } from "../../utils/storage"

const deckId = "deck-1" as Id<"decks">

const syncedDeck = (revision: number, deleted = false) => ({
  id: "deck-1",
  deckId,
  revision,
  name: `Deck ${revision}`,
  format: "commander",
  game: "mtg",
  note: "",
  deleted,
  createdAt: 1,
  updatedAt: revision,
})

const changes = (page: ReturnType<typeof syncedDeck>[], head: number, isDone = true) => ({
  page,
  head,
  isDone,
  continueCursor: isDone ? "done" : "next",
})

function headWatch() {
  let value: number | undefined
  let failed = false
  let listener = () => {}
  const unwatch = jest.fn()
  return {
    unwatch,
    update(head: number) {
      value = head
      failed = false
      listener()
    },
    fail() {
      failed = true
      listener()
    },
    watch: {
      onUpdate: (callback: () => void) => {
        listener = callback
        return unwatch
      },
      localQueryResult: () => {
        if (failed) throw new Error("head failed")
        return value
      },
    },
  }
}

describe("deck sync reads", () => {
  it("enables metadata hydration on a fresh device while respecting an explicit opt-out", () => {
    storage.remove("scryve.decks.syncRead.v1")
    expect(isDeckSyncEnabled()).toBe(true)

    setDeckSyncEnabled(false)
    expect(isDeckSyncEnabled()).toBe(false)
    storage.remove("scryve.decks.syncRead.v1")
  })

  it("does not restore cached deck ids from another deployment", () => {
    const storage = new MemoryStorage()
    const oldDeployment = new DeckSyncRepository(
      "owner-a",
      storage,
      "https://old-deployment.convex.cloud",
    )
    oldDeployment.mergeMetadata([
      {
        ...syncedDeck(1),
        id: "ks7ektdpa7v1qgvebg4n2r8mqs8ea9dr",
        deckId: "ks7ektdpa7v1qgvebg4n2r8mqs8ea9dr" as Id<"decks">,
      },
    ])

    expect(
      new DeckSyncRepository(
        "owner-a",
        storage,
        "https://old-deployment.convex.cloud",
      ).loadMetadata()[0].deckId,
    ).toBe("ks7ektdpa7v1qgvebg4n2r8mqs8ea9dr")
    const newDeployment = new DeckSyncRepository(
      "owner-a",
      storage,
      "https://new-deployment.convex.cloud",
    )
    expect(newDeployment.loadMetadata()).toEqual([])
  })

  it("scopes default controllers to the client's URL", () => {
    const client = (url: string) =>
      ({ url, query: jest.fn(), watchQuery: jest.fn() }) as unknown as ConvexReactClient
    const oldDeployment = getDeckSyncController(client("http://localhost:3210"), "factory-owner")
    oldDeployment.acceptMetadata([syncedDeck(1)])

    expect(
      getDeckSyncController(client("http://localhost:3210"), "factory-owner").getSnapshot().decks,
    ).toHaveLength(1)
    expect(
      getDeckSyncController(client("http://localhost:3211"), "factory-owner").getSnapshot().decks,
    ).toEqual([])
  })

  it("refuses a pull for a previous account without claiming an empty shelf loaded", async () => {
    const repository = new DeckSyncRepository("owner-b", new MemoryStorage())
    const client = {
      query: jest.fn().mockRejectedValue(new ConvexError({ code: "sync_owner_changed" })),
      watchQuery: () => headWatch().watch,
    } as unknown as ConvexReactClient
    const controller = new DeckSyncController(client, repository)
    const stop = controller.start()
    await new Promise(setImmediate)
    expect(controller.getSnapshot()).toMatchObject({ decks: [], unavailable: true })
    expect(repository.loadMetadata()).toEqual([])
    stop()
  })

  it("keeps the last cached shelf after a failed read and sorts newest decks first", async () => {
    const repository = new DeckSyncRepository("owner-a", new MemoryStorage())
    repository.mergeMetadata([
      syncedDeck(1),
      { ...syncedDeck(3), id: "deck-2", deckId: "deck-2" as Id<"decks"> },
    ])
    const client = {
      query: jest.fn().mockRejectedValue(new Error("Offline")),
      watchQuery: () => headWatch().watch,
    } as unknown as ConvexReactClient
    const controller = new DeckSyncController(client, repository)
    const stop = controller.start()
    await new Promise(setImmediate)
    expect(controller.getSnapshot().decks.map((deck) => deck._id)).toEqual(["deck-2", "deck-1"])
    expect(controller.getSnapshot().unavailable).toBe(true)
    controller.saveShelf([])
    expect(controller.getSnapshot().unavailable).toBe(true)
    stop()
  })

  it("restores rich shelf data and applies metadata without losing derived fields", () => {
    const storage = new MemoryStorage()
    const repository = new DeckSyncRepository("owner-a", storage)
    repository.saveShelf([
      {
        _id: deckId,
        deckKey: "deck-key",
        _creationTime: 1,
        name: "Old name",
        format: "commander",
        game: "mtg",
        createdAt: 1,
        updatedAt: 1,
        ownerUserId: "owner" as Id<"users">,
        latestVersionId: "version-2" as Id<"deckVersions">,
        versionNumber: 2,
        versions: [],
        coverImageUrl: undefined,
        lastPlayedAt: undefined,
        favoritedAt: undefined,
        record: {
          games: 0,
          wins: 0,
          losses: 0,
          draws: 0,
          unknown: 0,
          connected: { games: { total: 0, wins: 0, losses: 0, draws: 0, unknown: 0 } },
          manual: {},
        },
        keyRecord: {
          games: 0,
          wins: 0,
          losses: 0,
          draws: 0,
          unknown: 0,
          connected: { games: { total: 0, wins: 0, losses: 0, draws: 0, unknown: 0 } },
          manual: {},
        },
        startingValue: undefined,
        versionCount: 2,
        cardQuantity: 100,
      },
    ])
    repository.mergeMetadata([syncedDeck(2)])

    const controller = new DeckSyncController({} as ConvexReactClient, repository)
    expect(controller.getSnapshot().decks).toMatchObject([
      { _id: "deck-1", name: "Deck 2", versionCount: 2, cardQuantity: 100 },
    ])
  })

  it("keeps the newest revision and its tombstone", () => {
    const repository = new DeckSyncRepository("owner-a", new MemoryStorage())
    repository.mergeMetadata([syncedDeck(3, true)])
    repository.mergeMetadata([syncedDeck(2)])

    const controller = new DeckSyncController({} as ConvexReactClient, repository)
    expect(controller.getSnapshot().metadata).toMatchObject([{ revision: 3, deleted: true }])
    expect(controller.getSnapshot().decks).toEqual([])
  })

  it("watches only the deck head and keeps the first page's head as its cursor", async () => {
    const head = headWatch()
    const client = {
      query: jest
        .fn()
        .mockResolvedValueOnce(changes([syncedDeck(1)], 5, false))
        .mockResolvedValueOnce(changes([], 7)),
      watchQuery: jest.fn(() => head.watch),
    } as unknown as ConvexReactClient
    const repository = new DeckSyncRepository("owner-a", new MemoryStorage())
    const controller = new DeckSyncController(client, repository)

    const stop = controller.start()
    await new Promise(setImmediate)
    expect(client.watchQuery).toHaveBeenCalledTimes(1)
    expect(client.watchQuery).toHaveBeenCalledWith(api.decks.syncHead, {
      expectedOwnerId: "owner-a",
    })
    // why: a write landing between pages carries a head past 5, so only the first page's head is safe.
    expect(repository.loadCursor()).toBe(5)

    stop()
    expect(head.unwatch).toHaveBeenCalledTimes(1)
  })

  it("reports sync unavailable when the head watch fails, and recovers when it returns", async () => {
    const head = headWatch()
    const client = {
      query: jest
        .fn()
        .mockResolvedValueOnce(changes([syncedDeck(1)], 3))
        .mockResolvedValueOnce(changes([], 4)),
      watchQuery: () => head.watch,
    } as unknown as ConvexReactClient
    const controller = new DeckSyncController(
      client,
      new DeckSyncRepository("owner-a", new MemoryStorage()),
    )
    const stop = controller.start()
    await new Promise(setImmediate)
    expect(controller.getSnapshot().unavailable).toBe(false)

    head.fail()
    expect(controller.getSnapshot()).toMatchObject({ unavailable: true, loading: false })

    head.update(4)
    await new Promise(setImmediate)
    expect(controller.getSnapshot().unavailable).toBe(false)
    stop()
  })

  it("stays unavailable when the head watch fails during a pull that then succeeds", async () => {
    const head = headWatch()
    let finish: (value: unknown) => void = () => {}
    const client = {
      query: jest
        .fn()
        .mockReturnValueOnce(
          new Promise((resolve) => {
            finish = resolve
          }),
        )
        .mockResolvedValueOnce(changes([], 4)),
      watchQuery: () => head.watch,
    } as unknown as ConvexReactClient
    const controller = new DeckSyncController(
      client,
      new DeckSyncRepository("owner-a", new MemoryStorage()),
    )
    const stop = controller.start()
    head.fail()
    finish(changes([syncedDeck(1)], 3))
    await new Promise(setImmediate)
    expect(controller.getSnapshot()).toMatchObject({ unavailable: true, loading: false })

    head.update(4)
    await new Promise(setImmediate)
    expect(controller.getSnapshot().unavailable).toBe(false)
    stop()
  })

  it("pulls past its cursor only when the head moves, and drops reads that finish after it stops", async () => {
    const storage = new MemoryStorage()
    const head = headWatch()
    let finish: (value: unknown) => void = () => {}
    const client = {
      query: jest.fn().mockResolvedValue(changes([syncedDeck(1)], 3)),
      watchQuery: () => head.watch,
    }
    const repository = new DeckSyncRepository("owner-a", storage)
    const controller = new DeckSyncController(client as unknown as ConvexReactClient, repository)
    const stop = controller.start()
    await new Promise(setImmediate)
    expect(client.query).toHaveBeenCalledTimes(1)

    head.update(3)
    expect(client.query).toHaveBeenCalledTimes(1)

    client.query.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    head.update(4)
    expect(client.query).toHaveBeenCalledTimes(2)
    expect(client.query).toHaveBeenLastCalledWith(api.decks.changesSince, {
      expectedOwnerId: "owner-a",
      since: 3,
      paginationOpts: { cursor: null, numItems: 100 },
    })
    stop()
    finish(changes([syncedDeck(2, true)], 4))
    await new Promise(setImmediate)
    expect(repository.loadMetadata()).toMatchObject([{ revision: 1, deleted: false }])
    expect(repository.loadCursor()).toBe(3)
    expect(new DeckSyncRepository("owner-b", storage).loadMetadata()).toEqual([])

    const restart = controller.start()
    await new Promise(setImmediate)
    expect(client.query).toHaveBeenCalledTimes(3)
    restart()
  })

  it("pulls in a second tab after another tab sharing its storage advanced the cursor", async () => {
    const storage = new MemoryStorage()
    const heads = [headWatch(), headWatch()]
    const tab = (index: number) => {
      const client = {
        query: jest.fn().mockResolvedValue(changes([syncedDeck(1)], 1)),
        watchQuery: () => heads[index].watch,
      }
      const controller = new DeckSyncController(
        client as unknown as ConvexReactClient,
        new DeckSyncRepository("owner-a", storage),
      )
      return { client, controller, stop: controller.start() }
    }
    const first = tab(0)
    const second = tab(1)
    await new Promise(setImmediate)

    const added = { ...syncedDeck(1), id: "deck-2", deckId: "deck-2" as Id<"decks">, name: "New" }
    first.client.query.mockResolvedValue(changes([added], 2))
    second.client.query.mockResolvedValue(changes([added], 2))
    heads[0].update(2)
    await new Promise(setImmediate)
    heads[1].update(2)
    await new Promise(setImmediate)

    expect(second.client.query).toHaveBeenLastCalledWith(
      api.decks.changesSince,
      expect.objectContaining({ since: 1 }),
    )
    expect(
      second.controller
        .getSnapshot()
        .decks.map((deck) => deck.name)
        .sort(),
    ).toEqual(["Deck 1", "New"])
    first.stop()
    second.stop()
  })

  it("finishes loading when it restarts while its first pull is still running", async () => {
    const head = headWatch()
    let finish: (value: unknown) => void = () => {}
    const client = {
      query: jest
        .fn()
        .mockReturnValueOnce(
          new Promise((resolve) => {
            finish = resolve
          }),
        )
        .mockResolvedValue(changes([syncedDeck(1)], 0)),
      watchQuery: () => head.watch,
    }
    const controller = new DeckSyncController(
      client as unknown as ConvexReactClient,
      new DeckSyncRepository("owner-a", new MemoryStorage()),
    )
    controller.start()()
    const stop = controller.start()
    head.update(0)
    finish(changes([syncedDeck(1)], 0))
    await new Promise(setImmediate)
    await new Promise(setImmediate)

    expect(controller.getSnapshot()).toMatchObject({ loading: false, decks: [{ _id: "deck-1" }] })
    stop()
  })

  it("keeps the newer updatedAt when a replayed write returns the same revision", () => {
    const repository = new DeckSyncRepository("owner-a", new MemoryStorage())
    repository.mergeMetadata([{ ...syncedDeck(2), updatedAt: 50 }])
    repository.mergeMetadata([{ ...syncedDeck(2), updatedAt: 10 }])
    expect(repository.loadMetadata()).toMatchObject([{ revision: 2, updatedAt: 50 }])
  })

  it("never stores another tab's newer cursor without that tab's decks", () => {
    const storage = new MemoryStorage()
    const repository = new DeckSyncRepository("owner-a", storage)
    repository.mergeMetadata([syncedDeck(1)], 1)
    const otherTab = new MemoryStorage()
    new DeckSyncRepository("owner-a", otherTab).mergeMetadata(
      [syncedDeck(1), { ...syncedDeck(1), id: "deck-2", deckId: "deck-2" as Id<"decks"> }],
      2,
    )
    const read = storage.getString.bind(storage)
    // why: the other tab's write lands right after this tab's first read of the shared key.
    jest.spyOn(storage, "getString").mockImplementation((key) => {
      const value = read(key)
      for (const [otherKey, otherValue] of otherTab.values) storage.values.set(otherKey, otherValue)
      return value
    })

    repository.mergeMetadata([], 1)
    jest.restoreAllMocks()
    const stored = new DeckSyncRepository("owner-a", storage)
    expect(stored.loadCursor()).toBe(1)
    expect(stored.loadMetadata()).toHaveLength(1)
  })

  it("keeps its own decks when another tab's stale write rolls storage back", async () => {
    const storage = new MemoryStorage()
    const head = headWatch()
    const added = { ...syncedDeck(1), id: "deck-2", deckId: "deck-2" as Id<"decks"> }
    const client = {
      query: jest.fn().mockResolvedValueOnce(changes([syncedDeck(1)], 1)),
      watchQuery: () => head.watch,
    }
    const repository = new DeckSyncRepository("owner-a", storage)
    const controller = new DeckSyncController(client as unknown as ConvexReactClient, repository)
    const stop = controller.start()
    await new Promise(setImmediate)
    const rolledBack = [...storage.values]
    client.query.mockResolvedValueOnce(changes([added], 2))
    head.update(2)
    await new Promise(setImmediate)
    stop()

    storage.values = new Map(rolledBack)
    client.query.mockResolvedValueOnce(changes([], 2))
    const restart = controller.start()
    await new Promise(setImmediate)
    restart()

    expect(client.query).toHaveBeenLastCalledWith(
      api.decks.changesSince,
      expect.objectContaining({ since: 2 }),
    )
    const stored = new DeckSyncRepository("owner-a", storage)
    expect(stored.loadCursor()).toBe(2)
    expect(
      stored
        .loadMetadata()
        .map((deck) => deck.deckId)
        .sort(),
    ).toEqual(["deck-1", "deck-2"])
  })
})
