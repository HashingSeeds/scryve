import { reduceWho, type Who, type WhoAction } from "./commanderWho"
import { asPlayerId, commanderDamageKey, PARTNER_COMMANDER } from "./domain"
import type { CommanderSlot, PlayerId } from "./types"

const ada = asPlayerId("ada")
const grace = asPlayerId("grace")
const katherine = asPlayerId("katherine")

/** why: plays the authority, where every commander damage write also moves the defender's life. */
function table() {
  const life: Record<string, number> = { ada: 40, grace: 40, katherine: 40 }
  const totals: Record<string, number> = {}
  let who: Who | undefined
  return {
    run(...actions: WhoAction[]) {
      for (const action of actions) {
        const step = reduceWho(who, action)
        who = step.who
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
    who: () => who,
  }
}

const minus = (to: PlayerId, amount = 1): WhoAction[] =>
  Array.from({ length: amount }, () => ({ type: "life", to, life: to, delta: -1 }))
const mark = (from: PlayerId, commander?: CommanderSlot, cycles = false): WhoAction => ({
  type: "mark",
  from,
  commander,
  cycles,
})

describe("reduceWho", () => {
  it("turns a plain − into commander damage without moving life twice", () => {
    const board = table()
    board.run(...minus(grace, 3), mark(ada))
    expect(board.life(grace)).toBe(37)
    expect(board.total(ada, grace)).toBe(3)
  })

  it("counts more − taps on a labeled seat as that commander's damage", () => {
    const board = table()
    board.run(...minus(grace, 3), mark(ada), ...minus(grace, 2))
    expect(board.life(grace)).toBe(35)
    expect(board.total(ada, grace)).toBe(5)
  })

  it("takes a + back off this hit only, leaving earlier commander damage", () => {
    const board = table()
    board.run(...minus(grace, 10), mark(ada), ...minus(katherine), ...minus(grace, 3), mark(ada))
    expect(board.total(ada, grace)).toBe(13)
    board.run({ type: "life", to: grace, life: grace, delta: 5 })
    expect(board.total(ada, grace)).toBe(10)
    expect(board.life(grace)).toBe(32)
  })

  it("moves the hit to another attacker", () => {
    const board = table()
    board.run(...minus(grace, 3), mark(ada), mark(katherine))
    expect(board.life(grace)).toBe(37)
    expect(board.total(ada, grace)).toBe(0)
    expect(board.total(katherine, grace)).toBe(3)
  })

  it("cycles an unknown seat's mark from commander to partner to plain damage", () => {
    const board = table()
    board.run(...minus(grace, 3), mark(ada, undefined, true), mark(ada, undefined, true))
    expect(board.total(ada, grace)).toBe(0)
    expect(board.total(ada, grace, PARTNER_COMMANDER)).toBe(3)
    board.run(mark(ada, undefined, true))
    expect(board.total(ada, grace, PARTNER_COMMANDER)).toBe(0)
    expect(board.life(grace)).toBe(37)
    expect(board.who()).toEqual({ to: grace, life: grace, amount: 3 })
  })

  it("takes the label off when the same commander is tapped again", () => {
    const board = table()
    board.run(...minus(grace, 3), mark(ada), mark(ada))
    expect(board.total(ada, grace)).toBe(0)
    expect(board.life(grace)).toBe(37)
  })

  it("lets a split partner mark take the hit from its commander", () => {
    const board = table()
    board.run(...minus(grace, 3), mark(ada), mark(ada, PARTNER_COMMANDER))
    expect(board.total(ada, grace)).toBe(0)
    expect(board.total(ada, grace, PARTNER_COMMANDER)).toBe(3)
    expect(board.life(grace)).toBe(37)
  })

  it("stops asking when another seat changes or the defender gains it all back", () => {
    const board = table()
    board.run(...minus(grace, 2), ...minus(katherine))
    expect(board.who()).toMatchObject({ to: katherine, amount: 1 })
    board.run({ type: "life", to: katherine, life: katherine, delta: 1 })
    expect(board.who()).toBeUndefined()
  })

  it("ignores the defender's own mark", () => {
    const board = table()
    board.run(...minus(grace, 2), mark(grace))
    expect(board.total(grace, grace)).toBe(0)
    expect(board.life(grace)).toBe(38)
  })
})
