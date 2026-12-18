import { act, renderHook } from "@testing-library/react-native"

import { catalogDb } from "@/storage/catalogDb"

import {
  lookupOfflineCardRulings,
  offlineCardRulingCount,
  searchCardRulings,
  syncCardRulings,
  useCardRulingsSearch,
} from "./cardRulings"
import { syncLocalCards } from "./localCards"
import { encodeCardRulings } from "../../../convex/lib/cardRulings"
import { encodeLocalCards } from "../../../convex/lib/localCards"
import { encodeMagicRulings } from "../../../convex/lib/magicDataset"

const DAY = 86_400_000

const rulingsFile = encodeMagicRulings("2026-12-14T10:00:32.772+00:00", [
  {
    oracleId: "oracle-blood-moon",
    rulings: [{ publishedAt: "2020-08-07", comment: "Nonbasic lands become Mountains." }],
  },
])

const cardsFile = encodeLocalCards("2026-12-14T10:01:59.718+00:00", [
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

  await expect(syncCardRulings("mtg", { fetcher, now: 0 })).resolves.toBe(true)
  expect(catalogDb.hasCardRulings("mtg")).toBe(true)
  expect(catalogDb.getCardRulings("mtg", "oracle-blood-moon")).toEqual([
    { publishedAt: "2020-08-07", comment: "Nonbasic lands become Mountains." },
  ])

  await expect(syncCardRulings("mtg", { fetcher, now: DAY })).resolves.toBe(false)
  expect(fetcher).toHaveBeenCalledTimes(1)

  await expect(syncCardRulings("mtg", { fetcher, now: 8 * DAY })).resolves.toBe(false)
  expect(fetcher).toHaveBeenLastCalledWith(expect.any(String), {
    headers: { "If-None-Match": '"r-etag"' },
  })
})

it("resolves offline rulings by oracleId, local_cards id/name, or printings, and falls back for unknown cards", async () => {
  expect(
    lookupOfflineCardRulings({
      game: "mtg",
      cardId: "print-blood-moon",
      oracleId: "oracle-blood-moon",
      name: "Blood Moon",
    }),
  ).toBeUndefined()

  await syncCardRulings("mtg", {
    fetcher: jest.fn().mockResolvedValue(new Response(rulingsFile)),
    now: 0,
  })
  await syncLocalCards("mtg", {
    fetcher: jest.fn().mockResolvedValue(new Response(cardsFile)),
    now: 0,
  })

  expect(
    lookupOfflineCardRulings({
      game: "mtg",
      cardId: "other-printing",
      oracleId: "oracle-blood-moon",
    }),
  ).toEqual([{ publishedAt: "2020-08-07", comment: "Nonbasic lands become Mountains." }])

  expect(lookupOfflineCardRulings({ game: "mtg", cardId: "print-blood-moon" })).toEqual([
    { publishedAt: "2020-08-07", comment: "Nonbasic lands become Mountains." },
  ])

  expect(
    lookupOfflineCardRulings({ game: "mtg", cardId: "alt-printing-id", name: "Blood Moon" }),
  ).toEqual([{ publishedAt: "2020-08-07", comment: "Nonbasic lands become Mountains." }])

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
  expect(lookupOfflineCardRulings({ game: "mtg", cardId: "printing-only-id" })).toEqual([
    { publishedAt: "2020-08-07", comment: "Nonbasic lands become Mountains." },
  ])

  expect(
    lookupOfflineCardRulings({
      game: "mtg",
      cardId: "print-bears",
      oracleId: "oracle-bears",
      name: "Grizzly Bears",
    }),
  ).toEqual([])

  expect(
    lookupOfflineCardRulings({
      game: "mtg",
      cardId: "brand-new-print",
      oracleId: "brand-new-oracle",
      name: "Brand New Spoiler",
    }),
  ).toBeUndefined()
})

it("falls back instead of returning [] when local_cards is newer than the rulings snapshot", async () => {
  await syncCardRulings("mtg", {
    fetcher: jest.fn().mockResolvedValue(
      new Response(
        encodeMagicRulings("2026-12-07T10:00:32.000+00:00", [
          {
            oracleId: "oracle-blood-moon",
            rulings: [{ publishedAt: "2020-08-07", comment: "Nonbasic lands become Mountains." }],
          },
        ]),
      ),
    ),
    now: 0,
  })
  await syncLocalCards("mtg", {
    fetcher: jest.fn().mockResolvedValue(
      new Response(
        encodeLocalCards("2026-12-14T10:01:59.000+00:00", [
          {
            cardId: "print-new-card",
            oracleId: "oracle-new-card",
            name: "New Release Card",
            oracleText: "Draw a card.",
          },
        ]),
      ),
    ),
    now: 0,
  })

  expect(
    lookupOfflineCardRulings({
      game: "mtg",
      cardId: "print-new-card",
      oracleId: "oracle-new-card",
      name: "New Release Card",
    }),
  ).toBeUndefined()
})

describe("searchCardRulings", () => {
  async function seedMagic() {
    await syncLocalCards("mtg", {
      fetcher: jest.fn().mockResolvedValue(
        new Response(
          encodeLocalCards("2026-12-14T10:01:59.718+00:00", [
            {
              cardId: "print-doubling",
              oracleId: "oracle-doubling",
              name: "Doubling Season",
              rank: 20,
              oracleText: "If an effect would put counters on a permanent...",
            },
            {
              cardId: "print-blood-moon",
              oracleId: "oracle-blood-moon",
              name: "Blood Moon",
              rank: 50,
              oracleText: "Nonbasic lands are Mountains.",
            },
            {
              cardId: "print-urborg-legends",
              oracleId: "oracle-urborg-legends",
              name: "Urborg",
              rank: 8000,
              oracleText: "{T}: Add {B}.",
            },
            {
              cardId: "print-swamp",
              oracleId: "oracle-swamp",
              name: "Swamp",
              rank: 1,
              oracleText: "({T}: Add {B}.)",
            },
            {
              cardId: "print-urborg",
              oracleId: "oracle-urborg",
              name: "Urborg, Tomb of Yawgmoth",
              rank: 30,
              oracleText: "Each land is a Swamp in addition to its other land types.",
            },
            {
              cardId: "print-flash",
              oracleId: "oracle-flash",
              name: "Flash",
              rank: 900,
              oracleText: "You may put a creature card from your hand onto the battlefield.",
            },
            {
              cardId: "print-oring",
              oracleId: "oracle-oring",
              name: "Oblivion Ring",
              rank: 400,
              oracleText: "When Oblivion Ring enters, exile another target nonland permanent.",
            },
          ]),
        ),
      ),
      now: 0,
    })
    await syncCardRulings("mtg", {
      fetcher: jest.fn().mockResolvedValue(
        new Response(
          encodeMagicRulings("2026-12-14T10:00:32.772+00:00", [
            {
              oracleId: "oracle-doubling",
              rulings: [
                {
                  publishedAt: "2020-08-07",
                  comment:
                    "Planeswalkers will enter the battlefield with double the normal number of loyalty counters.",
                },
                {
                  publishedAt: "2020-08-07",
                  comment: "If two Doubling Seasons are on the battlefield, multiply by four.",
                },
              ],
            },
            {
              oracleId: "oracle-blood-moon",
              rulings: [
                {
                  publishedAt: "2020-08-07",
                  comment: "Nonbasic lands lose all abilities printed on them.",
                },
              ],
            },
            {
              oracleId: "oracle-urborg",
              rulings: [
                {
                  publishedAt: "2021-03-19",
                  comment:
                    "If Blood Moon is on the battlefield, Urborg loses its ability and lands are not Swamps.",
                },
              ],
            },
            {
              oracleId: "oracle-flash",
              rulings: [
                {
                  publishedAt: "2018-03-16",
                  comment: "You choose whether to pay when the creature enters the battlefield.",
                },
              ],
            },
            {
              oracleId: "oracle-oring",
              rulings: [
                {
                  publishedAt: "2008-10-01",
                  comment:
                    "If Oblivion Ring leaves before its first trigger resolves, exile stays.",
                },
              ],
            },
          ]),
        ),
      ),
      now: 0,
    })
  }

  it("matches card + topic queries, explicit rulings intent, and abbreviated card prefixes", async () => {
    await seedMagic()

    const pwHits = searchCardRulings("mtg", "doubling season planeswalker")
    expect(pwHits).toHaveLength(1)
    expect(pwHits[0]).toMatchObject({
      card: expect.objectContaining({ name: "Doubling Season" }),
      complete: true,
      ruling: expect.objectContaining({
        comment: expect.stringContaining("loyalty counters"),
      }),
    })

    const intentHits = searchCardRulings("mtg", "blood moon rulings")
    expect(intentHits).toHaveLength(1)
    expect(intentHits[0].card.name).toBe("Blood Moon")
    expect(intentHits[0].complete).toBe(true)

    const prefixHits = searchCardRulings("mtg", "urborg swamp")
    expect(prefixHits).toHaveLength(1)
    expect(prefixHits[0].card.name).toBe("Urborg, Tomb of Yawgmoth")
  })

  it("suppresses noise for glossary keywords and cards whose rulings do not answer the topic", async () => {
    await seedMagic()
    const glossaryTerms = new Set(["flash", "trample"])

    expect(
      searchCardRulings("mtg", "flash creature enters battlefield", { glossaryTerms }),
    ).toEqual([])
    expect(searchCardRulings("mtg", "commander under oblivion ring", { glossaryTerms })).toEqual([])
    expect(searchCardRulings("mtg", "blood moon")).toEqual([])
  })

  it("supports non-Magic Q&A rulings, duplicate card names, and card-code lookup", async () => {
    await catalogDb.replaceLocalCardsAsync(
      "onepiece",
      [
        {
          cardId: "OP01-024",
          nameKey: "monkey d luffy",
          rank: 1,
          json: JSON.stringify({
            cardId: "OP01-024",
            name: "Monkey.D.Luffy",
            setCode: "OP01",
            collectorNumber: "OP01-024",
          }),
        },
        {
          cardId: "ST01-012",
          nameKey: "monkey d luffy",
          rank: 2,
          json: JSON.stringify({
            cardId: "ST01-012",
            name: "Monkey.D.Luffy",
            setCode: "ST01",
            collectorNumber: "ST01-012",
          }),
        },
      ],
      "2026-12-15T00:00:00Z",
    )
    const qaLines = encodeCardRulings("2026-12-15T00:00:00Z", [
      {
        cardId: "OP01-024",
        rulings: [
          {
            question: "Can this character bypass a Blocker?",
            comment: "Yes, the opponent cannot activate Blocker during this battle.",
            source: "OP01 Q&A",
          },
        ],
      },
      {
        cardId: "ST01-012",
        rulings: [
          {
            question: "Does Rush work on the turn it is played?",
            comment: "Yes, this character can attack immediately.",
            source: "ST01 Q&A",
          },
        ],
      },
    ])
      .split("\n")
      .slice(1)
    await catalogDb.replaceCardRulingsAsync(
      "onepiece",
      [
        { cardId: "OP01-024", json: qaLines[0] },
        { cardId: "ST01-012", json: qaLines[1] },
      ],
      "2026-12-15T00:00:00Z",
    )

    expect(lookupOfflineCardRulings({ game: "onepiece", cardId: "OP01-024" })).toEqual([
      {
        question: "Can this character bypass a Blocker?",
        comment: "Yes, the opponent cannot activate Blocker during this battle.",
        source: "OP01 Q&A",
      },
    ])

    const byName = searchCardRulings("onepiece", "monkey d luffy rush")
    expect(byName).toHaveLength(1)
    expect(byName[0]).toMatchObject({
      card: expect.objectContaining({ cardId: "ST01-012" }),
      cardQualifier: "ST01-012",
      complete: true,
    })

    const byCode = searchCardRulings("onepiece", "OP01-024 blocker")
    expect(byCode).toHaveLength(1)
    expect(byCode[0].card.cardId).toBe("OP01-024")
  })

  it("refreshes useCardRulingsSearch when local_cards finishes importing after rulings", async () => {
    await syncCardRulings("mtg", {
      fetcher: jest.fn().mockResolvedValue(new Response(rulingsFile)),
      now: 0,
    })

    const { result } = renderHook(() => useCardRulingsSearch("mtg", "blood moon nonbasic"))
    expect(result.current).toEqual([])

    await act(async () => {
      await syncLocalCards("mtg", {
        fetcher: jest.fn().mockResolvedValue(new Response(cardsFile)),
        now: 0,
      })
    })

    expect(result.current).toHaveLength(1)
    expect(result.current[0].card.name).toBe("Blood Moon")
  })

  it("resolves rulings via printings when cached local_cards predates oracleId", async () => {
    const legacyCard = {
      cardId: "print-blood-moon",
      name: "Blood Moon",
      oracleText: "Nonbasic lands are Mountains.",
    }
    await catalogDb.replaceLocalCardsAsync(
      "mtg",
      [
        {
          cardId: legacyCard.cardId,
          nameKey: "blood moon",
          rank: 10,
          json: JSON.stringify(legacyCard),
        },
      ],
      "2026-12-07T00:00:00Z",
    )
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "print-blood-moon",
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
    await syncCardRulings("mtg", {
      fetcher: jest.fn().mockResolvedValue(new Response(rulingsFile)),
      now: 0,
    })

    expect(offlineCardRulingCount("mtg", legacyCard)).toBe(1)
    const hits = searchCardRulings("mtg", "blood moon nonbasic")
    expect(hits).toHaveLength(1)
    expect(hits[0].card.name).toBe("Blood Moon")
  })
})
