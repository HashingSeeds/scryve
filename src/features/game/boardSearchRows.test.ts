import { boardSearchRows, type BoardSearchHit, type BoardSearchTab } from "./boardSearchRows"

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
          { screen: "host", label: "Host connected game" },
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
})
