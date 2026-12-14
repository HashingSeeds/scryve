import fabPrecons from "./fabPrecons.json"
import fabCube from "./fixtures/fabCube.json"
import fabPreconCards from "./fixtures/fabPreconCards.json"
import {
  FAB_CUBE_DATASET,
  fabLocalCard,
  fabPreconEntries,
  normalizeFabCubeCards,
} from "./fleshAndBlood"
import { SYSTEMS } from "../systems"

const cards = normalizeFabCubeCards(fabCube)

function card(name: string) {
  const found = cards.find((candidate) => candidate.name === name)
  if (!found) throw new Error(`Missing ${name}`)
  return found
}

function facets(name: string) {
  return Object.fromEntries(card(name).facets.map(({ key, value }) => [key, value]))
}

describe("the-fab-cube normalizer", () => {
  it("maps a card, its printings, and its stats", () => {
    expect(cards).toHaveLength(fabCube.length)
    expect(card("Snatch (red)")).toMatchObject({
      identityNamespace: "fab-cube-card",
      cardId: "PHktCwKzLmBMwmCBwb7Cw",
      nameNormalized: "snatch (red)",
      printings: [
        {
          provider: "fab-cube",
          providerCardId: "PHktCwKzLmBMwmCBwb7Cw",
          printingId: "dwt7wcDTPQFrjmz7jgQcT",
          setCode: "1HP",
          collectorNumber: "1HP371",
          rarity: "R",
          typeLabel: "Generic Action - Attack",
          costLabel: "0",
          faces: [
            {
              name: "Snatch (red)",
              text: "When this hits, draw a card.",
              imageUrl:
                "https://storage.googleapis.com/fabmaster/media/images/1HP371.width-450.png",
            },
          ],
        },
        expect.anything(),
      ],
    })
    expect(facets("Snatch (red)")).toMatchObject({
      color: "Red",
      pitch: "1",
      power: "4",
      defense: "2",
    })
  })

  it("puts hero life and intelligence in facets", () => {
    expect(facets("Aurora, Shooting Star")).toMatchObject({
      health: "40",
      intelligence: "4",
      types: "Elemental, Runeblade, Hero",
    })
    expect(facets("Achilles Accelerator")).not.toHaveProperty("pitch")
  })

  it("reads each format's legality with bans ahead of living legend and legal flags", () => {
    expect(facets("Aurora, Shooting Star")).toMatchObject({
      "legality:cc": "living-legend",
      "legality:blitz": "not-legal",
    })
    expect(facets("Ball Lightning (red)")).toMatchObject({
      "legality:cc": "banned",
      "legality:blitz": "banned",
      "legality:commoner": "legal",
      "legality:silverAge": "banned",
      "legality:upf": "legal",
    })
    expect(facets("Awakening (blue)")).toMatchObject({ "legality:ll": "restricted" })
  })

  it("skips records without an identity or a printing", () => {
    expect(
      normalizeFabCubeCards([
        { name: "No id", printings: [] },
        { ...fabCube[0], printings: [] },
      ]),
    ).toEqual([])
    expect(normalizeFabCubeCards({ cards: fabCube })).toEqual([])
  })
})

it("keeps what the rules sheet shows offline, one keyword per line", () => {
  expect(fabLocalCard(card("Ball Lightning (red)"))).toMatchObject({
    cardId: card("Ball Lightning (red)").cardId,
    name: "Ball Lightning (red)",
    identityNamespace: "fab-cube-card",
    printingId: expect.any(String),
    providerCardId: card("Ball Lightning (red)").cardId,
    imageUrl: expect.stringMatching(/^https:/),
    smallImageUrl: expect.stringMatching(/^https:/),
    typeLine: expect.stringContaining("Action"),
    oracleText: expect.stringContaining("Lightning"),
    keywords: "Go again",
  })
})

it("shows a card's art from its first printing that has any", () => {
  const ball = card("Ball Lightning (red)")
  const [printing] = ball.printings
  const bare = { ...printing, printingId: "bare", faces: [{ index: 0, text: "Text" }] }
  expect(fabLocalCard({ ...ball, printings: [bare, printing] })).toMatchObject({
    imageUrl: printing.faces[0].imageUrl,
    smallImageUrl: printing.faces[0].smallImageUrl,
  })
})

describe("official precons", () => {
  it("each list one hero, a FaB format, and counted cards by their pinned fab-cube ids", async () => {
    expect(fabPreconCards.tag).toBe(await FAB_CUBE_DATASET.version())
    const heroes = new Map(Object.entries(fabPreconCards.heroes))
    const known = new Map(Object.entries(fabPreconCards.cards))
    const formats = new Set<string>(SYSTEMS.fab.formats.map(({ id }) => id))
    const problems = fabPrecons.flatMap((deck) => [
      ...(formats.has(deck.format) ? [] : [`${deck.name}: format ${deck.format}`]),
      ...fabPreconEntries(deck).flatMap(({ cardId, name, quantity, section }) =>
        quantity > 0 && (section === "hero" ? heroes : known).get(cardId) === name
          ? []
          : [`${deck.name}: ${name}`],
      ),
    ])
    expect(problems).toEqual([])
  })
})
