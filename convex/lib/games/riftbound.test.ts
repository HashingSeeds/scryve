import riotRiftbound from "./fixtures/riotRiftbound.json"
import { normalizeRiotRiftboundCards } from "./riftbound"
import { makeConvexTest } from "../../../test/convexTest"
import { api, internal } from "../../_generated/api"

const cards = normalizeRiotRiftboundCards(riotRiftbound)

function card(name: string) {
  const found = cards.find((candidate) => candidate.name === name)
  if (!found) throw new Error(`Missing ${name}`)
  return found
}

describe("Riot Riftbound normalizer", () => {
  it("groups printings with Base first, resolves champion names, and skips tokens", () => {
    expect(cards.map(({ name }) => name).sort()).toEqual([
      "Annie, Dark Child",
      "Decree of Rage",
      "Fury Rune",
      "Hallowed Tomb",
      "Honeyfruit",
      "Jinx, Loose Cannon",
      "Jinx, Rebel",
      "Kai'Sa, Daughter of the Void",
      "Kai'Sa, Evolutionary",
      "Pouty Poro",
      "Protector's Shield",
      "Tibbers",
    ])
    expect(card("Jinx, Loose Cannon")).toMatchObject({
      identityNamespace: "riftbound-card",
      cardId: "jinx-loose-cannon",
      category: "Legend",
      facets: [
        { key: "domains", value: "Fury, Chaos" },
        { key: "tags", value: "Jinx" },
      ],
      printings: [
        {
          provider: "riot",
          printingId: "OGN-251/298",
          setCode: "OGN",
          collectorNumber: "251",
          rarity: "Rare",
          typeLabel: "Legend",
        },
        { printingId: "OGN-301/298", setCode: "OGN", rarity: "Showcase" },
      ],
    })
    expect(card("Jinx, Rebel")).toMatchObject({
      cardId: "jinx-rebel",
      category: "Unit",
      printings: [{ printingId: "OGN-202/298" }, { printingId: "OGN-202a/298" }],
    })
    expect(card("Annie, Dark Child")).toMatchObject({
      category: "Legend",
      facets: [
        { key: "domains", value: "Fury, Chaos" },
        { key: "tags", value: "Annie" },
      ],
    })
    expect(card("Tibbers")).toMatchObject({
      category: "Unit",
      facets: expect.arrayContaining([
        { key: "supertype", value: "Signature" },
        { key: "tags", value: "Annie" },
      ]),
    })
  })

  it("builds versioned Riot CDN image URLs from card_image_mockup and prefers imaged printings", () => {
    expect(card("Hallowed Tomb").printings[0].faces[0].imageUrl).toBe(
      "https://map.rgpub.io/public/riftbound/1.5.21/media/en/ogn281298card_image_mockup.png",
    )
    const [rebel] = normalizeRiotRiftboundCards({
      metadata: { version: "1.5.21" },
      data: {
        sets: [
          {
            id: "OGN",
            cards: [
              {
                id: "OGN-202/298",
                setId: "OGN",
                collectorNumber: 202,
                name: "Jinx",
                subtitle: "Rebel",
                cardTypeIds: ["unit"],
                superTypeIds: ["champion"],
                recordType: ["Base"],
                media: [],
              },
              {
                id: "OGN-202a/298",
                setId: "OGN",
                collectorNumber: 202,
                name: "Jinx",
                subtitle: "Rebel",
                cardTypeIds: ["unit"],
                superTypeIds: ["champion"],
                recordType: ["Alt Art"],
                media: [
                  {
                    type: "image",
                    name: "card_image_mockup",
                    url: "media/en/ogn202a298card_image_mockup.png",
                  },
                ],
              },
            ],
          },
        ],
      },
    })
    expect(rebel.printings.map(({ printingId }) => printingId)).toEqual([
      "OGN-202a/298",
      "OGN-202/298",
    ])
  })

  it("recovers missing cardTypeIds from altText, appends effect text, and converts Riot symbol tokens", () => {
    expect(card("Protector's Shield")).toMatchObject({
      category: "Gear",
      facets: [
        { key: "energy", value: "2" },
        { key: "power", value: "1" },
        { key: "might", value: "1" },
        { key: "domains", value: "Order" },
      ],
      printings: [
        {
          typeLabel: "Gear",
          costLabel: "2",
          faces: [
            {
              text: "[Quick-Draw] (This has [Reaction]. When you play it, attach it to a unit you control.)\n[Equip] {1} ({1}: Attach this to a unit you control.)\n[Tank] (I must be assigned combat damage first.)",
            },
          ],
        },
      ],
    })
    expect(card("Kai'Sa, Daughter of the Void").printings[0].faces[0].text).toBe(
      "{exhaust}: [Reaction] — [Add] {rainbow}. Use only to play spells. (Abilities that add resources can't be reacted to.)",
    )
    expect(card("Honeyfruit").printings[0].faces[0].text).toBe(
      "This enters exhausted.\n[Reaction] — {exhaust}: [Add] {rainbow}. (Abilities that add resources can't be reacted to.)\n[Level 6] — [Reaction] — {exhaust}: [Add] {1}{rainbow}. (Use this ability only while you have 6+ XP.)",
    )
    expect(card("Decree of Rage").printings[0].faces[0].text).toContain("Calm ({calm})")
    expect(card("Fury Rune").printings[0].faces[0].text).toBeUndefined()
  })
})

describe("Riot Riftbound sync", () => {
  const previousApiKey = process.env.RIOT_API_KEY
  let version: string
  let fetchSpy: jest.SpyInstance

  beforeEach(() => {
    version = riotRiftbound.metadata.version
    process.env.RIOT_API_KEY = "RGAPI-test-key"
    fetchSpy = jest.spyOn(global, "fetch").mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            ...riotRiftbound,
            metadata: { ...riotRiftbound.metadata, version },
          }),
        ),
    )
  })

  afterEach(() => {
    jest.restoreAllMocks()
    delete process.env.RIFTBOUND_CARDS
    if (previousApiKey === undefined) delete process.env.RIOT_API_KEY
    else process.env.RIOT_API_KEY = previousApiKey
  })

  async function synced(t = makeConvexTest()) {
    jest.useFakeTimers()
    await t.action(internal.cardDatasetSync.sync, { game: "riftbound" })
    await t.finishAllScheduledFunctions(() => jest.runAllTimers())
    jest.useRealTimers()
    return t
  }

  it("skips cleanly without fetching when RIOT_API_KEY is unset", async () => {
    delete process.env.RIOT_API_KEY
    const t = await synced()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(await t.query(internal.cardCatalog.datasetSync, { game: "riftbound" })).toBeNull()
  })

  it("sends X-Riot-Token in the header and files pasted lists by headings or card type", async () => {
    const t = await synced()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit]
    expect(url).toBe("https://americas.api.riotgames.com/riftbound/content/v1/contents?locale=en")
    expect(init.headers).toMatchObject({ "X-Riot-Token": "RGAPI-test-key" })

    const actor = t.withIdentity({ subject: "riftbound-player" })
    const imported = async (list: string) =>
      (await actor.action(api.deckImports.resolvePasted, { game: "riftbound", list })).cards

    expect(await imported("Maindeck:\n3 Pouty Poro\nSide deck:\n1 Decree of Rage")).toMatchObject([
      { name: "Pouty Poro", section: "main" },
      { name: "Decree of Rage", section: "sideboard" },
    ])
    expect(await imported("Battlefields:\n1 Jinx, Loose Cannon\n3 Pouty Poro")).toMatchObject([
      { name: "Jinx, Loose Cannon", section: "battlefields" },
      { name: "Pouty Poro", section: "battlefields" },
    ])
    expect(
      await imported("1 Jinx, Loose Cannon\n1 Hallowed Tomb\n12 Fury Rune\n3 Pouty Poro"),
    ).toMatchObject([
      { name: "Jinx, Loose Cannon", section: "legend" },
      { name: "Hallowed Tomb", section: "battlefields" },
      { name: "Fury Rune", section: "runes" },
      { name: "Pouty Poro", section: "main" },
    ])
  })

  it("moves a synced card to the printing the next export leads with", async () => {
    const t = await synced()
    await t.run(async (ctx) => {
      const jinx = (await ctx.db.query("gameCards").collect()).find(
        ({ name }) => name === "Jinx, Loose Cannon",
      )
      const base = (await ctx.db.query("cardPrintings").collect()).find(
        (printing) => printing.gameCardId === jinx?._id && printing.printingId === "OGN-251/298",
      )
      if (!base) throw new Error("Missing Base Jinx, Loose Cannon")
      const { _id, _creationTime, ...value } = base
      await ctx.db.delete(_id)
      await ctx.db.insert("cardPrintings", value)
    })
    const lead = async () =>
      (
        await t.query(internal.cardCatalog.cachedByName, {
          game: "riftbound",
          name: "Jinx, Loose Cannon",
        })
      )?.printingId
    expect(await lead()).toBe("OGN-301/298")

    version = "1.5.22"
    await synced(t)
    expect(await lead()).toBe("OGN-251/298")
  })

  it("keeps only RIFTBOUND_CARDS when set, and drops cards already synced", async () => {
    const t = await synced()
    const names = async () =>
      (await t.run(async (ctx) => await ctx.db.query("gameCards").take(20)))
        .map(({ name }) => name)
        .sort()
    expect(await names()).toHaveLength(12)

    process.env.RIFTBOUND_CARDS = "Jinx, Loose Cannon; fury rune"
    await synced(t)
    expect(await names()).toEqual(["Fury Rune", "Jinx, Loose Cannon"])
  })
})
