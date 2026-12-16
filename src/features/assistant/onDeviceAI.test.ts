import type { ComprehensiveRules } from "@/features/rules/comprehensiveRules"

import {
  answerRulesQuestion,
  assistantMessages,
  citedRuleMatches,
  gatherContext,
  runHeldoutEval,
} from "./onDeviceAI"

const rules: ComprehensiveRules = {
  chapters: [
    {
      id: "4",
      title: "Cards",
      sections: [
        {
          id: "404",
          title: "Graveyard",
          rules: [
            {
              id: "404.3",
              text: "Cards are discarded together and leave in the order they were discarded.",
              examples: [],
            },
            {
              id: "404.3a",
              text: "Graveyard ordering may matter for some older cards.",
              examples: [],
            },
          ],
        },
        {
          id: "701",
          title: "Turn-Based Actions",
          rules: [
            { id: "701.1", text: "Most actions are keywords like draw or scry.", examples: [] },
          ],
        },
      ],
    },
  ],
  glossary: [
    { term: "discard", text: "To move a card from the hand to the graveyard.", ruleId: "701.1" },
  ],
  notice: [],
  references: /\b\d{3}\.\d{1,3}[a-z]?\b/g,
}

describe("gatherContext", () => {
  it("collects ranked rule ids into one block", () => {
    const context = gatherContext({ rules, question: "order of cards discarded together" })
    expect(context.ruleIds).toContain("404.3")
    expect(context.contextBlock).toContain("404.3 Cards are discarded together")
  })

  it("includes glossary terms when the question names one", () => {
    const context = gatherContext({ rules, question: "discard" })
    expect(context.contextBlock).toContain("discard: To move a card")
  })

  it("stops at the character budget", () => {
    const context = gatherContext({ rules, question: "discard", budgetChars: 60 })
    expect(context.contextBlock.length).toBeLessThanOrEqual(60)
  })

  it("skips rules whose text did not fit from the id list", () => {
    const context = gatherContext({ rules, question: "discard", budgetChars: 90 })
    for (const id of context.ruleIds) {
      expect(context.contextBlock).toContain(`${id} `)
    }
  })
})

describe("assistantMessages", () => {
  it("puts the system prompt first and the question last", () => {
    const [system, user] = assistantMessages({
      question: "do cards leave the graveyard in order?",
      context: { ruleIds: ["404.3"], contextBlock: "404.3 rules text" },
    })
    expect(system.role).toBe("system")
    expect(system.content).toContain("citing the rule numbers")
    expect(user.content).toContain("404.3 rules text")
    expect(user.content.endsWith("Question: do cards leave the graveyard in order?")).toBe(true)
  })
})

describe("citedRuleMatches", () => {
  it("accepts the base rule, its subrule, and an exact match", () => {
    expect(citedRuleMatches("404.3", "404.3")).toBe(true)
    expect(citedRuleMatches("404.3", "404.3a")).toBe(true)
    expect(citedRuleMatches("404.3a", "404.3")).toBe(true)
    expect(citedRuleMatches("404.3", "405.3")).toBe(false)
    expect(citedRuleMatches("404.3", "404.30")).toBe(false)
  })
})

describe("answerRulesQuestion", () => {
  it("passes the assembled messages and reports latency and citations", async () => {
    let seen: unknown
    const result = await answerRulesQuestion({
      rules,
      question: "order of cards discarded together",
      complete: async (messages) => {
        seen = messages
        return "They leave together per 404.3."
      },
    })
    expect(seen).toBeDefined()
    expect(result.ruleIds).toContain("404.3")
    expect(result.citations).toEqual(["404.3"])
    expect(result.latencyMs).toBeGreaterThanOrEqual(0)
  })
})

describe("runHeldoutEval", () => {
  it("scores retrieval hits and answer citations", async () => {
    const rows = await runHeldoutEval({
      queries: [
        { query: "order of cards discarded together", rules: ["404.3"] },
        { query: "what is scry", rules: ["701.1"] },
      ],
      ask: async (question) => {
        const { gatherContext } = await import("./onDeviceAI")
        const context = gatherContext({ rules, question })
        return {
          answer: question.startsWith("what")
            ? "Keywords like scry are covered above."
            : "404.3a covers it.",
          ruleIds: context.ruleIds,
          citations: question.startsWith("what") ? [] : ["404.3a"],
          latencyMs: 5,
        }
      },
    })
    expect(rows[0]).toMatchObject({ retrievalHit: true, cited: true })
    expect(rows[1]).toMatchObject({ retrievalHit: true, cited: false })
  })
})
