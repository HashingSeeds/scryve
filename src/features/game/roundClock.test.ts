import {
  addRoundBonusTurns,
  adjustRoundClock,
  callRoundTime,
  defaultRoundClockMinutes,
  isRoundClockSetup,
  pauseRoundClock,
  resumeRoundClock,
  roundClockAfterTurn,
  roundClockText,
  roundClockView,
  startRoundClock,
  stepRoundTurn,
} from "./roundClock"
import { SYSTEMS } from "../../../convex/lib/systems"

const MINUTE = 60_000
const fifty = startRoundClock({ mode: "countdown", minutes: 50 }, 0)

describe("round clock", () => {
  it("counts down from the minutes left and calls time at zero", () => {
    expect(roundClockText(roundClockView(fifty, "mtg", 12 * MINUTE + 48_500))).toBe("37:12")
    expect(roundClockView(fifty, "mtg", 50 * MINUTE)).toEqual({ kind: "time", turn: 0, turns: 5 })
  })

  it("holds its time while paused", () => {
    const paused = pauseRoundClock(fifty, 10 * MINUTE)
    expect(roundClockView(paused, "mtg", 40 * MINUTE)).toEqual({
      kind: "remaining",
      ms: 40 * MINUTE,
    })
    const resumed = resumeRoundClock(paused, 40 * MINUTE)
    expect(roundClockView(resumed, "mtg", 41 * MINUTE)).toEqual({
      kind: "remaining",
      ms: 39 * MINUTE,
    })
  })

  it("walks Magic's five end-of-round turns plus a Slow Play warning's two", () => {
    let clock = callRoundTime(adjustRoundClock(fifty, MINUTE), 20 * MINUTE)
    expect(roundClockText(roundClockView(clock, "mtg", 20 * MINUTE))).toBe("Finish turn")
    clock = stepRoundTurn(stepRoundTurn(clock, "mtg", 1), "mtg", 1)
    expect(roundClockText(roundClockView(clock, "mtg", 21 * MINUTE))).toBe("Turn 2 of 5")
    clock = addRoundBonusTurns(clock, SYSTEMS.mtg.roundClock.slowPlayTurns)
    expect(roundClockText(roundClockView(clock, "mtg", 21 * MINUTE))).toBe("Turn 2 of 7")
    for (let step = 0; step < 10; step++) clock = stepRoundTurn(clock, "mtg", 1)
    expect(roundClockText(roundClockView(clock, "mtg", 22 * MINUTE))).toBe("Turns done")
  })

  it("leaves finished extra turns finished when a pass past them is taken back", () => {
    let clock = callRoundTime(adjustRoundClock(fifty, MINUTE), 20 * MINUTE)
    for (let step = 0; step < 6; step++) clock = stepRoundTurn(clock, "mtg", 1)
    const passed = { kind: "turn.passed", playerId: "a", toPlayerId: "b" } as const
    clock = roundClockAfterTurn(clock, "mtg", passed, "late-pass")
    const undone = { kind: "turn.undone", playerId: "a", turnOperationId: "late-pass" } as const
    clock = roundClockAfterTurn(clock, "mtg", undone, "undo")
    expect(roundClockText(roundClockView(clock, "mtg", 22 * MINUTE))).toBe("Turns done")
  })

  it("resumes a paused clock when time is called", () => {
    const called = callRoundTime(pauseRoundClock(fifty, 10 * MINUTE), 20 * MINUTE)
    expect(called.pausedAt).toBeUndefined()
    expect(called.calledAtMs).toBe(10 * MINUTE)
  })

  it("caps Pokémon's three turns with 15 minutes of overtime", () => {
    const clock = stepRoundTurn(
      startRoundClock({ mode: "countdown", minutes: 30 }, 0),
      "pokemon",
      1,
    )
    expect(roundClockText(roundClockView(clock, "pokemon", 32 * MINUTE))).toBe(
      "Turn 1 of 3 · 13:00",
    )
    expect(roundClockText(roundClockView(clock, "pokemon", 45 * MINUTE))).toBe("Turns done")
  })

  it("ends a Yu-Gi-Oh! match at time with no extra turns", () => {
    expect(roundClockText(roundClockView(fifty, "ygo", 51 * MINUTE))).toBe("")
  })

  it("rejects malformed setups from a prepared game", () => {
    expect(isRoundClockSetup({ mode: "stopwatch" })).toBe(true)
    expect(isRoundClockSetup({ mode: "countdown", minutes: 0 })).toBe(false)
    expect(isRoundClockSetup({ mode: "countdown", minutes: "50" })).toBe(false)
  })

  it("uses per-format round lengths for Flesh and Blood", () => {
    expect(defaultRoundClockMinutes("fab", 1, "cc")).toBe(55)
    expect(defaultRoundClockMinutes("fab", 1, "ll")).toBe(55)
    expect(defaultRoundClockMinutes("fab", 1, "blitz")).toBe(35)
    expect(defaultRoundClockMinutes("fab", 1, "silverAge")).toBe(35)
    expect(defaultRoundClockMinutes("fab", 3, "blitz")).toBe(55)
  })
})
