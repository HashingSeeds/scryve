import {
  claimFirst,
  clearFirst,
  clearResult,
  diceSeatChips,
  diceSeatView,
  EMPTY_DICE,
  firstPlayerSeat,
  MAX_ROLL_HISTORY,
  offerChoice,
  pickFirst,
  rerollTies,
  rollForSeat,
  rollHistoryForSeat,
  rollOffAnnouncement,
  rollValueShortLabel,
  settleFirst,
  settleResult,
  startFlip,
  startRollOff,
  systemDice,
} from "./dice"
import { asPlayerId } from "./domain"

const [ada, grace, kat] = ["p1", "p2", "p3"].map(asPlayerId)
const players = [
  { id: ada, name: "Ada" },
  { id: grace, name: "Grace" },
  { id: kat, name: "Katherine" },
]

const magic = systemDice("mtg")
const ygo = systemDice("ygo")

function d20s(...values: number[]) {
  const queue = values.map((value) => (value - 1) / 20)
  return () => queue.shift() ?? 0
}

describe("dice roll-off", () => {
  it("hands the highest roll the first turn, blooming on every seat and settling into one chip", () => {
    const state = startRollOff(EMPTY_DICE, [ada, grace, kat], magic, d20s(7, 18, 3))
    expect(diceSeatView(state, grace)).toEqual({
      kind: "rolloff",
      die: "d20",
      value: 18,
      attempt: 1,
      status: "won",
    })
    expect(diceSeatView(state, ada)).toMatchObject({ value: 7, status: "lost" })
    expect(rollOffAnnouncement(state.first, players)).toBe("Grace rolled 18, goes first")
    expect(firstPlayerSeat(state)).toBe(grace)

    const settled = settleFirst(state)
    expect(diceSeatView(settled, grace)).toBeUndefined()
    expect(diceSeatChips(settled, grace)).toEqual([{ kind: "first" }])
    expect(diceSeatChips(settled, ada)).toEqual([])
    expect(clearFirst(settled).first).toBeNull()
  })

  it("re-rolls only the tied seats and leaves the rest out", () => {
    const tied = startRollOff(EMPTY_DICE, [ada, grace, kat], magic, d20s(18, 18, 3))
    expect(diceSeatView(tied, ada)).toMatchObject({ value: 18, attempt: 1, status: "tied" })
    expect(diceSeatView(tied, kat)).toMatchObject({ value: 3, attempt: 1, status: "out" })
    expect(rollOffAnnouncement(tied.first, players)).toBe("Tie at 18, Ada & Grace. Rolling again")
    expect(settleFirst(tied)).toBe(tied)
    expect(firstPlayerSeat(tied)).toBeUndefined()

    const settled = rerollTies(tied, d20s(2, 20))
    expect(diceSeatView(settled, ada)).toMatchObject({ value: 2, attempt: 2, status: "lost" })
    expect(diceSeatView(settled, grace)).toMatchObject({ value: 20, attempt: 2, status: "won" })
    expect(diceSeatView(settled, kat)).toEqual({ kind: "first", status: "lost" })
    expect(rerollTies(settled)).toBe(settled)
  })

  it("shows only the latest round's rolls once a tie is rerolled", () => {
    const tied = startRollOff(EMPTY_DICE, [ada, grace, kat], magic, d20s(18, 18, 17))
    const again = rerollTies(tied, d20s(9, 9))
    expect(diceSeatView(again, ada)).toMatchObject({ value: 9, attempt: 2, status: "tied" })
    expect(diceSeatView(again, kat)).toEqual({ kind: "first", status: "lost" })

    const decided = rerollTies(again, d20s(13, 2))
    expect(diceSeatView(decided, ada)).toMatchObject({ value: 13, status: "won" })
    expect(diceSeatView(decided, grace)).toMatchObject({ value: 2, status: "lost" })
    expect(diceSeatView(decided, kat)).toEqual({ kind: "first", status: "lost" })
  })

  it("rolls Yu-Gi-Oh!'s d6 for the roll-off and its tie rerolls", () => {
    expect(magic.die).toBe("d20")
    const top = () => 0.99
    const tied = startRollOff(EMPTY_DICE, [ada, grace], ygo, top)
    expect(diceSeatView(tied, ada)).toMatchObject({ die: "d6", value: 6, status: "tied" })
    expect(diceSeatView(rerollTies(tied, top), ada)).toMatchObject({ die: "d6", value: 6 })
  })

  it("lets the Yu-Gi-Oh! roll winner choose first or second instead of crowning them", () => {
    const rolls = [0.1, 0.9]
    const state = startRollOff(EMPTY_DICE, [ada, grace], ygo, () => rolls.shift() ?? 0)
    expect(diceSeatView(state, grace)).toMatchObject({ value: 6, status: "chooses" })
    expect(diceSeatView(state, ada)).toMatchObject({ value: 1, status: "lost" })
    expect(rollOffAnnouncement(state.first, players)).toBe("Grace rolled 6. Go first or second")
    expect(firstPlayerSeat(state)).toBeUndefined()

    const asked = settleFirst(state)
    expect(diceSeatView(asked, grace)).toEqual({ kind: "choice", reason: "roll" })
    expect(diceSeatView(asked, ada)).toEqual({ kind: "waiting" })
  })
})

describe("first-player choice", () => {
  it("flips a coin over every seat, then asks the winner on its own card and crowns the pick", () => {
    const flipping = startFlip(EMPTY_DICE, [ada, grace], () => 0.9)
    expect(diceSeatView(flipping, ada)).toEqual({ kind: "flip" })
    expect(firstPlayerSeat(flipping)).toBeUndefined()
    const asked = settleFirst(flipping)
    expect(asked).toEqual(offerChoice(EMPTY_DICE, grace, "flip"))
    expect(diceSeatView(asked, grace)).toEqual({ kind: "choice", reason: "flip" })
    expect(diceSeatView(asked, ada)).toEqual({ kind: "waiting" })
    expect(settleFirst(asked)).toBe(asked)

    const picked = pickFirst(asked, ada, "Grace chose second")
    expect(diceSeatView(picked, ada)).toEqual({
      kind: "first",
      status: "won",
      note: "Grace chose second",
    })
    expect(diceSeatView(picked, grace)).toEqual({ kind: "first", status: "lost" })
    expect(diceSeatChips(settleFirst(picked), ada)).toEqual([{ kind: "first" }])
  })

  it("lands a claimed seat straight in its chip, replacing any open choice", () => {
    const claimed = claimFirst(offerChoice(EMPTY_DICE, grace, "flip"), ada)
    expect(diceSeatView(claimed, ada)).toBeUndefined()
    expect(diceSeatView(claimed, grace)).toBeUndefined()
    expect(diceSeatChips(claimed, ada)).toEqual([{ kind: "first" }])
    expect(firstPlayerSeat(claimed)).toBe(ada)
  })
})

describe("dice per seat", () => {
  it("rolls for just the tapped seat", () => {
    const rolled = rollForSeat(EMPTY_DICE, ada, "d20", d20s(17))
    expect(rolled.roll).toEqual({ tool: "d20", value: 17 })
    expect(diceSeatView(rolled.state, ada)).toEqual({ kind: "roll", roll: rolled.roll, attempt: 1 })
    expect(diceSeatView(rolled.state, grace)).toBeUndefined()
  })

  it("settles a bloom into a chip that the next roll replaces and a tap clears", () => {
    const rolled = rollForSeat(EMPTY_DICE, grace, "coin", () => 0.7).state
    const chipped = settleResult(rolled, grace)
    expect(diceSeatView(chipped, grace)).toBeUndefined()
    expect(diceSeatChips(chipped, grace)).toEqual([
      {
        kind: "roll",
        roll: { tool: "coin", value: "Tails" },
        history: [{ tool: "coin", value: "Tails" }],
      },
    ])
    expect(settleResult(chipped, grace)).toBe(chipped)

    const again = rollForSeat(chipped, grace, "coin", () => 0.1).state
    expect(diceSeatView(again, grace)).toEqual({
      kind: "roll",
      roll: { tool: "coin", value: "Heads" },
      attempt: 2,
    })
    expect(rollHistoryForSeat(again, grace)).toEqual([
      { tool: "coin", value: "Heads" },
      { tool: "coin", value: "Tails" },
    ])
    expect(diceSeatChips(again, grace)).toEqual([])
    expect(diceSeatChips(clearResult(chipped, grace), grace)).toEqual([])
  })

  it("keeps a seat's roll chip beside its first-player chip", () => {
    const first = settleFirst(pickFirst(EMPTY_DICE, ada))
    const rolled = settleResult(rollForSeat(first, ada, "d20", d20s(9)).state, ada)
    expect(diceSeatChips(rolled, ada)).toEqual([
      { kind: "first" },
      { kind: "roll", roll: { tool: "d20", value: 9 }, history: [{ tool: "d20", value: 9 }] },
    ])
  })

  it("caps per-seat roll history, supports immediate settle, and formats short coin labels", () => {
    let state = EMPTY_DICE
    for (let i = 0; i < MAX_ROLL_HISTORY + 5; i += 1) {
      state = rollForSeat(state, ada, "coin", () => (i % 2 === 0 ? 0.1 : 0.9), {
        settle: true,
      }).state
    }
    expect(diceSeatView(state, ada)).toBeUndefined()
    expect(rollHistoryForSeat(state, ada)).toHaveLength(MAX_ROLL_HISTORY)
    expect(rollHistoryForSeat(state, ada)[0]).toEqual({ tool: "coin", value: "Heads" })
    expect(rollValueShortLabel({ tool: "coin", value: "Heads" })).toBe("H")
    expect(rollValueShortLabel({ tool: "coin", value: "Tails" })).toBe("T")
    expect(rollValueShortLabel({ tool: "d20", value: 17 })).toBe("17")
  })
})
