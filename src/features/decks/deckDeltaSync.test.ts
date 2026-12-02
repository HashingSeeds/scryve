import type { ConvexReactClient } from "convex/react"
import type { FunctionReference } from "convex/server"

import { DeckSyncController, DeckSyncRepository } from "./decksSync"
import { DeckMetadataWriteController } from "./decksSyncWrites"
import { api } from "../../../convex/_generated/api"
import { makeConvexTest, signedIn } from "../../../test/convexTest"
import { MemoryStorage } from "../../../test/support/memoryStorage"

type Actor = Awaited<ReturnType<typeof signedIn>>
type Query = FunctionReference<"query">
type Mutation = FunctionReference<"mutation">

// why: a stand-in for ConvexReactClient over convex-test. Every mutation re-runs the watched queries, as the server would push them.
async function backend() {
  const t = makeConvexTest()
  const watchers = new Set<() => Promise<void>>()
  const refresh = async () => {
    await Promise.all([...watchers].map((watcher) => watcher()))
  }

  function connect(actor: Actor) {
    const link = {
      online: true,
      pulledSince: [] as unknown[],
      client: {
        query: (reference: Query, args: Record<string, unknown>) => {
          link.pulledSince.push(args.since)
          return actor.query(reference, args)
        },
        mutation: async (reference: Mutation, args: Record<string, unknown>) => {
          try {
            return await actor.mutation(reference, args)
          } finally {
            await refresh()
          }
        },
        watchQuery: (reference: Query, args: Record<string, unknown>) => {
          let value: unknown
          const listeners = new Set<() => void>()
          const watcher = async () => {
            if (!link.online) return
            value = await actor.query(reference, args)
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
            localQueryResult: () => value,
          }
        },
      } as unknown as ConvexReactClient,
    }
    return link
  }

  return { t, connect, refresh }
}

function device(link: ReturnType<Awaited<ReturnType<typeof backend>>["connect"]>, owner: string) {
  const storage = new MemoryStorage()
  const reads = new DeckSyncController(link.client, new DeckSyncRepository(owner, storage))
  const writes = new DeckMetadataWriteController(link.client, owner, { storage, reads })
  const names = () =>
    reads
      .getSnapshot()
      .decks.map((deck) => deck.name)
      .sort()
  return { reads, writes, names, stop: writes.start() }
}

const settle = async () => {
  for (let tick = 0; tick < 5; tick += 1) await new Promise(setImmediate)
}

describe("deck delta sync across clients", () => {
  it("keeps two new devices and an old client in step on a free account", async () => {
    const server = await backend()
    const owner = await signedIn(server.t, "free-owner")
    const deckId = await owner.mutation(api.decks.create, {
      name: "Old client",
      format: "commander",
    })

    const phoneLink = server.connect(owner)
    const tabletLink = server.connect(owner)
    const phone = device(phoneLink, "free-owner")
    const tablet = device(tabletLink, "free-owner")
    await settle()
    expect(phone.names()).toEqual(["Old client"])
    expect(tablet.names()).toEqual(["Old client"])

    phone.writes.update(deckId, { name: "Renamed on phone" })
    await settle()
    expect(tablet.names()).toEqual(["Renamed on phone"])
    const oldClient = await owner.query(api.decks.syncPage, {
      paginationOpts: { numItems: 100, cursor: null },
    })
    expect(oldClient.page.map((deck) => deck.name)).toEqual(["Renamed on phone"])

    // why: the tablet misses the head while offline and catches up from its cursor, not from zero.
    tabletLink.online = false
    await owner.mutation(api.decks.update, { deckId, name: "Old client again" })
    await server.refresh()
    tabletLink.online = true
    tabletLink.pulledSince.length = 0
    await server.refresh()
    await settle()
    expect(tablet.names()).toEqual(["Old client again"])
    expect(tabletLink.pulledSince).toEqual([expect.any(Number)])
    expect(tabletLink.pulledSince[0]).toBeGreaterThan(0)

    phone.stop()
    tablet.stop()
  })
})
