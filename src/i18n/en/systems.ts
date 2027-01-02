const systems = {
  // ja: Game system means the game: ゲーム未設定. Never システム.
  // fr: "System" is the game (Magic, Pokémon…): say jeu, never système (Aucun jeu; salon sans jeu choisi).
  noSystem: "No system",
  // A game's short name, as its players know it in your language.
  gameName: {
    mtg: "Magic",
    ygo: "Yu-Gi-Oh!",
    pokemon: "Pokémon",
    lorcana: "Lorcana",
    fab: "FaB",
    riftbound: "Riftbound",
    onepiece: "One Piece",
    gundam: "Gundam",
  },
  // An official Planechase or Archenemy deck's name. Use the name printed on the product in your language; keep the English name if the product was only sold in English.
  modeDeck: {
    "pc09-elemental-thunder": "Elemental Thunder",
    "pc09-metallic-dreams": "Metallic Dreams",
    "pc09-strike-force": "Strike Force",
    "pc09-zombie-empire": "Zombie Empire",
    "pc12-chaos-reigns": "Chaos Reigns",
    "pc12-night-of-the-ninja": "Night of the Ninja",
    "pc12-primordial-hunger": "Primordial Hunger",
    "pc12-savage-auras": "Savage Auras",
    "moc-call-for-backup": "Call for Backup",
    "moc-cavalry-charge": "Cavalry Charge",
    "moc-divine-convocation": "Divine Convocation",
    "moc-growing-threat": "Growing Threat",
    "moc-tinker-time": "Tinker Time",
    "who-blast-from-the-past": "Blast from the Past",
    "who-masters-of-evil": "Masters of Evil",
    "who-paradox-power": "Paradox Power",
    "who-timey-wimey": "Timey-Wimey",
    "arc-assemble-the-doomsday-machine": "Assemble the Doomsday Machine",
    "arc-bring-about-the-undead-apocalypse": "Bring About the Undead Apocalypse",
    "arc-scorch-the-world-with-dragonfire": "Scorch the World with Dragonfire",
    "arc-trample-civilization-underfoot": "Trample Civilization Underfoot",
    "e01-archenemy-nicol-bolas": "Archenemy: Nicol Bolas",
  },
  // The product a Planechase or Archenemy deck came in. Use its name in your language only if it was sold in your language.
  modeProduct: {
    pc09: "Planechase ({{year}})",
    pc12: "Planechase {{year}}",
    moc: "March of the Machine Commander",
    who: "Doctor Who Commander",
    arc: "Archenemy ({{year}})",
    e01: "Archenemy: Nicol Bolas",
  },
  // A Riftbound domain, one of the six card colors. Use the official name printed on cards in your language; where Riftbound isn't sold in your language, translate the word naturally.
  // fr: Riot's official French names: Fureur, Calme, Esprit, Corps, Chaos, Ordre.
  // hi: Transliterate as players say them: फ़्यूरी, कॉम, माइंड, बॉडी, कैओस, ऑर्डर. Never काम, which reads as 'work'.
  // ko: Mind is 정신, not 지혜.
  domain: {
    Fury: "Fury",
    Calm: "Calm",
    Mind: "Mind",
    Body: "Body",
    Chaos: "Chaos",
    Order: "Order",
    // A Riftbound card with no domain.
    Colorless: "Colorless",
  },
  // Magic supertypes and card types, as printed on cards in your language.
  cardType: {
    Legendary: "Legendary",
    Basic: "Basic",
    Snow: "Snow",
    Creature: "Creature",
    Instant: "Instant",
    Sorcery: "Sorcery",
    Artifact: "Artifact",
    Enchantment: "Enchantment",
    Planeswalker: "Planeswalker",
    Land: "Land",
    Battle: "Battle",
    // Disney Lorcana card types, as printed on cards in your language.
    Character: "Character",
    Action: "Action",
    Song: "Song",
    Item: "Item",
    Location: "Location",
  },
  // Choices in the card filter dialog, under the filter they belong to.
  cardFilterOption: {
    // Yu-Gi-Oh! card terms, as Konami prints them on cards in your language.
    ygo: {
      category: {
        Monster: "Monster",
        Spell: "Spell",
        Trap: "Trap",
      },
      // Kinds of monster card. Normal is a monster with no effect.
      kind: {
        Normal: "Normal",
        Effect: "Effect",
        Ritual: "Ritual",
        Fusion: "Fusion",
        Synchro: "Synchro",
        Xyz: "Xyz",
        Pendulum: "Pendulum",
        Link: "Link",
        Tuner: "Tuner",
        Flip: "Flip",
        Gemini: "Gemini",
        Spirit: "Spirit",
        Toon: "Toon",
        Union: "Union",
      },
      // ja: Konami's official terms, one kanji each: 闇, 光, 地, 水, 炎, 風, 神.
      attribute: {
        DARK: "DARK",
        LIGHT: "LIGHT",
        EARTH: "EARTH",
        WATER: "WATER",
        FIRE: "FIRE",
        WIND: "WIND",
        DIVINE: "DIVINE",
      },
      // Kinds of Spell and Trap card, shown as an icon on the card. Normal is a plain Spell or Trap with no icon.
      icon: {
        "Normal": "Normal",
        "Quick-Play": "Quick-Play",
        "Continuous": "Continuous",
        "Equip": "Equip",
        "Field": "Field",
        "Ritual": "Ritual",
        "Counter": "Counter",
      },
      // How many copies the official Forbidden and Limited list allows: none, one, or two.
      banlist: {
        "Forbidden": "Forbidden",
        "Limited": "Limited",
        "Semi-Limited": "Semi-Limited",
      },
    },
    lorcana: {
      // The six Disney Lorcana ink colors, as Ravensburger names them on cards in your language.
      // fr: Ravensburger's official names: Ambre, Améthyste, Émeraude, Rubis, Saphir, Acier.
      ink: {
        Amber: "Amber",
        Amethyst: "Amethyst",
        Emerald: "Emerald",
        Ruby: "Ruby",
        Sapphire: "Sapphire",
        Steel: "Steel",
      },
      // A Disney Lorcana card that can, or can't, be put into the inkwell to pay for other cards.
      inkwell: {
        inkable: "Inkable",
        uninkable: "Uninkable",
      },
    },
    // Pokémon TCG card terms, as printed on cards in your language.
    pokemon: {
      category: {
        Pokemon: "Pokémon",
        Trainer: "Trainer",
        Energy: "Energy",
      },
      // Energy types, which are also Pokémon types.
      type: {
        Grass: "Grass",
        Fire: "Fire",
        Water: "Water",
        Lightning: "Lightning",
        Psychic: "Psychic",
        Fighting: "Fighting",
        Darkness: "Darkness",
        Metal: "Metal",
        Fairy: "Fairy",
        Dragon: "Dragon",
        Colorless: "Colorless",
      },
      stage: {
        Basic: "Basic",
        Stage1: "Stage {{number}}",
        Stage2: "Stage {{number}}",
      },
      trainer: {
        Item: "Item",
        Supporter: "Supporter",
        Stadium: "Stadium",
        Tool: "Pokémon Tool",
      },
      // Basic Energy and Special Energy cards.
      energy: {
        Normal: "Basic",
        Special: "Special",
      },
      // The energy type a Pokémon is weak to.
      weakness: {
        Grass: "Grass",
        Fire: "Fire",
        Water: "Water",
        Lightning: "Lightning",
        Psychic: "Psychic",
        Fighting: "Fighting",
        Darkness: "Darkness",
        Metal: "Metal",
        Fairy: "Fairy",
        Dragon: "Dragon",
        Colorless: "Colorless",
      },
    },
    fab: {
      // The color strip on a Flesh and Blood card: red pitches for 1 resource, yellow for 2, blue for 3.
      pitch: {
        Red: "Red",
        Yellow: "Yellow",
        Blue: "Blue",
      },
      // Flesh and Blood hero classes, as printed on cards in your language. Generic cards go in any deck.
      class: {
        Generic: "Generic",
        Adjudicator: "Adjudicator",
        Assassin: "Assassin",
        Bard: "Bard",
        Brute: "Brute",
        Guardian: "Guardian",
        Illusionist: "Illusionist",
        Mechanologist: "Mechanologist",
        Merchant: "Merchant",
        Necromancer: "Necromancer",
        Ninja: "Ninja",
        Pirate: "Pirate",
        Ranger: "Ranger",
        Runeblade: "Runeblade",
        Shapeshifter: "Shapeshifter",
        Thief: "Thief",
        Warrior: "Warrior",
        Wizard: "Wizard",
      },
    },
    // Riftbound card terms. Use Riftbound's official terms where it is sold in your language.
    riftbound: {
      category: {
        Unit: "Unit",
        Spell: "Spell",
        Gear: "Gear",
        Legend: "Legend",
        Battlefield: "Battlefield",
        Rune: "Rune",
      },
      // Words before the card type: Champion Unit, Signature Spell, Basic Rune.
      supertype: {
        Champion: "Champion",
        Signature: "Signature",
        Basic: "Basic",
      },
    },
    onepiece: {
      // One Piece Card Game card colors.
      color: {
        Red: "Red",
        Green: "Green",
        Blue: "Blue",
        Purple: "Purple",
        Black: "Black",
        Yellow: "Yellow",
      },
      // One Piece Card Game card categories, as printed on cards in your language. Stage is a place card, such as a ship or an island.
      // ja: Bandai's official terms: リーダー, キャラクター, イベント, ステージ.
      category: {
        Leader: "Leader",
        Character: "Character",
        Event: "Event",
        Stage: "Stage",
      },
      // One Piece Card Game attributes: how a character fights.
      // ja: Bandai's official terms, one kanji each: 斬, 打, 射, 特, 知.
      attribute: {
        Slash: "Slash",
        Strike: "Strike",
        Ranged: "Ranged",
        Special: "Special",
        Wisdom: "Wisdom",
      },
    },
    // Gundam Card Game terms, as Bandai prints them on cards in your language.
    gundam: {
      color: {
        Blue: "Blue",
        Green: "Green",
        Red: "Red",
        White: "White",
        Purple: "Purple",
      },
      // Card types. A Unit is a mobile suit, a Pilot pairs with it, and a Base is a place card.
      category: {
        Unit: "Unit",
        Pilot: "Pilot",
        Command: "Command",
        Base: "Base",
        Resource: "Resource",
      },
      // Where a Unit can fight.
      zone: {
        Space: "Space",
        Earth: "Earth",
      },
      // Keyword effects, printed on cards as <Blocker> or <Breach 3>.
      // es: This game has no cards in your language, so keep the English keyword.
      // fr: This game has no cards in your language, so keep the English keyword.
      // ar: This game has no cards in your language, so keep the English keyword.
      // hi: This game has no cards in your language, so keep the English keyword.
      keyword: {
        "Blocker": "Blocker",
        "Breach": "Breach",
        "First Strike": "First Strike",
        "High-Maneuver": "High-Maneuver",
        "Repair": "Repair",
        "Support": "Support",
        "Suppression": "Suppression",
      },
    },
  },
  // Magic card rarities, as printed on cards and used in search filters.
  cardRarity: {
    common: "Common",
    uncommon: "Uncommon",
    rare: "Rare",
    mythic: "Mythic",
  },
  // A format's name, as its players know it in your language.
  formatName: {
    mtg: {
      commander: "Commander",
      standard: "Standard",
      pioneer: "Pioneer",
      modern: "Modern",
      legacy: "Legacy",
      vintage: "Vintage",
      pauper: "Pauper",
      // Pauper Commander (PDH): a Commander variant with an uncommon commander and 99 commons.
      paupercommander: "Pauper Commander",
      brawl: "Brawl",
      limited: "Limited",
      constructed: "Constructed",
    },
    ygo: {
      advanced: "Advanced",
      traditional: "Traditional",
      rush: "Rush Duel",
      speed: "Speed Duel",
    },
    pokemon: {
      standard: "Standard",
      expanded: "Expanded",
      unlimited: "Unlimited",
    },
    lorcana: {
      core: "Core Constructed",
      infinity: "Infinity Constructed",
    },
    fab: {
      cc: "Classic Constructed",
      blitz: "Blitz",
      silverAge: "Silver Age",
      ll: "Living Legend",
      upf: "Ultimate Pit Fight",
    },
    riftbound: {
      constructed: "Constructed",
    },
    onepiece: {
      standard: "Standard",
    },
    gundam: {
      standard: "Standard",
    },
  },
  counterHeading: {
    none: "Life",
    mtg: "Life",
    ygo: "Life Points",
    pokemon: "Prize cards",
    lorcana: "Lore",
    fab: "Life",
    riftbound: "Points",
    onepiece: "Life",
    gundam: "Shield",
  },
  // Lowercase noun that follows a number in other strings, as in "add 5 life".
  counterLabel: {
    none: "life",
    mtg: "life",
    ygo: "Life Points",
    pokemon: "Prize cards",
    lorcana: "lore",
    fab: "life",
    riftbound: "points",
    onepiece: "Life",
    gundam: "Shield",
  },
  startingValueRange: {
    none: "Starting life must be a whole number from {{min}} to {{max}}.",
    mtg: "Starting life must be a whole number from {{min}} to {{max}}.",
    ygo: "Starting Life Points must be a whole number from {{min}} to {{max}}.",
    pokemon: "Starting Prize cards must be a whole number from {{min}} to {{max}}.",
    lorcana: "Starting lore must be a whole number from {{min}} to {{max}}.",
    fab: "Starting life must be a whole number from {{min}} to {{max}}.",
    riftbound: "Starting points must be a whole number from {{min}} to {{max}}.",
    onepiece: "Starting Life must be a whole number from {{min}} to {{max}}.",
    gundam: "Starting shields must be a whole number from {{min}} to {{max}}.",
  },
  tableItem: {
    poison: "Poison",
    // Magic: energy counters a player gains and spends. Use Magic's official term.
    energy: "Energy",
    // Magic: experience counters a player gains. Use Magic's official term.
    experience: "Experience",
    // Riftbound: experience points a player earns. Use Riftbound's official term or abbreviation.
    // ar: Riftbound experience points. Write "نقاط الخبرة", not XP.
    xp: "XP",
    commanderTax: "Commander tax",
    monarch: "Monarch",
    initiative: "Initiative",
    // Flesh and Blood: a hero is marked until an opponent's source hits them.
    marked: "Marked",
    // One Piece Card Game: DON!! resource cards in the cost area. Keep official "DON!!" spelling.
    don: "DON!!",
  },
  // Shorter name shown where the full name does not fit, such as narrow counter menus.
  tableItemShort: {
    commanderTax: "Tax",
  },
  section: {
    // Deck section holding the commander card, not the format.
    commander: "Commander",
    sideboard: "Sideboard",
    extra: "Extra Deck",
    side: "Side Deck",
    hero: "Hero",
    arena: "Arena",
    // One Piece Card Game: the deck's Leader card, which sets starting Life and colors.
    leader: "Leader",
    // Riftbound: the deck's Legend card, which sets its two domains.
    // ar: Riftbound deck section. Write "الأسطورة", the same word the deck warnings use.
    // ko: Riot's Korean term: '전설'.
    legend: "Legend",
    // Riftbound: the champion unit that starts the game on the table.
    // ar: Riftbound deck section. Write "البطل المختار"; deck warnings call the card وحدة بطل.
    // ko: Riot's Korean term: '선발 챔피언'.
    champion: "Chosen Champion",
    // ko: Riot's Korean term: '전장'. 배틀 필드 is Pokémon's Active Spot.
    battlefields: "Battlefields",
    runes: "Rune deck",
    main: {
      // fr: Magic main deck: "Deck principal" ("Deck principal d’origine"), never Main Deck.
      mtg: "Main deck",
      ygo: "Main Deck",
      pokemon: "Deck",
      lorcana: "Deck",
      fab: "Deck",
      // ko: Riot's Korean term: '주 덱'.
      riftbound: "Main deck",
      onepiece: "Deck",
      gundam: "Deck",
    },
  },
  // Headings in Magic card search filters.
  cardFilter: {
    // Heading over the formats a searched card must be legal in.
    // hi: Format legality: “इनमें लीगल”, not मान्य.
    format: "Legal in",
    // Heading over every word of a card's type line: Legendary, Creature, Elf, Equipment.
    type: "Type",
    // Heading over the card sets a card can be printed in: Foundations, Dominaria United.
    set: "Set",
    // Heading over the four Magic card rarities (Common, Uncommon, Rare, Mythic).
    rarity: "Rarity",
    // Heading over a Magic card's mana value and the mana symbols its cost includes, and over what a card costs to play in other games.
    cost: "Cost",
    // Under "Cost": the card's total mana value, e.g. 3 for a card costing {1}{R}{R}.
    manaValue: "Mana value",
    // Under "Cost", beside steppers for how many of each colored mana symbol a card's cost has at least.
    manaCost: "Includes",
    keyword: "Keywords",
    // Heading over price steps ($1, $5, $20) with "Or less" and "Or more", for a card's market price in US dollars.
    price: "Price",
    power: "Power",
    toughness: "Toughness",
    // Headings in Yu-Gi-Oh! filters. "Monster card" heads the kinds of monster card: Effect, Fusion, Tuner.
    kind: "Monster card",
    // A Yu-Gi-Oh! monster's Level, or an Xyz monster's Rank.
    level: "Level/Rank",
    // A Yu-Gi-Oh! Link monster's Link Rating.
    link: "Link Rating",
    // A Yu-Gi-Oh! Pendulum monster's scale number.
    scale: "Pendulum Scale",
    // A Yu-Gi-Oh! monster's attack points, as printed on the card.
    atk: "ATK",
    // A Yu-Gi-Oh! monster's defense points, as printed on the card.
    def: "DEF",
    // Heading over kinds of Yu-Gi-Oh! Spell and Trap cards: Quick-Play, Continuous, Counter.
    icon: "Spell/Trap icon",
    // Heading over Yu-Gi-Oh! archetypes, groups of cards that share a name: Blue-Eyes, Elemental HERO.
    archetype: "Archetype",
    // Heading over Forbidden, Limited and Semi-Limited on Konami's list for the Western card game (TCG).
    banlist: "TCG banlist",
    // Heading over the six Disney Lorcana ink colors.
    ink: "Ink",
    // Heading over whether a Disney Lorcana card can go into the inkwell.
    inkwell: "Inkwell",
    // Disney Lorcana character stats.
    strength: "Strength",
    willpower: "Willpower",
    // How much lore a Disney Lorcana character earns when it quests.
    lore: "Lore",
    // Heading over Disney Lorcana character classifications: Hero, Princess, Floodborn.
    classification: "Classification",
    // Headings in Pokémon TCG filters. A Pokémon's stage: Basic, Stage 1 or Stage 2.
    stage: "Stage",
    // Heading over kinds of Pokémon with special rules: Pokémon ex, V, VMAX, GX.
    mechanic: "Special Pokémon",
    // Heading over kinds of Trainer card: Item, Supporter, Stadium.
    trainer: "Trainer card",
    // Heading over kinds of Energy card: Basic and Special.
    energy: "Energy card",
    hp: "HP",
    // A Pokémon's weakness: the energy type that deals it more damage.
    weakness: "Weakness",
    // How much Energy a Pokémon discards to retreat.
    retreat: "Retreat cost",
    // The letter printed at the bottom of a card that decides which formats allow it.
    regulation: "Regulation mark",
    // Heading over a Flesh and Blood card's pitch colors: Red, Yellow, Blue.
    pitch: "Pitch",
    // Heading over Flesh and Blood hero classes: Guardian, Ninja, Wizard.
    class: "Class",
    // A Flesh and Blood card's defense value.
    defense: "Defense",
    // Headings in Riftbound filters. The six domains are Riftbound's card colors.
    domain: "Domain",
    // Words before a Riftbound card type: Champion, Signature, Basic.
    supertype: "Supertype",
    // How much energy a Riftbound card costs.
    energyCost: "Energy",
    // How many runes of its domain a Riftbound card also costs.
    runePower: "Power",
    // A Riftbound unit's strength in combat.
    might: "Might",
    // Words such as a Riftbound champion's name, region or kind: Jinx, Ionia, Yordle.
    tag: "Tags",
    // Headings in One Piece Card Game filters.
    color: "Color",
    // Leader, Character, Event or Stage.
    category: "Category",
    // The power a card adds when discarded from hand to defend: 1,000 or 2,000.
    // ja: Bandai's official term: カウンター.
    counter: "Counter",
    // Slash, Strike, Ranged, Special or Wisdom.
    attribute: "Attribute",
    // Headings in Gundam Card Game filters. Level, as the card prints it.
    lv: "Lv.",
    // Attack power. Cards print "AP" in every language, so keep it.
    ap: "AP",
    // Hit points. Cards print "HP" in every language, so keep it.
    hitPoints: "HP",
    // Space or Earth.
    zone: "Zone",
    // Heading over traits: Zeon, Earth Federation, Newtype.
    trait: "Trait",
  },
  formatBlurb: {
    mtg: {
      commander: "{{cards}} cards, singleton",
      // ar: "Sets" are printed card sets: "التوسعات الحديثة". Never المجموعات, the deck word.
      standard: "Recent sets",
      // hi: Set name in Devanagari: “रिटर्न टू रैवनिका से आगे”.
      pioneer: "Return to Ravnica forward",
      // ar: Eighth Edition is a Magic set. Write "من الإصدار الثامن فصاعدًا", no digits or Latin.
      // hi: “8वें एडिशन से आगे”.
      modern: "8th Edition forward",
      // ar: "Sets" are printed card sets: "كل التوسعات تقريبًا". Never المجموعات, the deck word.
      legacy: "Nearly every set",
      vintage: "Restricted list",
      pauper: "Commons only",
      // Short description of Pauper Commander (PDH): any uncommon creature as commander, and 99 commons.
      paupercommander: "Uncommon commander, commons",
      brawl: "{{cards}} cards, singleton",
      // ar: Write the two Limited formats in Arabic script: "درافت وسيلد".
      limited: "Draft and sealed",
      constructed: "Anything else",
    },
    fab: {
      // {{cards}} is a minimum deck size such as "60+". {{copies}} is the most copies of one card.
      cc: "{{cards, orMore}} cards, {{copies}} copies",
      blitz: "Young hero, {{cards}} cards",
      silverAge: "Commons and rares",
      ll: "Legends allowed",
      upf: "Multiplayer",
    },
    riftbound: {
      // {{copies}} is the most copies of one card.
      constructed: "{{cards}} cards, {{copies}} copies",
    },
    onepiece: {
      // One Piece Card Game: 1 Leader plus 50 cards in the deck, up to 4 copies of each card.
      standard: "Leader + {{cards}} cards, {{copies}} copies",
    },
    gundam: {
      // Gundam Card Game: a 50-card deck, up to 4 copies of each card number.
      standard: "{{cards}} cards, {{copies}} copies",
    },
  },
  counterValue: {
    none_one: "{{count}} life",
    none_other: "{{count}} life",
    mtg_one: "{{count}} life",
    mtg_other: "{{count}} life",
    ygo_one: "{{count}} Life Point",
    ygo_other: "{{count}} Life Points",
    pokemon_one: "{{count}} Prize card",
    pokemon_other: "{{count}} Prize cards",
    lorcana_one: "{{count}} lore",
    lorcana_other: "{{count}} lore",
    fab_one: "{{count}} life",
    fab_other: "{{count}} life",
    riftbound_one: "{{count}} point",
    riftbound_other: "{{count}} points",
    onepiece_one: "{{count}} Life",
    onepiece_other: "{{count}} Life",
    gundam_one: "{{count}} shield",
    gundam_other: "{{count}} shields",
  },
  counterChange: {
    none_one: "{{count}} life change",
    none_other: "{{count}} life changes",
    mtg_one: "{{count}} life change",
    mtg_other: "{{count}} life changes",
    ygo_one: "{{count}} life point change",
    ygo_other: "{{count}} life points changes",
    pokemon_one: "{{count}} prize card change",
    pokemon_other: "{{count}} prize cards changes",
    lorcana_one: "{{count}} lore change",
    lorcana_other: "{{count}} lore changes",
    fab_one: "{{count}} life change",
    fab_other: "{{count}} life changes",
    riftbound_one: "{{count}} point change",
    // ko: Counts changes, not points: '점수 변경 {{count}}회', like the other games.
    // ja: A count of changes, like the other games: ポイント変動{{count}}回.
    riftbound_other: "{{count}} point changes",
    onepiece_one: "{{count}} Life change",
    onepiece_other: "{{count}} Life changes",
    gundam_one: "{{count}} shield change",
    gundam_other: "{{count}} shield changes",
  },
}

export default systems
