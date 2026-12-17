import {
  cardNameIndex,
  closestNamesFromCardTop,
  firstUnambiguousCardName,
  nameFromCardTop,
  nameFromYugiohEffect,
  searchCardNames,
} from "./cardNameMatch"

const index = cardNameIndex(
  [
    "Kitt Kanto, Mayhem Diva",
    "Sol Ring",
    "Sol Ring // Sol Ring",
    "Ensoul Ring",
    "Counterspell",
    "Wizards of Thay",
    "Delver of Secrets // Insectile Aberration",
    "Ajani's Pridemate",
    "Ajani's Presence",
    "Æther Vial",
    "Acidic Slime",
    "Rogue Artificial Intelligence",
    "Vigilance",
    "Forest",
    "Forest Dryad",
    "Battle Hymn",
  ],
  [["Marauding Mutagen", "Acidic Slime"]],
)

describe("nameFromYugiohEffect", () => {
  const cards = cardNameIndex([
    "Ash Blossom & Joyous Spring",
    "Pot of Prosperity",
    "Rescue-ACE Air Lifter",
    'K9-17 "Ripper"',
    "Cyber Dragon Herz",
    "Ame no Habakiri no Mitsurugi",
    "Yummyusment☆Mignon",
    "Example★Name",
    "Example☆Name",
  ])

  it.each([
    ['use this effect of "Ash Blossom & Joyous Spring" once', "Ash Blossom & Joyous Spring"],
    ['activate 1 "Pot of Prosperity"', "Pot of Prosperity"],
    ['use 1 "Rescue-ACE Air Lifter" effect', "Rescue-ACE Air Lifter"],
    ['use each effect of "K9-17 "Ripper"" once', 'K9-17 "Ripper"'],
    ['use 1 of the following effects of "Cyber Dragon Herz"', "Cyber Dragon Herz"],
    ['use each effect of "Yummyusment * Mignom" once', undefined],
    ['activate 1 "Example Name"', undefined],
  ])("reads a once-per-turn limit to %s", (limit, name) => {
    expect(nameFromYugiohEffect(cards, [`You can only ${limit} per turn.`])?.name).toBe(name)
  })

  it("finds a per-turn limit after an earlier per-Duel limit", () => {
    const name = "Ame no Habakiri no Mitsurugi"
    expect(
      nameFromYugiohEffect(cards, [
        `You can only use this effect of "${name}" once per Duel.`,
        `If this card is Tributed: You can add 1 "Mitsurugi" card from your Deck to your hand, except "${name}", then you can Special Summon this card.`,
        `You can only use this effect of "${name}" once per turn.`,
      ])?.name,
    ).toBe(name)
  })
})

describe("firstUnambiguousCardName", () => {
  it.each([
    ["Kitr Kanto, Mayhem Diva", "Kitt Kanto, Mayhem Diva"],
    ["Sol Rlng", "Sol Ring"],
    ["Ccunterspell", "Counterspell"],
    ["Insectile Aberration", "Delver of Secrets // Insectile Aberration"],
    ["Aether Vial", "Æther Vial"],
  ])("reads %s as %s", (line, name) => {
    expect(firstUnambiguousCardName(index, [line])?.name).toBe(name)
  })

  it("skips lines that are not a card name, like the copyright line", () => {
    expect(
      firstUnambiguousCardName(index, [
        "IM &O Wizards of the Coast",
        "Legendaty Creatfure - Cat Bard Druid",
      ]),
    ).toBeUndefined()
    expect(firstUnambiguousCardName(index, ["IM &O Wizards of the Coast", "Sol Ring"])?.name).toBe(
      "Sol Ring",
    )
  })

  it("reads a card printed under another name as its real card", () => {
    expect(firstUnambiguousCardName(index, ["Maraudlng Mutagen"])).toMatchObject({
      name: "Acidic Slime",
      printedName: "Marauding Mutagen",
    })
  })

  it("refuses to choose between two names a misread fits equally", () => {
    expect(firstUnambiguousCardName(index, ["Ajani's Pre ate"])).toBeUndefined()
  })
})

describe("nameFromCardTop", () => {
  it("joins a stylized name wrapped over more rows than the title band", () => {
    const wrapped = cardNameIndex(["Fight and Die with Me!!!", "Fight as One", "Sol Ring"])
    expect(nameFromCardTop(wrapped, [["FIGHT"], ["AND"], ["DIE"], ["WITH"], ["ME!!!"]])?.name).toBe(
      "Fight and Die with Me!!!",
    )
    expect(
      nameFromCardTop(wrapped, [["weakness"], ["resistance"], ["Heal 20 damage"], ["retreat"]]),
    ).toBeUndefined()
    expect(
      nameFromCardTop(wrapped, [["FIGHT"], ["AND"], ["Artifact"], ["DIE"], ["WITH"], ["ME!!!"]])
        ?.name,
    ).toBeUndefined()
  })

  it("reads the front card when another card's name peeks out above it", () => {
    expect(nameFromCardTop(index, [["Counterspell"], ["Sol Rlng"]])?.name).toBe("Sol Ring")
  })

  it("stops at the type line so rules text is not read as a name", () => {
    expect(nameFromCardTop(index, [["Sol Ring"], ["Artifact"], ["Vigilance"]])?.name).toBe(
      "Sol Ring",
    )
  })

  it("reads a title split into pieces as the whole title, not its first piece", () => {
    expect(nameFromCardTop(index, [["Counterspell"], ["Forest Dryad", "Forest"]])?.name).toBe(
      "Forest Dryad",
    )
  })

  it("stops at a type line that OCR joined to rules text", () => {
    expect(nameFromCardTop(index, [["Sol Ring"], ["Vigilance Artifact", "Vigilance"]])?.name).toBe(
      "Sol Ring",
    )
  })

  it("reads a title with a type word in it when OCR joined its mana cost", () => {
    expect(
      nameFromCardTop(index, [["Counterspell"], ["Battle Hymn 1R", "Battle Hymn"], ["Instant"]])
        ?.name,
    ).toBe("Battle Hymn")
  })

  it("stops at a type line read in pieces", () => {
    expect(
      nameFromCardTop(index, [["Sol Ring"], ["Artifact Equipment", "Artifact"], ["Vigilance"]])
        ?.name,
    ).toBe("Sol Ring")
  })

  it("reads a front card whose name starts the peeking card's name", () => {
    expect(nameFromCardTop(index, [["Forest Dryad"], ["Forest"]])?.name).toBe("Forest")
  })

  it("keeps the printed name of a front card when its real name peeks out above it", () => {
    expect(nameFromCardTop(index, [["Acidic Slime"], ["Marauding Mutagen"]])).toMatchObject({
      name: "Acidic Slime",
      printedName: "Marauding Mutagen",
    })
  })

  it("keeps the printed name of a card whose real name is printed below it", () => {
    expect(nameFromCardTop(index, [["Marauding Mutagen"], ["Acidic Slime"]])).toMatchObject({
      name: "Acidic Slime",
      printedName: "Marauding Mutagen",
    })
  })

  it("does not take a name with a type word in it for the type line", () => {
    expect(
      nameFromCardTop(index, [["Counterspell"], ["Rogue Artificial Intelligence"]])?.name,
    ).toBe("Rogue Artificial Intelligence")
  })
})

describe("closestNamesFromCardTop", () => {
  it("offers the nearest real names for the card's top lines, best first", () => {
    expect(closestNamesFromCardTop(index, [["Sol Rlng"], ["Artifact"]], 2)).toEqual([
      "Sol Ring",
      "Sol Ring // Sol Ring",
    ])
  })
})

describe("searchCardNames", () => {
  const typed = cardNameIndex(
    ["Light", "Lightning Axe", "Lightning Bolt", "Sol Ring", "Solemn Simulacrum", "Acidic Slime"],
    [["Marauding Mutagen", "Acidic Slime"]],
  )

  it.each([
    ["the start of a name", "sol r", "Sol Ring"],
    ["a misspelled name", "lightnig bolt", "Lightning Bolt"],
    ["a later word in the name", "bolt", "Lightning Bolt"],
    ["a name printed on another card", "marauding mut", "Acidic Slime"],
  ])("finds %s first", (_case, query, name) => {
    expect(searchCardNames(typed, query, 3)[0]).toBe(name)
  })

  it("ranks a whole-name match above longer names it starts", () => {
    expect(searchCardNames(typed, "light", 3)).toEqual(["Light", "Lightning Axe", "Lightning Bolt"])
  })

  it.each([
    ["a whole word over a longer word it starts", "swords", "Swords to Plowshares"],
    ["a legend over a card named for it", "sheoldred", "Sheoldred, the Apocalypse"],
    ["a name typed with its words out of order", "plowshares swords", "Swords to Plowshares"],
    ["every typed word over a closer start", "lightning arc", "Arc Lightning"],
  ])("ranks %s", (_case, query, name) => {
    const words = cardNameIndex([
      "Swordsman's Steel",
      "Sheoldred's Edict",
      "Lightning, Army of One",
      name,
    ])
    expect(searchCardNames(words, query, 3)[0]).toBe(name)
  })

  it.each([
    ["an exact name over a preferred longer one", ["Fog", "Fog Bank"], "fog", "Fog"],
    [
      "a whole name over a preferred card with it on one face",
      ["Emeritus of Truce // Swords to Plowshares", "Swords to Plowshares"],
      "swords to plowshares",
      "Swords to Plowshares",
    ],
  ])("ranks %s", (_case, names, query, name) => {
    const rank = (candidate: string) => (candidate === name ? 1 : 0)
    expect(searchCardNames(cardNameIndex(names), query, 3, rank)[0]).toBe(name)
  })

  it("finds nothing for text unlike any name", () => {
    expect(searchCardNames(typed, "zzzz", 3)).toEqual([])
  })
})
