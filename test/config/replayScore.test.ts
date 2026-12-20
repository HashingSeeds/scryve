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
      "unknown language": 0,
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

describe("multilingual replay benchmark fixtures (synthetic)", () => {
  const syntheticDecisions: PhotoDecision[] = [
    decision({
      image: "ja-pika-1",
      profile: "pokemon_tcg",
      outlined: true,
      decision: "accept",
      identity: "confirmed",
      printing: "confirmed",
      name: "Pikachu",
      collectorNumber: "025/165",
      durationMs: 12.4,
    }),
    decision({
      image: "ja-charizard-hard",
      profile: "pokemon_tcg",
      outlined: true,
      decision: "candidate",
      vote: "blocked",
      identity: "none",
      printing: "none",
      durationMs: 18.6,
    }),
    decision({
      image: "zh-eevee-1",
      profile: "pokemon_tcg",
      outlined: true,
      decision: "accept",
      identity: "confirmed",
      printing: "confirmed",
      name: "Eevee",
      collectorNumber: "133/165",
      durationMs: 15.2,
    }),
    decision({
      image: "en-collision-energy",
      profile: "pokemon_tcg",
      outlined: true,
      decision: "candidate",
      vote: "eligible",
      identity: "confirmed",
      printing: "ambiguous",
      name: "R Energy",
      durationMs: 9.8,
    }),
    decision({
      image: "en-control-clean",
      profile: "pokemon_tcg",
      outlined: true,
      decision: "accept",
      identity: "confirmed",
      printing: "confirmed",
      name: "Salandit",
      collectorNumber: "139/197",
      durationMs: 8.1,
    }),
    decision({
      image: "bad-lang",
      profile: "pokemon_tcg",
      outlined: true,
      decision: "accept",
      name: "Leaked Card",
    }),
    decision({
      image: "ja-held-out-1",
      profile: "pokemon_tcg",
      outlined: true,
      decision: "accept",
      identity: "confirmed",
      printing: "confirmed",
      name: "Secret Japanese Card",
      collectorNumber: "JP-001",
      durationMs: 14.0,
    }),
  ]

  const syntheticTruth = {
    "ja-pika-1": { game: "pokemon", name: "Pikachu", code: "025/165" },
    "ja-charizard-hard": { game: "pokemon", name: "Charizard ex", code: "006/165" },
    "zh-eevee-1": { game: "pokemon", name: "Eevee", code: "133/165" },
    "en-collision-energy": { game: "pokemon", name: "Basic Fire Energy" },
    "en-control-clean": { game: "pokemon", name: "Salandit", code: "139/197" },
    "bad-lang": { game: "pokemon", name: "Leaked Card" },
    "ja-held-out-1": { game: "pokemon", name: "Secret Japanese Card", code: "JP-001" },
  }

  const syntheticMetadata: BenchmarkMetadata = {
    "ja-pika-1": { difficulty: "standard", split: "practice", group: "syn-ja-1", language: "ja" },
    "ja-charizard-hard": {
      difficulty: "hard",
      split: "practice",
      group: "syn-ja-2",
      language: "ja",
    },
    "zh-eevee-1": { difficulty: "standard", split: "practice", group: "syn-zh-1", language: "zh" },
    "en-collision-energy": {
      difficulty: "hard",
      split: "practice",
      group: "syn-en-collision-1",
      language: "en",
    },
    "en-control-clean": {
      difficulty: "standard",
      split: "practice",
      group: "syn-en-clean-1",
      language: "en",
    },
    "bad-lang": {
      difficulty: "standard",
      split: "practice",
      group: "syn-bad-lang",
      language: "secret-filename.jpg",
    },
    "ja-held-out-1": {
      difficulty: "standard",
      split: "held-out",
      group: "syn-ja-held-1",
      language: "ja",
    },
  }

  it("scores ja, zh, and en collision controls separately with false-add risk and timing", () => {
    const summary = summarizeBenchmark(
      syntheticDecisions,
      syntheticTruth,
      undefined,
      syntheticMetadata,
      "practice",
    )

    const findRow = (language: string, difficulty: "standard" | "hard") =>
      [...summary.rows.values()].find(
        (row) =>
          row.game === "pokemon" && row.language === language && row.difficulty === difficulty,
      )?.bucket

    expect(findRow("ja", "standard")).toMatchObject({
      cases: 1,
      acceptCorrect: 1,
      acceptWrong: 0,
      voteEligibleWrong: 0,
      printingConfirmedCorrect: 1,
      timedCases: 1,
      medianMs: 12.4,
      p95Ms: 12.4,
    })
    expect(findRow("ja", "hard")).toMatchObject({
      cases: 1,
      acceptCorrect: 0,
      abstain: 1,
      voteEligibleWrong: 0,
      medianMs: 18.6,
    })
    expect(findRow("zh", "standard")).toMatchObject({
      cases: 1,
      acceptCorrect: 1,
      printingConfirmedCorrect: 1,
      medianMs: 15.2,
    })
    expect(findRow("en", "hard")).toMatchObject({
      cases: 1,
      acceptCorrect: 0,
      abstain: 1,
      voteEligibleWrong: 1,
      medianMs: 9.8,
    })
    expect(findRow("en", "standard")).toMatchObject({
      cases: 1,
      acceptCorrect: 1,
      voteEligibleWrong: 0,
      printingConfirmedCorrect: 1,
      medianMs: 8.1,
    })
    expect(summary.unscored["unknown language"]).toBe(1)

    const report = renderBenchmark(summary)
    expect(report).toContain("| game | language | difficulty |")
    expect(report).toContain("vote-eligible wrong")
    expect(report).toContain("median ms")
    expect(report).not.toContain("secret-filename.jpg")
    expect(report).not.toContain("Secret Japanese Card")
  })

  it("keeps held-out multilingual reports aggregate-only without leaking labels", () => {
    const summary = summarizeBenchmark(
      syntheticDecisions,
      syntheticTruth,
      undefined,
      syntheticMetadata,
      "held-out",
    )
    const report = renderBenchmark(summary)
    expect(report).toContain("(held-out)")
    expect(report).toContain(
      "| pokemon | ja | standard | 1 | 1 | 1 | 1 | 0 | 0 | 1 | 1 | 0 | 14 | 14 |",
    )
    expect(report).not.toContain("ja-held-out-1")
    expect(report).not.toContain("Secret Japanese Card")
    expect(report).not.toContain("JP-001")
  })

  it("computes median accurately for even- and odd-sized timing buckets", () => {
    const summary = summarizeBenchmark(
      [
        decision({
          image: "e1",
          profile: "pokemon_tcg",
          decision: "accept",
          name: "A",
          durationMs: 10,
        }),
        decision({
          image: "e2",
          profile: "pokemon_tcg",
          decision: "accept",
          name: "B",
          durationMs: 20,
        }),
        decision({
          image: "o1",
          profile: "pokemon_tcg",
          decision: "accept",
          name: "C",
          durationMs: 10,
        }),
        decision({
          image: "o2",
          profile: "pokemon_tcg",
          decision: "accept",
          name: "D",
          durationMs: 20,
        }),
        decision({
          image: "o3",
          profile: "pokemon_tcg",
          decision: "accept",
          name: "E",
          durationMs: 40,
        }),
      ],
      {
        e1: { game: "pokemon", name: "A" },
        e2: { game: "pokemon", name: "B" },
        o1: { game: "pokemon", name: "C" },
        o2: { game: "pokemon", name: "D" },
        o3: { game: "pokemon", name: "E" },
      },
      undefined,
      {
        e1: { difficulty: "standard", split: "practice", group: "g1", language: "ja" },
        e2: { difficulty: "standard", split: "practice", group: "g2", language: "ja" },
        o1: { difficulty: "hard", split: "practice", group: "g3", language: "ja" },
        o2: { difficulty: "hard", split: "practice", group: "g4", language: "ja" },
        o3: { difficulty: "hard", split: "practice", group: "g5", language: "ja" },
      },
      "practice",
    )
    const even = [...summary.rows.values()].find((row) => row.difficulty === "standard")?.bucket
    const odd = [...summary.rows.values()].find((row) => row.difficulty === "hard")?.bucket
    expect(even?.medianMs).toBe(15)
    expect(even?.p95Ms).toBe(20)
    expect(odd?.medianMs).toBe(20)
    expect(odd?.p95Ms).toBe(40)
  })
})
