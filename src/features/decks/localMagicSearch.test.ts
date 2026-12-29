import { cardNameIndex } from "./cardNameMatch"
import {
  localMagicSearch,
  type MagicSearch,
  oracleExcerpt,
  parseMagicCards,
  splitSetTerm,
} from "./localMagicSearch"
import { cardEffectIndex } from "../../../convex/lib/cardEffects"
import { compareCardNames, magicTextIndex } from "../../../convex/lib/magicDataset"

const card = (name: string, fields: Record<string, unknown> = {}) => ({
  scryfallId: name,
  oracleId: name,
  name,
  commanderEligibility: "ineligible" as const,
  commanderLegality: "legal",
  colorIdentity: "",
  ...fields,
})
const commander = { commanderEligibility: "eligible" }

const magicCards = parseMagicCards(
  JSON.stringify({
    version: "1",
    cards: [
      card("Shivan Dragon", { colorIdentity: "R", keywords: "Flying" }),
      card("Dragonlord Atarka", { ...commander, colorIdentity: "GR", keywords: "Flying" }),
      card("Niv-Mizzet, the Firemind", { ...commander, colorIdentity: "UR", keywords: "Flying" }),
      card("Ancient Copper Dragon", { colorIdentity: "R", keywords: "Flying" }),
      card("Dragon's Hoard", { colorIdentity: "" }),
      card("Old Dragon", { ...commander, colorIdentity: "R", commanderLegality: "banned" }),
      card("Dragon Mirror", { commanderEligibility: "color-choice", colorIdentity: "" }),
      card("Bladewing the Risen", { ...commander, colorIdentity: "BR" }),
    ],
  }),
)
const search = (text: string, filters: Partial<MagicSearch> = {}) => {
  const found = localMagicSearch(magicCards, cardNameIndex(magicCards.cards.map((c) => c.name)), {
    text,
    commander: false,
    colors: [],
    colorMatch: "exact",
    filters: {},
    ...filters,
  })
  return found && { named: found.named.map((c) => c.name), found: found.found.map((c) => c.name) }
}

test("a typed AND goes to Scryfall, and an ordinary and stays on the phone", () => {
  expect(search("dragon AND hoard")).toBeUndefined()
  expect(search("dragon and hoard")).toBeDefined()
})

test("names holding every typed word come back A to Z, after the closest names", () => {
  expect(search("dragon")?.found).toEqual([
    "Ancient Copper Dragon",
    "Dragon Mirror",
    "Dragon's Hoard",
    "Dragonlord Atarka",
    "Old Dragon",
    "Shivan Dragon",
  ])
  expect(search("shivan dragn")?.named[0]).toBe("Shivan Dragon")
  expect(search("niv mizzet")?.found).toEqual(["Niv-Mizzet, the Firemind"])
})

test("a commander search keeps legal commanders, and a color-choice one may miss a color", () => {
  expect(search("dragon", { commander: true })?.found).toEqual([
    "Dragon Mirror",
    "Dragonlord Atarka",
  ])
  expect(search("", { commander: true, colors: ["R", "G"], colorMatch: "within" })?.found).toEqual([
    "Dragon Mirror",
    "Dragonlord Atarka",
  ])
  expect(search("", { commander: true, colors: ["U"], colorMatch: "additional" })?.found).toEqual([
    "Dragon Mirror",
    "Niv-Mizzet, the Firemind",
  ])
})

test.each([
  ["exact", ["Ancient Copper Dragon", "Old Dragon", "Shivan Dragon"]],
  ["additional", ["Ancient Copper Dragon", "Dragonlord Atarka", "Old Dragon", "Shivan Dragon"]],
  [
    "within",
    ["Ancient Copper Dragon", "Dragon Mirror", "Dragon's Hoard", "Old Dragon", "Shivan Dragon"],
  ],
] as const)("red with the %s color match", (colorMatch, expected) => {
  expect(search("dragon", { colors: ["R"], colorMatch })?.found).toEqual(expected)
})

test("colorless and keyword filters narrow the cards, and one letter beside a filter is dropped", () => {
  expect(search("d", { colors: ["C"] })?.found).toEqual(["Dragon Mirror", "Dragon's Hoard"])
  expect(search("dragon", { filters: { keyword: ["Flying"] } })?.found).toEqual([
    "Ancient Copper Dragon",
    "Dragonlord Atarka",
    "Shivan Dragon",
  ])
})

test("without a name every match is listed, most played first, and typing stops at its limit", () => {
  const cards = Array.from({ length: 300 }, (_, i) =>
    card(`Bear ${String(i).padStart(3, "0")}`, { colorIdentity: "G", edhrecRank: 300 - i }),
  )
  const bears = parseMagicCards(JSON.stringify({ version: "1", cards }))
  const green = (limit?: number) =>
    localMagicSearch(
      bears,
      undefined,
      { text: "", commander: false, colors: ["G"], colorMatch: "exact", filters: {} },
      limit,
    )?.found.map((found) => found.name)
  expect(green()).toHaveLength(300)
  expect(green()?.[0]).toBe("Bear 299")
  expect(green(60)).toEqual(green()?.slice(0, 60))
})

const typed = parseMagicCards(
  JSON.stringify({
    version: "2",
    cards: [
      card("Goblin Guide", {
        typeLine: "Creature — Goblin Scout",
        rarity: "rare",
        manaValue: 1,
        power: "2",
        toughness: "2",
        legalFormats: ["modern", "legacy"],
      }),
      card("Grave Titan", {
        typeLine: "Creature — Giant",
        rarity: "mythic",
        manaValue: 6,
        power: "6",
        toughness: "6",
        legalFormats: ["modern"],
      }),
      card("Gisela, Blade of Goldnight", {
        typeLine: "Legendary Creature — Angel",
        rarity: "mythic",
        manaValue: 7,
        power: "5",
        toughness: "5",
        legalFormats: ["commander"],
      }),
      card("Gitaxian Probe", {
        typeLine: "Sorcery",
        rarity: "common",
        manaValue: 1,
        legalFormats: ["legacy"],
      }),
    ],
  }),
)
const searchTyped = (search: Partial<MagicSearch>) =>
  localMagicSearch(typed, undefined, {
    text: "",
    commander: false,
    colors: [],
    colorMatch: "exact",
    filters: {},
    ...search,
  })?.found.map((c) => c.name)

test.each<[string, Partial<MagicSearch>, string[]]>([
  [
    "creatures",
    { filters: { type: ["Creature"] } },
    ["Gisela, Blade of Goldnight", "Grave Titan", "Goblin Guide"],
  ],
  [
    "legendary creatures",
    { filters: { type: ["Legendary", "Creature"] } },
    ["Gisela, Blade of Goldnight"],
  ],
  ["a subtype", { filters: { type: ["Goblin"] } }, ["Goblin Guide"]],
  [
    "mana value 6 to 7",
    { filters: { manaValue: [">=6", "<=7"] } },
    ["Gisela, Blade of Goldnight", "Grave Titan"],
  ],
  ["power 6 or more skips cards without power", { filters: { power: [">=6"] } }, ["Grave Titan"]],
  [
    "toughness 5 or more",
    { filters: { toughness: [">=5"] } },
    ["Gisela, Blade of Goldnight", "Grave Titan"],
  ],
  [
    "legal in Legacy",
    { text: "g", filters: { format: ["legacy"] } },
    ["Goblin Guide", "Gitaxian Probe"],
  ],
])("filters the card file by %s", (_name, search, expected) => {
  expect(searchTyped(search)).toEqual(expected)
})

test.each([
  ["common rarity", { filters: { rarity: ["common"] } }],
  ["common or rare rarity", { filters: { rarity: ["common", "rare"] } }],
])("leaves %s to Scryfall", (_name, search) => {
  // why: the file holds one printing's rarity, so a rarity filter would hide cards whose other printings match.
  expect(searchTyped(search)).toBeUndefined()
})

test("a card file without legal formats or a newly added format leaves that format search to Scryfall", () => {
  expect(search("dragon", { filters: { format: ["modern"] } })).toBeUndefined()
  expect(searchTyped({ filters: { format: ["paupercommander"] } })).toBeUndefined()
  expect(
    searchTyped({ text: "goblin", commander: true, commanderFormat: "paupercommander" }),
  ).toBeUndefined()
})

test("a rarity filter leaves the search to Scryfall, whose printings carry their own rarities", () => {
  expect(search("dragon", { filters: { rarity: ["common"] } })).toBeUndefined()
})

test.each([
  ["Scryfall syntax", "t:dragon"],
  ["a quoted name", '"shivan dragon"'],
  ["an or query", "shivan or atarka"],
  ["a Japanese name", "シヴ山のドラゴン"],
])("leaves %s to Scryfall", (_name, text) => {
  expect(search(text)).toBeUndefined()
})

test("leaves every search to Scryfall until the card file loads", () => {
  expect(
    localMagicSearch(undefined, undefined, {
      text: "dragon",
      commander: false,
      colors: [],
      colorMatch: "exact",
      filters: {},
    }),
  ).toBeUndefined()
})

test("a malformed card file is refused", () => {
  expect(() => parseMagicCards(JSON.stringify({ version: "1", cards: [{ name: 1 }] }))).toThrow()
})

test("in a file without EDHREC ranks, the rarer card comes first among names that match equally", () => {
  const cards = parseMagicCards(
    JSON.stringify({
      version: "1",
      cards: [
        card("Rhystic Cave", { rarity: "uncommon" }),
        card("Rhystic Study", { rarity: "rare" }),
        card("Rhystic Tutor", { rarity: "common", commanderLegality: "banned" }),
      ],
    }),
  )
  const found = localMagicSearch(cards, cardNameIndex(cards.cards.map((c) => c.name)), {
    text: "rhystic",
    commander: false,
    colors: [],
    colorMatch: "exact",
    filters: {},
  })
  expect(found?.named.map((c) => c.name)).toEqual([
    "Rhystic Study",
    "Rhystic Cave",
    "Rhystic Tutor",
  ])
})

test("the most played card comes first among names that match equally, counting a Commander-banned card as most played", () => {
  const cards = parseMagicCards(
    JSON.stringify({
      version: "1",
      cards: [
        card("Oko, the Trickster", { rarity: "mythic", edhrecRank: 17791 }),
        card("Oko, Thief of Crowns", { rarity: "mythic", edhrecRank: 2104 }),
        card("Oko, the Ringleader", { rarity: "mythic", commanderLegality: "banned" }),
        card("Oko, Lorwyn Liege", { rarity: "mythic" }),
        card("Oko, the Ringmaster", { rarity: "uncommon", edhrecRank: 2103 }),
      ],
    }),
  )
  const found = localMagicSearch(cards, cardNameIndex(cards.cards.map((c) => c.name)), {
    text: "oko",
    commander: false,
    colors: [],
    colorMatch: "exact",
    filters: {},
  })
  expect(found?.named.map((c) => c.name)).toEqual([
    "Oko, the Ringleader",
    "Oko, the Ringmaster",
    "Oko, Thief of Crowns",
    "Oko, the Trickster",
    "Oko, Lorwyn Liege",
  ])
})

const textCards = [
  card("Command Beacon", {
    edhrecRank: 300,
    textKey:
      "t add c t sacrifice command beacon put your commander into your hand from the command zone",
  }),
  card("Mind Stone", { edhrecRank: 5, textKey: "t add c 1 t sacrifice mind stone draw a card" }),
  card("Night's Whisper", { edhrecRank: 50, textKey: "you draw two cards and you lose 2 life" }),
  card("Opal Palace", {
    edhrecRank: 900,
    textKey:
      "t add one mana if you spend this mana to cast your commander it enters with an additional 1 1 counter on it for each time its been cast from the command zone this game",
  }),
  card("Phyrexian Arena", {
    edhrecRank: 20,
    textKey: "at the beginning of your upkeep you draw a card and you lose 1 life",
  }),
  card("Quick Draw", {
    edhrecRank: 9000,
    textKey: "target creature gets 1 2 until end of turn it cant be blocked",
  }),
]
const searchText = (text: string, textIndex = magicTextIndex(textCards), cards = textCards) => {
  const magic = parseMagicCards(
    JSON.stringify({ version: "1", cards, textIndex, effectIndex: cardEffectIndex(cards) }),
  )
  const found = localMagicSearch(magic, undefined, {
    text,
    commander: false,
    colors: [],
    colorMatch: "exact",
    filters: {},
  })
  return found && { found: found.found.map((c) => c.name), text: found.text }
}

test("cards printing the phrase follow the name matches, most played first, then cards holding every word", () => {
  const found = searchText("Draw a card")
  expect(found?.found).toEqual([])
  expect(found?.text.map((match) => match.card.name)).toEqual([
    "Mind Stone",
    "Phyrexian Arena",
    "Night's Whisper",
  ])
  expect(found?.text[0].excerpt).toBe("…t sacrifice mind stone draw a card")
  expect(found?.text[1].excerpt).toBe("…of your upkeep you draw a card and you lose 1 life")
})

test("a card found by name is not listed again for its text", () => {
  const found = searchText("draw")
  expect(found?.found).toEqual(["Quick Draw"])
  expect(found?.text.map((match) => match.card.name)).toEqual([
    "Mind Stone",
    "Phyrexian Arena",
    "Night's Whisper",
  ])
})

test("the word still being typed matches the words it starts", () => {
  expect(searchText("draw a c")?.text.map((match) => match.card.name)).toEqual([
    "Mind Stone",
    "Phyrexian Arena",
    "Night's Whisper",
  ])
})

test("a word too common for the index is found by reading cards from the most played", () => {
  const textIndex = { ...magicTextIndex(textCards), draw: "" }
  expect(searchText("draw a card", textIndex)?.text.map((match) => match.card.name)).toEqual([
    "Mind Stone",
    "Phyrexian Arena",
    "Night's Whisper",
  ])
})

test("commander tax finds the cards about casting a commander from the command zone", () => {
  expect(searchText("commander tax")?.text.map((match) => match.card.name)).toEqual([
    "Command Beacon",
    "Opal Palace",
  ])
})

const doublingCards = [
  card("Doubling Season", {
    edhrecRank: 10,
    textKey:
      "if an effect would create one or more tokens under your control it creates twice that many of those tokens instead",
  }),
  card("Parallel Lives", {
    edhrecRank: 30,
    textKey:
      "if an effect would create one or more tokens under your control it creates twice that many of those tokens instead",
  }),
]

test.each(["double token", "double tokens"])("%s finds token doublers by their text", (query) => {
  const matches = searchText(query, magicTextIndex(doublingCards), doublingCards)?.text
  expect(matches?.map(({ card }) => card.name)).toEqual(["Doubling Season", "Parallel Lives"])
  expect(matches?.every(({ excerpt }) => excerpt.includes("twice"))).toBe(true)
})

const wipes = [
  card("Blasphemous Act", {
    colorIdentity: "R",
    edhrecRank: 1,
    manaValue: 9,
    textKey: "blasphemous act deals 13 damage to each creature",
  }),
  card("Pyroclasm", {
    colorIdentity: "R",
    edhrecRank: 3,
    manaValue: 2,
    textKey: "pyroclasm deals 2 damage to each creature",
  }),
  card("Wrath of God", {
    colorIdentity: "W",
    edhrecRank: 2,
    manaValue: 4,
    textKey: "destroy all creatures they cant be regenerated",
  }),
]

test.each([
  ["board wipe", ["Blasphemous Act", "Wrath of God", "Pyroclasm"]],
  ["red board wi", ["Blasphemous Act", "Pyroclasm"]],
  ["cheap sweeper", ["Pyroclasm"]],
])("%s finds the cards that do it, most played first", (query, names) => {
  const matches = searchText(query, magicTextIndex(wipes), wipes)?.text
  expect(matches?.map(({ card }) => card.name)).toEqual(names)
})

test("a card type named in the plural leads with cards of that type", () => {
  const cards = [
    card("Divination", { edhrecRank: 1, textKey: "draw two cards", typeLine: "Sorcery" }),
    card("Elvish Visionary", {
      edhrecRank: 2,
      textKey: "when elvish visionary enters draw a card",
      typeLine: "Creature - Elf Shaman",
    }),
  ]
  expect(
    searchText("creatures that draw cards", magicTextIndex(cards), cards)?.text[0].card.name,
  ).toBe("Elvish Visionary")
})

test("a description lists the cards it describes instead of guessing a misspelled name", () => {
  const cards = [...wipes, card("Destroy the Evidence", { textKey: "flying" })].sort(
    compareCardNames,
  )
  const magic = parseMagicCards(
    JSON.stringify({ version: "1", cards, textIndex: magicTextIndex(cards) }),
  )
  const found = localMagicSearch(magic, cardNameIndex(cards.map((c) => c.name)), {
    text: "destroy creatures and deals damage",
    commander: false,
    colors: [],
    colorMatch: "exact",
    filters: {},
  })
  expect(found?.named).toEqual([])
  expect(found?.text.length).toBeGreaterThan(0)
})

test("double also matches twice when searching for mana", () => {
  const mana = [
    card("Mana Reflection", {
      textKey: "if you tap a permanent for mana it produces twice as much of that mana instead",
    }),
  ]
  expect(
    searchText("double mana", magicTextIndex(mana), mana)?.text.map(({ card }) => card.name),
  ).toEqual(["Mana Reflection"])
})

test("doubling matches the requested quantity, not another ability, and previews that occurrence", () => {
  const cards = [
    card("Boaster", {
      edhrecRank: 1,
      textKey: "add mana creatures you control can boast twice during each of your turns",
    }),
    card("Token Maker", {
      edhrecRank: 2,
      textKey:
        "create twice that many tokens instead destroy target creature with mana value 3 or greater",
    }),
    card("Mana Reflection", {
      edhrecRank: 3,
      textKey: "if you tap a permanent for mana it produces twice as much of that mana instead",
    }),
    card("Doubling Season", {
      edhrecRank: 4,
      textKey: `if an effect would create tokens it creates twice that many of those tokens instead if an effect would put counters on a permanent it puts twice that many of those counters on that permanent instead`,
    }),
  ].sort(compareCardNames)
  const results = (query: string) => searchText(query, magicTextIndex(cards), cards)?.text
  expect(results("double mana")?.[0].card.name).toBe("Mana Reflection")
  expect(results("double counters")?.[0].excerpt).toContain("twice that many of those counters")
  expect(results("double counters")?.[0].excerpt).not.toContain("tokens")
  const vigor = [
    card("Primal Vigor", {
      textKey:
        "if one or more 1 1 counters would be put on a creature twice that many 1 1 counters are put on that creature instead",
    }),
  ]
  expect(
    searchText("double counters", magicTextIndex(vigor), vigor)?.text.map(({ card }) => card.name),
  ).toEqual(["Primal Vigor"])
  for (const query of ["double t", "double to", "double tok", "double token"])
    expect(results(query)?.map(({ card }) => card.name)).toContain("Doubling Season")
})

test("text search is off for a file without an index, or whose cards had to be sorted", () => {
  expect(searchText("draw a card", {})?.text).toEqual([])
  expect(
    searchText("draw a card", magicTextIndex(textCards), textCards.toReversed())?.text,
  ).toEqual([])
})

test("cards printing the phrase lead fuzzy name guesses, but never a name holding every typed word", () => {
  const cards = [...textCards, card("You Lose Life", { textKey: "flying" })].sort(compareCardNames)
  const magic = parseMagicCards(
    JSON.stringify({ version: "1", cards, textIndex: magicTextIndex(cards) }),
  )
  const names = cardNameIndex(cards.map((c) => c.name))
  const listed = (text: string) =>
    localMagicSearch(magic, names, {
      text,
      commander: false,
      colors: [],
      colorMatch: "exact",
      filters: {},
    })?.named.map((c) => c.name)
  expect(listed("you lose 1 life")).toEqual(["Phyrexian Arena", "You Lose Life"])
  expect(listed("you lose")?.[0]).toBe("You Lose Life")
  expect(listed("you lose")).not.toContain("Phyrexian Arena")
})

test("a curly apostrophe from an iPhone keyboard still searches on the device", () => {
  expect(searchText("can’t be blocked")?.text.map((match) => match.card.name)).toEqual([
    "Quick Draw",
  ])
})

test("a Commander-banned card is not counted as most played among text matches", () => {
  const cards = [
    card("Library of Alexandria", { commanderLegality: "banned", textKey: "t draw a card" }),
    card("Mind Stone", { edhrecRank: 5, textKey: "t sacrifice mind stone draw a card" }),
  ]
  expect(
    searchText("draw a card", magicTextIndex(cards), cards)?.text.map((match) => match.card.name),
  ).toEqual(["Mind Stone", "Library of Alexandria"])
})

test("oracleExcerpt preserves symbols, punctuation, and capitalization from oracle text", () => {
  expect(
    oracleExcerpt(
      "Put a +1/+1 counter on target creature. {2}{G}{G}{G}: Elf creatures you control get +3/+3 and gain trample until end of turn.",
      "1 1 counter",
    ),
  ).toBe("Put a +1/+1 counter on target creature. {2}{G}{G}{G}: Elf creatures…")
  expect(
    oracleExcerpt(
      "{2}{G}{G}{G}: Elf creatures you control get +3/+3 until end of turn.",
      "elf creatures",
    ),
  ).toBe("{2}{G}{G}{G}: Elf creatures you control get +3/+3 until end of turn.")
})

test("only a single set with plain text can be answered locally", () => {
  expect(splitSetTerm("pica s:trk")).toEqual({ text: "pica", setCode: "trk" })
  expect(splitSetTerm("e:TRK pica")).toEqual({ text: "pica", setCode: "trk" })
  expect(splitSetTerm("s:trk")).toEqual({ text: "", setCode: "trk" })
  for (const text of ["pica", "s:cmm sol e:lea", 's:"trk" pica', "s: pica", "s:cmm usd<1"]) {
    expect(splitSetTerm(text)).toEqual({ text })
  }
})

test("a names allowlist narrows candidates, including a set-only search", () => {
  const names = new Set(["Shivan Dragon"])
  expect(search("dragon", { names })?.found).toEqual(["Shivan Dragon"])
  expect(search("shivan dragn", { names })?.named).toEqual(["Shivan Dragon"])
  expect(search("", { names })?.found).toEqual(["Shivan Dragon"])
  expect(search("x", { names })?.found).toEqual([])
  expect(search("dragon", { names: new Set(["Dragon's Hoard"]) })?.found).toEqual([
    "Dragon's Hoard",
  ])
})
