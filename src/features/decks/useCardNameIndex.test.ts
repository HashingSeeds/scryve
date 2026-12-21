import { useNetworkState } from "expo-network"
import { act, renderHook, waitFor } from "@testing-library/react-native"

import { useCatalogSync } from "@/features/collection/catalogSync"
import { catalogDb } from "@/storage/catalogDb"
import { clear as clearStorage, loadString, saveString } from "@/utils/storage"

import { clearCardNameIndexCache, useCardNameIndex } from "./useCardNameIndex"

const mockAction = jest.fn()
jest.mock("convex/react", () => ({ useConvex: () => ({ action: mockAction }) }))
const mockUseNetworkState = jest.mocked(useNetworkState)
const originalFetch = global.fetch

beforeEach(() => {
  clearStorage()
  clearCardNameIndexCache()
  catalogDb.clearAll()
  mockAction.mockReset()
  mockUseNetworkState.mockReturnValue({})
  global.fetch = originalFetch
})

afterEach(() => {
  global.fetch = originalFetch
})

test("an uncached catalog that fails to load leaves an empty index instead of loading forever", async () => {
  mockAction.mockRejectedValue(new Error("Scryfall unavailable"))
  const { result } = renderHook(() => useCardNameIndex("mtg", "device", true))
  await waitFor(() => expect(result.current?.names).toEqual([]))
})

test("caches a catalog with the server's fetch time so a stale copy is refreshed next time", async () => {
  const fetchedAt = Date.now() - 30 * 86_400_000
  mockAction.mockResolvedValue({ names: "Sol Ring", alternateNames: "", fetchedAt })
  const { result } = renderHook(() => useCardNameIndex("mtg", "device", true))
  await waitFor(() => expect(result.current?.names).toEqual(["Sol Ring"]))
  expect(JSON.parse(loadString("scryve.cards.names.v2") ?? "{}").fetchedAt).toBe(fetchedAt)
})

test("a late response with an older catalog doesn't replace a newer saved one", async () => {
  const now = Date.now()
  saveString(
    "scryve.cards.names.v2",
    JSON.stringify({ names: "Sol Ring", alternateNames: "", fetchedAt: now - 9 * 86_400_000 }),
  )
  mockAction.mockImplementation(async () => {
    saveString(
      "scryve.cards.names.v2",
      JSON.stringify({ names: "Sol Ring\nArcane Signet", alternateNames: "", fetchedAt: now }),
    )
    return { names: "Sol Ring", alternateNames: "", fetchedAt: now - 8 * 86_400_000 }
  })
  renderHook(() => useCardNameIndex("mtg", "device", true))
  await waitFor(() => expect(mockAction).toHaveBeenCalled())
  await waitFor(() =>
    expect(JSON.parse(loadString("scryve.cards.names.v2") ?? "{}").fetchedAt).toBe(now),
  )
})

function mockPokemonCatalogFetch(names: string[]) {
  return jest.fn(async (input: string | URL | Request) => {
    const url = String(input)
    if (url.includes("/manifest.json")) {
      return new Response(
        JSON.stringify({
          printings: "0123456789abcdef0123456789abcdef",
          prices: "fedcba9876543210fedcba9876543210",
          pricesAsOf: 1,
        }),
        { status: 200 },
      )
    }
    if (url.includes("printings")) {
      return new Response(
        JSON.stringify({
          version: "2026-12-20",
          sets: { sv01: "Scarlet & Violet" },
          rows: names.map((name, i) => [
            `sv01-${i + 1}`,
            `sv01-${i + 1}`,
            name,
            "sv01",
            String(i + 1),
            "c",
            1,
            0,
            "front/1/2/card.jpg",
          ]),
        }),
        { status: 200 },
      )
    }
    if (url.includes("prices")) {
      return new Response(
        JSON.stringify({
          version: "2026-12-20",
          asOf: 1,
          prices: { "sv01-1": [100] },
        }),
        { status: 200 },
      )
    }
    throw new Error(`Unexpected url: ${url}`)
  }) as unknown as typeof fetch
}

test("offline cached Pokémon catalog returns names immediately without fetching", async () => {
  mockUseNetworkState.mockReturnValue({ isConnected: false })
  catalogDb.replacePrintings(
    "pokemon",
    [
      {
        game: "pokemon",
        printingId: "sv01-1",
        cardId: "sv01-1",
        name: "Pikachu",
        nameNormalized: "pikachu",
        setCode: "sv01",
        collectorNumber: "1",
        finishes: ["nonfoil"],
      },
    ],
    "v1",
  )
  const fetchSpy = jest.fn()
  global.fetch = fetchSpy as unknown as typeof fetch

  const { result } = renderHook(() => useCardNameIndex("pokemon", "device", true))
  await waitFor(() => expect(result.current?.names).toEqual(["Pikachu"]))
  expect(fetchSpy).not.toHaveBeenCalled()
})

test("missing Pokémon catalog offline skips fetch, then syncs automatically when back online", async () => {
  mockUseNetworkState.mockReturnValue({ isConnected: false })
  const fetchSpy = mockPokemonCatalogFetch(["Pikachu", "Eevee"])
  global.fetch = fetchSpy

  const { result, rerender } = renderHook(() => useCardNameIndex("pokemon", "device", true))
  expect(result.current).toBeUndefined()
  expect(fetchSpy).not.toHaveBeenCalled()

  mockUseNetworkState.mockReturnValue({ isConnected: true })
  rerender({})

  await waitFor(() => expect(result.current?.names).toEqual(["Pikachu", "Eevee"]))
  expect(fetchSpy).toHaveBeenCalled()
})

test("missing Pokémon catalog failure can be retried without looping and preserves disabled observers", async () => {
  mockUseNetworkState.mockReturnValue({ isConnected: true })
  let shouldFail = true
  const okFetch = mockPokemonCatalogFetch(["Charizard"])
  const fetchSpy = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
    if (shouldFail) throw new Error("network down")
    return okFetch(input, init)
  })
  global.fetch = fetchSpy as unknown as typeof fetch

  const disabledObserver = renderHook(() => useCatalogSync("pokemon-ja", false))
  const { result } = renderHook(() => ({
    index: useCardNameIndex("pokemon", "device", true),
    sync: useCatalogSync("pokemon", false),
  }))

  await waitFor(() => expect(result.current.sync.failed).toBe(true))
  expect(result.current.index).toBeUndefined()
  const callsAfterFailure = fetchSpy.mock.calls.length
  expect(fetchSpy.mock.calls.some(([url]) => String(url).includes("pokemon-ja"))).toBe(false)

  shouldFail = false
  act(() => {
    result.current.sync.retry()
  })

  await waitFor(() => expect(result.current.index?.names).toEqual(["Charizard"]))
  expect(result.current.sync.failed).toBe(false)
  expect(fetchSpy.mock.calls.length).toBeGreaterThan(callsAfterFailure)
  expect(disabledObserver.result.current.syncing).toBe(false)
})

test("reconnecting while an older sync is still in flight starts one fresh sync after it rejects", async () => {
  mockUseNetworkState.mockReturnValue({ isConnected: true })
  const okFetch = mockPokemonCatalogFetch(["Mewtwo"])
  let rejectInFlight: ((reason?: unknown) => void) | undefined
  let useHealthyFetch = false
  const fetchSpy = jest.fn((input: string | URL | Request, init?: RequestInit) => {
    if (useHealthyFetch) return okFetch(input, init)
    const url = String(input)
    if (url.includes("/manifest.json")) return Promise.reject(new Error("stale manifest"))
    return new Promise<Response>((_resolve, reject) => {
      rejectInFlight = reject
    })
  })
  global.fetch = fetchSpy as unknown as typeof fetch

  const { result, rerender } = renderHook(() => ({
    index: useCardNameIndex("pokemon", "device", true),
    sync: useCatalogSync("pokemon", false),
  }))

  await waitFor(() => expect(rejectInFlight).toBeDefined())
  expect(result.current.sync.syncing).toBe(true)

  mockUseNetworkState.mockReturnValue({ isConnected: false })
  rerender({})

  useHealthyFetch = true
  mockUseNetworkState.mockReturnValue({ isConnected: true })
  rerender({})

  rejectInFlight?.(new Error("disconnected request settled"))

  await waitFor(() => expect(result.current.index?.names).toEqual(["Mewtwo"]))
  expect(result.current.sync.failed).toBe(false)
})
