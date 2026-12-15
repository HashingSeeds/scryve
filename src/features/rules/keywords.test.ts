import type { ComprehensiveRules } from "./comprehensiveRules"
import { fabKeyword, magicKeyword } from "./keywords"

const rules: ComprehensiveRules = {
  chapters: [
    {
      id: "7",
      title: "Additional Rules",
      sections: [
        {
          id: "702",
          title: "Keyword Abilities",
          rules: [
            { id: "702.9", text: "Flying", examples: [] },
            { id: "702.9a", text: "Flying is an evasion ability.", examples: [] },
            { id: "702.9b", text: "A creature with flying can't be blocked.", examples: [] },
            { id: "702.10", text: "Haste", examples: [] },
            { id: "702.33", text: "Kicker", examples: [] },
          ],
        },
      ],
    },
  ],
  glossary: [
    {
      term: "Flying",
      text: "A keyword ability that restricts how a creature may be blocked. See rule 702.9, “Flying.”",
    },
    {
      term: "Kicker, Kicked",
      text: "A keyword ability that represents an optional cost. See rule 702.33.",
    },
  ],
  notice: [],
}

it("defines a keyword from its glossary entry and its subrules", () => {
  expect(magicKeyword(rules, "flying")).toEqual({
    id: "702.9",
    definition: "A keyword ability that restricts how a creature may be blocked.",
    rules: [rules.chapters[0].sections[0].rules[1], rules.chapters[0].sections[0].rules[2]],
  })
})

it("skips words that are not a keyword ability or action", () => {
  expect(magicKeyword(rules, "Landfall")).toBeUndefined()
})

it("finds a glossary entry whose heading lists variants", () => {
  expect(magicKeyword(rules, "Kicker")?.definition).toBe(
    "A keyword ability that represents an optional cost.",
  )
})

it("finds a Flesh and Blood keyword by its rule's title line", () => {
  const fab: ComprehensiveRules = {
    chapters: [
      {
        id: "8",
        title: "Keywords",
        sections: [
          {
            id: "8.3",
            title: "Ability Keywords",
            rules: [
              { id: "8.3.5", text: "Go again\nGo again means gain 1 action point.", examples: [] },
              { id: "8.3.5a", text: "It resolves last.", examples: [] },
            ],
          },
        ],
      },
    ],
    glossary: [{ term: "Go again", text: "An ability keyword that gives an action point.[8.3.5]" }],
    notice: [],
  }
  expect(fabKeyword(fab, "Go again")).toEqual({
    id: "8.3.5",
    definition: "An ability keyword that gives an action point.",
    rules: [fab.chapters[0].sections[0].rules[1]],
  })
})

it("finds a keyword whose card gives it a value", () => {
  expect(magicKeyword(rules, "Kicker 2")?.id).toBe("702.33")
  expect(magicKeyword(rules, "Kicker X")?.id).toBe("702.33")
})

it("finds a Flesh and Blood keyword printed with its element or hero", () => {
  const fab: ComprehensiveRules = {
    chapters: [
      {
        id: "8",
        title: "Keywords",
        sections: [
          {
            id: "8.3",
            title: "Ability Keywords",
            rules: [
              { id: "8.3.7", text: "Specialization\nOnly that hero.", examples: [] },
              { id: "8.3.16", text: "Essence\nAn essence of a talent.", examples: [] },
              { id: "8.3.17", text: "Fusion\nReveal a card.", examples: [] },
            ],
          },
        ],
      },
    ],
    glossary: [],
    notice: [],
  }
  expect(fabKeyword(fab, "Ice Fusion")?.id).toBe("8.3.17")
  expect(fabKeyword(fab, "Essence of Lightning")?.id).toBe("8.3.16")
  expect(fabKeyword(fab, "Kano Specialization")?.id).toBe("8.3.7")
})

it("explains a Flesh and Blood keyword with its rule text when the glossary has no entry", () => {
  const fab: ComprehensiveRules = {
    chapters: [
      {
        id: "8",
        title: "Keywords",
        sections: [
          {
            id: "8.3",
            title: "Ability Keywords",
            rules: [
              { id: "8.3.20", text: "Ward\nWard prevents damage.", examples: [] },
              { id: "8.3.26", text: "Pairs [with CARD]\nPlay it with CARD.", examples: [] },
            ],
          },
        ],
      },
    ],
    glossary: [],
    notice: [],
  }
  expect(fabKeyword(fab, "Ward X")).toEqual({
    id: "8.3.20",
    definition: "Ward prevents damage.",
    rules: [],
  })
  expect(fabKeyword(fab, "Ward 10")?.id).toBe("8.3.20")
  expect(fabKeyword(fab, "Pairs")?.definition).toBe("Play it with CARD.")
})

it("resolves Magic keyword variants through glossary citations and See aliases", () => {
  const expanded: ComprehensiveRules = {
    chapters: [
      {
        id: "7",
        title: "Additional Rules",
        sections: [
          {
            id: "702",
            title: "Keyword Abilities",
            rules: [
              { id: "702.11", text: "Hexproof", examples: [] },
              {
                id: "702.11a",
                text: "Hexproof is a static ability.",
                examples: [],
              },
              { id: "702.14", text: "Landwalk", examples: [] },
              {
                id: "702.14a",
                text: "Landwalk is a generic term for abilities like swampwalk.",
                examples: [],
              },
              { id: "702.124", text: "Partner", examples: [] },
              { id: "702.124a", text: "Partner lets you have two commanders.", examples: [] },
              { id: "702.145", text: "Daybound and Nightbound", examples: [] },
              {
                id: "702.145a",
                text: "Daybound is found on the front faces of some double-faced cards.",
                examples: [],
              },
            ],
          },
        ],
      },
    ],
    glossary: [
      {
        term: "Hexproof",
        text: "A keyword ability that precludes a permanent from being targeted. See rule 702.11, “Hexproof.”",
      },
      {
        term: "Daybound",
        text: "An ability on front faces. See rule 702.145, “Daybound and Nightbound.”",
      },
      {
        term: "Forestwalk",
        text: "See Landwalk.",
      },
      {
        term: "Landwalk",
        text: "A generic term for evasion abilities. See rule 702.14, “Landwalk.”",
      },
      {
        term: "Partner, “Partner—[text],” “Partner with [name]”",
        text: "A keyword ability that lets two legendary cards be your commander. See rule 702.124, “Partner.”",
      },
      {
        term: "Doctor’s Companion",
        text: "A partner ability that allows a player to play with two legendary creature cards as their commander if one of them has Doctor’s companion.",
      },
    ],
    notice: [],
  }

  expect(magicKeyword(expanded, "Daybound")).toEqual({
    id: "702.145",
    source: "rules",
    definition: "An ability on front faces.",
    rules: [expanded.chapters[0].sections[0].rules[7]],
  })
  expect(magicKeyword(expanded, "Forestwalk")).toEqual({
    id: "702.14",
    source: "rules",
    definition: "A generic term for evasion abilities.",
    rules: [expanded.chapters[0].sections[0].rules[3]],
  })
  expect(magicKeyword(expanded, "Hexproof from")).toEqual({
    id: "702.11",
    definition: "A keyword ability that precludes a permanent from being targeted.",
    rules: [expanded.chapters[0].sections[0].rules[1]],
  })
  expect(magicKeyword(expanded, "Partner with")).toEqual({
    id: "702.124",
    definition: "A keyword ability that lets two legendary cards be your commander.",
    rules: [expanded.chapters[0].sections[0].rules[5]],
  })
  expect(magicKeyword(expanded, "Doctor's companion")).toEqual({
    source: "glossary",
    definition:
      "A partner ability that allows a player to play with two legendary creature cards as their commander if one of them has Doctor’s companion.",
    rules: [],
  })
})
