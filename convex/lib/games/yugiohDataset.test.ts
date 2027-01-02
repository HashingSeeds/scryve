import { YGOPRODECK_DATASET } from "./yugioh"

afterEach(() => jest.restoreAllMocks())

it("gives the card file what Yu-Gi-Oh! players filter by, without a monster's own type among its kinds", async () => {
  const data = [
    {
      id: 1,
      name: "Formula Synchron",
      type: "Synchro Tuner Monster",
      frameType: "synchro",
      race: "Machine",
      typeline: ["Machine", "Synchro", "Tuner", "Effect"],
      attribute: "LIGHT",
      level: 2,
      atk: -1,
      def: 1500,
    },
    {
      id: 2,
      name: "Super Polymerization",
      type: "Spell Card",
      frameType: "spell",
      race: "Quick-Play",
      banlist_info: { ban_tcg: "Limited", ban_ocg: "Forbidden" },
    },
  ]
  jest
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) =>
      Response.json(
        String(input).endsWith("checkDBVer.php") ? [{ database_version: "148.59" }] : { data },
      ),
    )

  const { version, load } = await YGOPRODECK_DATASET.fetch()
  const [monster, spell] = load().map((card) =>
    Object.fromEntries(card.facets.map(({ key, value }) => [key, value])),
  )

  expect(version).toBe("148.59")
  expect(monster).toMatchObject({ cardType: "Monster", kinds: "Synchro, Tuner, Effect" })
  expect(monster).toMatchObject({ race: "Machine", def: "1500" })
  expect(monster).not.toHaveProperty("atk")
  expect(spell).toMatchObject({ cardType: "Spell", icon: "Quick-Play", banlist: "Limited" })
  expect(spell).not.toHaveProperty("race")
})
