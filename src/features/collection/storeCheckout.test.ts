import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrice, CatalogPrinting } from "@/storage/catalogDbTypes"
import { localCardDb } from "@/storage/localDb"
import { storage } from "@/utils/storage"

import { computeDeckOwnership } from "./deckOwnership"
import {
  checkoutRowKey,
  checkoutStores,
  compareStoreCheckouts,
  indexStoreOffers,
  loadCheckoutCatalog,
  otherStoreOffer,
  planStoreCheckout,
  planStoreCheckoutFromCatalog,
  preferredCheckoutCondition,
  preferredCheckoutStore,
  setPreferredCheckoutCondition,
  setPreferredCheckoutStore,
  splitStoreCheckout,
  toBuyConditionForCheckout,
  type PrintingPicks,
  type StoreCheckout,
} from "./storeCheckout"

function printing(
  printingId: string,
  cardId: string,
  name: string,
  setCode: string,
  tcgplayerId?: number,
): CatalogPrinting {
  return {
    game: "mtg",
    printingId,
    cardId,
    name,
    nameNormalized: name.toLowerCase(),
    setCode,
    collectorNumber: "1",
    finishes: ["nonfoil"],
    tcgplayerId,
  }
}

function price(
  printingId: string,
  source: string,
  retailCents: number,
  finish = "nonfoil",
): CatalogPrice {
  return {
    game: "mtg",
    printingId,
    finish,
    source,
    currency: "USD",
    retailCents,
    updatedAt: "2026-11-28T00:00:00Z",
  }
}

describe("planStoreCheckout", () => {
  beforeEach(() => {
    localCardDb.clearAll()
    catalogDb.clearAll()
    catalogDb.replacePrintings(
      "mtg",
      [
        printing("sol-cmm", "ora-sol", "Sol Ring", "cmm", 1),
        printing("sol-c21", "ora-sol", "Sol Ring", "c21", 2),
        printing("bolt-fdn", "ora-bolt", "Lightning Bolt", "fdn", 3),
        printing("alchemy", "ora-alchemy", "A-Digital Card", "ymid"),
        printing("tower", "ora-tower", "Command Tower", "cmm", 4),
      ],
      "v1",
    )
    catalogDb.replacePrices("mtg", [
      price("sol-cmm", "tcgplayer", 300),
      price("sol-c21", "tcgplayer", 150),
      price("sol-c21", "cardkingdom", 250),
      price("bolt-fdn", "tcgplayer", 100),
      price("alchemy", "cardkingdom", 50),
    ])
  })

  const deck = [
    { name: "Sol Ring", oracleId: "ora-sol", quantity: 1 },
    { name: "Lightning Bolt", oracleId: "ora-bolt", scryfallId: "bolt-fdn", quantity: 4 },
    { name: "A-Digital Card", oracleId: "ora-alchemy", quantity: 1 },
    { name: "Sol Rnig", quantity: 2 },
    { name: "Command Tower", oracleId: "ora-tower", quantity: 1 },
  ]

  it("sends TCGplayer product ids, prices a card without a deck printing at its cheapest, and leaves out what the store lacks", () => {
    const { items } = computeDeckOwnership("mtg", deck)
    const plan = planStoreCheckout("mtg", items, "tcgplayer")

    expect(plan.lines.map(({ item, problem }) => [item.name, problem])).toEqual([
      ["Sol Ring", undefined],
      ["Lightning Bolt", undefined],
      ["A-Digital Card", "not_sold"],
      ["Sol Rnig", "unknown_card"],
      ["Command Tower", undefined],
    ])
    expect(plan.cardCount).toBe(6)
    expect(plan.totalCents).toBe(150 + 4 * 100)
    expect(plan.unpricedCount).toBe(1)
    expect(decodeURIComponent(plan.url ?? "")).toContain("c=1-2||4-3||1-4")
  })

  it("sends a card one store lacks to the store that lists it", () => {
    const { items } = computeDeckOwnership("mtg", deck)
    const plan = planStoreCheckout("mtg", items, "cardkingdom")

    expect(plan.lines.map(({ problem }) => problem)).toEqual([
      undefined,
      "not_sold",
      undefined,
      "unknown_card",
      "not_sold",
    ])
    expect(plan.totalCents).toBe(250 + 50)
    expect(new URL(plan.url ?? "").searchParams.get("c")).toBe("1 Sol Ring\n1 A-Digital Card")
  })

  it("offers each card the chosen store lacks at the cheapest other store, and splits moved cards into that store's cart", () => {
    const { items } = computeDeckOwnership("mtg", deck)
    const catalog = loadCheckoutCatalog("mtg", items, { includeCardKingdomMeta: true })
    const plans = (["cardkingdom", "tcgplayer"] as const).map((store) =>
      planStoreCheckoutFromCatalog(catalog, store),
    )

    const lookup = indexStoreOffers(plans)
    const rowKey = (cardId: string) => checkoutRowKey(items.find((item) => item.cardId === cardId)!)
    expect(otherStoreOffer(lookup, "cardkingdom", rowKey("ora-bolt"))).toMatchObject({
      store: "tcgplayer",
      line: { unitCents: 100 },
    })
    expect(otherStoreOffer(lookup, "cardkingdom", rowKey("ora-tower"))).toMatchObject({
      store: "tcgplayer",
      line: { unitCents: undefined },
    })
    expect(otherStoreOffer(lookup, "tcgplayer", rowKey("ora-alchemy"))?.store).toBe("cardkingdom")
    expect(otherStoreOffer(lookup, "cardkingdom", rowKey("name:sol rnig"))).toBeUndefined()

    const carts = splitStoreCheckout(
      catalog,
      "cardkingdom",
      new Map([[rowKey("ora-bolt"), "tcgplayer" as const]]),
      {},
      "LP+",
    )
    expect(carts.map(({ store, cardCount }) => [store, cardCount])).toEqual([
      ["cardkingdom", 2],
      ["tcgplayer", 4],
    ])
    expect(new URL(carts[0].url ?? "").searchParams.get("c")).toBe("1 Sol Ring\n1 A-Digital Card")
    expect(decodeURIComponent(carts[1].url ?? "")).toContain("c=4-3")

    const emptied = splitStoreCheckout(
      catalog,
      "cardkingdom",
      new Map([
        [rowKey("ora-sol"), "tcgplayer" as const],
        [rowKey("ora-alchemy"), "tcgplayer" as const],
      ]),
      {},
      "LP+",
    )
    expect(emptied.map(({ store, cardCount }) => [store, cardCount])).toEqual([["tcgplayer", 1]])
  })

  it("starts TCGplayer from the deck's printing, and a pick swaps it for this order", () => {
    catalogDb.replacePrices("mtg", [
      price("sol-cmm", "tcgplayer", 300),
      price("sol-c21", "tcgplayer", 150),
      price("sol-c21", "cardkingdom", 250),
    ])
    const { items } = computeDeckOwnership("mtg", [
      { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-cmm", quantity: 2 },
    ])
    const tcgplayer = (picks?: PrintingPicks) => {
      const plan = planStoreCheckout("mtg", items, "tcgplayer", picks)
      return [plan.totalCents, decodeURIComponent(plan.url ?? "").split("c=")[1]]
    }

    expect(tcgplayer()).toEqual([600, "2-1"])
    expect(planStoreCheckout("mtg", items, "tcgplayer").lines[0].cheapestPrintingId).toBe("sol-c21")
    expect(tcgplayer(new Map([["ora-sol", "sol-c21"]]))).toEqual([300, "2-2"])
    expect(
      planStoreCheckout("mtg", items, "cardkingdom", new Map([["ora-sol", "sol-cmm"]])).totalCents,
    ).toBe(500)
  })

  it("offers no cheapest printing for a card none of whose printings has a price", () => {
    catalogDb.replacePrices("mtg", [])
    const { items } = computeDeckOwnership("mtg", [
      { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-c21", quantity: 1 },
    ])
    const [line] = planStoreCheckout("mtg", items, "tcgplayer").lines
    expect(line.printing?.printingId).toBe("sol-c21")
    expect(line.cheapestPrintingId).toBeUndefined()
  })

  it("buys a deck printing TCGplayer doesn't list as the cheapest one it does", () => {
    const { items } = computeDeckOwnership("mtg", [
      { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-promo", quantity: 1 },
    ])
    catalogDb.replacePrintings(
      "mtg",
      [
        printing("sol-promo", "ora-sol", "Sol Ring", "pmei"),
        printing("sol-cmm", "ora-sol", "Sol Ring", "cmm", 1),
        printing("sol-c21", "ora-sol", "Sol Ring", "c21", 2),
      ],
      "v2",
    )
    const plan = planStoreCheckout("mtg", items, "tcgplayer")
    expect(plan.lines[0].printing?.printingId).toBe("sol-c21")
    expect(plan.totalCents).toBe(150)
  })

  it("prices a printing at its cheapest finish, since the store may fill it with a foil", () => {
    catalogDb.replacePrices("mtg", [
      price("sol-cmm", "tcgplayer", 500),
      price("sol-cmm", "tcgplayer", 100, "foil"),
      price("sol-c21", "tcgplayer", 300),
    ])
    const { items } = computeDeckOwnership("mtg", [
      { name: "Sol Ring", oracleId: "ora-sol", quantity: 1 },
    ])
    expect(planStoreCheckout("mtg", items, "tcgplayer").totalCents).toBe(100)
  })

  it("leaves out a TCGplayer etched price, since etched is a product the cart has no id for", () => {
    catalogDb.replacePrices("mtg", [
      price("sol-cmm", "tcgplayer", 500),
      price("sol-cmm", "tcgplayer", 100, "etched"),
    ])
    const { items } = computeDeckOwnership("mtg", [
      { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-cmm", quantity: 1 },
    ])
    expect(planStoreCheckout("mtg", items, "tcgplayer").totalCents).toBe(500)
  })

  it("names split cards in full and other multi-face cards by front face at Card Kingdom", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        printing("fire-ice", "ora-fire-ice", "Fire // Ice", "mh2", 10),
        printing("delver", "ora-delver", "Delver of Secrets // Insectile Aberration", "isd", 11),
      ],
      "v2",
    )
    catalogDb.replacePrices("mtg", [
      price("fire-ice", "cardkingdom", 100),
      price("delver", "cardkingdom", 100),
    ])
    catalogDb.setMeta("mtg:split_card_ids", JSON.stringify(["ora-fire-ice"]))
    const { items } = computeDeckOwnership("mtg", [
      { name: "Fire // Ice", oracleId: "ora-fire-ice", quantity: 1 },
      { name: "Delver of Secrets // Insectile Aberration", oracleId: "ora-delver", quantity: 4 },
    ])
    expect(
      new URL(planStoreCheckout("mtg", items, "cardkingdom").url ?? "").searchParams.get("c"),
    ).toBe("1 Fire // Ice\n4 Delver of Secrets")
  })

  it("sends Card Kingdom its own title for a card it lists under another spelling", () => {
    catalogDb.replacePrintings(
      "mtg",
      [printing("wgp", "ora-wgp", "With Great Power . . .", "spm", 12)],
      "v2",
    )
    catalogDb.replacePrices("mtg", [price("wgp", "cardkingdom", 100)])
    catalogDb.setMeta("mtg:ck_names", JSON.stringify({ "ora-wgp": "With Great Power..." }))
    const { items } = computeDeckOwnership("mtg", [
      { name: "With Great Power . . .", oracleId: "ora-wgp", quantity: 1 },
    ])
    expect(
      new URL(planStoreCheckout("mtg", items, "cardkingdom").url ?? "").searchParams.get("c"),
    ).toBe("1 With Great Power...")
  })

  it("leaves out a card Card Kingdom prices but has none of as out_of_stock, and skips a sold-out finish", () => {
    catalogDb.replacePrices("mtg", [
      price("sol-cmm", "cardkingdom", 100),
      price("sol-c21", "cardkingdom", 250),
      price("sol-c21", "cardkingdom", 50, "foil"),
      price("tower", "cardkingdom", 30),
    ])
    catalogDb.setMeta("mtg:ck_out_of_stock", JSON.stringify(["sol-cmm", "sol-c21:foil", "tower"]))
    const { items } = computeDeckOwnership("mtg", [
      { name: "Sol Ring", oracleId: "ora-sol", quantity: 1 },
      { name: "Command Tower", oracleId: "ora-tower", quantity: 1 },
      { name: "Lightning Bolt", oracleId: "ora-bolt", quantity: 1 },
    ])
    const plan = planStoreCheckout("mtg", items, "cardkingdom")
    expect(plan.totalCents).toBe(250)
    expect(plan.lines.map(({ problem }) => problem)).toEqual([
      undefined,
      "out_of_stock",
      "not_sold",
    ])
    expect(plan.outOfStockCount).toBe(1)
    expect(plan.notSoldCount).toBe(1)
    expect(plan.totalMissingCount).toBe(3)
    expect(plan.cardCount).toBe(1)
  })

  it("flags low stock and Mana Pool MP-or-lower-only printings, and excludes shortages or below-condition offers from shared totals", () => {
    storage.clearAll()
    catalogDb.setMeta("mtg:mana_pool_priced", "1")
    expect(checkoutStores("mtg")).toEqual(["cardkingdom", "manapool", "tcgplayer"])
    expect(preferredCheckoutStore("mtg")).toBe("cardkingdom")
    setPreferredCheckoutStore("manapool")
    expect(preferredCheckoutStore("mtg")).toBe("manapool")

    catalogDb.replacePrices("mtg", [
      { ...price("sol-c21", "cardkingdom", 250), stockQty: 2 },
      price("sol-c21", "manapool", 140),
      price("sol-c21", "tcgplayer", 150),
      price("bolt-fdn", "cardkingdom", 100),
      price("bolt-fdn", "manapool_below_lp", 75),
      price("bolt-fdn", "tcgplayer", 90),
      price("tower", "cardkingdom", 40),
      price("tower", "manapool", 25),
      price("tower", "tcgplayer", 30),
    ])
    const { items } = computeDeckOwnership("mtg", [
      { name: "Sol Ring", oracleId: "ora-sol", quantity: 4 },
      { name: "Lightning Bolt", oracleId: "ora-bolt", scryfallId: "bolt-fdn", quantity: 1 },
      { name: "Command Tower", oracleId: "ora-tower", quantity: 2 },
    ])

    const ck = planStoreCheckout("mtg", items, "cardkingdom")
    expect(ck.lines[0].availableQty).toBe(2)
    expect(ck.lowStockCount).toBe(1)

    const mp = planStoreCheckout("mtg", items, "manapool")
    expect(mp.lines[1].belowCondition).toBe(true)
    expect(mp.lines[1].unitCents).toBe(75)
    expect(mp.belowConditionCount).toBe(1)

    const tcg = planStoreCheckout("mtg", items, "tcgplayer")
    const comparison = compareStoreCheckouts([ck, mp, tcg])
    expect(comparison.sharedLineCount).toBe(1)
    expect(comparison.sharedCardCount).toBe(2)
    expect(comparison.sharedTotals).toEqual({
      cardkingdom: 80,
      manapool: 50,
      tcgplayer: 60,
    })
    expect(comparison.lowestSharedCents).toBe(50)
    expect(comparison.gapRowCount).toBe(2)
  })

  it("sends Mana Pool each printing's set and number, and buys a deck printing it has none of as its cheapest in stock", () => {
    catalogDb.replacePrices("mtg", [
      price("sol-c21", "manapool", 140),
      price("sol-c21", "manapool", 120, "foil"),
      price("bolt-fdn", "manapool", 90),
      price("tower", "tcgplayer", 30),
    ])
    const { items } = computeDeckOwnership("mtg", [
      { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-cmm", quantity: 1 },
      { name: "Lightning Bolt", oracleId: "ora-bolt", scryfallId: "bolt-fdn", quantity: 4 },
      { name: "Command Tower", oracleId: "ora-tower", quantity: 1 },
    ])
    const plan = planStoreCheckout("mtg", items, "manapool")
    const deckList = (url?: string) =>
      Buffer.from(new URL(url ?? "").searchParams.get("deck") ?? "", "base64url").toString()

    expect(plan.lines.map(({ printing, problem }) => [printing?.printingId, problem])).toEqual([
      ["sol-c21", undefined],
      ["bolt-fdn", undefined],
      [undefined, "not_sold"],
    ])
    expect(plan.totalCents).toBe(120 + 4 * 90)
    expect(deckList(plan.url)).toBe("1 Sol Ring (C21) 1\n4 Lightning Bolt (FDN) 1")
  })

  it("names every card by front face at Mana Pool, since set and number pick the printing", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        printing("fire-ice", "ora-fire-ice", "Fire // Ice", "mh2"),
        printing("crypt", "ora-crypt", "Blood Crypt // Blood Crypt", "ecl"),
      ],
      "v2",
    )
    catalogDb.replacePrices("mtg", [
      price("fire-ice", "manapool", 50),
      price("crypt", "manapool", 900),
    ])
    const { items } = computeDeckOwnership("mtg", [
      { name: "Fire // Ice", oracleId: "ora-fire-ice", quantity: 1 },
      { name: "Blood Crypt // Blood Crypt", oracleId: "ora-crypt", quantity: 1 },
    ])
    const { url } = planStoreCheckout("mtg", items, "manapool")
    expect(
      Buffer.from(new URL(url ?? "").searchParams.get("deck") ?? "", "base64url").toString(),
    ).toBe("1 Fire (MH2) 1\n1 Blood Crypt (ECL) 1")
  })

  it("has no cart when the store can sell none of the missing cards", () => {
    const { items } = computeDeckOwnership("mtg", [{ name: "Sol Rnig", quantity: 1 }])
    expect(planStoreCheckout("mtg", items, "tcgplayer").url).toBeUndefined()
  })

  it("does not assign lowestStore on single-store rows, tied rows, tied shared totals, or warning lines", () => {
    catalogDb.setMeta("mtg:mana_pool_priced", "1")
    catalogDb.replacePrices("mtg", [
      price("sol-c21", "cardkingdom", 200),
      price("sol-c21", "tcgplayer", 150),
      { ...price("bolt-fdn", "cardkingdom", 100), stockQty: 1 },
      price("bolt-fdn", "manapool", 200),
      price("bolt-fdn", "tcgplayer", 250),
      price("tower", "cardkingdom", 100),
      price("tower", "manapool", 100),
      price("tower", "tcgplayer", 150),
    ])
    catalogDb.setMeta("mtg:ck_out_of_stock", JSON.stringify(["sol-c21"]))

    const { items } = computeDeckOwnership("mtg", [
      { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-c21", quantity: 1 },
      { name: "Lightning Bolt", oracleId: "ora-bolt", scryfallId: "bolt-fdn", quantity: 4 },
      { name: "Command Tower", oracleId: "ora-tower", scryfallId: "tower", quantity: 1 },
    ])

    const ck = planStoreCheckout("mtg", items, "cardkingdom")
    const mp = planStoreCheckout("mtg", items, "manapool")
    const tcg = planStoreCheckout("mtg", items, "tcgplayer")
    const comparison = compareStoreCheckouts([ck, mp, tcg])

    const solRow = comparison.rows.find((row) => row.item.cardId === "ora-sol")!
    expect(solRow.lowestLineCents).toBeUndefined()
    expect(solRow.lowestStore).toBeUndefined()

    const boltRow = comparison.rows.find((row) => row.item.cardId === "ora-bolt")!
    expect(boltRow.lowestLineCents).toBe(800)
    expect(boltRow.lowestStore).toBe("manapool")

    const towerRow = comparison.rows.find((row) => row.item.cardId === "ora-tower")!
    expect(towerRow.lowestLineCents).toBe(100)
    expect(towerRow.lowestStore).toBeUndefined()

    expect(comparison.sharedLineCount).toBe(1)
    expect(comparison.lowestSharedCents).toBe(100)
    expect(comparison.lowestSharedStore).toBeUndefined()
  })

  it("prices and flags below-condition stock per store condition tier (NM, LP+, Any)", () => {
    storage.clearAll()
    expect(preferredCheckoutCondition()).toBe("LP+")
    setPreferredCheckoutCondition("NM")
    expect(preferredCheckoutCondition()).toBe("NM")
    expect(toBuyConditionForCheckout("NM")).toBe("NM")
    expect(toBuyConditionForCheckout("LP+")).toBe("LP")
    expect(toBuyConditionForCheckout("Any")).toBeUndefined()

    catalogDb.setMeta("mtg:mana_pool_priced", "1")
    catalogDb.replacePrices("mtg", [
      price("sol-cmm", "cardkingdom", 400),
      price("sol-c21", "cardkingdom", 250),
      price("sol-c21", "manapool", 180),
      price("bolt-fdn", "cardkingdom", 300),
      price("bolt-fdn", "manapool", 200),
    ])
    catalogDb.replaceStoreConditions("mtg", [
      {
        game: "mtg",
        printingId: "sol-cmm",
        store: "cardkingdom",
        nmCents: 400,
        nmQty: 2,
        lpCents: 320,
        anyCents: 280,
      },
      {
        game: "mtg",
        printingId: "sol-c21",
        store: "cardkingdom",
        lpCents: 150,
        anyCents: 120,
      },
      {
        game: "mtg",
        printingId: "bolt-fdn",
        store: "cardkingdom",
        anyCents: 95,
        anyQty: 2,
      },
      {
        game: "mtg",
        printingId: "sol-c21",
        store: "manapool",
        nmCents: 240,
        lpCents: 180,
        anyCents: 110,
      },
      {
        game: "mtg",
        printingId: "bolt-fdn",
        store: "manapool",
        lpCents: 200,
        anyCents: 100,
      },
    ])

    const { items } = computeDeckOwnership("mtg", [
      { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "sol-c21", quantity: 3 },
      { name: "Lightning Bolt", oracleId: "ora-bolt", scryfallId: "bolt-fdn", quantity: 1 },
    ])

    const ckNm = planStoreCheckout("mtg", items, "cardkingdom", undefined, "NM")
    expect(ckNm.lines[0].unitCents).toBe(400)
    expect(ckNm.lines[0].belowCondition).toBeUndefined()
    expect(ckNm.lines[0].availableQty).toBe(2)
    expect(ckNm.lines[1].unitCents).toBe(95)
    expect(ckNm.lines[1].belowCondition).toBe(true)
    expect(ckNm.belowConditionCount).toBe(1)

    const ckLp = planStoreCheckout("mtg", items, "cardkingdom", undefined, "LP+")
    expect(ckLp.lines[0].unitCents).toBe(150)
    expect(ckLp.lines[0].belowCondition).toBeUndefined()
    expect(ckLp.lines[0].availableQty).toBeUndefined()
    expect(ckLp.lines[1].belowCondition).toBe(true)

    const ckAny = planStoreCheckout("mtg", items, "cardkingdom", undefined, "Any")
    expect(ckAny.lines[0].unitCents).toBe(120)
    expect(ckAny.lines[1].unitCents).toBe(95)
    expect(ckAny.belowConditionCount).toBe(0)

    const mpNm = planStoreCheckout("mtg", items, "manapool", undefined, "NM")
    expect(mpNm.lines[0].unitCents).toBe(240)
    expect(mpNm.lines[0].belowCondition).toBeUndefined()
    expect(mpNm.lines[1].unitCents).toBe(200)
    expect(mpNm.lines[1].belowCondition).toBe(true)

    const mpLp = planStoreCheckout("mtg", items, "manapool", undefined, "LP+")
    expect(mpLp.lines[0].unitCents).toBe(180)
    expect(mpLp.lines[1].unitCents).toBe(200)
    expect(mpLp.belowConditionCount).toBe(0)

    const mpAny = planStoreCheckout("mtg", items, "manapool", undefined, "Any")
    expect(mpAny.lines[0].unitCents).toBe(110)
    expect(mpAny.lines[1].unitCents).toBe(100)
    expect(mpAny.belowConditionCount).toBe(0)
  })

  it("returns no checkout stores for game systems without checkout support", () => {
    expect(checkoutStores("mtg")).toEqual(["cardkingdom", "tcgplayer"])
    expect(checkoutStores("pokemon")).toEqual(["tcgplayer"])
    expect(checkoutStores("ygo")).toEqual(["tcgplayer"])
    expect(checkoutStores("riftbound")).toEqual([])
  })

  it("plans a TCGplayer Pokémon checkout with Pokemon productline and product ids", () => {
    catalogDb.replacePrintings(
      "pokemon",
      [
        {
          game: "pokemon",
          printingId: "sv03-125",
          cardId: "sv03-125",
          name: "Charizard ex",
          nameNormalized: "charizard ex",
          setCode: "obf",
          setName: "Obsidian Flames",
          collectorNumber: "125/197",
          rarity: "Double Rare",
          finishes: ["foil"],
          tcgplayerId: 509879,
        },
      ],
      "v1",
    )
    catalogDb.replacePrices("pokemon", [
      {
        game: "pokemon",
        printingId: "sv03-125",
        finish: "foil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 452,
        updatedAt: "2026-12-14T00:00:00Z",
      },
    ])

    const { items } = computeDeckOwnership("pokemon", [
      { name: "Charizard ex", cardId: "sv03-125", printingId: "sv03-125", quantity: 2 },
    ])
    const plan = planStoreCheckout("pokemon", items, "tcgplayer")
    expect(plan.cardCount).toBe(2)
    expect(plan.totalCents).toBe(904)
    expect(plan.url).toBe(
      `https://www.tcgplayer.com/massentry?productline=Pokemon&c=${encodeURIComponent("2-509879")}`,
    )
  })

  it("plans a TCGplayer Yu-Gi-Oh! checkout with YuGiOh productline and 1st Edition pricing", () => {
    catalogDb.replacePrintings(
      "ygo",
      [
        {
          game: "ygo",
          printingId: "tcg:522101",
          cardId: "14558127",
          name: "Ash Blossom & Joyous Spring",
          nameNormalized: "ash blossom & joyous spring",
          setCode: "ra01",
          setName: "25th Anniversary Rarity Collection",
          collectorNumber: "RA01-EN008",
          rarity: "Super Rare",
          finishes: ["first_ed"],
          tcgplayerId: 522101,
        },
      ],
      "v1",
    )
    catalogDb.replacePrices("ygo", [
      {
        game: "ygo",
        printingId: "tcg:522101",
        finish: "first_ed",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 345,
        updatedAt: "2026-12-14T00:00:00Z",
      },
    ])

    const { items } = computeDeckOwnership("ygo", [
      {
        name: "Ash Blossom & Joyous Spring",
        cardId: "14558127",
        printingId: "tcg:522101",
        quantity: 3,
      },
    ])
    const plan = planStoreCheckout("ygo", items, "tcgplayer")
    expect(plan.cardCount).toBe(3)
    expect(plan.totalCents).toBe(1035)
    expect(plan.url).toBe(
      `https://www.tcgplayer.com/massentry?productline=YuGiOh&c=${encodeURIComponent("3-522101")}`,
    )
  })
})

it("prefers an alternate store that meets the requested quantity and condition", () => {
  const item = {
    name: "Lightning Bolt",
    cardId: "ora-bolt",
    card: { name: "Lightning Bolt", quantity: 4 },
    needed: 4,
    owned: 0,
    missing: 4,
  }
  const plan = (
    store: StoreCheckout["store"],
    line: Partial<StoreCheckout["lines"][number]>,
  ): StoreCheckout => ({
    store,
    condition: "LP+",
    lines: [{ item, unitCents: 100, ...line }],
    cardCount: 4,
    totalMissingCount: 4,
    totalCents: 400,
    unpricedCount: 0,
    outOfStockCount: 0,
    notSoldCount: 0,
    unknownCount: 0,
    lowStockCount: 0,
    belowConditionCount: 0,
  })

  const shortCheap = plan("tcgplayer", { unitCents: 100, availableQty: 2 })
  const fullPricey = plan("manapool", { unitCents: 150 })
  const key = checkoutRowKey(item)
  expect(
    otherStoreOffer(indexStoreOffers([shortCheap, fullPricey]), "cardkingdom", key)?.store,
  ).toBe("manapool")
  expect(
    otherStoreOffer(indexStoreOffers([shortCheap, fullPricey]), "cardkingdom", key, true)?.store,
  ).toBe("tcgplayer")

  const belowCheap = plan("tcgplayer", { unitCents: 100, belowCondition: true })
  expect(
    otherStoreOffer(indexStoreOffers([belowCheap, fullPricey]), "cardkingdom", key)?.store,
  ).toBe("manapool")
})
