import { makeConvexTest } from "../test/convexTest"
import { api, internal } from "./_generated/api"
import punkRecords from "./lib/games/fixtures/punkRecords.json"

const PROMO_CARD = {
  id: "P-001",
  pack_id: "569901",
  name: "Monkey.D.Luffy",
  rarity: "Promo",
  category: "Character",
  img_url: "../images/cardlist/card/P-001.png",
  img_full_url: "https://en.onepiece-cardgame.com/images/cardlist/card/P-001.png",
  colors: ["Red"],
  cost: 6,
  attributes: ["Strike"],
  power: 7000,
  counter: null,
  types: ["Straw Hat Crew"],
  effect: "[DON!! x2] This Character gains [Rush].",
  trigger: null,
  block_number: 1,
}

async function syncedOnePiece() {
  jest.spyOn(global, "fetch").mockImplementation(async (url) => {
    const target = String(url)
    if (target.endsWith("/manifest.json")) return Response.json({ generated_at: 1796991181 })
    if (target.endsWith("/packs.json")) return Response.json({ "569001": { id: "569001" } })
    return Response.json([...punkRecords, PROMO_CARD])
  })
  const t = makeConvexTest()
  jest.useFakeTimers()
  await t.action(internal.cardDatasetSync.sync, { game: "onepiece" })
  await t.finishAllScheduledFunctions(() => jest.runAllTimers())
  jest.useRealTimers()
  return t
}

describe("One Piece Card Game", () => {
  afterEach(() => jest.restoreAllMocks())

  it("resolves compact codes, promo codes, and mixed named lines with automatic Leader routing", async () => {
    const actor = (await syncedOnePiece()).withIdentity({ subject: "onepiece-player" })

    const result = await actor.action(api.deckImports.resolvePasted, {
      game: "onepiece",
      list: ["1xST01-001", "4xST01-002", "2xP-001", "Deck", "1 Usopp", "1xOP99-999"].join("\n"),
    })

    expect(result.cards).toMatchObject([
      {
        name: "Monkey.D.Luffy",
        cardId: "ST01-001",
        quantity: 1,
        section: "leader",
        imageUrl: "https://en.onepiece-cardgame.com/images/cardlist/card/ST01-001.png",
      },
      {
        name: "Usopp",
        cardId: "ST01-002",
        quantity: 4,
        section: "main",
      },
      {
        name: "Monkey.D.Luffy",
        cardId: "P-001",
        quantity: 2,
        section: "main",
      },
      {
        name: "Usopp",
        cardId: "ST01-002",
        quantity: 1,
        section: "main",
      },
      {
        name: "OP99-999",
        quantity: 1,
        section: "main",
      },
    ])
    expect(result.unresolved).toEqual(["OP99-999"])
    expect(result.invalidLines).toEqual([])
  })

  it("resolves alternate-art printing codes, filters named imports by explicit section, and rejects ambiguous names", async () => {
    const actor = (await syncedOnePiece()).withIdentity({ subject: "onepiece-player" })

    const result = await actor.action(api.deckImports.resolvePasted, {
      game: "onepiece",
      list: [
        "1xOP01-002_p1",
        "Leader",
        "1 Monkey.D.Luffy",
        "1 Usopp",
        "Deck",
        "2 Monkey.D.Luffy",
      ].join("\n"),
    })

    expect(result.cards).toMatchObject([
      {
        name: "Trafalgar Law",
        cardId: "OP01-002",
        printingId: "OP01-002_p1",
        section: "leader",
        imageUrl: "https://en.onepiece-cardgame.com/images/cardlist/card/OP01-002_p1.png",
      },
      {
        name: "Monkey.D.Luffy",
        cardId: "ST01-001",
        section: "leader",
      },
      {
        name: "Usopp",
        section: "leader",
      },
      {
        name: "Monkey.D.Luffy",
        cardId: "P-001",
        section: "main",
      },
    ])
    expect(result.cards[2]).not.toHaveProperty("cardId")
    expect(result.unresolved).toEqual(["Usopp"])

    const ambiguous = await actor.action(api.deckImports.resolvePasted, {
      game: "onepiece",
      list: ["1 Monkey.D.Luffy", "Deck", "2 Monkey.D.Luffy"].join("\n"),
    })
    expect(ambiguous.cards).toMatchObject([
      { name: "Monkey.D.Luffy", quantity: 1, section: "main" },
      { name: "Monkey.D.Luffy", cardId: "P-001", quantity: 2, section: "main" },
    ])
    expect(ambiguous.cards[0]).not.toHaveProperty("cardId")
    expect(ambiguous.unresolved).toEqual(["Monkey.D.Luffy"])
  })
})
