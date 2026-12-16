import { exportDeckText } from "./deckExport"
import { parseGenericDeckList } from "../../../convex/deckImports"
import { readPastedDeckList } from "../../../convex/lib/pastedDeckList"

it("formats Magic cards with the boards its import parser accepts", () => {
  const text = exportDeckText("mtg", [
    { name: "Atraxa, Praetors' Voice", quantity: 1, section: "commander" },
    { name: "Sol Ring", quantity: 1, section: "main", originalReference: "Sol Ring (CMM) 410" },
    { name: "Path to Exile", quantity: 2, section: "sideboard" },
  ])

  expect(text).toBe(
    "Commander\n1 Atraxa, Praetors' Voice\n\nMainboard\n1 Sol Ring (CMM) 410\n\nSideboard\n2 Path to Exile",
  )
  expect(readPastedDeckList(text).entries).toEqual([
    expect.objectContaining({ board: "commander", name: "Atraxa, Praetors' Voice", quantity: 1 }),
    expect.objectContaining({
      board: "main",
      name: "Sol Ring",
      setCode: "cmm",
      collectorNumber: "410",
      quantity: 1,
    }),
    expect.objectContaining({ board: "sideboard", name: "Path to Exile", quantity: 2 }),
  ])
})

it("keeps each game's section headings and card references so the list pastes back in", () => {
  const cases = [
    {
      game: "ygo" as const,
      cards: [
        { name: "Ash Blossom", quantity: 3, section: "main", originalReference: "14558127" },
        { name: "Accesscode Talker", quantity: 1, section: "extra" },
        { name: "Maxx C", quantity: 1, section: "side" },
      ],
      sections: ["main", "extra", "side"],
    },
    {
      game: "pokemon" as const,
      cards: [
        { name: "Pikachu", quantity: 4, section: "main", originalReference: "Pikachu sv1 58" },
      ],
      sections: ["main"],
    },
    {
      game: "lorcana" as const,
      cards: [{ name: "Aladdin - Heroic Outlaw", quantity: 4, section: "main" }],
      sections: ["main"],
    },
    {
      game: "fab" as const,
      cards: [
        { name: "Dash", quantity: 1, section: "hero" },
        { name: "Snatch (red)", quantity: 3, section: "arena" },
        { name: "Sink Below (red)", quantity: 2, section: "main" },
      ],
      sections: ["hero", "arena", "main"],
    },
    {
      game: "riftbound" as const,
      cards: [
        { name: "Annie", quantity: 1, section: "legend" },
        { name: "Kai'Sa", quantity: 1, section: "champion" },
        { name: "Vanguard", quantity: 3, section: "main", originalReference: "SFD-001" },
        { name: "Shock", quantity: 2, section: "sideboard" },
      ],
      sections: ["legend", "champion", "main", "sideboard"],
    },
    {
      game: "onepiece" as const,
      cards: [
        { name: "Monkey D. Luffy", quantity: 1, section: "leader" },
        { name: "Usopp", quantity: 4, section: "main", originalReference: "OP01-016" },
      ],
      sections: ["leader", "main"],
    },
    {
      game: "gundam" as const,
      cards: [{ name: "Gundam", quantity: 4, section: "main", originalReference: "GD01-013" }],
      sections: ["main"],
    },
  ]

  for (const { game, cards, sections } of cases) {
    const parsed = parseGenericDeckList(exportDeckText(game, cards), game)
    expect({ game, invalidLines: parsed.invalidLines }).toEqual({ game, invalidLines: [] })
    expect({ game, sections: parsed.entries.map((entry) => entry.section) }).toEqual({
      game,
      sections,
    })
    expect({ game, quantities: parsed.entries.map((entry) => entry.quantity) }).toEqual({
      game,
      quantities: cards.map((card) => card.quantity),
    })
  }
})
