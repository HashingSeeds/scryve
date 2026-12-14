import type { ComprehensiveRules, GlossaryEntry, Rule, RuleChapter } from "./comprehensiveRules"
import { findRules } from "./comprehensiveRules"
import type { KeywordRule } from "./keywords"

export const QUICK_REFERENCE_RULE = /\b\d+\.\d+[a-z]?\b/g

type ReferenceTopic = {
  id: string
  title: string
  points: readonly string[]
}

type ReferenceChapter = {
  id: string
  title: string
  sections: readonly ReferenceTopic[]
}

function buildQuickReference({
  chapters,
  glossary,
  notice,
  slang,
  phrasings,
}: {
  chapters: readonly ReferenceChapter[]
  glossary: readonly GlossaryEntry[]
  notice: readonly string[]
  slang?: Readonly<Record<string, string>>
  phrasings?: Readonly<Record<string, readonly string[]>>
}): ComprehensiveRules {
  const builtChapters: RuleChapter[] = chapters.map((chapter) => ({
    id: chapter.id,
    title: chapter.title,
    sections: chapter.sections.map((section) => {
      const rules: Rule[] = section.points.map((point, index) => ({
        id: `${section.id}${String.fromCharCode(97 + index)}`,
        text: point,
        examples: [],
      }))
      return { id: section.id, title: section.title, rules }
    }),
  }))

  return {
    chapters: builtChapters,
    glossary: [...glossary].sort((a, b) => a.term.localeCompare(b.term)),
    notice: [...notice],
    ...(slang ? { slang } : {}),
    ...(phrasings ? { phrasings } : {}),
    references: QUICK_REFERENCE_RULE,
  }
}

export function quickReferenceKeyword(
  rules: ComprehensiveRules,
  keyword: string,
): KeywordRule | undefined {
  const clean = keyword
    .replace(/\u2019/g, "'")
    .trim()
    .toLowerCase()
    .replace(/\s+\+?(?:\d+|x)$/, "")
  if (!clean) return undefined

  const entry = rules.glossary.find((candidate) =>
    candidate.term
      .replace(/\u2019/g, "'")
      .toLowerCase()
      .split(/,\s*/)
      .includes(clean),
  )
  const targetId = entry?.ruleId
  if (targetId) {
    const found = findRules(rules, targetId)
    return {
      id: targetId,
      definition: entry.text,
      rules: found?.rules ?? [],
    }
  }

  for (const chapter of rules.chapters) {
    for (const section of chapter.sections) {
      if (section.title.toLowerCase() === clean) {
        return {
          id: section.id,
          definition: section.rules[0]?.text,
          rules: section.rules,
        }
      }
    }
  }
  return undefined
}

export const POKEMON_QUICK_REFERENCE = buildQuickReference({
  chapters: [
    {
      id: "1",
      title: "Setup & Winning",
      sections: [
        {
          id: "1.1",
          title: "Deck & Setup",
          points: [
            "A Standard deck has exactly 60 cards with up to 4 copies of any card with the same name, except Basic Energy (no copy limit) and ACE SPEC cards (at most 1 total per deck).",
            "Draw an opening hand of 7 cards. If you have no Basic Pokémon, reveal your hand, shuffle it back, and draw 7 again (a mulligan). After both players set up, your opponent may draw 1 card for each extra mulligan you took.",
            "Place 1 Basic Pokémon face-down as your Active Pokémon and up to 5 Basic Pokémon face-down on your Bench. Put the top 6 cards of your deck face-down as your Prize cards, then reveal all Pokémon in play.",
          ],
        },
        {
          id: "1.2",
          title: "Winning the Game",
          points: [
            "You win immediately if you take your last Prize card or if your opponent has no Pokémon left in play after a Knock Out.",
            "You also win if your opponent has no cards left in their deck when they must draw at the start of their turn.",
          ],
        },
      ],
    },
    {
      id: "2",
      title: "Turn Structure",
      sections: [
        {
          id: "2.1",
          title: "Start of Turn & First-Turn Limits",
          points: [
            "Begin every turn by drawing 1 card from your deck.",
            "The player going first cannot play a Supporter card and cannot attack on their first turn.",
            "Neither player can evolve a Pokémon on either player's first turn or on the same turn that Pokémon came into play, unless a card effect specifically allows it.",
          ],
        },
        {
          id: "2.2",
          title: "Main Phase Actions",
          points: [
            "In any order during your turn, you may play Basic Pokémon to your Bench, evolve eligible Pokémon, play Item, Pokémon Tool, and Stadium cards, use Abilities, attach Energy, and Retreat.",
            "Limits per turn: attach 1 Energy from your hand, play 1 Supporter, play 1 Stadium (not one sharing a name with the current Stadium), and Retreat your Active Pokémon once.",
          ],
        },
        {
          id: "2.3",
          title: "Attacking & Pokémon Checkup",
          points: [
            "To attack, your Active Pokémon must have the required Energy attached. Resolving your attack ends your turn.",
            "Between every turn, run Pokémon Checkup in order: 1. Poisoned (1 damage counter), 2. Burned (2 damage counters, then flip a coin; heads cures Burned), 3. Asleep (flip a coin; heads wakes up), 4. Paralyzed (clears at the end of the affected player's turn). Check for Knock Outs after all Checkup steps finish.",
          ],
        },
      ],
    },
    {
      id: "3",
      title: "Combat, Weakness & Retreating",
      sections: [
        {
          id: "3.1",
          title: "Damage, Weakness & Resistance",
          points: [
            "Calculate attack damage in order: base damage, effects on the attacking Pokémon, Weakness (typically ×2), Resistance (typically −30), then effects on the defending Pokémon.",
            "Placing damage counters from an attack effect or Ability is not attack damage, so Weakness, Resistance, and damage-reduction effects do not apply to it.",
          ],
        },
        {
          id: "3.2",
          title: "Knock Outs & Prize Cards",
          points: [
            "Whenever a Pokémon has damage equal to or greater than its HP, it is Knocked Out. Discard it and all cards attached to it.",
            "The opponent takes 1 Prize card for a normal Pokémon, or 2 Prize cards for a Pokémon ex (or Pokémon V). If the Active Pokémon is Knocked Out, its player promotes a Benched Pokémon before play continues.",
          ],
        },
        {
          id: "3.3",
          title: "Retreating",
          points: [
            "Once per turn, you may discard Energy from your Active Pokémon equal to its Retreat Cost to switch it with a Benched Pokémon.",
            "An Asleep or Paralyzed Pokémon cannot retreat. Moving to the Bench clears all Special Conditions and attack effects on that Pokémon.",
          ],
        },
      ],
    },
    {
      id: "4",
      title: "Special Conditions & Trainers",
      sections: [
        {
          id: "4.1",
          title: "Special Conditions",
          points: [
            "Asleep, Confused, and Paralyzed are shown by turning the Active Pokémon and replace each other: only one of those three can apply at a time.",
            "Poisoned and Burned use markers and can stack with each other and with a turned condition. A Confused Pokémon flips a coin when attacking: tails means the attack fails and it takes 3 damage counters.",
            "Evolving a Pokémon or moving it to the Bench removes every Special Condition affecting it.",
          ],
        },
        {
          id: "4.2",
          title: "Trainer Cards",
          points: [
            "Items can be played as many times as you want during your turn and go to the discard pile after resolving.",
            "Supporters are limited to 1 per turn (none on turn 1 for the starting player). Pokémon Tools stay attached to a Pokémon (max 1 Tool per Pokémon unless stated otherwise). Stadiums stay in play until replaced or discarded.",
          ],
        },
      ],
    },
  ],
  glossary: [
    {
      term: "Active Pokémon",
      text: "The Pokémon in front that attacks, receives opponent attacks, and can be affected by Special Conditions.",
      ruleId: "1.1",
    },
    {
      term: "ACE SPEC",
      text: "Powerful Trainer or Energy cards limited to 1 total ACE SPEC card per deck.",
      ruleId: "1.1",
    },
    {
      term: "Asleep",
      text: "Turned counterclockwise; cannot attack or retreat. Flip a coin during Pokémon Checkup (heads wakes up).",
      ruleId: "4.1",
    },
    {
      term: "Bench",
      text: "Up to 5 backup Pokémon behind your Active Pokémon that can receive Energy, evolve, and switch in.",
      ruleId: "1.1",
    },
    {
      term: "Burned",
      text: "Takes 2 damage counters during Pokémon Checkup, then flips a coin (heads removes Burned).",
      ruleId: "2.3",
    },
    {
      term: "Confused",
      text: "Turned upside down; flip a coin to attack (tails cancels the attack and places 3 damage counters on itself).",
      ruleId: "4.1",
    },
    {
      term: "Item",
      text: "A Trainer card you may play any number of during your turn.",
      ruleId: "4.2",
    },
    {
      term: "Knock Out",
      text: "Occurs when damage equals or exceeds a Pokémon's HP; discard it and attached cards, and the opponent takes Prize cards.",
      ruleId: "3.2",
    },
    {
      term: "Mulligan",
      text: "Reshuffling a 7-card opening hand that contains no Basic Pokémon; the opponent may draw 1 extra card per extra mulligan.",
      ruleId: "1.1",
    },
    {
      term: "Paralyzed",
      text: "Turned clockwise; cannot attack or retreat. Clears at the end of the affected player's next turn.",
      ruleId: "4.1",
    },
    {
      term: "Poisoned",
      text: "Takes 1 damage counter during every Pokémon Checkup until cured, evolved, or moved to the Bench.",
      ruleId: "2.3",
    },
    {
      term: "Pokémon Checkup",
      text: "The step between turns that resolves Poisoned, Burned, Asleep, and Paralyzed in order, then checks for Knock Outs.",
      ruleId: "2.3",
    },
    {
      term: "Pokémon ex",
      text: "Rule Box Pokémon with higher HP and stronger attacks; opponents take 2 Prize cards when Knocking one Out.",
      ruleId: "3.2",
    },
    {
      term: "Pokémon Tool",
      text: "A Trainer card that stays attached to a Pokémon (max 1 per Pokémon).",
      ruleId: "4.2",
    },
    {
      term: "Prize Cards",
      text: "6 face-down cards set aside at setup; draw them from Knock Outs, and win when you take your last one.",
      ruleId: "3.2",
    },
    {
      term: "Resistance",
      text: "Reduces attack damage taken from the listed Energy type (typically by 30) after Weakness.",
      ruleId: "3.1",
    },
    {
      term: "Retreat",
      text: "Once per turn, discard Energy equal to Retreat Cost to swap your Active Pokémon with a Benched Pokémon.",
      ruleId: "3.3",
    },
    {
      term: "Special Conditions",
      text: "Asleep, Burned, Confused, Paralyzed, and Poisoned; affect only the Active Pokémon and clear on Bench or evolution.",
      ruleId: "4.1",
    },
    {
      term: "Stadium",
      text: "A Trainer card that stays in play for both players; play at most 1 per turn with a different name than the active Stadium.",
      ruleId: "4.2",
    },
    {
      term: "Supporter",
      text: "A Trainer card limited to 1 per turn and prohibited on the first player's first turn.",
      ruleId: "4.2",
    },
    {
      term: "Weakness",
      text: "Multiplies attack damage taken from the listed Energy type (typically ×2) before Resistance.",
      ruleId: "3.1",
    },
  ],
  slang: {
    ko: "knock out",
    checkup: "pokémon checkup",
    prizes: "prize cards",
    status: "special conditions",
  },
  notice: [
    "Original Scryve quick reference for Pokémon TCG. Check the official rules for full tournament rulings.",
  ],
})

export const YGO_QUICK_REFERENCE = buildQuickReference({
  chapters: [
    {
      id: "1",
      title: "Setup & Winning",
      sections: [
        {
          id: "1.1",
          title: "Decks, LP & Starting Hand",
          points: [
            "A Constructed deck contains 40–60 cards in the Main Deck, up to 15 in the Extra Deck, and up to 15 in the Side Deck, with at most 3 copies of any card name (or fewer if Forbidden, Limited, or Semi-Limited).",
            "Each player starts at 8,000 Life Points (4,000 in Speed Duel) and draws 5 cards. There is no mulligan.",
            "Cards sent from the field or discarded go face-up to the Graveyard, while banished cards move to the banishment zone.",
          ],
        },
        {
          id: "1.2",
          title: "Winning the Duel",
          points: [
            "You win when your opponent's Life Points hit 0, when they must draw a card from an empty Main Deck, or when a card's alternate win condition is met.",
          ],
        },
      ],
    },
    {
      id: "2",
      title: "Turn Phases",
      sections: [
        {
          id: "2.1",
          title: "Draw & Standby Phases",
          points: [
            "Draw 1 card during your Draw Phase. The player going first does not draw during their first Draw Phase; later turns draw normally.",
            "During the Standby Phase, resolve effects that trigger or require maintenance costs in the Standby Phase.",
          ],
        },
        {
          id: "2.2",
          title: "Main Phase 1 & Main Phase 2",
          points: [
            "During a Main Phase, you may conduct your once-per-turn Normal Summon or Set, perform Special Summons, change battle positions of monsters that didn't enter or attack this turn, and activate or Set Spells and Traps.",
            "Main Phase 2 occurs only if you entered the Battle Phase.",
          ],
        },
        {
          id: "2.3",
          title: "Battle Phase & End Phase",
          points: [
            "The Battle Phase has four steps: Start Step, Battle Step (declare attacks), Damage Step (resolve combat), and End Step. The player going first skips the Battle Phase on turn 1.",
            "In the End Phase, resolve end-of-turn effects and discard down to 6 cards if your hand exceeds the limit.",
          ],
        },
      ],
    },
    {
      id: "3",
      title: "Summoning & Combat",
      sections: [
        {
          id: "3.1",
          title: "Normal, Tribute & Flip Summons",
          points: [
            "You get 1 Normal Summon or Set per turn. Level 1–4 monsters need no Tributes, Level 5–6 need 1 Tribute, and Level 7 or higher need 2 Tributes.",
            "A Flip Summon manually flips a face-down Defense monster to face-up Attack Position during your Main Phase (not on the same turn it was Set).",
          ],
        },
        {
          id: "3.2",
          title: "Extra Deck Summons",
          points: [
            "Fusion Summons use a Fusion effect and matching materials. Synchro Summons send a Tuner plus non-Tuner(s) whose Levels equal the Synchro Monster's Level.",
            "Xyz Summons overlay monsters of the same Level as materials under the Xyz Monster. Link Summons send materials matching the Link Rating and must go to an Extra Monster Zone or a zone a Link Monster points to.",
            "Pendulum Summons use two Pendulum Scales to Special Summon monsters with Levels strictly between the scales; face-up Extra Deck Pendulums must go to an Extra Monster Zone or Link-pointed zone.",
          ],
        },
        {
          id: "3.3",
          title: "Damage Calculation & Damage Step",
          points: [
            "Attack vs Attack: the lower-ATK monster is destroyed and its controller takes the difference as battle damage. Equal ATK destroys both (unless both have 0 ATK, in which case neither is destroyed).",
            "Attack vs Defense: if ATK exceeds DEF, the defender is destroyed with no battle damage unless the attacker deals piercing damage. If DEF exceeds ATK, the attacker's controller takes the difference and neither monster is destroyed.",
            "During the Damage Step, most cards cannot be activated; common exceptions include Counter Traps, ATK/DEF modifiers (before Damage Calculation, or during Damage Calculation if specifically stated), cards that negate activations, mandatory effects, and eligible Trigger or FLIP effects whose timing meets the Damage Step.",
          ],
        },
      ],
    },
    {
      id: "4",
      title: "Spell Speeds & Chains",
      sections: [
        {
          id: "4.1",
          title: "Spell Speeds",
          points: [
            "Spell Speed 1: Normal, Equip, Field, Ritual, and Continuous Spells, plus Ignition, Trigger, and Flip monster effects. Cannot respond to other cards (except simultaneous Triggers).",
            "Spell Speed 2: Quick-Play Spells, Normal and Continuous Traps, and Monster Quick Effects. Can chain to Speed 1 or Speed 2 effects; Quick-Play Spells cannot be activated the turn they are Set.",
            "Spell Speed 3: Counter Traps. Only another Counter Trap may chain to a Counter Trap.",
          ],
        },
        {
          id: "4.2",
          title: "Building & Resolving Chains",
          points: [
            "When cards or effects respond to each other, they form a Chain. Pay costs and declare targets at activation, before the opponent responds.",
            "Chains resolve backwards (Last In, First Out). Once a Chain begins resolving, neither player can activate anything until the entire Chain finishes.",
          ],
        },
        {
          id: "4.3",
          title: "Simultaneous Effects & Timing",
          points: [
            "When multiple Trigger Effects meet their trigger at once (SEGOC), place them on the Chain in order: Turn Player Mandatory, Non-Turn Player Mandatory, Turn Player Optional, Non-Turn Player Optional.",
            "Optional 'When... you can' effects miss the timing if the triggering event was not the very last thing to happen (for example, mid-chain or followed by another action). 'If... you can' effects do not miss the timing.",
          ],
        },
      ],
    },
  ],
  glossary: [
    {
      term: "Banish",
      text: "Move a card out of play to the banishment zone instead of the Graveyard.",
      ruleId: "1.1",
    },
    {
      term: "Chain",
      text: "A stack of responding card activations that resolves in reverse order (Last In, First Out).",
      ruleId: "4.2",
    },
    {
      term: "Cost",
      text: "An action paid at activation (written before a semicolon) that happens even if the effect is negated.",
      ruleId: "4.2",
    },
    {
      term: "Counter Trap",
      text: "A Spell Speed 3 Trap; only another Counter Trap can chain to it.",
      ruleId: "4.1",
    },
    {
      term: "Damage Step",
      text: "The combat window where battle damage is calculated; only restricted effects like Counter Traps and ATK/DEF modifiers may activate.",
      ruleId: "3.3",
    },
    {
      term: "Extra Monster Zone",
      text: "The two shared top zones where Link Monsters and face-up Extra Deck Pendulum Monsters enter unless summoned to a Link arrow.",
      ruleId: "3.2",
    },
    {
      term: "Flip Summon",
      text: "Manually changing a face-down Defense monster to face-up Attack Position during your Main Phase.",
      ruleId: "3.1",
    },
    {
      term: "Fusion Summon",
      text: "Special Summoning a Fusion Monster from the Extra Deck using a Fusion effect and required materials.",
      ruleId: "3.2",
    },
    {
      term: "Graveyard",
      text: "The face-up discard pile where destroyed monsters, used Spells and Traps, and tributed or discarded cards go.",
      ruleId: "1.1",
    },
    {
      term: "Life Points",
      text: "Each player's health total, starting at 8,000 in standard formats; reaching 0 loses the Duel.",
      ruleId: "1.1",
    },
    {
      term: "Link Summon",
      text: "Special Summoning a Link Monster using materials matching its Link Rating into an Extra Monster Zone or Link-pointed zone.",
      ruleId: "3.2",
    },
    {
      term: "Missing the Timing",
      text: "When an optional 'When... you can' trigger cannot activate because its trigger was not the last event to resolve.",
      ruleId: "4.3",
    },
    {
      term: "Normal Summon",
      text: "Your once-per-turn summon (or face-down Set) of a monster from hand during a Main Phase.",
      ruleId: "3.1",
    },
    {
      term: "Pendulum Summon",
      text: "Once per turn, Special Summoning monsters with Levels strictly between your two Pendulum Scales.",
      ruleId: "3.2",
    },
    {
      term: "Piercing Damage",
      text: "Battle damage equal to ATK minus DEF dealt when attacking a Defense Position monster.",
      ruleId: "3.3",
    },
    {
      term: "Quick Effect",
      text: "A Spell Speed 2 monster effect that can activate during either player's turn and chain to Speed 1 or 2 effects.",
      ruleId: "4.1",
    },
    {
      term: "Quick-Play Spell",
      text: "A Spell Speed 2 Spell playable from hand during your turn or from Set on any later turn.",
      ruleId: "4.1",
    },
    {
      term: "SEGOC",
      text: "Simultaneous Effects Go On Chain: Turn Mandatory, Non-Turn Mandatory, Turn Optional, Non-Turn Optional.",
      ruleId: "4.3",
    },
    {
      term: "Spell Speed",
      text: "Priority tier (1, 2, or 3) governing which cards and effects can chain to one another.",
      ruleId: "4.1",
    },
    {
      term: "Synchro Summon",
      text: "Sending a Tuner and non-Tuner(s) whose total Levels match a Synchro Monster's Level.",
      ruleId: "3.2",
    },
    {
      term: "Target",
      text: "A card chosen at activation (before a semicolon); the opponent sees the target before responding.",
      ruleId: "4.2",
    },
    {
      term: "Tribute Summon",
      text: "A Normal Summon requiring 1 Tribute for Level 5–6 monsters or 2 Tributes for Level 7+ monsters.",
      ruleId: "3.1",
    },
    {
      term: "Xyz Summon",
      text: "Stacking monsters of the same Level as materials beneath an Xyz Monster of that Rank.",
      ruleId: "3.2",
    },
  ],
  slang: {
    gy: "graveyard",
    ed: "extra deck",
    mp1: "main phase 1",
    mp2: "main phase 2",
    bp: "battle phase",
    lifo: "chain",
    ss1: "spell speed",
    ss2: "spell speed",
    ss3: "spell speed",
    lp: "life points",
  },
  notice: [
    "Original Scryve quick reference for Yu-Gi-Oh! TCG. Check the official rulebook for full tournament rulings.",
  ],
})

export const LORCANA_QUICK_REFERENCE = buildQuickReference({
  chapters: [
    {
      id: "1",
      title: "Setup & Winning",
      sections: [
        {
          id: "1.1",
          title: "Deck, Inks & Setup",
          points: [
            "A Constructed deck contains at least 60 cards using at most 2 ink colors (Amber, Amethyst, Emerald, Ruby, Sapphire, Steel) and at most 4 copies of any card with the same full name unless card text allows more.",
            "Draw 7 cards. Once before the first turn, you may put any number of cards on the bottom of your deck, draw that many replacements, and shuffle.",
          ],
        },
        {
          id: "1.2",
          title: "Winning the Game",
          points: [
            "The first player to reach 20 Lore wins immediately.",
            "A player also loses if they must draw a card when their deck is empty.",
          ],
        },
      ],
    },
    {
      id: "2",
      title: "Turn Structure",
      sections: [
        {
          id: "2.1",
          title: "Ready, Set, Draw",
          points: [
            "Ready: turn all your exerted cards upright. Characters played on your previous turn finish drying and can now exert.",
            "Set: gain Lore from your Locations in play and put start-of-turn triggered abilities into the Bag.",
            "Draw: draw 1 card from your deck. The player going first skips drawing on turn 1.",
          ],
        },
        {
          id: "2.2",
          title: "Main Phase",
          points: [
            "Once per turn, you may reveal 1 inkable card (marked with the swirl around its cost) from your hand and place it face-down into your Inkwell ready to use.",
            "In any order, you may exert Ink to play Characters, Actions, Songs, Items, and Locations; Quest or Challenge with dry Characters; use abilities; and move Characters to your Locations.",
          ],
        },
        {
          id: "2.3",
          title: "The Bag",
          points: [
            "Triggered abilities wait in the Bag until the current action finishes resolving.",
            "The active player picks and resolves their triggers in any order—including newly triggered abilities—until they have none left in the Bag, then opponents resolve theirs in turn order.",
          ],
        },
      ],
    },
    {
      id: "3",
      title: "Questing, Challenging & Songs",
      sections: [
        {
          id: "3.1",
          title: "Drying & Questing",
          points: [
            "Characters enter play drying and cannot exert to quest, challenge, sing, or pay exert costs until your next Ready step.",
            "To quest, exert a dry Character and gain Lore equal to its Lore symbols.",
          ],
        },
        {
          id: "3.2",
          title: "Challenging",
          points: [
            "Exert a ready, dry Character to challenge an opponent's exerted Character or any opposing Location.",
            "Both Characters deal damage equal to their Strength simultaneously (Locations have no Strength and do not deal damage back). Any card with damage equal to or greater than its Willpower is banished.",
          ],
        },
        {
          id: "3.3",
          title: "Songs & Locations",
          points: [
            "A Song is an Action you can play either by paying its Ink cost or for free by exerting a dry Character whose cost (or Singer value) is at least the Song's cost.",
            "Locations stay in play, add their Lore during your Set step, and can hold Characters moved to them for their move cost.",
          ],
        },
      ],
    },
    {
      id: "4",
      title: "Keywords",
      sections: [
        {
          id: "4.1",
          title: "Bodyguard",
          points: [
            "This Character may enter play exerted. Opponents who challenge one of your Characters must choose a Bodyguard if able.",
          ],
        },
        {
          id: "4.2",
          title: "Challenger",
          points: [
            "While challenging, this Character gains +N Strength (only during challenges it initiates).",
          ],
        },
        {
          id: "4.3",
          title: "Evasive",
          points: ["Only Characters with Evasive can challenge this Character."],
        },
        {
          id: "4.4",
          title: "Reckless",
          points: [
            "This Character cannot quest and must challenge during your turn if a legal challenge exists.",
          ],
        },
        {
          id: "4.5",
          title: "Resist",
          points: ["Damage dealt to this card from any source is reduced by N (minimum 0)."],
        },
        {
          id: "4.6",
          title: "Rush",
          points: ["This Character can challenge on the same turn it is played."],
        },
        {
          id: "4.7",
          title: "Shift",
          points: [
            "You may pay the Shift cost to play this Character on top of another Character with the same name. It keeps all damage, exerted state, and stays dry if the base Character was dry.",
          ],
        },
        {
          id: "4.8",
          title: "Singer",
          points: ["This Character counts as having cost N when exerting to sing a Song."],
        },
        {
          id: "4.9",
          title: "Support",
          points: [
            "Whenever this Character quests, you may add its Strength to another chosen Character's Strength this turn.",
          ],
        },
        {
          id: "4.10",
          title: "Vanish",
          points: [
            "When an opponent chooses this Character with an Action, banish this Character.",
          ],
        },
        {
          id: "4.11",
          title: "Ward",
          points: [
            "Opponents cannot choose this card except to challenge it. Effects that do not choose (such as 'banish all characters') still affect it.",
          ],
        },
      ],
    },
  ],
  glossary: [
    {
      term: "Banish",
      text: "Send a card from play to its owner's discard pile (for example, when damage meets or exceeds Willpower).",
      ruleId: "3.2",
    },
    {
      term: "Bodyguard",
      text: "May enter exerted; opponents must challenge a Bodyguard Character if able.",
      ruleId: "4.1",
    },
    {
      term: "Challenge",
      text: "Exert a dry Character to fight an exerted opposing Character or any opposing Location; both deal Strength as damage simultaneously.",
      ruleId: "3.2",
    },
    {
      term: "Challenger",
      text: "Gains +N Strength while initiating a challenge.",
      ruleId: "4.2",
    },
    {
      term: "Drying",
      text: "A newly played Character cannot exert to quest, challenge, sing, or pay exert costs until your next Ready step.",
      ruleId: "3.1",
    },
    {
      term: "Evasive",
      text: "Can only be challenged by other Characters with Evasive.",
      ruleId: "4.3",
    },
    {
      term: "Exert",
      text: "Turn a ready card sideways to pay Ink, quest, challenge, sing, or use an exert ability.",
      ruleId: "2.1",
    },
    {
      term: "Inkwell",
      text: "Your face-down resource pool; once per turn, reveal an inkable card and place it here ready to exert for Ink.",
      ruleId: "2.2",
    },
    {
      term: "Location",
      text: "A card that stays in play, grants Lore during Set, can be challenged, and lets Characters move to it.",
      ruleId: "3.3",
    },
    {
      term: "Lore",
      text: "Points gained by questing or from Locations; the first player to 20 Lore wins immediately.",
      ruleId: "1.2",
    },
    {
      term: "Quest",
      text: "Exert a dry Character to gain Lore equal to its Lore symbols.",
      ruleId: "3.1",
    },
    {
      term: "Reckless",
      text: "Cannot quest and must challenge each turn if able.",
      ruleId: "4.4",
    },
    {
      term: "Resist",
      text: "Reduces all damage dealt to this card by N.",
      ruleId: "4.5",
    },
    {
      term: "Rush",
      text: "Can challenge on the turn it enters play.",
      ruleId: "4.6",
    },
    {
      term: "Shift",
      text: "Play for the Shift cost onto a Character with the same name, inheriting damage and dry/exerted status.",
      ruleId: "4.7",
    },
    {
      term: "Singer",
      text: "Counts as cost N when exerting to sing a Song.",
      ruleId: "4.8",
    },
    {
      term: "Song",
      text: "An Action that can be played for free by exerting a dry Character of equal or higher cost (or Singer value).",
      ruleId: "3.3",
    },
    {
      term: "Support",
      text: "When questing, may add this Character's Strength to another Character this turn.",
      ruleId: "4.9",
    },
    {
      term: "The Bag",
      text: "Holding area for triggered abilities; the active player resolves all of theirs in any order before opponents resolve theirs.",
      ruleId: "2.3",
    },
    {
      term: "Vanish",
      text: "When chosen by an opponent's Action, banish this Character.",
      ruleId: "4.10",
    },
    {
      term: "Ward",
      text: "Opponents cannot choose this card except to challenge it.",
      ruleId: "4.11",
    },
  ],
  slang: {
    tapped: "exert",
    bag: "the bag",
    alter: "setup",
    mulligan: "setup",
    ink: "inkwell",
  },
  phrasings: {
    "3.1a": ["summoning sickness"],
  },
  notice: [
    "Original Scryve quick reference for Disney Lorcana. Check the official rules for full tournament rulings.",
  ],
})
