import {
  ARM_IDLE_MS,
  awakeWindowMs,
  reduceWho,
  WHO_MS,
  type WhoAction,
  type WhoState,
} from "./commanderWho"
import { asPlayerId, commanderDamageKey, PARTNER_COMMANDER } from "./domain"
import type { CommanderSlot, PlayerId } from "./types"

const ada = asPlayerId("ada")
const grace = asPlayerId("grace")
const katherine = asPlayerId("katherine")

/** why: plays the authority, where every commander damage write also moves the defender's life. */
function table() {
  const life: Record<string, number> = { ada: 40, grace: 40, katherine: 40 }
  const totals: Record<string, number> = {}
  let state: WhoState = {}
  return {
    run(...actions: WhoAction[]) {
      for (const action of actions) {
        const step = reduceWho(state, action)
        state = step.state
        for (const write of step.writes) {
          if (write.kind === "life") life[write.playerId] += write.delta
          else
            for (const { toPlayerId, commander, delta } of write.changes) {
              const key = commanderDamageKey(write.from, toPlayerId, commander)
              totals[key] = (totals[key] ?? 0) + delta
              life[toPlayerId] -= delta
            }
        }
      }
    },
    life: (id: PlayerId) => life[id],
    total: (from: PlayerId, to: PlayerId, commander?: CommanderSlot) =>
      totals[commanderDamageKey(from, to, commander)] ?? 0,
    who: () => state.who,
    armed: () => state.armed,
    hits: () => state.hits,
  }
}

const minus = (to: PlayerId, amount = 1, hits = (_from: PlayerId) => true): WhoAction[] =>
  Array.from({ length: amount }, () => ({
    type: "life",
    to,
    life: to,
    delta: -1,
    hits: (from) => from !== to && hits(from),
  }))
const mark = (from: PlayerId, commander?: CommanderSlot, hits = () => true): WhoAction => ({
  type: "mark",
  from,
  commander,
  hits: (to) => to !== from && hits(),
})

describe("reduceWho", () => {
  it("keeps a plain − plain when nothing waits: life moves once and no state waits", () => {
    const board = table()
    board.run(...minus(grace, 3))
    expect(board.life(grace)).toBe(37)
    expect(board.total(ada, grace)).toBe(0)
    expect(board.who()).toBeUndefined()
    expect(board.armed()).toBeUndefined()
  })

  it("lands each − after an armed mark as that commander's damage, on every seat it can hit", () => {
    const board = table()
    board.run(mark(ada), ...minus(grace, 2), ...minus(katherine))
    expect(board.total(ada, grace)).toBe(2)
    expect(board.total(ada, katherine)).toBe(1)
    expect(board.life(grace)).toBe(38)
    expect(board.armed()).toEqual({ from: ada, commander: undefined })
    expect(board.who()?.wait).toBe(true)
    expect(board.hits()).toEqual([
      { to: grace, life: grace, amount: 2 },
      { to: katherine, life: katherine, amount: 1 },
    ])
  })

  it("accumulates return taps and reverses + on any defender already hit during an armed volley", () => {
    const board = table()
    board.run(mark(ada), ...minus(grace, 2), ...minus(katherine, 3), ...minus(grace), {
      type: "life",
      to: grace,
      life: grace,
      delta: 3,
      hits: () => true,
    })
    expect(board.total(ada, grace)).toBe(0)
    expect(board.life(grace)).toBe(40)
    expect(board.total(ada, katherine)).toBe(3)
    expect(board.hits()).toEqual([{ to: katherine, life: katherine, amount: 3 }])
    expect(board.who()).toEqual({
      to: katherine,
      life: katherine,
      amount: 3,
      label: { from: ada, commander: undefined },
      wait: true,
    })
  })

  it("marks armed − taps as waiting to settle and mark taps as ready right away", () => {
    const board = table()
    board.run(mark(ada), ...minus(grace, 2))
    expect(board.who()?.wait).toBe(true)
    board.run(mark(katherine))
    expect(board.who()?.wait).toBeUndefined()
  })

  it("keeps a − plain while armed on a seat the attacker can't hit, and still arms the next", () => {
    const board = table()
    board.run(
      mark(ada),
      ...minus(ada),
      ...minus(grace, 1, (from) => from !== ada),
      ...minus(katherine),
    )
    expect(board.total(ada, ada)).toBe(0)
    expect(board.life(ada)).toBe(39)
    expect(board.total(ada, grace)).toBe(0)
    expect(board.life(grace)).toBe(39)
    expect(board.total(ada, katherine)).toBe(1)
  })

  it("keeps further − taps plain after the labeled attacker is out, while + still takes back only recorded damage", () => {
    const board = table()
    board.run(mark(ada), ...minus(grace, 2), ...minus(grace, 1, (from) => from !== ada))
    expect(board.total(ada, grace)).toBe(2)
    expect(board.life(grace)).toBe(37)
    board.run({ type: "life", to: grace, life: grace, delta: 3, hits: () => false })
    expect(board.total(ada, grace)).toBe(0)
    expect(board.life(grace)).toBe(40)
  })

  it("disarms on a second tap, taking the label off only the waiting hit", () => {
    const board = table()
    board.run(mark(ada), ...minus(katherine), ...minus(grace, 2), mark(ada), ...minus(grace))
    expect(board.total(ada, katherine)).toBe(1)
    expect(board.total(ada, grace)).toBe(0)
    expect(board.life(grace)).toBe(37)
    expect(board.armed()).toBeUndefined()
    expect(board.who()).toEqual({ to: grace, life: grace, amount: 3 })
  })

  it("lets a split partner mark pick up the undone hit from its commander", () => {
    const board = table()
    board.run(mark(ada), ...minus(grace, 2), mark(ada), mark(ada, PARTNER_COMMANDER))
    expect(board.total(ada, grace)).toBe(0)
    expect(board.total(ada, grace, PARTNER_COMMANDER)).toBe(2)
    expect(board.life(grace)).toBe(38)
  })

  it("cancels the waiting hit when the defender gains it all back, so the next mark arms", () => {
    const board = table()
    board.run(mark(ada), ...minus(grace, 2), mark(ada), {
      type: "life",
      to: grace,
      life: grace,
      delta: 2,
      hits: () => true,
    })
    expect(board.who()).toBeUndefined()
    expect(board.life(grace)).toBe(40)
    board.run(mark(ada))
    expect(board.armed()).toEqual({ from: ada, commander: undefined })
    expect(board.total(ada, grace)).toBe(0)
  })

  it("moves the arm and its waiting hit to another mark", () => {
    const board = table()
    board.run(mark(ada), ...minus(grace, 2), mark(katherine), ...minus(grace))
    expect(board.total(ada, grace)).toBe(0)
    expect(board.total(katherine, grace)).toBe(3)
    expect(board.life(grace)).toBe(37)
  })

  it("leaves a waiting hit with its attacker when a mark that couldn't have dealt it is tapped", () => {
    const board = table()
    board.run(
      mark(ada),
      ...minus(grace, 2),
      mark(katherine, undefined, () => false),
      ...minus(grace),
    )
    expect(board.total(ada, grace)).toBe(3)
    expect(board.total(katherine, grace)).toBe(0)
    expect(board.armed()).toEqual({ from: ada, commander: undefined })
  })

  it("ignores the defender's own mark", () => {
    const board = table()
    board.run(mark(ada), ...minus(grace, 2), mark(ada), mark(grace))
    expect(board.total(grace, grace)).toBe(0)
    expect(board.life(grace)).toBe(38)
    expect(board.armed()).toBeUndefined()
    expect(board.who()).toEqual({ to: grace, life: grace, amount: 2 })
  })
})

describe("awakeWindowMs", () => {
  const hit = { to: grace, life: grace, amount: 2 }
  const label = { from: ada, commander: undefined }

  it("runs nothing while no state waits", () => {
    expect(awakeWindowMs({})).toBeUndefined()
  })

  it("lapses an armed attacker with no hit after the idle window", () => {
    expect(awakeWindowMs({ armed: label })).toBe(ARM_IDLE_MS)
  })

  it("has no idle window once an armed attacker has a hit", () => {
    expect(awakeWindowMs({ armed: label, hits: [hit], who: { ...hit, label } })).toBeUndefined()
  })

  it("lapses a waiting hit after the wake window", () => {
    expect(awakeWindowMs({ who: hit })).toBe(WHO_MS)
  })

  it("keeps the arm window longer than the wake window, so players can reach across the board", () => {
    expect(ARM_IDLE_MS).toBeGreaterThan(WHO_MS)
  })
})
