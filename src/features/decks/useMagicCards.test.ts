import { act, renderHook, waitFor } from "@testing-library/react-native"

import { clear as clearStorage, loadString, saveString } from "@/utils/storage"

import { MAGIC_DATASET_URL } from "../../../convex/lib/magicDataset"

const { fetchMagicCards, clearMagicCardsCache, loadedMagicCards, useMagicCards } =
  jest.requireActual<typeof import("./useMagicCards")>("./useMagicCards")

let mockSaved: string | undefined
jest.mock("./magicCardsFile", () => ({
  savedMagicCards: () => (mockSaved === undefined ? undefined : async () => mockSaved),
  saveMagicCards: async (text: string) => {
    mockSaved = text
  },
}))

const META_KEY = "scryve.cards.mtg-dataset.v1"
const file = (name: string, missing?: "legalFormats" | "textKey") =>
  JSON.stringify({
    version: name,
    cards: [
      {
        scryfallId: name,
        oracleId: name,
        name,
        legalFormats: [],
        textKey: "tap",
        ...(missing && { [missing]: undefined }),
      },
    ],
  })
const names = async (fetcher: jest.Mock) =>
  (await fetchMagicCards(fetcher)).cards.map((card) => card.name)

beforeEach(() => {
  clearMagicCardsCache()
  clearStorage()
  mockSaved = undefined
})

test("a saved file under a week old is read without asking the server", async () => {
  mockSaved = file("Sol Ring")
  saveString(META_KEY, JSON.stringify({ checkedAt: Date.now() - 6 * 86_400_000, etag: "a" }))
  const fetcher = jest.fn()
  expect(await names(fetcher)).toEqual(["Sol Ring"])
  expect(fetcher).not.toHaveBeenCalled()
})

test.each(["legalFormats", "textKey"] as const)(
  "a recent saved file without %s is revalidated at once",
  async (missing) => {
    mockSaved = file("Sol Ring", missing)
    saveString(META_KEY, JSON.stringify({ checkedAt: Date.now(), etag: "a" }))
    const fetcher = jest.fn(async () => new Response(file("Sol Ring v2"), { status: 200 }))
    expect(await names(fetcher)).toEqual(["Sol Ring v2"])
    expect(fetcher).toHaveBeenCalledWith(MAGIC_DATASET_URL, { headers: { "If-None-Match": "a" } })
  },
)

test("an older saved file is revalidated with its ETag and kept on a 304", async () => {
  mockSaved = file("Sol Ring")
  saveString(META_KEY, JSON.stringify({ checkedAt: Date.now() - 8 * 86_400_000, etag: "a" }))
  const fetcher = jest.fn(async () => new Response(null, { status: 304 }))
  expect(await names(fetcher)).toEqual(["Sol Ring"])
  expect(fetcher).toHaveBeenCalledWith(MAGIC_DATASET_URL, { headers: { "If-None-Match": "a" } })
  expect(JSON.parse(loadString(META_KEY) ?? "{}").checkedAt).toBeGreaterThan(Date.now() - 1000)
})

test("a new file replaces the saved one with its ETag, and a failed download keeps the old one", async () => {
  mockSaved = file("Sol Ring")
  saveString(META_KEY, JSON.stringify({ checkedAt: 0, etag: "a" }))
  const fresh = jest.fn(async () => new Response(file("Arcane Signet"), { headers: { etag: "b" } }))
  expect(await names(fresh)).toEqual(["Arcane Signet"])
  expect(JSON.parse(loadString(META_KEY) ?? "{}").etag).toBe("b")

  saveString(META_KEY, JSON.stringify({ checkedAt: 0, etag: "b" }))
  const offline = jest.fn(async () => Promise.reject(new Error("offline")))
  expect(await names(offline)).toEqual(["Arcane Signet"])
})

test("without a saved file it downloads without an ETag and fails when it can't", async () => {
  saveString(META_KEY, JSON.stringify({ checkedAt: Date.now(), etag: "a" }))
  const missing = jest.fn(async () => new Response("Not found", { status: 404 }))
  await expect(fetchMagicCards(missing)).rejects.toThrow("404")
  expect(missing).toHaveBeenCalledWith(MAGIC_DATASET_URL, undefined)
})

test("loads only on demand, shares the saved offline index, and releases disabled hook snapshots", async () => {
  mockSaved = file("Doubling Season")
  saveString(META_KEY, JSON.stringify({ checkedAt: Date.now() }))
  const offline = jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"))
  const first = renderHook(
    ({ enabled }: { enabled: boolean }) => useMagicCards(enabled ? "mtg" : ""),
    {
      initialProps: { enabled: false },
    },
  )
  expect(first.result.current).toBeUndefined()
  expect(loadedMagicCards()).toBeUndefined()
  first.rerender({ enabled: true })
  await waitFor(() => expect(first.result.current?.cards[0].name).toBe("Doubling Season"))
  const second = renderHook(() => useMagicCards("mtg"))
  expect(second.result.current).toBe(first.result.current)
  expect(offline).not.toHaveBeenCalled()
  second.unmount()
  first.rerender({ enabled: false })
  act(() => clearMagicCardsCache())
  expect(first.result.current).toBeUndefined()
  expect(loadedMagicCards()).toBeUndefined()
  await act(async () => {})
  expect(loadedMagicCards()).toBeUndefined()
  offline.mockRestore()
})

test("a cleared pending load cannot repopulate the memory cache", async () => {
  let finish!: (response: Response) => void
  const fetcher = jest.spyOn(globalThis, "fetch").mockReturnValue(
    new Promise<Response>((resolve) => {
      finish = resolve
    }),
  )
  const hook = renderHook(
    ({ enabled }: { enabled: boolean }) => useMagicCards(enabled ? "mtg" : ""),
    {
      initialProps: { enabled: true },
    },
  )
  await waitFor(() => expect(fetcher).toHaveBeenCalled())
  hook.rerender({ enabled: false })
  act(() => clearMagicCardsCache())
  await act(async () => finish(new Response(file("Old reply"))))
  expect(loadedMagicCards()).toBeUndefined()
  expect(hook.result.current).toBeUndefined()
  fetcher.mockRestore()
})

test("a clear during a load starts a replacement for enabled hooks", async () => {
  let finish!: (response: Response) => void
  const fetcher = jest
    .spyOn(globalThis, "fetch")
    .mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        finish = resolve
      }),
    )
    .mockResolvedValue(new Response(file("New reply")))
  const hook = renderHook(() => useMagicCards("mtg"))
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
  act(() => clearMagicCardsCache())
  await act(async () => finish(new Response(file("Old reply"))))
  await waitFor(() => expect(hook.result.current?.cards[0].name).toBe("New reply"))
  expect(fetcher).toHaveBeenCalledTimes(2)
  fetcher.mockRestore()
})
