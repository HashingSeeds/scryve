import {
  cardRulingsUrl,
  cardRulingsVersion,
  decodeCardRulingsEntry,
  encodeCardRulings,
  rulingIdentity,
} from "./cardRulings"

describe("cardRulings codec", () => {
  it("encodes and decodes both Magic oracleId lines and Q&A cardId lines", () => {
    const file = encodeCardRulings("2026-12-15T00:00:00Z", [
      {
        cardId: "OP01-024",
        rulings: [
          {
            question: "Can this character attack active characters?",
            comment: "Only if an effect says so.",
            source: "OP01 Q&A",
          },
        ],
      },
    ])
    const [header, line] = file.split("\n")
    expect(cardRulingsVersion(header)).toBe("2026-12-15T00:00:00Z")
    expect(decodeCardRulingsEntry(line)).toEqual({
      cardId: "OP01-024",
      rulings: [
        {
          question: "Can this character attack active characters?",
          comment: "Only if an effect says so.",
          source: "OP01 Q&A",
        },
      ],
    })

    const magicLine = JSON.stringify({
      oracleId: "oracle-bolt",
      rulings: [{ publishedAt: "2020-01-01", comment: "Deals 3 damage." }],
    })
    expect(decodeCardRulingsEntry(magicLine)).toEqual({
      cardId: "oracle-bolt",
      oracleId: "oracle-bolt",
      rulings: [{ publishedAt: "2020-01-01", comment: "Deals 3 damage." }],
    })
  })

  it("builds stable ruling identities and per-game dataset URLs", () => {
    expect(cardRulingsUrl("mtg")).toBe(
      "https://ygo-images.scryve.sow.care/datasets/mtg/rulings.jsonl",
    )
    expect(rulingIdentity({ question: "Q1?", comment: "Yes." })).not.toBe(
      rulingIdentity({ question: "Q2?", comment: "Yes." }),
    )
  })
})
