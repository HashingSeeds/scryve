import { parseMagicCards } from "@/features/decks/localMagicSearch"

import { boardCardMatches, needsMagicText } from "./boardCardSearch"
import { magicTextIndex } from "../../../convex/lib/magicDataset"

test("keeps direct names, resolves at most twenty effect hits in one batch, then keeps fuzzy names", () => {
  const cards = Array.from({ length: 60 }, (_, rank) => ({
    name: `Card ${String(rank).padStart(2, "0")}`,
    oracleId: `oracle-${rank}`,
    scryfallId: `printing-${rank}`,
    edhrecRank: rank,
    textKey: "create twice that many tokens instead",
  }))
  const magic = parseMagicCards(
    JSON.stringify({ version: "1", cards, textIndex: magicTextIndex(cards) }),
  )
  const direct = { cardId: "direct", name: "Double Token" }
  const fuzzy = { cardId: "fuzzy", name: "Doodle" }
  const available = { cardId: "record", name: "Card 19" }
  const resolve = jest.fn((_keys: string[]) => [available])
  const matches = boardCardMatches([direct, fuzzy], magic, "double token", 5, resolve)
  expect(matches.map(({ card }) => card)).toEqual([direct, available, fuzzy])
  expect(matches[1].excerpt).toContain("twice that many tokens")
  expect(resolve).toHaveBeenCalledTimes(1)
  expect(resolve.mock.calls[0][0]).toHaveLength(20)
})

test("a name with several records resolves to the first one returned", () => {
  const cards = [
    { name: "Doubler", oracleId: "o", scryfallId: "p", textKey: "create twice that many tokens" },
  ]
  const magic = parseMagicCards(
    JSON.stringify({ version: "1", cards, textIndex: magicTextIndex(cards) }),
  )
  const best = { cardId: "best", name: "Doubler" }
  const other = { cardId: "other", name: "Doubler" }
  const matches = boardCardMatches([], magic, "double token", 5, () => [best, other])
  expect(matches.map(({ card }) => card)).toEqual([best])
})

test("single words, card names being typed and rule numbers keep the name-only fast path", () => {
  const cards = [{ cardId: "ring", name: "Sol Ring" }]
  expect(needsMagicText("sol", cards)).toBe(false)
  expect(needsMagicText("Sol Ring", cards)).toBe(false)
  expect(needsMagicText("sol ri", cards)).toBe(false)
  expect(needsMagicText("rule 701.17", [])).toBe(false)
  expect(needsMagicText("double t", [])).toBe(true)
  expect(needsMagicText("double t", [{ cardId: "cast", name: "Doublecast" }])).toBe(true)
})
