import { findRules, searchRules } from "./comprehensiveRules"
import { GAME_RULES } from "./rulesCatalog"
import { downloadRules, loadStoredRules } from "./rulesSource"

const BUNDLED_SYSTEMS = ["pokemon", "ygo", "lorcana"] as const

describe("bundled quick reference rules", () => {
  it("keeps Riftbound as a link-out system while bundling Pokemon, Yu-Gi-Oh!, and Lorcana", () => {
    expect(GAME_RULES.riftbound.kind).toBe("link")
    for (const system of BUNDLED_SYSTEMS) {
      expect(GAME_RULES[system].kind).toBe("text")
      expect(GAME_RULES[system].format).toBe("bundled")
    }
  })

  it.each(BUNDLED_SYSTEMS)(
    "gives %s valid chapters, headings, notices, and glossary links",
    (system) => {
      const source = GAME_RULES[system]
      const rules = source.bundled()
      expect(rules.chapters.length).toBeGreaterThanOrEqual(3)
      expect(rules.glossary.length).toBeGreaterThanOrEqual(15)
      expect(rules.notice.length).toBeGreaterThanOrEqual(1)

      for (const chapter of rules.chapters) {
        for (const section of chapter.sections) {
          expect(section.rules.length).toBeGreaterThan(0)
          expect(findRules(rules, section.id)?.rules.length).toBe(section.rules.length)
        }
      }

      for (const entry of rules.glossary) {
        expect(entry.ruleId).toBeDefined()
        expect(findRules(rules, entry.ruleId!)).toBeDefined()
      }

      for (const slangWord of Object.keys(rules.slang ?? {})) {
        expect(searchRules(rules, slangWord).length).toBeGreaterThan(0)
      }
    },
  )

  it("loads bundled quick references immediately offline without touching fetch", async () => {
    const fetchSpy = jest.spyOn(globalThis, "fetch")
    for (const system of BUNDLED_SYSTEMS) {
      const source = GAME_RULES[system]
      const loaded = loadStoredRules(source)
      expect(loaded?.rules).toBe(source.bundled())
      await expect(downloadRules(source)).resolves.toBe(source.bundled())
    }
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })

  it("finds real gameplay queries and slang across all three quick references", () => {
    const targetId = (hit: ReturnType<typeof searchRules>[number] | undefined) =>
      hit?.kind === "term" ? hit.entry.ruleId : hit?.rule.id

    expect(targetId(searchRules(GAME_RULES.pokemon.bundled(), "checkup")[0])).toMatch(/^2\.3/)
    expect(targetId(searchRules(GAME_RULES.pokemon.bundled(), "ko")[0])).toMatch(/^3\.2/)
    expect(targetId(searchRules(GAME_RULES.ygo.bundled(), "segoc")[0])).toMatch(/^4\.3/)
    expect(targetId(searchRules(GAME_RULES.ygo.bundled(), "gy")[0])).toMatch(/^1\.1/)
    expect(targetId(searchRules(GAME_RULES.lorcana.bundled(), "ward")[0])).toMatch(/^4\.11/)
    expect(targetId(searchRules(GAME_RULES.lorcana.bundled(), "summoning sickness")[0])).toMatch(
      /^3\.1/,
    )
  })

  it("resolves parameterized card keywords for CardFocusDialog", () => {
    const lorcana = GAME_RULES.lorcana
    const rules = lorcana.bundled()
    expect(lorcana.keyword(rules, "Challenger +2")).toMatchObject({
      id: "4.2",
      definition: expect.stringContaining("+N Strength"),
    })
    expect(lorcana.keyword(rules, "Shift 5")).toMatchObject({
      id: "4.7",
      definition: expect.stringContaining("Shift cost"),
    })
    expect(lorcana.keyword(rules, "Resist +1")).toMatchObject({
      id: "4.5",
      definition: expect.stringContaining("Reduces all damage"),
    })
    expect(lorcana.keyword(rules, "Ward")).toMatchObject({
      id: "4.11",
      definition: expect.stringContaining("cannot choose"),
    })
  })
})
