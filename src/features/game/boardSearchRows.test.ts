import { boardSearchRows, type BoardSearchHit } from "./boardSearchRows"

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
    { screen: "settings", label: "Settings" },
  ] as const,
}

const search = (query: string, scope: Parameters<typeof boardSearchRows>[0]["scope"] = "all") =>
  boardSearchRows({ ...sources, query, scope })

describe("boardSearchRows", () => {
  it("mixes two of each source in the open search, at most five rows", () => {
    expect(search("s").map(({ tag, title }) => `${tag} ${title}`)).toEqual([
      "card Sol Ring",
      "card Solemn Simulacrum",
      "rule 702.19",
      "rule 903.10a",
      "deck Atraxa, Praetors' Voice",
    ])
  })

  it("narrows to one source per scope, up to five of it", () => {
    expect(search("s", "cards").map((row) => row.tag)).toEqual(["card", "card", "card"])
    expect(search("s", "rules").map((row) => row.tag)).toEqual(["rule", "rule", "rule"])
  })

  it("matches decks by any part of their name and screens by how they start", () => {
    const only = (query: string) =>
      boardSearchRows({ ...sources, cards: [], rules: [], query, scope: "all" }).map(
        (row) => row.target,
      )
    expect(only("tome")).toEqual([{ kind: "deck" }])
    expect(only("hist")).toEqual([{ kind: "screen", screen: "history" }])
  })

  it("offers to join a six-letter code, unless it starts a card's name", () => {
    expect(search("jsa7pu")[0]).toMatchObject({
      tag: "game",
      title: "Join JSA7PU",
      target: { kind: "join", code: "JSA7PU" },
    })
    expect(search("soltar").some((row) => row.target?.kind === "join")).toBe(false)
    expect(search("soltar", "join")[0].target).toEqual({ kind: "join", code: "SOLTAR" })
  })

  it("hints at a code in an empty or non-code Join scope", () => {
    for (const query of ["", "sol"]) {
      const [row, ...rest] = search(query, "join")
      expect(rest).toEqual([])
      expect(row.target).toBeUndefined()
      expect(row.title).toContain("Six letters")
    }
  })

  it("shows nothing before typing, except a rules link in the Rules scope", () => {
    expect(search("")).toEqual([])
    expect(search(" ", "cards")).toEqual([])
    expect(search("", "rules").map((row) => row.key)).toEqual(["rule:702.19"])
  })

  it("says when nothing matched, and offers Rules in the Rules scope", () => {
    const nothing = (scope: "all" | "rules") =>
      boardSearchRows({ ...sources, cards: [], rules: [], query: "zzz", scope })[0]
    expect(nothing("all")).toMatchObject({ key: "nothing" })
    expect(nothing("all").target).toBeUndefined()
    expect(nothing("rules")).toMatchObject({ key: "nothing", target: { kind: "rule" } })
  })
})
