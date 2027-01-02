import { POKEMON_CARD_DATASET } from "./pokemonCards"

afterEach(() => jest.restoreAllMocks())

const pokemon = (id: string, name: string, rest: Record<string, unknown>) => ({
  id,
  localId: "1",
  name,
  category: "Pokemon",
  hp: 330,
  types: ["Fire"],
  stage: "Stage2",
  set: { id: id.split("-")[0] },
  ...rest,
})

it("gives the card file what Pokémon players filter by, and leaves out the mobile game's cards", async () => {
  const cards = [
    pokemon("sv03.5-006", "Charizard ex", {
      retreat: 0,
      regulationMark: "g",
      legal: { standard: false, expanded: true },
      weaknesses: [{ type: "Water" }],
    }),
    pokemon("xy2-69", "M Charizard EX", { stage: "MEGA", suffix: "EX", regulationMark: "None" }),
    pokemon("A1-035", "Charizard", {}),
  ]
  jest.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
    const query = String(init?.body)
    if (query.includes("series"))
      return Response.json({ data: { series: [{ id: "tcgp", sets: [{ id: "A1" }] }] } })
    return Response.json({
      data: {
        cards: query.includes("Pokemon")
          ? cards
          : [{ id: "sv1-1", name: "Potion", category: "Trainer", trainerType: "Item" }],
      },
    })
  })

  const { load } = await POKEMON_CARD_DATASET.fetch()
  const byId = new Map(
    load().map((card) => [
      card.cardId,
      Object.fromEntries(card.facets.map(({ key, value }) => [key, value])),
    ]),
  )

  expect(byId.get("sv03.5-006")).toMatchObject({
    "mechanics": "ex",
    "weaknesses": "Water",
    "retreat": "0",
    "regulation": "G",
    "legality:expanded": "legal",
  })
  expect(byId.get("sv03.5-006")).not.toHaveProperty("legality:standard")
  expect(byId.get("xy2-69")).toMatchObject({ mechanics: "ex, Mega" })
  expect(byId.get("xy2-69")).not.toHaveProperty("regulation")
  expect(byId.has("A1-035")).toBe(false)
  expect(byId.get("sv1-1")).toMatchObject({ trainerType: "Item" })
})
