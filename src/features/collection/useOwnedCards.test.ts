import { act, renderHook } from "@testing-library/react-native"

import { catalogDb } from "@/storage/catalogDb"
import { localCardDb } from "@/storage/localDb"
import type { StoredCollectionEntry } from "@/storage/localDbTypes"

import { LOCAL_COLLECTION_SCOPE, setCollectionScope } from "./collectionStore"
import { collectionPricesSettling, collectionTotals } from "./collectionView"
import { ownedAmong, useOwnedCards, type OwnedCards, type OwnedFilter } from "./useOwnedCards"

const card = (i: number, name: string): StoredCollectionEntry => ({
  id: `entry-${String(i).padStart(4, "0")}`,
  game: "mtg",
  cardId: `card-${name}`,
  printingId: `p-${i}`,
  name,
  setCode: "fdn",
  collectorNumber: String(i),
  finish: "nonfoil",
  condition: "NM",
  language: "en",
  quantity: 1,
  createdAt: i,
  updatedAt: 10_000 - i,
})

const everything = (): OwnedCards => ({ view: "all", places: [{ game: "mtg" }], sort: "recent" })
const ids = (rows: readonly { entry: { id: string } }[]) => rows.map(({ entry }) => entry.id)

beforeEach(() => {
  localCardDb.clearAll()
  setCollectionScope(LOCAL_COLLECTION_SCOPE)
  localCardDb.upsertCollectionEntries(
    Array.from({ length: 450 }, (_, i) => card(i, i % 2 === 0 ? "Sol Ring" : "Opt")),
  )
})

describe("owned cards", () => {
  it("loads a page at a time, keeps its place through an edit, and restarts for a new search", () => {
    const all: OwnedFilter = {}
    const view = renderHook(
      ({ owned, filter }: { owned: OwnedCards; filter: OwnedFilter }) =>
        useOwnedCards(owned, filter),
      { initialProps: { owned: everything(), filter: all } },
    )
    expect(view.result.current.rows).toHaveLength(200)
    act(() => view.result.current.loadMore())
    expect(new Set(ids(view.result.current.rows)).size).toBe(400)

    localCardDb.deleteCollectionEntry("entry-0000", 20_000)
    view.rerender({ owned: everything(), filter: all })
    expect(ids(view.result.current.rows).slice(0, 1)).toEqual(["entry-0001"])
    expect(view.result.current.rows).toHaveLength(400)
    act(() => view.result.current.loadMore())
    expect(view.result.current.rows).toHaveLength(449)
    expect(view.result.current.hasMore).toBe(false)

    view.rerender({ owned: everything(), filter: { needle: "opt" } })
    expect(view.result.current.rows).toHaveLength(200)
    expect(view.result.current.rows.every(({ entry }) => entry.name === "Opt")).toBe(true)
  })

  it("fills pages past cards a filter rejects, without growing on a refresh", () => {
    const filter: OwnedFilter = { matchesCard: ({ entry }) => entry.name === "Opt" }
    const view = renderHook(({ owned }: { owned: OwnedCards }) => useOwnedCards(owned, filter), {
      initialProps: { owned: everything() },
    })
    expect(view.result.current.rows).toHaveLength(200)
    view.rerender({ owned: everything() })
    expect(view.result.current.rows).toHaveLength(200)
    act(() => view.result.current.loadMore())
    expect(new Set(ids(view.result.current.rows)).size).toBe(225)
    expect(view.result.current.hasMore).toBe(false)
  })

  it("repeats no card when prices reorder the list between pages", () => {
    jest.useFakeTimers({ doNotFake: ["performance"] })
    const realNow = performance.now
    let clock = 0
    performance.now = () => (clock += 4)
    try {
      catalogDb.replacePrices(
        "mtg",
        Array.from({ length: 450 }, (_, i) => ({
          game: "mtg",
          printingId: `p-${i}`,
          finish: "nonfoil",
          source: "tcgplayer",
          currency: "USD",
          retailCents: 100 + i,
          updatedAt: "2026-12-01T00:00:00Z",
        })),
      )
      collectionTotals(["mtg"])
      const owned: OwnedCards = { ...everything(), sort: "value" }
      const filter: OwnedFilter = {}
      const view = renderHook(() => useOwnedCards(owned, filter))
      expect(collectionPricesSettling(["mtg"])).toBe(true)
      jest.runAllTimers()
      expect(collectionPricesSettling(["mtg"])).toBe(false)
      act(() => view.result.current.loadMore())
      expect(new Set(ids(view.result.current.rows)).size).toBe(400)
    } finally {
      performance.now = realNow
      jest.useRealTimers()
      catalogDb.clearAll()
    }
  })

  it("leaves a catalog result alone when its owned copy is not in the owned rows", () => {
    const results = ["Sol Ring", "Opt"]
    const names = (filter: OwnedFilter) => [
      ...new Set(ownedAmong(everything(), filter, results).map(({ entry }) => entry.name)),
    ]
    expect(names({}).sort()).toEqual(["Opt", "Sol Ring"])
    expect(names({ needle: "ring" })).toEqual(["Sol Ring"])
    expect(names({ matchesName: (name) => name === "Opt" })).toEqual(["Opt"])
  })
})
