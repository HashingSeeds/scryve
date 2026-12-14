import { catalogDb } from "@/storage/catalogDb"

import { lookupOfflineMagicRulings, syncMagicRulings } from "./cardRulings"
import { syncLocalCards } from "./localCards"
import { encodeLocalCards } from "../../../convex/lib/localCards"
import { encodeMagicRulings } from "../../../convex/lib/magicDataset"

const DAY = 86_400_000

const rulingsFile = encodeMagicRulings("r1", [
  {
    oracleId: "oracle-blood-moon",
    rulings: [{ publishedAt: "2020-08-07", comment: "Nonbasic lands become Mountains." }],
  },
])

const cardsFile = encodeLocalCards("c1", [
  {
    cardId: "print-blood-moon",
    oracleId: "oracle-blood-moon",
    name: "Blood Moon",
    oracleText: "Nonbasic lands are Mountains.",
  },
  {
    cardId: "print-bears",
    oracleId: "oracle-bears",
    name: "Grizzly Bears",
    oracleText: "",
  },
])

beforeEach(() => catalogDb.clearAll())

it("syncs rulings weekly with etag revalidation", async () => {
  const fetcher = jest
    .fn()
    .mockResolvedValueOnce(new Response(rulingsFile, { headers: { etag: '"r-etag"' } }))
    .mockResolvedValueOnce(new Response(null, { status: 304 }))

  await expect(syncMagicRulings({ fetcher, now: 0 })).resolves.toBe(true)
  expect(catalogDb.hasCardRulings("mtg")).toBe(true)
  expect(catalogDb.getCardRulings("mtg", "oracle-blood-moon")).toEqual([
    { publishedAt: "2020-08-07", comment: "Nonbasic lands become Mountains." },
  ])

  await expect(syncMagicRulings({ fetcher, now: DAY })).resolves.toBe(false)
  expect(fetcher).toHaveBeenCalledTimes(1)

  await expect(syncMagicRulings({ fetcher, now: 8 * DAY })).resolves.toBe(false)
  expect(fetcher).toHaveBeenLastCalledWith(expect.any(String), {
    headers: { "If-None-Match": '"r-etag"' },
  })
})

it("resolves offline rulings by oracleId, local_cards id/name, or printings, and falls back for unknown cards", async () => {
  expect(
    lookupOfflineMagicRulings({
      scryfallId: "print-blood-moon",
      oracleId: "oracle-blood-moon",
      name: "Blood Moon",
    }),
  ).toBeUndefined()

  await syncMagicRulings({
    fetcher: jest.fn().mockResolvedValue(new Response(rulingsFile)),
    now: 0,
  })
  await syncLocalCards("mtg", {
    fetcher: jest.fn().mockResolvedValue(new Response(cardsFile)),
    now: 0,
  })

  expect(
    lookupOfflineMagicRulings({ scryfallId: "other-printing", oracleId: "oracle-blood-moon" }),
  ).toEqual([{ publishedAt: "2020-08-07", comment: "Nonbasic lands become Mountains." }])

  expect(lookupOfflineMagicRulings({ scryfallId: "print-blood-moon" })).toEqual([
    { publishedAt: "2020-08-07", comment: "Nonbasic lands become Mountains." },
  ])

  expect(lookupOfflineMagicRulings({ scryfallId: "alt-printing-id", name: "Blood Moon" })).toEqual([
    { publishedAt: "2020-08-07", comment: "Nonbasic lands become Mountains." },
  ])

  catalogDb.replacePrintings(
    "mtg",
    [
      {
        game: "mtg",
        printingId: "printing-only-id",
        cardId: "oracle-blood-moon",
        name: "Blood Moon",
        nameNormalized: "blood moon",
        setCode: "2xm",
        collectorNumber: "118",
        finishes: ["nonfoil"],
      },
    ],
    "p1",
  )
  expect(lookupOfflineMagicRulings({ scryfallId: "printing-only-id" })).toEqual([
    { publishedAt: "2020-08-07", comment: "Nonbasic lands become Mountains." },
  ])

  expect(
    lookupOfflineMagicRulings({
      scryfallId: "print-bears",
      oracleId: "oracle-bears",
      name: "Grizzly Bears",
    }),
  ).toEqual([])

  expect(
    lookupOfflineMagicRulings({
      scryfallId: "brand-new-print",
      oracleId: "brand-new-oracle",
      name: "Brand New Spoiler",
    }),
  ).toBeUndefined()
})
