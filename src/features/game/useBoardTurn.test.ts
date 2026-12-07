import { useState } from "react"
import { act, renderHook } from "@testing-library/react-native"

import type { DiceSeatChip } from "./dice"
import { clockwiseSlots, PASS_UNDO_MS } from "./turnTab"
import { useBoardTurn } from "./useBoardTurn"
import { applyTurnAction, type Turn } from "../../../convex/lib/turns"

const players = ["ada", "bo", "cy", "dee", "eve"].map((id) => ({ id, name: id.toUpperCase() }))
const seats = players.map(({ id, name }, index) => ({
  playerId: id,
  seatNumber: index + 1,
  name,
  color: "#fff",
}))
const groups = [
  ["ada", "bo"],
  ["cy", "dee"],
]
const firstTurn: Turn = { playerId: "ada", number: 1, operationId: "first-turn", startedAt: 0 }
const roll: DiceSeatChip = { kind: "roll", roll: { tool: "d20", value: 17 } }

type BoardOptions = Parameters<typeof useBoardTurn>[0]
type SeatOptions = Parameters<ReturnType<typeof useBoardTurn>["chipsFor"]>[2]

function chipOf<Kind extends DiceSeatChip["kind"]>(chips: readonly DiceSeatChip[], kind: Kind) {
  const chip = chips.find(
    (chip): chip is Extract<DiceSeatChip, { kind: Kind }> => chip.kind === kind,
  )
  if (!chip) throw new Error(`Missing ${kind} chip`)
  return chip
}

function setup(overrides: Partial<BoardOptions> = {}) {
  let passes = 0
  const actions = {
    passTurn: jest.fn((_from: string, _to: string): string | null => `pass-${++passes}`),
    undoTurn: jest.fn(() => null),
    startTurn: jest.fn(() => null),
    pauseTurn: jest.fn(() => null),
    setPriority: jest.fn(() => null),
    setTurn: jest.fn(() => null),
  }
  const passLabel = { passLabelShown: jest.fn(() => true), notePass: jest.fn() }
  const onOpen = jest.fn()
  const props: BoardOptions = {
    gameId: "game-1",
    enabled: true,
    turn: firstTurn,
    groups: undefined,
    seats,
    players,
    orderOf: (slots) => slots.map((slot) => players[slot].id),
    isOut: () => false,
    actions,
    passLabel,
    onOpen,
    ...overrides,
  }
  const view = renderHook(
    (options: BoardOptions) => {
      const [turn, setTurn] = useState(options.turn)
      const board = useBoardTurn({
        ...options,
        turn,
        actions: {
          ...actions,
          passTurn: (playerId, toPlayerId) => {
            const operationId = actions.passTurn(playerId, toPlayerId)
            if (!operationId) return null
            const next = applyTurnAction(
              turn,
              { kind: "turn.passed", playerId, toPlayerId },
              { operationId, now: 1, groups: options.groups, isSeat: () => true },
            )
            if (next) setTurn(next)
            return operationId
          },
        },
      })
      return { ...board, setTurn }
    },
    { initialProps: props },
  )
  const chips = (
    playerId: string,
    base: readonly DiceSeatChip[] = [],
    seatOptions: Partial<SeatOptions> = {},
  ) =>
    view.result.current.chipsFor(playerId, base, {
      choosingFirst: false,
      beside: () => undefined,
      ...seatOptions,
    })
  const pass = (from: string, to: string) => act(() => chipOf(chips(from), "turn").state.onPass(to))
  return {
    ...view,
    actions,
    passLabel,
    onOpen,
    chips,
    pass,
    update: (changes: Partial<BoardOptions>) => view.rerender({ ...props, ...changes }),
  }
}

describe("pass undo", () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it("offers undo to the passing team and expires it after five seconds", () => {
    const board = setup({ groups, turn: { ...firstTurn, bank: { ms: 600_000, base: {} } } })
    board.pass("bo", "dee")

    expect(board.actions.passTurn).toHaveBeenCalledWith("ada", "dee")
    expect(board.passLabel.notePass).toHaveBeenCalledTimes(1)
    expect(board.chips("ada")).toEqual([{ kind: "undoPass", onUndo: expect.any(Function) }])
    expect(board.chips("bo").map(({ kind }) => kind)).toEqual(["undoPass"])
    expect(board.result.current.boardTurns?.active).toBe("cy")
    expect(board.chips("eve").map(({ kind }) => kind)).toEqual(["priority"])

    act(() => jest.advanceTimersByTime(PASS_UNDO_MS - 1))
    expect(board.chips("bo").map(({ kind }) => kind)).toEqual(["undoPass"])
    act(() => jest.advanceTimersByTime(1))
    expect(board.chips("bo").map(({ kind }) => kind)).toEqual(["priority"])
    expect(jest.getTimerCount()).toBe(0)
  })

  it("uses the connected teammate who passed and clears the timer on undo", () => {
    const board = setup({ groups, controlled: new Set(["bo"]) })
    board.pass("ada", "cy")

    expect(board.result.current.undoSeat).toBe("bo")
    expect(board.actions.passTurn).toHaveBeenCalledWith("bo", "cy")
    act(() => chipOf(board.chips("bo"), "undoPass").onUndo())
    expect(board.actions.undoTurn).toHaveBeenCalledWith("bo", "pass-1")
    expect(board.chips("bo")).toEqual([])
    expect(jest.getTimerCount()).toBe(0)
  })

  it("replaces the timer when another pass supersedes the first", () => {
    const board = setup()
    board.pass("ada", "bo")
    act(() => jest.advanceTimersByTime(PASS_UNDO_MS - 1))
    act(() => {
      board.pass("bo", "cy")
      jest.advanceTimersByTime(1)
    })

    expect(board.chips("ada")).toEqual([])
    expect(jest.getTimerCount()).toBe(1)
    act(() => jest.advanceTimersByTime(PASS_UNDO_MS - 1))
    expect(board.chips("bo").map(({ kind }) => kind)).toEqual(["undoPass"])
    act(() => jest.advanceTimersByTime(1))
    expect(board.chips("bo")).toEqual([])
  })

  it("keeps undo through clock changes and clears it on a new turn or rollback", () => {
    const board = setup()
    board.pass("ada", "bo")
    const passed = chipOf(board.chips("bo"), "turn").state.turn
    act(() => board.result.current.setTurn({ ...passed, startedAt: 10, paused: true }))
    expect(board.chips("ada").map(({ kind }) => kind)).toEqual(["undoPass"])

    act(() => board.result.current.setTurn(firstTurn))
    expect(jest.getTimerCount()).toBe(0)
    act(() => board.result.current.setTurn(passed))
    expect(board.chips("ada")).toEqual([])
  })

  it.each([
    ["game change", { gameId: "game-2" }],
    ["turns disabled", { enabled: false }],
  ])("cancels the timer on %s even if the turn ID is unchanged", (_case, changes) => {
    const board = setup()
    board.pass("ada", "bo")
    board.update(changes)
    expect(board.chips("ada")).toEqual([])
    expect(jest.getTimerCount()).toBe(0)

    board.update({})
    expect(board.chips("ada")).toEqual([])
  })

  it("only starts a timer for an accepted pass and cancels it on reset and unmount", () => {
    const board = setup()
    board.actions.passTurn.mockReturnValueOnce(null)
    board.pass("ada", "bo")
    expect(board.result.current.boardTurns?.active).toBe("ada")
    expect(jest.getTimerCount()).toBe(0)

    board.pass("ada", "bo")
    act(() => board.result.current.clearPassUndo())
    expect(board.chips("ada")).toEqual([])
    expect(jest.getTimerCount()).toBe(0)

    board.pass("bo", "cy")
    expect(jest.getTimerCount()).toBe(1)
    board.unmount()
    expect(jest.getTimerCount()).toBe(0)
  })
})

describe("board turns", () => {
  it("uses clockwise slots locally and shared seat order on connected boards", () => {
    const slots = clockwiseSlots([
      [0, 1],
      [2, 3],
    ])
    const local = setup({ turn: { ...firstTurn, playerId: "bo" } })
    const connected = setup({
      turn: { ...firstTurn, playerId: "bo" },
      controlled: new Set(["bo"]),
      orderOf: () => ["ada", "bo", "cy", "dee"],
    })

    expect(local.result.current.boardTurns?.nextOf(slots)).toBe("dee")
    expect(connected.result.current.boardTurns?.nextOf(slots)).toBe("cy")
    expect(connected.result.current.boardTurns?.nextOf([3, 2, 1, 0])).toBe("cy")
    act(() => local.result.current.setTurn({ ...firstTurn, playerId: "cy" }))
    expect(local.result.current.boardTurns?.nextOf(slots)).toBe("ada")
  })

  it("skips a team only when all its seats are out and stops with no opponent", () => {
    const out = new Set(["cy"])
    const board = setup({ groups, isOut: (id) => out.has(id) })
    const turns = board.result.current.boardTurns
    expect(turns).toMatchObject({ active: "ada", groups })
    expect(turns?.nextOf([1, 3, 2, 0, 4])).toBe("cy")
    out.add("dee")
    expect(turns?.nextOf([1, 3, 2, 0, 4])).toBe("eve")
    out.add("eve")
    expect(turns?.nextOf([1, 3, 2, 0, 4])).toBeUndefined()
  })

  it("shows claim on eligible seats and preserves the connected first-player indicator", () => {
    const local = setup({ turn: undefined })
    const connected = setup({ turn: undefined, controlled: new Set(["bo"]) })
    const first = { showsFirstChip: (id: string) => id === "bo" }

    expect(local.result.current.boardTurns).toBeUndefined()
    expect(local.chips("ada", [roll])).toEqual([roll, { kind: "claim" }])
    expect(connected.chips("bo", [roll], first)).toEqual([
      roll,
      { kind: "first" },
      { kind: "claim" },
    ])
    expect(connected.chips("bo", [], { ...first, choosingFirst: true })).toEqual([
      { kind: "first" },
    ])
    expect(connected.chips("ada")).toEqual([])
    act(() => {
      local.result.current.claim("ada")
      connected.result.current.claim("ada")
      connected.result.current.claim("bo")
    })
    expect(local.actions.setTurn).toHaveBeenCalledWith("ada", "ada")
    expect(connected.actions.setTurn.mock.calls).toEqual([["bo", "bo"]])
  })

  it("shares the active chip across a team, including on devices that cannot act", () => {
    const board = setup({ groups, controlled: new Set(["bo"]) })
    const chips = board.chips("ada", [roll, { kind: "first" }, { kind: "claim" }], {
      beside: () => "mode action",
    })
    const { state } = chipOf(chips, "turn")
    expect(chips.map(({ kind }) => kind)).toEqual(["roll", "turn"])
    expect(state).toMatchObject({ canPress: true, beside: "mode action", passLabelShown: true })
    expect(state.seatOf?.("bo")).toEqual(seats[1])
    expect(state.nameOf("bo")).toBe(state.nameOf("ada"))
    expect(chipOf(board.chips("bo"), "turn").state.canPress).toBe(true)
    act(() => {
      state.onStart()
      state.onPause?.()
      state.onLongPress()
    })
    expect(board.actions.startTurn).toHaveBeenCalledWith("bo")
    expect(board.actions.pauseTurn).toHaveBeenCalledWith("bo", true)
    expect(board.onOpen).toHaveBeenCalledTimes(1)

    board.update({ controlled: new Set(["cy"]) })
    const readOnly = chipOf(board.chips("bo"), "turn").state
    expect(readOnly.canPress).toBe(false)
    act(() => {
      readOnly.onStart()
      readOnly.onPass("cy")
    })
    expect(board.actions.startTurn).toHaveBeenCalledTimes(1)
    expect(board.actions.passTurn).not.toHaveBeenCalled()
  })

  it("uses the seat owner or the active teammate for clock priority", () => {
    const turn: Turn = { ...firstTurn, bank: { ms: 600_000, base: {} }, priorityPlayerId: "cy" }
    const local = setup({ turn, groups })
    const connected = setup({ turn, groups, controlled: new Set(["bo", "eve"]) })
    const localPriority = chipOf(local.chips("dee"), "priority").state
    const remotePriority = chipOf(connected.chips("dee"), "priority").state
    const ownedPriority = chipOf(connected.chips("eve"), "priority").state
    expect(localPriority).toMatchObject({ playerId: "cy", active: true, canPress: true })
    expect(remotePriority).toMatchObject({ playerId: "cy", active: true, canPress: true })
    expect(ownedPriority).toMatchObject({ playerId: "eve", active: false, canPress: true })
    act(() => {
      localPriority.onToggle()
      remotePriority.onToggle()
      ownedPriority.onToggle()
      chipOf(connected.chips("ada"), "turn").state.onPause?.()
    })
    expect(local.actions.setPriority.mock.calls).toEqual([["dee", undefined]])
    expect(connected.actions.setPriority.mock.calls).toEqual([
      ["bo", undefined],
      ["eve", "eve"],
      ["bo", undefined],
    ])

    act(() => connected.result.current.setTurn({ ...turn, priorityPlayerId: undefined }))
    expect(chipOf(connected.chips("dee"), "priority").state.canPress).toBe(false)
    act(() => connected.result.current.setTurn({ ...turn, waiting: true }))
    expect(connected.chips("dee", [roll])).toEqual([roll])
  })
})
