import {
  compareBoardReports,
  evaluateBoardCase,
  filterBoardReport,
  summarizeBoardSuite,
  type BoardPracticeReport,
} from "../scripts/board-search-eval"
import type { BoardSearchRow } from "../src/features/game/boardSearchRows"
import { RULE_PREVIEW_CHARS } from "../src/features/rules/comprehensiveRules"

function cardRow(name: string, detail: string, isTextExcerpt = false): BoardSearchRow {
  return {
    key: `card:${name}`,
    tag: "card",
    title: name,
    detail,
    detailLines: isTextExcerpt ? 2 : undefined,
    target: {
      kind: "card",
      card: { cardId: name, name, typeLine: "Enchantment" },
    },
  }
}

function ruleRow(ruleId: string, text: string): BoardSearchRow {
  return {
    key: `rule:${ruleId}`,
    tag: "rule",
    title: ruleId,
    value: ruleId,
    detail: text,
    detailSegments: [{ text, matched: false }],
    target: { kind: "rule", ruleId },
  }
}

describe("board-search-eval harness", () => {
  it("separates final rank, intermediate prefix drops, and card text-excerpt evidence", () => {
    const entry = { query: "double tokens", cards: ["Doubling Season"] }
    const result = evaluateBoardCase(
      entry,
      "cards",
      (query) => {
        if (query === "double t" || query === "double to")
          return [cardRow("Double Take", "Instant")]
        return [
          cardRow(
            "Doubling Season",
            "If an effect would create one or more tokens under your control, it creates twice that many.",
            true,
          ),
        ]
      },
      (row) => row.target?.kind === "card" && row.target.card.name === "Doubling Season",
    )

    expect(result.finalRank).toBe(1)
    expect(result.isFirst).toBe(true)
    expect(result.inTop3).toBe(true)
    expect(result.prefixSurvival.firstTop3Query).toBe("do")
    expect(result.prefixSurvival.staysAfterFirstTop3).toBe(false)
    expect(result.prefixSurvival.droppedAfterFirst).toEqual(["double t", "double to"])
    expect(result.excerpt.hasTextExcerpt).toBe(true)
    expect(result.excerpt.emittedText).toContain("twice that many")
  })

  it("checks emitted rule decisive clause against RULE_PREVIEW_CHARS without conflating with rank", () => {
    const clause = "doesn’t remove it from combat"
    const entry = {
      query: "blocker tapped by attacker",
      rules: ["506.4b"],
      excerpt: clause,
    }
    const shortPreview = `Tapping a blocker ${clause}.`
    const longPreview = `${"x".repeat(RULE_PREVIEW_CHARS)} ${clause}.`

    const withinWindow = evaluateBoardCase(
      entry,
      "rules",
      () => [ruleRow("506.4b", shortPreview)],
      (row) => row.target?.kind === "rule" && row.target.ruleId === "506.4b",
    )
    expect(withinWindow.finalRank).toBe(1)
    expect(withinWindow.excerpt.clauseInWindow).toBe(true)
    expect(withinWindow.excerpt.matchedKey).toBe("rule:506.4b")

    const pastWindow = evaluateBoardCase(
      entry,
      "rules",
      () => [ruleRow("506.4b", longPreview)],
      (row) => row.target?.kind === "rule" && row.target.ruleId === "506.4b",
    )
    expect(pastWindow.finalRank).toBe(1)
    expect(pastWindow.excerpt.clauseInWindow).toBe(false)
  })

  it("catches deliberate regressions across finalRank, prefixSurvival, and excerpt dimensions", () => {
    const clause = "doesn’t remove it from combat"
    const baseCard = evaluateBoardCase(
      { query: "double tokens", cards: ["Doubling Season"] },
      "cards",
      () => [cardRow("Doubling Season", "Creates twice that many tokens.", true)],
      (row) => row.target?.kind === "card" && row.target.card.name === "Doubling Season",
    )
    const baseRule = evaluateBoardCase(
      { query: "blocker tapped by attacker", rules: ["506.4b"], excerpt: clause },
      "rules",
      () => [ruleRow("506.4b", `Tapping a blocker ${clause}.`)],
      (row) => row.target?.kind === "rule" && row.target.ruleId === "506.4b",
    )
    const baseline: BoardPracticeReport = {
      previewChars: RULE_PREVIEW_CHARS,
      suites: [
        summarizeBoardSuite("cards", "cards", [baseCard]),
        summarizeBoardSuite("rules", "rules", [baseRule]),
      ],
    }

    const regressedCard = evaluateBoardCase(
      { query: "double tokens", cards: ["Doubling Season"] },
      "cards",
      (query) =>
        query === "double tokens"
          ? [cardRow("Unrelated", "Sorcery")]
          : [cardRow("Doubling Season", "Creates twice that many tokens.", true)],
      (row) => row.target?.kind === "card" && row.target.card.name === "Doubling Season",
    )
    const regressedRule = evaluateBoardCase(
      { query: "blocker tapped by attacker", rules: ["506.4b"], excerpt: clause },
      "rules",
      () => [ruleRow("506.4b", `${"x".repeat(RULE_PREVIEW_CHARS)} ${clause}.`)],
      (row) => row.target?.kind === "rule" && row.target.ruleId === "506.4b",
    )
    const regressed: BoardPracticeReport = {
      previewChars: RULE_PREVIEW_CHARS,
      suites: [
        summarizeBoardSuite("cards", "cards", [regressedCard]),
        summarizeBoardSuite("rules", "rules", [regressedRule]),
      ],
    }

    const { regressions, improvements, compared } = compareBoardReports(baseline, regressed)
    expect(compared).toBe(2)
    expect(improvements).toEqual([])
    expect(regressions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          suite: "cards/cards",
          query: "double tokens",
          dimension: "finalRank",
        }),
        expect.objectContaining({
          suite: "cards/cards",
          query: "double tokens",
          dimension: "prefixSurvival",
        }),
        expect.objectContaining({
          suite: "cards/cards",
          query: "double tokens",
          dimension: "excerpt",
        }),
        expect.objectContaining({
          suite: "rules/rules",
          query: "blocker tapped by attacker",
          dimension: "excerpt",
        }),
      ]),
    )
  })

  it("catches #2 -> #3 rank drops, card text-excerpt fallback to type line, and empty/missing baseline comparisons", () => {
    const baseRank2 = evaluateBoardCase(
      { query: "double tokens", cards: ["Doubling Season"] },
      "cards",
      () => [
        cardRow("Other Card", "Sorcery"),
        cardRow("Doubling Season", "Creates twice that many tokens.", true),
      ],
      (row) => row.target?.kind === "card" && row.target.card.name === "Doubling Season",
    )
    const baseline: BoardPracticeReport = {
      previewChars: RULE_PREVIEW_CHARS,
      suites: [summarizeBoardSuite("cards", "cards", [baseRank2])],
    }

    const droppedTo3AndTypeLine = evaluateBoardCase(
      { query: "double tokens", cards: ["Doubling Season"] },
      "cards",
      () => [
        cardRow("Other Card", "Sorcery"),
        cardRow("Second Card", "Instant"),
        cardRow("Doubling Season", "Enchantment", false),
      ],
      (row) => row.target?.kind === "card" && row.target.card.name === "Doubling Season",
    )
    const current: BoardPracticeReport = {
      previewChars: RULE_PREVIEW_CHARS,
      suites: [summarizeBoardSuite("cards", "cards", [droppedTo3AndTypeLine])],
    }

    const { regressions } = compareBoardReports(baseline, current)
    expect(regressions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          suite: "cards/cards",
          query: "double tokens",
          dimension: "finalRank",
        }),
        expect.objectContaining({
          suite: "cards/cards",
          query: "double tokens",
          dimension: "excerpt",
        }),
      ]),
    )

    const emptyComparison = compareBoardReports(baseline, {
      previewChars: RULE_PREVIEW_CHARS,
      suites: [],
    })
    expect(emptyComparison.compared).toBe(0)
    expect(emptyComparison.regressions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ suite: "cards/cards", query: "*" }),
        expect.objectContaining({ suite: "*", query: "*" }),
      ]),
    )
  })

  it("requires every filtered baseline case and flags changed expected clauses as incomparable", () => {
    const firstRule = evaluateBoardCase(
      {
        query: "blocker tapped by attacker",
        rules: ["506.4b"],
        excerpt: "doesn’t remove it from combat",
      },
      "rules",
      () => [ruleRow("506.4b", "Tapping a blocker doesn’t remove it from combat.")],
      (row) => row.target?.kind === "rule" && row.target.ruleId === "506.4b",
    )
    const secondRule = evaluateBoardCase(
      {
        query: "tapped creature block",
        rules: ["506.4b"],
        excerpt: "doesn’t remove it from combat",
      },
      "rules",
      () => [ruleRow("506.4b", "Tapping a blocker doesn’t remove it from combat.")],
      (row) => row.target?.kind === "rule" && row.target.ruleId === "506.4b",
    )
    const baseline: BoardPracticeReport = {
      previewChars: RULE_PREVIEW_CHARS,
      suites: [summarizeBoardSuite("rules", "rules", [firstRule, secondRule])],
    }

    const changedClause = evaluateBoardCase(
      {
        query: "blocker tapped by attacker",
        rules: ["506.4b"],
        excerpt: "Tapping a blocker",
      },
      "rules",
      () => [ruleRow("506.4b", "Tapping a blocker is still in combat.")],
      (row) => row.target?.kind === "rule" && row.target.ruleId === "506.4b",
    )
    const current: BoardPracticeReport = {
      previewChars: RULE_PREVIEW_CHARS,
      suites: [summarizeBoardSuite("rules", "rules", [changedClause])],
    }

    const { regressions } = compareBoardReports(filterBoardReport(baseline, "tapped"), current)
    expect(regressions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          suite: "rules/rules",
          query: "tapped creature block",
          dimension: "finalRank",
        }),
        expect.objectContaining({
          suite: "rules/rules",
          query: "blocker tapped by attacker",
          dimension: "excerpt",
        }),
      ]),
    )
  })
})
