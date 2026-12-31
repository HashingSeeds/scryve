import { openDatabaseSync } from "expo-sqlite"

import { catalogDb, resetCatalogDbConnection } from "./catalogDb"
import { __executedRunAsyncSql, __resetMockDatabases } from "../../test/support/mockExpoSqlite"

describe("local catalog SQLite database", () => {
  beforeEach(() => {
    catalogDb.clearAll()
  })

  it("indexes and queries MTG printings by set+collector number, name, and cardId", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "sol-cmm-412",
          cardId: "oracle-sol-ring",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "CMM",
          setName: "Commander Masters",
          collectorNumber: "412",
          rarity: "uncommon",
          finishes: ["normal", "foil"],
          tcgplayerId: 500001,
          imageUrl: "https://cards.scryfall.io/normal/front/a/b/sol-cmm-412.jpg",
          smallImageUrl: "https://cards.scryfall.io/small/front/a/b/sol-cmm-412.jpg",
        },
        {
          game: "mtg",
          printingId: "sol-fdn-259",
          cardId: "oracle-sol-ring",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "FDN",
          setName: "Foundations",
          collectorNumber: "0259",
          rarity: "uncommon",
          finishes: ["normal", "foil", "etched"],
        },
      ],
      "2026-11-24",
    )

    expect(catalogDb.hasPrintings("mtg")).toBe(true)
    expect(catalogDb.getMeta("printings:mtg:version")).toBe("2026-11-24")
    expect(catalogDb.findPrintingBySetNumber("mtg", "cmm", "0412")?.printingId).toBe("sol-cmm-412")
    expect(catalogDb.findPrintingBySetNumber("mtg", "FDN", "0259")?.printingId).toBe("sol-fdn-259")
    expect(catalogDb.hasPrintingsInSet("mtg", "cmm")).toBe(true)
    expect(catalogDb.hasPrintingsInSet("mtg", "missing")).toBe(false)
    expect(catalogDb.findPrintingsByCardId("mtg", "oracle-sol-ring")).toHaveLength(2)
    expect(catalogDb.findPrintingsByName("mtg", "sol ring").map((p) => p.setCode)).toEqual([
      "cmm",
      "fdn",
    ])
    expect(catalogDb.getPrintingsBatch("mtg", ["sol-cmm-412", "sol-fdn-259", "missing"]).size).toBe(
      2,
    )
    expect(
      catalogDb
        .findPrintingsByCardIdsBatch("mtg", ["oracle-sol-ring", "missing"])
        .get("oracle-sol-ring")
        ?.map((p) => p.setCode),
    ).toEqual(["cmm", "fdn"])
    expect(
      catalogDb
        .findPrintingsByNamesBatch("mtg", ["sol ring", "missing"])
        .get("sol ring")
        ?.map((p) => p.setCode),
    ).toEqual(["cmm", "fdn"])
  })

  it("adds the artist column to a catalog saved before it", async () => {
    __resetMockDatabases()
    resetCatalogDbConnection()
    openDatabaseSync("scryve-catalog.db", undefined, "/mock/cache/").execSync(`
      CREATE TABLE printings (
        game TEXT NOT NULL, printing_id TEXT NOT NULL, card_id TEXT NOT NULL, name TEXT NOT NULL,
        name_normalized TEXT NOT NULL, set_code TEXT NOT NULL, set_name TEXT,
        collector_number TEXT NOT NULL, rarity TEXT, finishes TEXT NOT NULL, tcgplayer_id INTEGER,
        image_url TEXT, small_image_url TEXT, PRIMARY KEY (game, printing_id)
      );
      PRAGMA user_version = 5;
    `)

    await catalogDb.replacePrintingsAsync(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "mbs-150",
          cardId: "ora-swamp",
          name: "Swamp",
          nameNormalized: "swamp",
          setCode: "mbs",
          collectorNumber: "150",
          finishes: ["nonfoil"],
          artist: "Lars Grant-West",
        },
      ],
      "v1",
    )
    expect(catalogDb.findPrintingsByName("mtg", "swamp")[0].artist).toBe("Lars Grant-West")
  })

  it("adds the stock_qty column to prices saved before schema 7", async () => {
    __resetMockDatabases()
    resetCatalogDbConnection()
    openDatabaseSync("scryve-catalog.db", undefined, "/mock/cache/").execSync(`
      CREATE TABLE prices (
        game TEXT NOT NULL, printing_id TEXT NOT NULL, finish TEXT NOT NULL, source TEXT NOT NULL,
        currency TEXT NOT NULL, retail_cents INTEGER, buylist_cents INTEGER, updated_at TEXT NOT NULL,
        PRIMARY KEY (game, printing_id, finish, source)
      );
      PRAGMA user_version = 6;
    `)

    await catalogDb.replacePricesAsync("mtg", [
      {
        game: "mtg",
        printingId: "sol-cmm",
        finish: "nonfoil",
        source: "cardkingdom",
        currency: "USD",
        retailCents: 249,
        stockQty: 2,
        updatedAt: "2026-12-03T00:00:00Z",
      },
    ])
    expect(catalogDb.getPricesForPrinting("mtg", "sol-cmm")[0].stockQty).toBe(2)
  })

  it("creates store_conditions when migrating from schema 7 and queries batches", async () => {
    __resetMockDatabases()
    resetCatalogDbConnection()
    openDatabaseSync("scryve-catalog.db", undefined, "/mock/cache/").execSync(`
      CREATE TABLE prices (
        game TEXT NOT NULL, printing_id TEXT NOT NULL, finish TEXT NOT NULL, source TEXT NOT NULL,
        currency TEXT NOT NULL, retail_cents INTEGER, buylist_cents INTEGER, updated_at TEXT NOT NULL,
        stock_qty INTEGER, PRIMARY KEY (game, printing_id, finish, source)
      );
      PRAGMA user_version = 7;
    `)

    await catalogDb.replaceStoreConditionsAsync("mtg", [
      {
        game: "mtg",
        printingId: "sol-cmm",
        store: "cardkingdom",
        nmCents: 249,
        nmQty: 1,
        lpCents: 199,
        lpQty: 3,
        anyCents: 149,
      },
      {
        game: "mtg",
        printingId: "sol-cmm",
        store: "manapool",
        nmCents: 220,
        lpCents: 185,
        anyCents: 130,
        nmQty: 2,
        lpQty: 2,
        anyQty: 2,
      },
    ])

    const rows = catalogDb.getStoreConditionsForPrinting("mtg", "sol-cmm")
    expect(rows).toHaveLength(2)
    expect(rows.find((row) => row.store === "cardkingdom")).toEqual({
      game: "mtg",
      printingId: "sol-cmm",
      store: "cardkingdom",
      nmCents: 249,
      nmQty: 1,
      lpCents: 199,
      lpQty: 3,
      anyCents: 149,
    })
    const batch = catalogDb.getStoreConditionsBatch("mtg", ["sol-cmm", "missing"])
    expect(batch.get("sol-cmm")).toHaveLength(2)
    expect(batch.get("missing")).toBeUndefined()
  })

  it("stores multi-market retail and buylist prices and generalizes across games", () => {
    catalogDb.replacePrintings(
      "pokemon",
      [
        {
          game: "pokemon",
          printingId: "sv01-081",
          cardId: "sv01-081",
          name: "Miraidon ex",
          nameNormalized: "miraidon ex",
          setCode: "sv01",
          collectorNumber: "081",
          rarity: "Double Rare",
          finishes: ["holofoil", "reverse_holo"],
        },
      ],
      "v1",
    )
    catalogDb.replacePrintings(
      "ygo",
      [
        {
          game: "ygo",
          printingId: "LOB-EN001:ultra",
          cardId: "89631139",
          name: "Blue-Eyes White Dragon",
          nameNormalized: "blue eyes white dragon",
          setCode: "LOB",
          collectorNumber: "EN001",
          rarity: "Ultra Rare",
          finishes: ["ultra_rare", "qcsr"],
        },
      ],
      "v1",
    )
    catalogDb.replacePrices("mtg", [
      {
        game: "mtg",
        printingId: "sol-cmm-412",
        finish: "normal",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 185,
        updatedAt: "2026-11-24",
      },
      {
        game: "mtg",
        printingId: "sol-cmm-412",
        finish: "normal",
        source: "cardkingdom",
        currency: "USD",
        retailCents: 249,
        buylistCents: 95,
        updatedAt: "2026-11-24",
      },
    ])

    expect(catalogDb.findPrintingBySetNumber("pokemon", "sv01", "081")?.finishes).toEqual([
      "holofoil",
      "reverse_holo",
    ])
    expect(catalogDb.findPrintingBySetNumber("ygo", "lob", "en001")?.rarity).toBe("Ultra Rare")
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "llanowar-pdmu-1star",
          cardId: "ora-llanowar",
          name: "Llanowar Elves",
          nameNormalized: "llanowar elves",
          setCode: "pdmu",
          setName: "Dominaria United Promos",
          collectorNumber: "1★",
          finishes: ["foil"],
        },
        {
          game: "mtg",
          printingId: "bolt-tsr-64",
          cardId: "ora-bolt",
          name: "Lightning Bolt",
          nameNormalized: "lightning bolt",
          setCode: "tsr",
          setName: "Time Spiral Remastered",
          collectorNumber: "64",
          finishes: ["nonfoil"],
        },
        {
          game: "mtg",
          printingId: "bolt-tsr-64star",
          cardId: "ora-bolt",
          name: "Lightning Bolt",
          nameNormalized: "lightning bolt",
          setCode: "tsr",
          setName: "Time Spiral Remastered",
          collectorNumber: "64★",
          finishes: ["foil"],
        },
      ],
      "v2",
    )
    expect(catalogDb.findPrintingBySetNumber("mtg", "pdmu", "1")?.printingId).toBe(
      "llanowar-pdmu-1star",
    )
    expect(catalogDb.findPrintingBySetNumber("mtg", "pdmu", "0001")?.printingId).toBe(
      "llanowar-pdmu-1star",
    )
    expect(catalogDb.findPrintingBySetNumber("mtg", "tsr", "0064★")?.printingId).toBe(
      "bolt-tsr-64star",
    )
    expect(catalogDb.findPrintingBySetNumber("mtg", "tsr", "0064")?.printingId).toBe("bolt-tsr-64")
    const batch = catalogDb.getPricesBatch("mtg", ["sol-cmm-412", "missing"])
    expect(batch.get("sol-cmm-412")).toHaveLength(2)
    expect(batch.get("missing")).toBeUndefined()
  })

  it("finishes imports that start at the same time", async () => {
    await Promise.all([
      catalogDb.replacePricesAsync("mtg", [
        {
          game: "mtg",
          printingId: "sol",
          finish: "normal",
          source: "tcgplayer",
          currency: "USD",
          retailCents: 100,
          updatedAt: "2026-11-25",
        },
      ]),
      catalogDb.replaceLocalCardsAsync(
        "mtg",
        [
          {
            cardId: "sol",
            nameKey: "sol ring",
            json: JSON.stringify({ cardId: "sol", name: "Sol Ring" }),
          },
        ],
        "v1",
      ),
    ])
    expect(catalogDb.getPricesForPrinting("mtg", "sol")).toHaveLength(1)
    expect(catalogDb.searchLocalCards("mtg", "sol", 3)).toHaveLength(1)
  })

  const localRow = (cardId: string, nameKey: string, rank?: number) => ({
    cardId,
    nameKey,
    rank,
    json: JSON.stringify({ cardId, name: nameKey }),
  })

  it("finds offline cards by exact name, then whole word, then name prefix, then word start, more played first", async () => {
    await catalogDb.replaceLocalCardsAsync(
      "mtg",
      [
        localRow("bolt-bend", "lightning bolt", 2),
        localRow("helix", "lightning helix", 1),
        localRow("lightning", "lightning"),
        localRow("ball", "ball lightning", 0),
        localRow("glint", "glint hawk"),
        localRow("wave", "boltwave", 3),
        localRow("bend", "bolt bend", 9),
      ],
      "v1",
    )

    const names = (key: string) =>
      catalogDb.searchLocalCards("mtg", key, 5).map((card) => card.name)
    expect(names("lightning")).toEqual([
      "lightning",
      "ball lightning",
      "lightning helix",
      "lightning bolt",
    ])
    expect(names("light")).toEqual([
      "lightning helix",
      "lightning bolt",
      "lightning",
      "ball lightning",
    ])
    expect(catalogDb.searchLocalCards("mtg", "bolt", 1).map((card) => card.name)).toEqual([
      "lightning bolt",
    ])
    expect(names("ight")).toEqual([])
    expect(catalogDb.searchLocalCards("pokemon", "light", 5)).toEqual([])
    expect(catalogDb.getMeta("localCards:mtg:version")).toBe("v1")
  })

  it("ranks an exact name above whole-phrase matches by popularity, breaking ties by start of name", async () => {
    await catalogDb.replaceLocalCardsAsync(
      "mtg",
      [
        localRow("exact", "sol ring", 9),
        localRow("prefix-popular", "sol ring bearer", 0),
        localRow("prefix-later", "sol ring aether", 8),
        localRow("boundary", "my sol ring", 0),
        localRow("other", "sol", 0),
      ],
      "v1",
    )

    expect(catalogDb.searchLocalCards("mtg", "sol ring", 5).map((card) => card.name)).toEqual([
      "sol ring",
      "sol ring bearer",
      "my sol ring",
      "sol ring aether",
    ])
  })

  it("matches skipped middle words, partial later words, and out-of-order words", async () => {
    await catalogDb.replaceLocalCardsAsync(
      "mtg",
      [
        localRow("magnus", "magnus the red", 1),
        localRow("swords", "swords to plowshares", 2),
        localRow("bolt", "lightning bolt", 0),
      ],
      "v1",
    )

    const names = (key: string) =>
      catalogDb.searchLocalCards("mtg", key, 3).map((card) => card.name)
    expect(names("magnus red")).toEqual(["magnus the red"])
    expect(names("swords plow")).toEqual(["swords to plowshares"])
    expect(names("magnus re")).toEqual(["magnus the red"])
    expect(names("swords plo")).toEqual(["swords to plowshares"])
    expect(names("bolt lightning")).toEqual(["lightning bolt"])
  })

  it("fills remaining results from a one-edit typo, and ignores gibberish", async () => {
    await catalogDb.replaceLocalCardsAsync(
      "mtg",
      [
        localRow("goyf", "tarmogoyf", 0),
        localRow("ring", "sol ring", 1),
        localRow("bolt", "lightning bolt", 2),
        localRow("slayer", "mage slayer", 3),
        localRow("magnus", "magnus the red", 4),
      ],
      "v1",
    )

    const names = (key: string) =>
      catalogDb.searchLocalCards("mtg", key, 5).map((card) => card.name)
    expect(names("tarmagoyf")).toEqual(["tarmogoyf"])
    expect(names("sol rign")).toEqual(["sol ring"])
    expect(names("lightnign bolt")).toEqual(["lightning bolt"])
    expect(names("lighni")).toEqual(["lightning bolt"])
    expect(names("xolt")).toEqual(["lightning bolt"])
    expect(names("blot")).toEqual(["lightning bolt"])
    expect(names("magb")).toEqual(["mage slayer", "magnus the red"])
    expect(names("zzzzqqq")).toEqual([])
  })

  it("finds a low-rank mistyped card even when 600 popular cards share a 2-letter substring", async () => {
    const filler = Array.from({ length: 600 }, (_, index) =>
      localRow(`arcane-${index}`, `arcane ward ${index}`, index),
    )
    await catalogDb.replaceLocalCardsAsync(
      "mtg",
      [...filler, localRow("goyf", "tarmogoyf", 8000)],
      "v1",
    )

    expect(catalogDb.searchLocalCards("mtg", "tarmagoyf", 5).map((card) => card.name)).toEqual([
      "tarmogoyf",
    ])
  })

  it("keeps every async printing insert within SQLite's bind-parameter limit", async () => {
    __resetMockDatabases()
    resetCatalogDbConnection()
    const rows = Array.from({ length: 2000 }, (_, index) => ({
      game: "mtg",
      printingId: `stress-${index}`,
      cardId: `stress-${index}`,
      name: `Stress Card ${index}`,
      nameNormalized: `stress card ${index}`,
      setCode: "tst",
      collectorNumber: String(index),
      finishes: ["nonfoil"],
    }))
    await catalogDb.replacePrintingsAsync("mtg", rows, "v1")
    const inserts = __executedRunAsyncSql.filter((sql) =>
      sql.includes("INSERT INTO printings_staging"),
    )
    expect(inserts.length).toBeGreaterThan(0)
    for (const sql of inserts) {
      expect((sql.match(/\?/g) ?? []).length).toBeLessThanOrEqual(32766)
    }
    expect(catalogDb.findPrintingsByName("mtg", "stress card 1999")).toHaveLength(1)
  })

  it("stores and retrieves local cards by id or exact name and Magic rulings by oracleId", async () => {
    expect(catalogDb.hasCardRulings("mtg")).toBe(false)
    await catalogDb.replaceLocalCardsAsync(
      "mtg",
      [
        {
          cardId: "bolt-id",
          nameKey: "lightning bolt",
          rank: 1,
          json: JSON.stringify({
            cardId: "bolt-id",
            oracleId: "bolt-oracle",
            name: "Lightning Bolt",
          }),
        },
      ],
      "v1",
    )
    expect(catalogDb.getLocalCard("mtg", "bolt-id")).toMatchObject({ oracleId: "bolt-oracle" })
    expect(catalogDb.findLocalCardByName("mtg", "lightning bolt")).toMatchObject({
      cardId: "bolt-id",
      oracleId: "bolt-oracle",
    })
    expect(catalogDb.findLocalCardByName("mtg", "lightning")).toBeUndefined()

    const rulingLine = JSON.stringify({
      oracleId: "bolt-oracle",
      rulings: [{ publishedAt: "2020-01-01", comment: "Deals 3 damage." }],
    })
    await catalogDb.replaceCardRulingsAsync(
      "mtg",
      [{ cardId: "bolt-oracle", json: rulingLine }],
      "r-v1",
    )
    expect(catalogDb.hasCardRulings("mtg")).toBe(true)
    expect(catalogDb.getMeta("cardRulings:mtg:version")).toBe("r-v1")
    expect(catalogDb.getCardRulings("mtg", "bolt-oracle")).toEqual([
      { publishedAt: "2020-01-01", comment: "Deals 3 damage." },
    ])
    expect(catalogDb.getCardRulings("mtg", "missing-oracle")).toBeUndefined()

    const qaLine = JSON.stringify({
      cardId: "OP01-024",
      rulings: [{ question: "Can I play this rested?", comment: "Yes.", source: "OP01 Q&A" }],
    })
    await catalogDb.replaceCardRulingsAsync(
      "onepiece",
      [{ cardId: "OP01-024", json: qaLine }],
      "op-v1",
    )
    expect(catalogDb.getCardRulings("onepiece", "OP01-024")).toEqual([
      { question: "Can I play this rested?", comment: "Yes.", source: "OP01 Q&A" },
    ])

    expect(
      catalogDb.findLocalCardsByNames("mtg", ["lightning bolt", "missing"]).map((c) => c.cardId),
    ).toEqual(["bolt-id"])
    expect(
      catalogDb.findLocalCardsByNamePrefix("mtg", "lightning ", 5).map((c) => c.cardId),
    ).toEqual(["bolt-id"])

    catalogDb.clearAll()
    expect(catalogDb.hasCardRulings("mtg")).toBe(false)
    expect(catalogDb.getCardRulings("mtg", "bolt-oracle")).toBeUndefined()
  })
})
