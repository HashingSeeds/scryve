import { deckIssues, type CardFacets, type RuleCard } from "./deckRules"

type Card = RuleCard & { facets?: CardFacets }

const facets = (domains: string, extra: Record<string, string> = {}): CardFacets => [
  { key: "domains", value: domains },
  ...Object.entries(extra).map(([key, value]) => ({ key, value })),
]

const card = (section: string, name: string, quantity: number, cardFacets?: CardFacets): Card => ({
  section,
  name,
  quantity,
  facets: cardFacets,
})

const legend = card("legend", "Jinx, Loose Cannon", 1, facets("Fury, Chaos", { tags: "Jinx" }))
const champion = card(
  "champion",
  "Jinx, Rebel",
  1,
  facets("Chaos", { supertype: "Champion", tags: "Jinx, Zaun" }),
)

const validDeck: Card[] = [
  legend,
  champion,
  ...Array.from({ length: 13 }, (_, index) =>
    card("main", `Unit ${index}`, 3, facets(index % 2 ? "Fury" : "Chaos")),
  ),
  card("battlefields", "Altar to Unity", 1, facets("Colorless")),
  card("battlefields", "Grove of the God-Willow", 1, facets("")),
  card("battlefields", "Hallowed Tomb", 1, facets("Colorless")),
  card("runes", "Fury Rune", 6, facets("Fury")),
  card("runes", "Chaos Rune", 6, facets("Chaos")),
  card("sideboard", "Pouty Poro", 2, facets("Fury")),
]

const issues = (cards: Card[]) => deckIssues("riftbound", "constructed", cards, (c) => c.facets)

function replace(cards: Card[], name: string, next: Card[]) {
  return cards.flatMap((entry) => (entry.name === name ? next : [entry]))
}

it("passes a legal Riftbound Constructed deck", () => {
  expect(issues(validDeck)).toEqual([])
})

it("gives each format its own rules", () => {
  expect(deckIssues("riftbound", "constructed", [], () => undefined)).not.toEqual([])
  expect(deckIssues("mtg", "standard", [], () => undefined)).toEqual([])
})

it("counts section sizes across the sections each rule names", () => {
  const deck = [
    ...replace(validDeck, "Unit 0", [card("main", "Unit 0", 1, facets("Chaos"))]),
    card("legend", "Ahri, Nine-Tailed Fox", 1, facets("Calm, Mind", { tags: "Ahri" })),
    ...["A", "B", "C"].map((spare) => card("sideboard", `Spare ${spare}`, 3, facets("Fury"))),
  ]
  expect(issues(deck)).toEqual([
    { code: "size", sections: ["legend"], count: 2, target: 1, exact: true },
    { code: "size", sections: ["champion", "main"], count: 38, target: 40, exact: true },
    { code: "size", sections: ["sideboard"], count: 11, target: 10, exact: false },
  ])
})

it("limits copies by name across Chosen Champion, main deck, and sideboard", () => {
  const deck = replace(validDeck, "Pouty Poro", [card("sideboard", " unit  1", 1, facets("Fury"))])
  expect(issues(deck)).toEqual([{ code: "copies", name: "Unit 1", count: 4, max: 3 }])
})

it("needs three different Battlefields", () => {
  const deck = replace(validDeck, "Hallowed Tomb", [
    card("battlefields", "Altar to Unity", 1, facets("Colorless")),
  ])
  expect(issues(deck)).toEqual([
    { code: "unique", section: "battlefields", name: "Altar to Unity", count: 2 },
  ])
})

it("keeps cards inside the Legend's domains and champion", () => {
  const signature = (name: string, tags: string) =>
    card("main", name, 1, facets("Fury", { supertype: "Signature", tags }))
  const deck = [
    ...replace(validDeck, "Jinx, Rebel", [
      card(
        "champion",
        "Darius, Trifarian",
        1,
        facets("Fury", { supertype: "Champion", tags: "Trifarian, Darius, Noxus" }),
      ),
    ]),
    card("main", "Svellsongur", 1, facets("Calm")),
    card("runes", "Calm Rune", 1, facets("Calm")),
    signature("Get Excited!", "Jinx"),
    signature("Super Mega Death Rocket!", "Jinx"),
    signature("Fishbones", "Jinx"),
    signature("Decimate", "Darius"),
  ]
  expect(issues(deck).filter((issue) => issue.code !== "size" && issue.code !== "copies")).toEqual([
    { code: "signatureCount", count: 4, max: 3 },
    { code: "champion", name: "Darius, Trifarian", champion: ["Jinx"] },
    { code: "domain", name: "Svellsongur", domains: ["Calm"], identity: ["Fury", "Chaos"] },
    { code: "domain", name: "Calm Rune", domains: ["Calm"], identity: ["Fury", "Chaos"] },
    { code: "signatureChampion", name: "Decimate", champion: ["Jinx"] },
  ])
})

it("skips identity checks for cards whose facets have not loaded", () => {
  const offDomain = card("main", "Svellsongur", 1, facets("Calm"))
  const unloaded = card("main", "Svellsongur", 1)
  const noLegend = replace([...validDeck, offDomain], legend.name, [])
  expect(
    issues(noLegend).filter((issue) => issue.code !== "size" && issue.code !== "copies"),
  ).toEqual([])
  expect(issues([...validDeck, unloaded]).filter((issue) => issue.code !== "size")).toEqual([])
})

const mtg = (fields: Record<string, string>): CardFacets =>
  Object.entries(fields).map(([key, value]) => ({ key, value }))
const mtgIssues = (format: string, cards: Card[]) =>
  deckIssues("mtg", format, cards, (c) => c.facets)

describe("Magic", () => {
  const rats = card(
    "main",
    "Relentless Rats",
    20,
    mtg({ oracleText: "A deck can have any number of cards named Relentless Rats." }),
  )
  const dwarves = card(
    "main",
    "Seven Dwarves",
    7,
    mtg({ oracleText: "A deck can have up to seven cards named Seven Dwarves." }),
  )

  it("Modern needs 60 cards, at most 15 in the sideboard, and 4 copies outside basic lands", () => {
    const deck = [
      card("main", "Lightning Bolt", 5, mtg({ typeLine: "Instant" })),
      card("main", "Snow-Covered Mountain", 20),
      card("main", "Mountain", 18),
      rats,
      dwarves,
      card("sideboard", "Lightning Bolt", 1),
      card("sideboard", "Smash to Smithereens", 16, mtg({ typeLine: "Instant" })),
    ]
    expect(mtgIssues("modern", deck)).toEqual([
      { code: "size", sections: ["sideboard"], count: 17, target: 15, exact: false },
      { code: "copies", name: "Lightning Bolt", count: 6, max: 4 },
      { code: "copies", name: "Smash to Smithereens", count: 16, max: 4 },
    ])
    expect(mtgIssues("modern", [card("main", "Mountain", 59)])).toEqual([
      { code: "size", sections: ["main"], count: 59, target: 60, exact: false },
    ])
  })

  it("waits for card text before counting copies, since it can raise the limit", () => {
    const unloaded = card("main", "Relentless Rats", 20)
    expect(mtgIssues("modern", [unloaded, card("main", "Mountain", 40)])).toEqual([])
  })

  it("Commander needs 100 singleton cards inside the commanders' colors and legal in Commander", () => {
    const deck = [
      card("commander", "Thrasios, Triton Hero", 1, mtg({ colorIdentity: "GU" })),
      card("commander", "Tymna the Weaver", 1, mtg({ colorIdentity: "WB" })),
      card("main", "Sol Ring", 2, mtg({ "colorIdentity": "", "legality:commander": "legal" })),
      card("main", "Mana Crypt", 1, mtg({ "colorIdentity": "", "legality:commander": "banned" })),
      card("main", "Lightning Bolt", 1, mtg({ colorIdentity: "R" })),
      card("main", "Unloaded Card", 1),
      card("main", "Forest", 93),
    ]
    expect(mtgIssues("commander", deck)).toEqual([
      { code: "copies", name: "Sol Ring", count: 2, max: 1 },
      { code: "legality", name: "Mana Crypt", format: "commander", status: "banned" },
      { code: "colorIdentity", name: "Lightning Bolt", colors: "R", identity: "GUWB" },
    ])
  })

  it("Commander counts the commander toward 100 and needs one or two of them", () => {
    expect(mtgIssues("commander", [card("main", "Forest", 100)])).toEqual([
      { code: "size", sections: ["commander"], count: 0, target: 1, exact: false },
    ])
  })

  it("Pauper Commander allows an uncommon commander outside f:paupercommander while checking legality on the 99", () => {
    const drake = card(
      "commander",
      "Crackling Drake",
      1,
      mtg({
        "typeLine": "Creature — Drake",
        "rarity": "uncommon",
        "colorIdentity": "UR",
        "legality:commander": "legal",
        "legality:paupercommander": "not_legal",
      }),
    )
    const legalDeck = [
      drake,
      card(
        "main",
        "Lightning Bolt",
        1,
        mtg({ "colorIdentity": "R", "legality:paupercommander": "legal" }),
      ),
      card("main", "Island", 98),
    ]
    expect(mtgIssues("paupercommander", legalDeck)).toEqual([])

    const withProblems = [
      drake,
      card(
        "main",
        "Rhystic Study",
        1,
        mtg({ "colorIdentity": "U", "legality:paupercommander": "banned" }),
      ),
      card(
        "main",
        "Sol Ring",
        1,
        mtg({ "colorIdentity": "", "legality:paupercommander": "not_legal" }),
      ),
      card(
        "main",
        "Llanowar Elves",
        1,
        mtg({ "colorIdentity": "G", "legality:paupercommander": "legal" }),
      ),
      card("main", "Island", 96),
    ]
    expect(mtgIssues("paupercommander", withProblems)).toEqual([
      { code: "legality", name: "Rhystic Study", format: "paupercommander", status: "banned" },
      { code: "legality", name: "Sol Ring", format: "paupercommander", status: "not_legal" },
      { code: "colorIdentity", name: "Llanowar Elves", colors: "G", identity: "UR" },
    ])

    const bannedCommander = [
      card(
        "commander",
        "Stone-Throwing Devils",
        1,
        mtg({
          "typeLine": "Creature — Devil",
          "rarity": "common",
          "colorIdentity": "B",
          "legality:commander": "banned",
          "legality:paupercommander": "banned",
        }),
      ),
      card("main", "Swamp", 99),
    ]
    expect(mtgIssues("paupercommander", bannedCommander)).toEqual([
      {
        code: "legality",
        name: "Stone-Throwing Devils",
        format: "paupercommander",
        status: "banned",
      },
    ])
  })

  it("Pauper Commander flags illegal commanders and accepts valid Background pairs and uncommon reprints", () => {
    const abdel = card(
      "commander",
      "Abdel Adrian, Gorion's Ward",
      1,
      mtg({
        "typeLine": "Legendary Creature — Human Warrior",
        "oracleText": "Choose a Background",
        "rarity": "uncommon",
        "colorIdentity": "W",
        "legality:commander": "legal",
        "legality:paupercommander": "not_legal",
      }),
    )
    const uncommonBg = card(
      "commander",
      "Cloakwood Hermit",
      1,
      mtg({
        "typeLine": "Legendary Enchantment — Background",
        "rarity": "uncommon",
        "colorIdentity": "G",
        "legality:commander": "legal",
        "legality:paupercommander": "not_legal",
      }),
    )
    const commonBg = card(
      "commander",
      "Candlekeep Sage",
      1,
      mtg({
        "typeLine": "Legendary Enchantment — Background",
        "rarity": "common",
        "colorIdentity": "U",
        "legality:commander": "legal",
        "legality:paupercommander": "legal",
      }),
    )

    expect(
      mtgIssues("paupercommander", [
        card(
          "commander",
          "Urza, Lord High Artificer",
          1,
          mtg({
            "typeLine": "Legendary Creature — Human Artificer",
            "rarity": "mythic",
            "colorIdentity": "U",
            "legality:commander": "legal",
            "legality:paupercommander": "not_legal",
          }),
        ),
        card("main", "Island", 99),
      ]),
    ).toEqual([
      {
        code: "legality",
        name: "Urza, Lord High Artificer",
        format: "paupercommander",
        status: "not_legal",
      },
    ])

    expect(
      mtgIssues("paupercommander", [
        card(
          "commander",
          "Narset, Parter of Veils",
          1,
          mtg({
            "typeLine": "Legendary Planeswalker — Narset",
            "rarity": "uncommon",
            "colorIdentity": "U",
            "legality:commander": "legal",
            "legality:paupercommander": "not_legal",
          }),
        ),
        card("main", "Island", 99),
      ]),
    ).toEqual([
      {
        code: "legality",
        name: "Narset, Parter of Veils",
        format: "paupercommander",
        status: "not_legal",
      },
    ])

    expect(mtgIssues("paupercommander", [abdel, commonBg, card("main", "Plains", 98)])).toEqual([
      {
        code: "legality",
        name: "Candlekeep Sage",
        format: "paupercommander",
        status: "not_legal",
      },
    ])

    expect(mtgIssues("paupercommander", [abdel, uncommonBg, card("main", "Plains", 98)])).toEqual(
      [],
    )

    expect(mtgIssues("paupercommander", [uncommonBg, card("main", "Forest", 99)])).toEqual([
      {
        code: "legality",
        name: "Cloakwood Hermit",
        format: "paupercommander",
        status: "not_legal",
      },
    ])

    expect(
      mtgIssues("paupercommander", [
        card(
          "commander",
          "Tatyova, Benthic Druid",
          1,
          mtg({
            "typeLine": "Legendary Creature — Merfolk Druid",
            "rarity": "common",
            "hasUncommonPrinting": "true",
            "colorIdentity": "GU",
            "legality:commander": "legal",
            "legality:paupercommander": "legal",
          }),
        ),
        card("main", "Island", 99),
      ]),
    ).toEqual([])

    expect(
      mtgIssues("paupercommander", [
        card(
          "commander",
          "Crackling Drake",
          1,
          mtg({
            "typeLine": "Creature — Drake",
            "oracleText": "Flying",
            "rarity": "uncommon",
            "colorIdentity": "UR",
            "legality:commander": "legal",
            "legality:paupercommander": "restricted",
          }),
        ),
        card(
          "commander",
          "Tatyova, Benthic Druid",
          1,
          mtg({
            "typeLine": "Legendary Creature — Merfolk Druid",
            "oracleText":
              "Landfall — Whenever a land you control enters, you gain 1 life and draw a card.",
            "rarity": "uncommon",
            "colorIdentity": "GU",
            "legality:commander": "legal",
            "legality:paupercommander": "restricted",
          }),
        ),
        card("main", "Island", 98),
      ]),
    ).toEqual([
      {
        code: "legality",
        name: "Tatyova, Benthic Druid",
        format: "paupercommander",
        status: "not_legal",
      },
    ])
  })
})

describe("Disney Lorcana deck rules", () => {
  const lorcanaIssues = (format: "core" | "infinity", cards: Card[]) =>
    deckIssues("lorcana", format, cards, (c) => c.facets)

  it("checks minimum 60 cards, copy limits (including exceptions), ink colors (including dual-ink), and format legality", () => {
    const amber = (name: string, quantity: number, extra: Record<string, string> = {}) =>
      card("main", name, quantity, mtg({ "color": "Amber", "legality:core": "legal", ...extra }))
    const legalDeck = [
      ...Array.from({ length: 14 }, (_, i) => amber(`Amber Card ${i}`, 4)),
      card("main", "Dual Ink Card", 4, mtg({ "color": "Amber-Steel", "legality:core": "legal" })),
    ]
    expect(lorcanaIssues("core", legalDeck)).toEqual([])

    expect(
      lorcanaIssues("core", [
        amber("Dalmatian Puppy - Tail Wagger", 50, { maxCopies: "99" }),
        amber("Microbots", 10, { maxCopies: "unlimited" }),
      ]),
    ).toEqual([])

    expect(lorcanaIssues("infinity", [card("main", "Microbots", 60)])).toEqual([])

    expect(
      lorcanaIssues("core", [
        amber("The Glass Slipper", 3, { maxCopies: "2" }),
        amber("Too Many Copies", 5),
        card("main", "Ruby Splash", 4, mtg({ "color": "Ruby", "legality:core": "banned" })),
        card(
          "main",
          "Dual Extra",
          4,
          mtg({ "color": "Amethyst-Steel", "legality:core": "not-legal" }),
        ),
      ]),
    ).toEqual([
      { code: "size", sections: ["main"], count: 16, target: 60, exact: false },
      { code: "copies", name: "The Glass Slipper", count: 3, max: 2 },
      { code: "copies", name: "Too Many Copies", count: 5, max: 4 },
      { code: "legality", name: "Ruby Splash", format: "core", status: "banned" },
      { code: "legality", name: "Dual Extra", format: "core", status: "not-legal" },
      { code: "inkColors", inks: ["Amber", "Ruby", "Amethyst", "Steel"], max: 2 },
    ])
  })
})

describe("Flesh and Blood deck rules", () => {
  const fabIssues = (format: "cc" | "blitz" | "silverAge" | "ll" | "upf", cards: Card[]) =>
    deckIssues("fab", format, cards, (c) => c.facets)

  it("checks hero age, deck and card-pool sizes, copy limits, Legendary, and format legality", () => {
    const adultHero = card(
      "hero",
      "Bravo, Showstopper",
      1,
      mtg({ "types": "Guardian, Hero", "legality:cc": "legal", "legality:ll": "legal" }),
    )
    const youngHero = card(
      "hero",
      "Bravo",
      1,
      mtg({
        "types": "Guardian, Hero, Young",
        "legality:blitz": "legal",
        "legality:silverAge": "legal",
      }),
    )
    const deckCards = Array.from({ length: 20 }, (_, i) =>
      card(
        "main",
        `Strike ${i} (red)`,
        3,
        mtg({
          "types": "Guardian, Action, Attack",
          "legality:cc": "legal",
          "legality:ll": "legal",
        }),
      ),
    )
    const equip = card(
      "arena",
      "Tectonic Plating",
      1,
      mtg({
        "types": "Guardian, Equipment, Chest",
        "keywords": "Legendary",
        "legality:cc": "legal",
        "legality:ll": "legal",
      }),
    )

    expect(fabIssues("cc", [adultHero, equip, ...deckCards])).toEqual([])

    expect(
      fabIssues("cc", [
        adultHero,
        ...deckCards.slice(0, 19),
        card(
          "main",
          "Surging Strike (red)",
          2,
          mtg({ "types": "Ninja, Action, Attack", "legality:cc": "legal" }),
        ),
        card(
          "main",
          "Crown of Providence",
          1,
          mtg({ "types": "Generic, Equipment, Head", "legality:cc": "legal" }),
        ),
        card(
          "main",
          "Betsy, Skin in the Game",
          1,
          mtg({ "types": "Guardian, Hero", "legality:cc": "legal" }),
        ),
      ]),
    ).toEqual([
      { code: "size", sections: ["main"], count: 57, target: 60, exact: false },
      { code: "fabHeroClass", name: "Surging Strike (red)", hero: "Bravo, Showstopper" },
      { code: "fabSection", name: "Crown of Providence", expected: "arena" },
      { code: "fabSection", name: "Betsy, Skin in the Game", expected: "hero" },
    ])

    const briar = card(
      "hero",
      "Briar",
      1,
      mtg({
        "types": "Elemental, Runeblade, Hero, Young",
        "keywords": "Essence of Earth and Lightning",
        "legality:silverAge": "legal",
      }),
    )
    expect(
      fabIssues("silverAge", [
        briar,
        ...Array.from({ length: 19 }, (_, i) =>
          card(
            "main",
            `Lightning Strike ${i} (red)`,
            2,
            mtg({ "types": "Lightning, Runeblade, Action, Attack", "legality:silverAge": "legal" }),
          ),
        ),
        card(
          "main",
          "Hybrid Blade (red)",
          2,
          mtg({ "types": "Runeblade, Warrior, Action, Attack", "legality:silverAge": "legal" }),
        ),
      ]),
    ).toEqual([])

    expect(
      fabIssues("cc", [
        youngHero,
        card(
          "arena",
          "Tectonic Plating",
          2,
          mtg({ "keywords": "Legendary", "legality:cc": "legal" }),
        ),
        ...deckCards.slice(0, 19),
        card("main", "Banned Action (red)", 4, mtg({ "legality:cc": "banned" })),
      ]),
    ).toEqual([
      { code: "copies", name: "Tectonic Plating", count: 2, max: 1 },
      { code: "copies", name: "Banned Action (red)", count: 4, max: 3 },
      { code: "legality", name: "Banned Action (red)", format: "cc", status: "banned" },
      { code: "fabHero", name: "Bravo", expected: "adult" },
    ])

    expect(
      fabIssues("ll", [
        adultHero,
        ...deckCards.slice(0, 19),
        card("main", "Restricted Card (red)", 1, mtg({ "legality:ll": "restricted" })),
        card("main", "Filler (blue)", 2, mtg({ "legality:ll": "legal" })),
      ]),
    ).toEqual([])

    expect(
      fabIssues("ll", [
        adultHero,
        ...deckCards.slice(0, 19),
        card("main", "Restricted Card (red)", 2, mtg({ "legality:ll": "restricted" })),
        card("main", "Filler (blue)", 1, mtg({ "legality:ll": "legal" })),
      ]),
    ).toEqual([{ code: "copies", name: "Restricted Card (red)", count: 2, max: 1 }])

    const blitzDeck = [
      youngHero,
      ...Array.from({ length: 40 }, (_, i) =>
        card("main", `Blitz Card ${i} (red)`, 1, mtg({ "legality:blitz": "legal" })),
      ),
    ]
    expect(fabIssues("blitz", blitzDeck)).toEqual([])
    expect(fabIssues("blitz", [adultHero, ...blitzDeck.slice(1)])).toEqual([
      { code: "fabHero", name: "Bravo, Showstopper", expected: "young" },
    ])

    const silverAgeDeck = [
      youngHero,
      ...Array.from({ length: 20 }, (_, i) =>
        card("main", `Silver Card ${i} (red)`, 2, mtg({ "legality:silverAge": "legal" })),
      ),
      ...Array.from({ length: 15 }, (_, i) =>
        card("arena", `Gear ${i}`, 1, mtg({ "legality:silverAge": "legal" })),
      ),
    ]
    expect(fabIssues("silverAge", silverAgeDeck)).toEqual([])

    const starvo = card(
      "hero",
      "Bravo, Star of the Show",
      1,
      mtg({
        "types": "Elemental, Guardian, Hero",
        "keywords": "Essence of Earth, Ice, and Lightning",
        "legality:ll": "legal",
      }),
    )
    expect(
      fabIssues("ll", [
        starvo,
        ...Array.from({ length: 10 }, (_, i) =>
          card(
            "main",
            `Ice Action ${i} (blue)`,
            3,
            mtg({ "types": "Ice, Guardian, Action", "legality:ll": "legal" }),
          ),
        ),
        ...Array.from({ length: 10 }, (_, i) =>
          card(
            "main",
            `Lightning Action ${i} (red)`,
            3,
            mtg({ "types": "Lightning, Action", "legality:ll": "legal" }),
          ),
        ),
      ]),
    ).toEqual([])

    const dash = card(
      "hero",
      "Dash I/O",
      1,
      mtg({ "types": "Mechanologist, Hero", "legality:cc": "legal" }),
    )
    const evo = card(
      "main",
      "Evo Steel Soul Memory (blue)",
      3,
      mtg({ "types": "Mechanologist, Action, Equipment, Head", "legality:cc": "legal" }),
    )
    const mechDeck = Array.from({ length: 19 }, (_, i) =>
      card(
        "main",
        `Boost ${i} (red)`,
        3,
        mtg({ "types": "Mechanologist, Action, Attack", "legality:cc": "legal" }),
      ),
    )
    expect(fabIssues("cc", [dash, evo, ...mechDeck])).toEqual([])
    expect(
      fabIssues("cc", [
        dash,
        { ...evo, section: "arena", quantity: 1 },
        ...mechDeck,
        card(
          "main",
          "Filler (red)",
          3,
          mtg({ "types": "Generic, Action", "legality:cc": "legal" }),
        ),
      ]),
    ).toEqual([{ code: "fabSection", name: "Evo Steel Soul Memory (blue)", expected: "main" }])

    const shiyana = card(
      "hero",
      "Shiyana, Diamond Gemini",
      1,
      mtg({
        "types": "Shapeshifter, Hero, Young",
        "oracleText": "You may have specialization cards of any hero in your deck.",
        "legality:blitz": "legal",
      }),
    )
    const shiyanaBase = Array.from({ length: 39 }, (_, i) =>
      card(
        "main",
        `Generic ${i} (red)`,
        1,
        mtg({ "types": "Generic, Action", "legality:blitz": "legal" }),
      ),
    )
    expect(
      fabIssues("blitz", [
        shiyana,
        card(
          "main",
          "Crippling Crush (red)",
          1,
          mtg({
            "types": "Guardian, Action, Attack",
            "keywords": "Bravo Specialization",
            "legality:blitz": "legal",
          }),
        ),
        ...shiyanaBase,
      ]),
    ).toEqual([])
    expect(
      fabIssues("blitz", [
        shiyana,
        card(
          "main",
          "Surging Strike (red)",
          1,
          mtg({ "types": "Ninja, Action, Attack", "legality:blitz": "legal" }),
        ),
        ...shiyanaBase,
      ]),
    ).toEqual([
      { code: "size", sections: ["main"], count: 39, target: 40, exact: false },
      { code: "fabHeroClass", name: "Surging Strike (red)", hero: "Shiyana, Diamond Gemini" },
    ])

    const betsy = card(
      "hero",
      "Betsy, Skin in the Game",
      1,
      mtg({ "types": "Guardian, Hero", "legality:cc": "legal" }),
    )
    const cripplingCrush = card(
      "main",
      "Crippling Crush (red)",
      3,
      mtg({
        "types": "Guardian, Action, Attack",
        "keywords": "Bravo Specialization",
        "legality:cc": "legal",
      }),
    )
    expect(fabIssues("cc", [adultHero, cripplingCrush, ...deckCards.slice(0, 19)])).toEqual([])
    expect(fabIssues("cc", [betsy, cripplingCrush, ...deckCards.slice(0, 19)])).toEqual([
      { code: "size", sections: ["main"], count: 57, target: 60, exact: false },
      { code: "fabHeroClass", name: "Crippling Crush (red)", hero: "Betsy, Skin in the Game" },
    ])

    const polly = card(
      "arena",
      "Polly Cranka",
      1,
      mtg({ "types": "Generic, Companion", "legality:cc": "legal" }),
    )
    expect(fabIssues("cc", [adultHero, polly, ...deckCards])).toEqual([])
    expect(fabIssues("cc", [adultHero, { ...polly, section: "main" }, ...deckCards])).toEqual([
      { code: "fabSection", name: "Polly Cranka", expected: "arena" },
    ])
  })
})
