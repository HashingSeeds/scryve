import { gunzipSync } from "node:zlib"

import * as cardFilterCheck from "./cardFilterCheck"
import { syncLocalCards } from "./localCards"
import fabCube from "../../../convex/lib/games/fixtures/fabCube.json"
import punkRecords from "../../../convex/lib/games/fixtures/punkRecords.json"

afterEach(() => jest.restoreAllMocks())

const options = {
  game: "fab",
  mirrorBaseUrl: "https://images.example",
  mirrorToken: "secret",
  report: jest.fn(),
} as const

const passFilterCheck = () =>
  jest.spyOn(cardFilterCheck, "checkCardFilters").mockReturnValue({ unmatched: [], uncovered: [] })

it("uploads Flesh and Blood's card file built from the pinned the-fab-cube release", async () => {
  const release = jest
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => Response.json(fabCube))
  const upload = jest.fn().mockResolvedValue(Response.json({ ok: true }))

  await expect(syncLocalCards({ ...options, minCards: 1, fetch: upload })).rejects.toThrow(
    "Filter options that match no card",
  )
  expect(upload).not.toHaveBeenCalled()

  passFilterCheck()
  await syncLocalCards({ ...options, minCards: 1, fetch: upload })

  expect(release.mock.calls[0][0]).toMatch(/the-fab-cube\/flesh-and-blood-cards\/v[\d.]+\//)
  const [url, init] = upload.mock.calls[0]
  expect(url).toBe("https://images.example/datasets/fab/local-cards.jsonl")
  expect(init.headers).toMatchObject({ authorization: "Bearer secret" })
  const [header, ...lines] = gunzipSync(init.body).toString().split("\n")
  expect(JSON.parse(header).version).toMatch(/^v[\d.]+$/)
  expect(lines.map((line) => JSON.parse(line).name)).toContain("Ball Lightning (red)")
})

it("refuses a release with fewer cards than Flesh and Blood has", async () => {
  jest.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(fabCube))
  const upload = jest.fn()

  await expect(syncLocalCards({ ...options, fetch: upload })).rejects.toThrow("Refusing to upload")
  expect(upload).not.toHaveBeenCalled()
})

it("uploads One Piece's card file built from punk-records", async () => {
  jest.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith("/manifest.json")) return Response.json({ generated_at: 1796991181 })
    if (url.endsWith("/packs.json")) return Response.json({ "569001": { id: "569001" } })
    return Response.json(punkRecords)
  })
  const upload = jest.fn().mockResolvedValue(Response.json({ ok: true }))

  passFilterCheck()
  await syncLocalCards({ ...options, game: "onepiece", minCards: 1, fetch: upload })

  const [url] = upload.mock.calls[0]
  expect(url).toBe("https://images.example/datasets/onepiece/local-cards.jsonl")
  const [header, ...lines] = gunzipSync(upload.mock.calls[0][1].body).toString().split("\n")
  expect(JSON.parse(header).version).toBe("1796991181 v1")
  const parsed = lines.map((line) => JSON.parse(line))
  expect(parsed).toContainEqual(
    expect.objectContaining({
      cardId: "ST01-002",
      name: "Usopp",
      identityNamespace: "onepiece-card",
      category: "Character",
      printingId: "ST01-002",
    }),
  )
})

it("names the filter options no card has, and the card values no option covers", () => {
  const card = (cardId: string, facets: Record<string, string>) => ({
    cardId,
    name: cardId,
    facets: JSON.stringify(Object.entries(facets).map(([key, value]) => ({ key, value }))),
  })
  const { unmatched, uncovered } = cardFilterCheck.checkCardFilters("onepiece", [
    card("a", { color: "Red, Teal", power: "5000", cost: "3" }),
    card("b", { power: "5500" }),
  ])
  expect(unmatched).toEqual(
    expect.arrayContaining(["color:Blue", "power:6000", "keyword", "counter"]),
  )
  expect(unmatched).not.toContain("color:Red")
  expect(unmatched).not.toContain("power:5000")
  expect(unmatched).not.toContain("cost")
  expect(uncovered).toEqual(["color:Teal"])
})

it("leaves a system's first upload to a run that names it", async () => {
  const build = jest.spyOn(globalThis, "fetch")
  const server = jest.fn().mockResolvedValue(new Response(null, { status: 404 }))

  await syncLocalCards({ ...options, onlyPublished: true, fetch: server })

  expect(server.mock.calls.map(([, init]) => init.method)).toEqual(["HEAD"])
  expect(build).not.toHaveBeenCalled()
})
