import type { PhotoDecision } from "../../scripts/replay/match"
import {
  renderBenchmark,
  summarize,
  summarizeBenchmark,
  type BenchmarkMetadata,
} from "../../scripts/replay/score"

function decision(
  overrides: Partial<PhotoDecision> & Pick<PhotoDecision, "image" | "profile">,
): PhotoDecision {
  return {
    mode: "raw",
    catalog: "present",
    decision: "candidate",
    identity: "none",
    printing: "none",
    ...overrides,
  }
}

function bucket(
  summary: ReturnType<typeof summarizeBenchmark>,
  game: string,
  difficulty: "standard" | "hard",
) {
  return [...summary.rows.values()].find(
    (row) => row.game === game && row.difficulty === difficulty,
  )?.bucket
}

const scoringDecisions: PhotoDecision[] = [
  decision({
    image: "a",
    profile: "magic",
    outlined: true,
    decision: "accept",
    identity: "confirmed",
    printing: "confirmed",
    name: "Alpha",
    collectorNumber: "001",
  }),
  decision({
    image: "b",
    profile: "magic",
    decision: "accept",
    identity: "confirmed",
    printing: "confirmed",
    name: "Other",
    collectorNumber: "999",
  }),
  decision({
    image: "c",
    profile: "pokemon_tcg",
    outlined: false,
    decision: "candidate",
    vote: "eligible",
    identity: "confirmed",
    printing: "ambiguous",
    name: "Gamma",
  }),
  decision({ image: "d", profile: "pokemon_tcg", outlined: false, decision: "no_detection" }),
  decision({ image: "e", profile: "magic", decision: "accept", name: "Alpha" }),
  decision({ image: "f", profile: "magic" }),
  decision({ image: "g", profile: "magic" }),
  decision({ image: "h", profile: "magic", decision: "accept", name: "Page Card" }),
  decision({ image: "i", profile: "magic", decision: "accept", name: "Held" }),
  decision({ image: "j", profile: "magic", catalog: "missing" }),
  decision({
    image: "k",
    profile: "magic",
    decision: "accept",
    identity: "confirmed",
    printing: "confirmed",
    name: "Kappa",
    collectorNumber: "777",
  }),
  decision({ image: "l", profile: "magic", decision: "accept", name: "Lambda" }),
]

const scoringTruth = {
  a: { game: "mtg", name: "Alpha", code: "001" },
  b: { game: "mtg", name: "Beta", code: "999" },
  c: { game: "pokemon", name: "Gamma" },
  d: { game: "pokemon", name: "Delta" },
  e: { game: "mtg", name: "Alpha" },
  h: { game: "mtg", name: "Page Card", page: true },
  i: { game: "mtg", name: "Held" },
  j: { game: "mtg", name: "Iota" },
  k: { game: "ygo", name: "Kappa", code: "777" },
  l: { game: "mtg", name: "Lambda" },
}

const scoringMetadata: BenchmarkMetadata = {
  a: { difficulty: "standard", split: "practice", group: "card-a" },
  b: { difficulty: "hard", split: "practice", group: "card-b" },
  c: { difficulty: "standard", split: "practice", group: "card-c" },
  d: { difficulty: "hard", split: "practice", group: "card-d" },
  e: { difficulty: "expert", split: "practice", group: "card-e" },
  f: { difficulty: "standard", split: "staging", group: "card-f" },
  g: { difficulty: "standard", split: "practice", group: "card-g" },
  h: { difficulty: "standard", split: "practice", group: "card-h" },
  i: { difficulty: "standard", split: "held-out", group: "card-i" },
  j: { difficulty: "standard", split: "practice", group: "card-j" },
  k: { difficulty: "standard", split: "practice", group: "card-k" },
  l: { difficulty: "standard", split: "practice", group: " " },
}

describe("benchmark scoring", () => {
  it("keeps one capture group together in one split", () => {
    const summary = summarizeBenchmark(
      [
        decision({ image: "a", profile: "magic", decision: "accept", name: "Alpha" }),
        decision({ image: "b", profile: "yugioh", decision: "accept", name: "Beta" }),
      ],
      { a: { game: "mtg", name: "Alpha" }, b: { game: "ygo", name: "Beta" } },
      undefined,
      {
        a: { difficulty: "standard", split: "practice", group: "session-1" },
        b: { difficulty: "hard", split: "practice", group: "session-1" },
      },
    )
    expect(bucket(summary, "mtg", "standard")?.cases).toBe(1)
    expect(bucket(summary, "ygo", "hard")?.cases).toBe(1)
  })

  it("rejects a capture group that spans both splits", () => {
    expect(() =>
      summarizeBenchmark([], undefined, undefined, {
        a: { difficulty: "standard", split: "practice", group: "same-card" },
        b: { difficulty: "hard", split: "held-out", group: "same-card" },
      }),
    ).toThrow("capture group spans the practice and held-out splits")
  })

  it("rejects an unknown profile instead of printing it", () => {
    expect(() =>
      summarizeBenchmark(
        [
          decision({
            image: "x",
            profile: "private-photo.jpg" as PhotoDecision["profile"],
          }),
        ],
        undefined,
        undefined,
        { x: { difficulty: "standard", split: "held-out", group: "x" } },
        "held-out",
      ),
    ).toThrow("unsupported scan profile")
  })

  it("scores per game and difficulty, defaults to practice, and leaves unknown labels unscored", () => {
    const summary = summarizeBenchmark(scoringDecisions, scoringTruth, undefined, scoringMetadata)

    expect(bucket(summary, "mtg", "standard")).toMatchObject({
      cases: 2,
      outlined: 1,
      outlineKnown: 1,
      acceptCorrect: 1,
      acceptWrong: 1,
      abstain: 0,
      printingSupported: 1,
      printingConfirmedCorrect: 1,
      printingConfirmedWrong: 0,
    })
    expect(bucket(summary, "mtg", "hard")).toMatchObject({
      cases: 1,
      outlined: 0,
      outlineKnown: 0,
      acceptCorrect: 0,
      acceptWrong: 1,
      printingSupported: 1,
      printingConfirmedWrong: 1,
    })
    expect(bucket(summary, "pokemon", "standard")).toMatchObject({
      cases: 1,
      outlined: 0,
      outlineKnown: 1,
      abstain: 1,
      printingSupported: 0,
    })
    expect(bucket(summary, "pokemon", "hard")).toMatchObject({
      cases: 1,
      outlined: 0,
      outlineKnown: 1,
      abstain: 1,
    })
    expect(summary.unscored).toEqual({
      "no metadata": 0,
      "unknown split": 1,
      "unknown group": 1,
      "unknown difficulty": 1,
      "unlabeled": 1,
      "missing catalog": 1,
      "page": 1,
    })
  })

  it("counts a true outline apart from the decision, and leaves legacy rows unknown", () => {
    const summary = summarizeBenchmark(
      [
        decision({
          image: "full-frame-no-corners",
          profile: "magic",
          outlined: false,
          decision: "candidate",
          vote: "eligible",
          name: "No Corners",
        }),
        decision({
          image: "outlined-unreadable",
          profile: "magic",
          outlined: true,
          decision: "candidate",
          reason: "no name or collector read",
        }),
        decision({ image: "legacy-unknown", profile: "magic", decision: "accept", name: "Legacy" }),
      ],
      {
        "full-frame-no-corners": { game: "mtg", name: "No Corners" },
        "outlined-unreadable": { game: "mtg", name: "Outlined" },
        "legacy-unknown": { game: "mtg", name: "Legacy" },
      },
      undefined,
      {
        "full-frame-no-corners": { difficulty: "standard", split: "practice", group: "n" },
        "outlined-unreadable": { difficulty: "standard", split: "practice", group: "o" },
        "legacy-unknown": { difficulty: "standard", split: "practice", group: "p" },
      },
    )
    expect(bucket(summary, "mtg", "standard")).toMatchObject({
      cases: 3,
      outlined: 1,
      outlineKnown: 2,
      acceptCorrect: 1,
      abstain: 2,
    })
  })

  it("renders held-out results as aggregates without cases", () => {
    const sha = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    const summary = summarizeBenchmark(
      [
        decision({
          image: sha,
          profile: "magic",
          outlined: true,
          decision: "accept",
          identity: "confirmed",
          printing: "confirmed",
          name: "Secret Card",
          collectorNumber: "SEC-1",
        }),
      ],
      { [sha]: { game: "mtg", name: "Secret Card", code: "SEC-1" } },
      new Map([[sha, "secret-photo.jpg"]]),
      { [sha]: { difficulty: "hard", split: "held-out", group: "secret" } },
      "held-out",
    )
    const report = renderBenchmark(summary)
    expect(report).toContain("(held-out)")
    expect(report).toContain("| mtg | hard | 1 | 1 | 1 | 1 | 0 | 0 | 1 | 1 | 0 |")
    expect(report).not.toContain(sha)
    expect(report).not.toContain("secret-photo.jpg")
    expect(report).not.toContain("Secret Card")
    expect(report).not.toContain("SEC-1")
  })

  it("keeps the existing report when no metadata is supplied", () => {
    const result = summarize(
      [decision({ image: "a", profile: "magic", decision: "accept", name: "Alpha" })],
      { a: { game: "mtg", name: "Alpha" } },
    )
    expect(result.perGame.get("mtg")?.accepted).toBe(1)
    expect(result.wrongAccepts).toHaveLength(0)
  })
})
