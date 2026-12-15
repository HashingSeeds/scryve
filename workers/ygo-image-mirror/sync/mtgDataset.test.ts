import { gunzipSync, gzipSync } from "node:zlib"

import { syncMagicDataset } from "./mtgDataset"

const BULK = {
  updated_at: "2026-11-04T10:02:03.736+00:00",
  jsonl_download_uri: "https://data.scryfall.io/oracle-cards/oracle-cards.jsonl.gz",
}

const RULINGS_BULK = {
  updated_at: "2026-11-04T10:05:00.000+00:00",
  jsonl_download_uri: "https://data.scryfall.io/rulings/rulings.jsonl.gz",
}

function cardLine(id: string, layout = "normal") {
  return JSON.stringify({
    id,
    oracle_id: `oracle-${id}`,
    name: `Card ${id}`,
    layout,
    oracle_text: "Text",
  })
}

function rulingLine(oracleId: string, publishedAt: string, comment: string, source = "wotc") {
  return JSON.stringify({ oracle_id: oracleId, source, published_at: publishedAt, comment })
}

function fetcherFor(
  cardLines: string[],
  rulingLines: string[] = [rulingLine("oracle-a", "2024-01-01", "Works.")],
) {
  return jest
    .fn()
    .mockResolvedValueOnce(Response.json(BULK))
    .mockResolvedValueOnce(new Response(gzipSync(cardLines.join("\n") + "\n")))
    .mockResolvedValueOnce(Response.json(RULINGS_BULK))
    .mockResolvedValueOnce(new Response(gzipSync(rulingLines.join("\n") + "\n")))
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
}

describe("Magic dataset sync", () => {
  it("uploads slim deck cards, local cards with oracleId, and official rulings gzip-encoded", async () => {
    const fetcher = fetcherFor(
      [cardLine("b"), cardLine("t", "token"), cardLine("a")],
      [
        rulingLine("oracle-b", "2024-06-01", "Later."),
        rulingLine("oracle-b", "2021-01-01", "Earlier."),
        rulingLine("oracle-b", "2025-01-01", "Ignore.", "scryfall"),
        rulingLine("oracle-a", "2022-05-01", "Card A."),
      ],
    )

    await expect(
      syncMagicDataset({
        mirrorBaseUrl: "https://images.example",
        mirrorToken: "secret",
        minCards: 2,
        minRulingCards: 2,
        fetch: fetcher,
        report: jest.fn(),
      }),
    ).resolves.toMatchObject({
      version: BULK.updated_at,
      cards: 2,
      rulingsVersion: RULINGS_BULK.updated_at,
      rulingCards: 2,
      rulings: 3,
    })

    expect(fetcher).toHaveBeenNthCalledWith(2, BULK.jsonl_download_uri, expect.anything())
    expect(fetcher).toHaveBeenNthCalledWith(4, RULINGS_BULK.jsonl_download_uri, expect.anything())
    const [url, init] = fetcher.mock.calls[4]
    expect(url).toBe("https://images.example/datasets/mtg/cards.json")
    expect(init).toMatchObject({
      method: "PUT",
      headers: expect.objectContaining({ authorization: "Bearer secret" }),
    })
    const uploaded = JSON.parse(gunzipSync(init.body).toString())
    expect(uploaded.version).toBe(BULK.updated_at)
    expect(uploaded.cards.map((card: { name: string }) => card.name)).toEqual(["Card a", "Card b"])
    expect(uploaded.cards[0]).not.toHaveProperty("oracleText")
    expect(uploaded.cards[0].textKey).toBe("text")
    expect(uploaded.textIndex).toEqual({ text: "0,1" })

    const [localUrl, localInit] = fetcher.mock.calls[5]
    expect(localUrl).toBe("https://images.example/datasets/mtg/local-cards.jsonl")
    const [header, ...lines] = gunzipSync(localInit.body).toString().split("\n")
    expect(JSON.parse(header)).toEqual({ version: BULK.updated_at })
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      expect.objectContaining({
        cardId: "b",
        oracleId: "oracle-b",
        name: "Card b",
        oracleText: "Text",
      }),
      expect.objectContaining({
        cardId: "a",
        oracleId: "oracle-a",
        name: "Card a",
        oracleText: "Text",
      }),
    ])

    const [rulingsUrl, rulingsInit] = fetcher.mock.calls[6]
    expect(rulingsUrl).toBe("https://images.example/datasets/mtg/rulings.jsonl")
    const [rHeader, ...rLines] = gunzipSync(rulingsInit.body).toString().split("\n")
    expect(JSON.parse(rHeader)).toEqual({ version: RULINGS_BULK.updated_at })
    expect(rLines.map((line) => JSON.parse(line))).toEqual([
      { oracleId: "oracle-a", rulings: [{ publishedAt: "2022-05-01", comment: "Card A." }] },
      {
        oracleId: "oracle-b",
        rulings: [
          { publishedAt: "2021-01-01", comment: "Earlier." },
          { publishedAt: "2024-06-01", comment: "Later." },
        ],
      },
    ])
  })

  it("refuses to upload a short dataset or short rulings and skips the upload on a dry run", async () => {
    const short = fetcherFor([cardLine("a")])
    await expect(
      syncMagicDataset({
        mirrorBaseUrl: "https://images.example",
        mirrorToken: "secret",
        minCards: 2,
        minRulingCards: 1,
        fetch: short,
        report: jest.fn(),
      }),
    ).rejects.toThrow("Refusing to upload 1 cards")
    expect(short).toHaveBeenCalledTimes(4)

    const shortRulings = fetcherFor(
      [cardLine("a"), cardLine("b")],
      [rulingLine("oracle-a", "2024-01-01", "Only one.")],
    )
    await expect(
      syncMagicDataset({
        mirrorBaseUrl: "https://images.example",
        mirrorToken: "secret",
        minCards: 2,
        minRulingCards: 2,
        fetch: shortRulings,
        report: jest.fn(),
      }),
    ).rejects.toThrow("Refusing to upload rulings for 1 cards")
    expect(shortRulings).toHaveBeenCalledTimes(4)

    const dryRun = fetcherFor([cardLine("a")])
    await syncMagicDataset({
      mirrorBaseUrl: "",
      mirrorToken: "",
      dryRun: true,
      minCards: 1,
      minRulingCards: 1,
      fetch: dryRun,
      report: jest.fn(),
    })
    expect(dryRun).toHaveBeenCalledTimes(4)
  })

  it("includes extracted keywordReminders in the local-cards header when cards carry reminder text", async () => {
    const borg = JSON.stringify({
      id: "borg",
      oracle_id: "oracle-borg",
      name: "The Borg Queen",
      layout: "normal",
      keywords: ["Assimilate"],
      oracle_text:
        "Assimilate that card. (To assimilate a card, put it onto the battlefield under your control with a +1/+1 counter.)",
    })
    const fetcher = fetcherFor([borg, cardLine("a")])
    await syncMagicDataset({
      mirrorBaseUrl: "https://images.example",
      mirrorToken: "secret",
      minCards: 2,
      minRulingCards: 1,
      fetch: fetcher,
      report: jest.fn(),
    })
    const [, localInit] = fetcher.mock.calls[5]
    const [header] = gunzipSync(localInit.body).toString().split("\n")
    expect(JSON.parse(header)).toEqual({
      version: BULK.updated_at,
      keywordReminders: {
        Assimilate: {
          text: "To assimilate a card, put it onto the battlefield under your control with a +1/+1 counter.",
          cardName: "The Borg Queen",
        },
      },
    })
  })
})
