import type { ComprehensiveRules } from "@/features/rules/comprehensiveRules"

import {
  boardRuleRows,
  boardSearchRows,
  type BoardSearchHit,
  type BoardSearchTab,
} from "./boardSearchRows"

const hit = (kind: "card" | "rule", title: string): BoardSearchHit => ({
  key: `${kind}:${title}`,
  title,
  target: kind === "card" ? { kind: "screen", screen: "decks" } : { kind: "rule", ruleId: title },
})

const sources = {
  cards: [hit("card", "Sol Ring"), hit("card", "Solemn Simulacrum"), hit("card", "Soltari")],
  rules: [hit("rule", "702.19"), hit("rule", "903.10a"), hit("rule", "704.5c")],
  decks: ["Atraxa, Praetors' Voice", "Prosper, Tome-Bound"],
  screens: [
    { screen: "history", label: "History" },
    { screen: "account", label: "Account" },
    { screen: "settings", label: "Settings" },
    { screen: "events", label: "Events" },
  ] as const,
  settings: [
    { id: "haptics", title: "Haptic feedback", value: "On" },
    { id: "theme", title: "Theme", value: "Dark" },
    { id: "turns", title: "Turns", value: "Off" },
    { id: "appIcon", title: "App icon" },
  ] as const,
  scan: true,
  collection: true,
}

const search = (query: string, tab: BoardSearchTab = "all") =>
  boardSearchRows({ ...sources, query, tab })
const keys = (query: string, tab: BoardSearchTab = "all") =>
  search(query, tab).map((row) => row.key)

describe("boardSearchRows", () => {
  it("mixes two of each source in All", () => {
    expect(search("e").map(({ tag, title }) => `${tag} ${title}`)).toEqual([
      "card Sol Ring",
      "card Solemn Simulacrum",
      "rule 702.19",
      "rule 903.10a",
      "deck Atraxa, Praetors' Voice",
      "deck Prosper, Tome-Bound",
      "setting Haptic feedback",
      "setting Theme",
      "goTo Events",
    ])
  })

  it("narrows to one source per tab, up to five of it", () => {
    expect(search("s", "cards").map((row) => row.tag)).toEqual(["card", "card", "card"])
    expect(search("s", "rules").map((row) => row.tag)).toEqual(["rule", "rule", "rule"])
    expect(search("t", "settings").map((row) => [row.title, row.value])).toEqual([
      ["Haptic feedback", "On"],
      ["Theme", "Dark"],
      ["Turns", "Off"],
    ])
  })

  it("matches decks by any part of their name and screens by how they start", () => {
    const only = (query: string) =>
      boardSearchRows({ ...sources, cards: [], rules: [], settings: [], query, tab: "all" }).map(
        (row) => row.target,
      )
    expect(only("tome")).toEqual([{ kind: "deck" }])
    expect(only("hist")).toEqual([{ kind: "screen", screen: "history" }])
  })

  it("finds joining and hosting by the words for connected play", () => {
    const connected = (query: string) =>
      boardSearchRows({
        ...sources,
        cards: [],
        rules: [],
        decks: [],
        settings: [],
        screens: [
          { screen: "join", label: "Join game" },
          { screen: "host", label: "Host game" },
        ],
        query,
        tab: "all",
      }).map((row) => row.key)
    expect(connected("join")).toEqual(["screen:join"])
    expect(connected("code")).toEqual(["screen:join"])
    expect(connected("host")).toEqual(["screen:host"])
    expect(connected("online")).toEqual(["screen:join", "screen:host"])
    expect(connected("nearby")).toEqual(["screen:join", "screen:host"])
    expect(connected("code onl")).toEqual(["screen:join"])
  })

  it("lists each tab's shortcuts before typing", () => {
    expect(keys("")).toEqual(["scan", "screen:history", "screen:events"])
    expect(keys(" ", "cards")).toEqual(["collection"])
    expect(keys("", "rules")).toEqual(["rules"])
    expect(keys("", "settings")).toEqual([
      "screen:account",
      "setting:haptics",
      "setting:theme",
      "setting:turns",
      "setting:appIcon",
    ])
    expect(search("", "settings")[1].target).toEqual({ kind: "setting", item: "haptics" })
  })

  it("leaves out shortcuts the build has none for", () => {
    const none = { ...sources, scan: false, collection: false, screens: [], query: "" }
    expect(boardSearchRows({ ...none, tab: "all" })).toEqual([])
    expect(boardSearchRows({ ...none, tab: "cards" })).toEqual([])
  })

  it("says when nothing matched, and offers Rules in the Rules tab", () => {
    const nothing = (tab: BoardSearchTab) =>
      boardSearchRows({ ...sources, cards: [], rules: [], query: "zzz", tab })[0]
    expect(nothing("all")).toMatchObject({ key: "nothing" })
    expect(nothing("all").target).toBeUndefined()
    expect(nothing("rules")).toMatchObject({ key: "nothing", target: { kind: "rule" } })
  })

  it("puts exact rules ahead of cards in All", () => {
    const rules: BoardSearchHit[] = [
      { ...hit("rule", "Trample"), exact: true },
      hit("rule", "702.19a"),
      hit("rule", "702.19b"),
    ]
    const cards = [hit("card", "Trampling Beast"), hit("card", "Trample Magus")]
    expect(
      boardSearchRows({ ...sources, cards, rules, query: "trample", tab: "all" }).map(
        (row) => `${row.tag} ${row.title}`,
      ),
    ).toEqual([
      "rule Trample",
      "rule 702.19a",
      "card Trampling Beast",
      "card Trample Magus",
      "rule 702.19b",
    ])
  })

  it("puts a rule-number hit ahead of cards in All", () => {
    const rules: BoardSearchHit[] = [
      { ...hit("rule", "702.19"), exact: true },
      { ...hit("rule", "702.19a"), exact: true },
    ]
    expect(
      boardSearchRows({
        ...sources,
        cards: [hit("card", "702.19")],
        rules,
        query: "702.19",
        tab: "all",
      }).map((row) => row.tag),
    ).toEqual(["rule", "rule", "card"])
  })

  it("puts rules first for a multi-word question with no exact card", () => {
    expect(
      search("can a creature trample")
        .map((row) => row.tag)
        .slice(0, 4),
    ).toEqual(["rule", "rule", "card", "card"])
  })

  it("keeps an exact card ahead of rules in All", () => {
    expect(
      boardSearchRows({
        ...sources,
        cards: [{ ...hit("card", "Sol Ring"), exact: true }, hit("card", "Solemn Simulacrum")],
        rules: [{ ...hit("rule", "Sol"), exact: true }, hit("rule", "701.8")],
        query: "sol ring",
        tab: "all",
      })
        .map((row) => row.tag)
        .slice(0, 3),
    ).toEqual(["card", "card", "rule"])
  })

  it("fills unused All slots from rules up to five when nothing else matches", () => {
    const rules = ["702.19", "702.19a", "702.19b", "702.19c", "702.19d", "702.19e"].map((id) =>
      hit("rule", id),
    )
    expect(
      boardSearchRows({ ...sources, cards: [], rules, query: "trample", tab: "all" }).map(
        (row) => row.key,
      ),
    ).toEqual(rules.slice(0, 5).map((row) => row.key))
  })

  it("fills unused All slots from cards up to five when nothing else matches", () => {
    const cards = [
      "Sol Ring",
      "Solemn Simulacrum",
      "Soltari",
      "Soldier",
      "Soldevi",
      "Solfatara",
    ].map((title) => hit("card", title))
    expect(
      boardSearchRows({ ...sources, cards, rules: [], query: "sol", tab: "all" }).map(
        (row) => row.key,
      ),
    ).toEqual(cards.slice(0, 5).map((row) => row.key))
  })
})

describe("boardRuleRows", () => {
  const rules: ComprehensiveRules = {
    chapters: [
      {
        id: "5",
        title: "Turn Structure",
        sections: [
          {
            id: "506",
            title: "Combat Phase",
            rules: [
              {
                id: "506.4",
                text: "Removing from Combat",
                examples: [],
              },
              {
                id: "506.4b",
                text: "Tapping or untapping a creature that’s already been declared as an attacker or blocker doesn’t remove it from combat.",
                examples: [],
              },
            ],
          },
        ],
      },
    ],
    glossary: [
      { term: "Combat", text: "See rule 506.4b." },
      { term: "Uncited", text: "No rule reference here." },
    ],
    notice: [],
  }
  const references = /\brule\s+(\d+\.\d+[a-z]?)\b/gi

  it("formats rule hits with topic heading, rule id, and excerpt segments", () => {
    const rows = boardRuleRows(
      rules,
      [
        {
          kind: "rule",
          rule: rules.chapters[0].sections[0].rules[1],
          matched: new Set(["tap", "block"]),
        },
      ],
      "blocker tapped",
      references,
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      key: "rule:506.4b",
      title: "Removing from Combat",
      value: "506.4b",
      exact: false,
      target: { kind: "rule", ruleId: "506.4b" },
    })
    expect(rows[0].detailSegments?.map((segment) => segment.text).join("")).toContain(
      "doesn’t remove it from combat",
    )
  })

  it("promotes an exact glossary term to first and skips uncited glossary entries", () => {
    const rows = boardRuleRows(
      rules,
      [
        { kind: "rule", rule: rules.chapters[0].sections[0].rules[1] },
        { kind: "term", entry: rules.glossary[1] },
        { kind: "term", entry: rules.glossary[0] },
      ],
      "combat",
      references,
    )
    expect(rows.map((row) => row.key)).toEqual(["term:Combat", "rule:506.4b"])
    expect(rows[0]).toMatchObject({
      value: "506.4b",
      exact: true,
      target: { kind: "rule", ruleId: "506.4b" },
    })
  })

  it("marks rule-number queries as exact", () => {
    const rows = boardRuleRows(
      rules,
      [{ kind: "rule", rule: rules.chapters[0].sections[0].rules[1] }],
      "506.4b",
      references,
    )
    expect(rows[0].exact).toBe(true)
  })
})
