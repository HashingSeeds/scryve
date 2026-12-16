import { cardSection, type DeckCard } from "./deckCards"

const SECTION_HEADINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  mtg: { commander: "Commander", main: "Mainboard", sideboard: "Sideboard" },
  ygo: { main: "Main Deck", extra: "Extra Deck", side: "Side Deck" },
  pokemon: { main: "Deck" },
  lorcana: { main: "Deck" },
  fab: { hero: "Hero", arena: "Arena", main: "Deck" },
  riftbound: {
    legend: "Legend",
    champion: "Chosen Champion",
    main: "Main deck",
    battlefields: "Battlefields",
    runes: "Rune deck",
    sideboard: "Sideboard",
  },
  onepiece: { leader: "Leader", main: "Deck" },
  gundam: { main: "Deck" },
}

export function exportDeckText(game: string, cards: readonly DeckCard[]) {
  const groups = new Map<string, DeckCard[]>()
  for (const card of cards) {
    const section = cardSection(card)
    const group = groups.get(section) ?? []
    group.push(card)
    groups.set(section, group)
  }
  const headings = SECTION_HEADINGS[game] ?? {}
  const blocks: string[] = []
  for (const [section, group] of groups) {
    blocks.push(
      [
        headings[section] ?? section,
        ...group.map((card) => `${card.quantity} ${card.originalReference ?? card.name}`),
      ].join("\n"),
    )
  }
  return blocks.join("\n\n")
}
