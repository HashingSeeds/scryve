import { catalogDb } from "@/storage/catalogDb"
import { localCardDb } from "@/storage/localDb"

import { resolveCardRowMeta, resolveDeckCardRowMeta } from "./cardRowMeta"
import { addCollectionCard } from "./collectionStore"
import { computeDeckOwnership } from "./deckOwnership"

describe("cardRowMeta", () => {
  beforeEach(() => {
    localCardDb.clearAll()
    catalogDb.clearAll()
  })

  it("batches price and ownership lookups without per-row price queries", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "cmm-410",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "cmm",
          collectorNumber: "410",
          finishes: ["nonfoil"],
        },
        {
          game: "mtg",
          printingId: "fdn-100",
          cardId: "ora-bolt",
          name: "Lightning Bolt",
          nameNormalized: "lightning bolt",
          setCode: "fdn",
          collectorNumber: "100",
          finishes: ["nonfoil"],
        },
      ],
      "v1",
    )
    catalogDb.replacePrices("mtg", [
      {
        game: "mtg",
        printingId: "cmm-410",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 250,
        updatedAt: "2026-11-24T00:00:00Z",
      },
      {
        game: "mtg",
        printingId: "fdn-100",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 150,
        updatedAt: "2026-11-24T00:00:00Z",
      },
    ])
    addCollectionCard({
      game: "mtg",
      cardId: "ora-sol",
      printingId: "cmm-410",
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "410",
      quantity: 1,
    })
    addCollectionCard({
      game: "mtg",
      cardId: "ora-bolt",
      printingId: "fdn-100",
      name: "Lightning Bolt",
      setCode: "fdn",
      collectorNumber: "100",
      quantity: 3,
    })

    const sol = { name: "Sol Ring", oracleId: "ora-sol", scryfallId: "cmm-410" }
    const bolt = { name: "Lightning Bolt", oracleId: "ora-bolt", scryfallId: "fdn-100" }
    const rift = { name: "Cyclonic Rift", oracleId: "ora-rift", scryfallId: "cmm-rift" }

    const batchSpy = jest.spyOn(catalogDb, "getPricesBatch")
    const perRowSpy = jest.spyOn(catalogDb, "getPricesForPrinting")
    const ownedSpy = jest.spyOn(localCardDb, "ownedQuantitiesByCardId")
    try {
      const meta = resolveCardRowMeta("mtg", [sol, bolt, rift])
      expect(meta.get(sol)).toEqual({ priceCents: 250, owned: 1 })
      expect(meta.get(bolt)).toEqual({ priceCents: 150, owned: 3 })
      expect(meta.get(rift)).toEqual({ priceCents: undefined, owned: 0 })
      expect(batchSpy).toHaveBeenCalledTimes(1)
      expect(perRowSpy).not.toHaveBeenCalled()
      expect(ownedSpy).toHaveBeenCalledTimes(1)
    } finally {
      batchSpy.mockRestore()
      perRowSpy.mockRestore()
      ownedSpy.mockRestore()
    }
  })

  it("falls back to foil when nonfoil is zero, leaves unpriced printings blank, and counts name-keyed copies", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "foil-only",
          cardId: "ora-foil",
          name: "Foil Commander",
          nameNormalized: "foil commander",
          setCode: "tdc",
          collectorNumber: "5",
          finishes: ["nonfoil", "foil"],
        },
        {
          game: "mtg",
          printingId: "sol-cheap",
          cardId: "ora-sol",
          name: "Sol Ring",
          nameNormalized: "sol ring",
          setCode: "cmm",
          collectorNumber: "410",
          finishes: ["nonfoil"],
        },
      ],
      "v1",
    )
    catalogDb.replacePrices("mtg", [
      {
        game: "mtg",
        printingId: "foil-only",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 0,
        updatedAt: "2026-11-24T00:00:00Z",
      },
      {
        game: "mtg",
        printingId: "foil-only",
        finish: "foil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 899,
        updatedAt: "2026-11-24T00:00:00Z",
      },
      {
        game: "mtg",
        printingId: "sol-cheap",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 125,
        updatedAt: "2026-11-24T00:00:00Z",
      },
    ])
    addCollectionCard({
      game: "mtg",
      cardId: "name:sol ring",
      printingId: "scan:sol ring",
      name: "Sol Ring",
      setCode: "",
      collectorNumber: "",
      quantity: 1,
    })
    addCollectionCard({
      game: "mtg",
      cardId: "ora-sol",
      printingId: "sol-cheap",
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "410",
      quantity: 2,
    })
    addCollectionCard({
      game: "mtg",
      cardId: "name:unindexed card",
      printingId: "scan:unindexed",
      name: "Unindexed Card",
      setCode: "",
      collectorNumber: "",
      quantity: 2,
    })

    const foilCard = { name: "Foil Commander", oracleId: "ora-foil", scryfallId: "foil-only" }
    const unpricedPromo = {
      name: "Sol Ring",
      oracleId: "ora-sol",
      scryfallId: "promo-without-price",
    }
    const nameOnly = { name: "Unindexed Card" }

    const batchSpy = jest.spyOn(catalogDb, "getPricesBatch")
    const byCardSpy = jest.spyOn(catalogDb, "findPrintingsByCardId")
    const perRowSpy = jest.spyOn(catalogDb, "getPricesForPrinting")
    try {
      const meta = resolveCardRowMeta("mtg", [foilCard, unpricedPromo, nameOnly])
      expect(meta.get(foilCard)).toEqual({ priceCents: 899, owned: 0 })
      expect(meta.get(unpricedPromo)).toEqual({ priceCents: undefined, owned: 3 })
      expect(meta.get(nameOnly)).toEqual({ priceCents: undefined, owned: 2 })
      expect(batchSpy).toHaveBeenCalledTimes(1)
      expect(byCardSpy).not.toHaveBeenCalled()
      expect(perRowSpy).not.toHaveBeenCalled()
    } finally {
      batchSpy.mockRestore()
      byCardSpy.mockRestore()
      perRowSpy.mockRestore()
    }
  })

  it("falls back to a positive Card Kingdom retail price when TCGplayer lists zero", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "ck-only",
          cardId: "ora-ck",
          name: "CK Only",
          nameNormalized: "ck only",
          setCode: "cmm",
          collectorNumber: "1",
          finishes: ["nonfoil"],
        },
      ],
      "v1",
    )
    catalogDb.replacePrices("mtg", [
      {
        game: "mtg",
        printingId: "ck-only",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 0,
        updatedAt: "2026-11-24T00:00:00Z",
      },
      {
        game: "mtg",
        printingId: "ck-only",
        finish: "nonfoil",
        source: "cardkingdom",
        currency: "USD",
        retailCents: 300,
        updatedAt: "2026-11-24T00:00:00Z",
      },
    ])

    const card = { name: "CK Only", scryfallId: "ck-only" }
    expect(resolveCardRowMeta("mtg", [card]).get(card)).toEqual({ priceCents: 300, owned: 0 })
  })

  it("reuses deck ownership across printings without re-querying collection quantities", () => {
    catalogDb.replacePrintings(
      "mtg",
      [
        {
          game: "mtg",
          printingId: "fdn-forest",
          cardId: "ora-forest",
          name: "Forest",
          nameNormalized: "forest",
          setCode: "fdn",
          collectorNumber: "281",
          finishes: ["nonfoil"],
        },
        {
          game: "mtg",
          printingId: "blb-forest",
          cardId: "ora-forest",
          name: "Forest",
          nameNormalized: "forest",
          setCode: "blb",
          collectorNumber: "378",
          finishes: ["nonfoil"],
        },
      ],
      "v1",
    )
    catalogDb.replacePrices("mtg", [
      {
        game: "mtg",
        printingId: "fdn-forest",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 15,
        updatedAt: "2026-11-24T00:00:00Z",
      },
      {
        game: "mtg",
        printingId: "blb-forest",
        finish: "nonfoil",
        source: "tcgplayer",
        currency: "USD",
        retailCents: 35,
        updatedAt: "2026-11-24T00:00:00Z",
      },
    ])
    addCollectionCard({
      game: "mtg",
      cardId: "ora-forest",
      printingId: "fdn-forest",
      name: "Forest",
      setCode: "fdn",
      collectorNumber: "281",
      quantity: 3,
    })

    const fdn = { name: "Forest", quantity: 2, oracleId: "ora-forest", scryfallId: "fdn-forest" }
    const blb = { name: "Forest", quantity: 3, oracleId: "ora-forest", scryfallId: "blb-forest" }
    const ownership = computeDeckOwnership("mtg", [fdn, blb])

    const ownedSpy = jest.spyOn(localCardDb, "ownedQuantitiesByCardId")
    try {
      const meta = resolveDeckCardRowMeta("mtg", [fdn, blb], ownership)
      expect(meta.get(fdn)).toEqual({ priceCents: 15, owned: 3, needed: 5 })
      expect(meta.get(blb)).toEqual({ priceCents: 35, owned: 3, needed: 5 })
      expect(ownedSpy).not.toHaveBeenCalled()
    } finally {
      ownedSpy.mockRestore()
    }
  })

  it("skips price lookups for games without catalog prices while keeping ownership counts", () => {
    addCollectionCard({
      game: "pokemon",
      cardId: "pika-1",
      printingId: "sv1-1",
      name: "Pikachu",
      setCode: "sv1",
      collectorNumber: "1",
      quantity: 2,
    })
    const pika = { name: "Pikachu", cardId: "pika-1", printingId: "sv1-1" }
    const batchSpy = jest.spyOn(catalogDb, "getPricesBatch")
    try {
      const meta = resolveCardRowMeta("pokemon", [pika])
      expect(meta.get(pika)).toEqual({ priceCents: undefined, owned: 2 })
      expect(batchSpy).not.toHaveBeenCalled()
    } finally {
      batchSpy.mockRestore()
    }
  })
})
