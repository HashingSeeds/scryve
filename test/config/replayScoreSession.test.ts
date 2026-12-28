import { scoreSession, type LabeledCard } from "../../scripts/replay/scoreSession"
import type { SessionOutcome } from "../../scripts/replay/session"

const add = (name: string, finish = "nonfoil"): SessionOutcome["adds"][number] => ({
  id: 0,
  at: 0,
  name,
  setCode: "FDN",
  collectorNumber: "222",
  finish,
  language: "en",
  card: "confirmed",
  printing: "confirmed",
  upgrades: 0,
})
const outcome = (...adds: SessionOutcome["adds"]): SessionOutcome => ({
  session: "scan",
  profile: "magic",
  adds,
  frames: [],
})
const card = (name: string, finish = "nonfoil"): LabeledCard => ({
  name,
  set: "fdn",
  number: "222",
  finish,
  language: "en",
  confirmed: true,
})

describe("session scoring", () => {
  it("pairs the surviving copy by finish when the other copy was missed", () => {
    const cards = [card("Ghalta"), card("Ghalta", "foil"), card("Forest")]
    const score = scoreSession({ id: "scan", cards }, outcome(add("Ghalta", "foil"), add("Forest")))
    expect(score.found).toBe(2)
    expect(score.missed).toEqual(["Ghalta"])
    expect(score.fields.finish).toEqual({ right: 2, known: 2, wrong: [] })
  })

  it("reports a missed foil as a wrong finish, not a wrong card", () => {
    const score = scoreSession(
      { id: "scan", cards: [card("Piper", "foil")] },
      outcome(add("Piper")),
    )
    expect(score.found).toBe(1)
    expect(score.fields.finish.wrong).toEqual(["Piper: nonfoil, should be foil"])
  })

  it("finds the most cards before it prefers matching printings", () => {
    const wrong = { set: "xxx", number: "1", finish: "foil", language: "ja" }
    const cards = [
      { ...card("A"), ...wrong },
      { ...card("B"), ...wrong },
      { ...card("C"), ...wrong },
      card("A"),
      card("B"),
    ]
    const score = scoreSession({ id: "scan", cards }, outcome(add("A"), add("B"), add("C")))
    expect(score.found).toBe(3)
  })

  it("does not let a draft copy take the add of a confirmed card", () => {
    const cards = [{ ...card("Piper"), confirmed: false }, card("Piper", "foil")]
    const score = scoreSession({ id: "scan", cards }, outcome(add("Piper")))
    expect(score.missed).toEqual([])
  })

  it("never scores a draft label or calls an add extra while drafts remain", () => {
    const cards = [card("Piper"), { ...card("Draft"), confirmed: false }]
    const score = scoreSession({ id: "scan", cards }, outcome(add("Piper"), add("Other")))
    expect(score.cards).toBe(1)
    expect(score.missed).toEqual([])
    expect(score.extra).toBeUndefined()
  })
})
