import punkRecords from "./fixtures/punkRecords.json"
import {
  extractOnePieceKeywords,
  normalizePunkRecordsCards,
  ONEPIECE_DECK_LIST,
  onePieceLocalCard,
  PUNK_RECORDS_DATASET,
} from "./onePiece"

const cards = normalizePunkRecordsCards(punkRecords)

function byId(cardId: string) {
  const found = cards.find((candidate) => candidate.cardId === cardId)
  if (!found) throw new Error(`Missing ${cardId}`)
  return found
}

function facets(cardId: string) {
  return Object.fromEntries(byId(cardId).facets.map(({ key, value }) => [key, value]))
}

describe("punk-records normalizer", () => {
  it("groups base and parallel printings under one logical cardId with base art first", () => {
    expect(cards).toHaveLength(3)
    const law = byId("OP01-002")
    expect(law.printings.map((printing) => printing.printingId)).toEqual([
      "OP01-002",
      "OP01-002_p1",
    ])
    expect(law.printings[0].faces[0].imageUrl).toBe(
      "https://en.onepiece-cardgame.com/images/cardlist/card/OP01-002.png",
    )
  })

  it("maps leader starting life to the life facet and non-leader cost to cost", () => {
    expect(facets("ST01-001")).toMatchObject({
      life: "5",
      power: "5000",
      color: "Red",
      block: "1",
    })
    expect(facets("ST01-001")).not.toHaveProperty("cost")
    expect(facets("OP01-002")).toMatchObject({
      life: "4",
      color: "Red, Green",
    })
    expect(facets("ST01-002")).toMatchObject({
      cost: "2",
      counter: "1000",
      keywords: "When Attacking, Blocker, Trigger",
    })
  })

  it("extracts Chapter 10 keywords and skips non-keyword brackets", () => {
    expect(
      extractOnePieceKeywords(
        "[DON!! x2] [When Attacking] [Rush] [Blocker]",
        "[Trigger] Play this card.",
      ),
    ).toEqual(["When Attacking", "Rush", "Blocker", "Trigger"])
  })

  it("projects local offline cards with keywords and image URLs", () => {
    expect(onePieceLocalCard(byId("ST01-002"))).toMatchObject({
      cardId: "ST01-002",
      name: "Usopp",
      identityNamespace: "onepiece-card",
      category: "Character",
      printingId: "ST01-002",
      providerCardId: "ST01-002",
      setCode: "ST01",
      collectorNumber: "ST01-002",
      rarity: "Common",
      imageUrl: "https://en.onepiece-cardgame.com/images/cardlist/card/ST01-002.png",
      smallImageUrl: "https://en.onepiece-cardgame.com/images/cardlist/card/ST01-002.png",
      manaCost: "2",
      typeLine: "Character - Straw Hat Crew",
      oracleText:
        "[DON!! x2] [When Attacking] Your opponent cannot activate a [Blocker] Character.\n[Trigger] Play this card.",
      keywords: "When Attacking\nBlocker\nTrigger",
    })
  })
})

describe("ONEPIECE_DECK_LIST", () => {
  it("extracts standard and promo card codes into providerCardId", () => {
    expect(ONEPIECE_DECK_LIST.reference?.("ST01-001")).toEqual({
      name: "ST01-001",
      providerCardId: "ST01-001",
      key: "st01-001",
    })
    expect(ONEPIECE_DECK_LIST.reference?.("P-001")).toEqual({
      name: "P-001",
      providerCardId: "P-001",
      key: "p-001",
    })
    expect(ONEPIECE_DECK_LIST.reference?.("OP01-002_p1")).toEqual({
      name: "OP01-002_p1",
      providerCardId: "OP01-002_p1",
      key: "op01-002_p1",
    })
    expect(ONEPIECE_DECK_LIST.reference?.("Usopp")).toEqual({
      name: "Usopp",
      key: "usopp",
    })
  })
})

describe("PUNK_RECORDS_DATASET", () => {
  afterEach(() => jest.restoreAllMocks())

  it("rejects malformed non-array pack JSON instead of silently dropping cards", async () => {
    jest.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input)
      if (url.endsWith("/packs.json")) return Response.json({ "569001": { id: "569001" } })
      return Response.json({ error: "unexpected object" })
    })

    await expect(PUNK_RECORDS_DATASET.load()).rejects.toThrow("not an array")
  })
})
