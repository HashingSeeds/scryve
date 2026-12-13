import { act, renderHook } from "@testing-library/react-native"

import { asPlayerId } from "./domain"
import { useConnectedPregame, usePregame } from "./usePregame"

const ada = { id: asPlayerId("ada"), name: "Ada", color: "#41476E", life: 40, seat: 0 }
const grace = { id: asPlayerId("grace"), name: "Grace", color: "#39755C", life: 40, seat: 1 }

function localSetup(free: "none" | "first" | "all" = "first") {
  return {
    gameId: "game",
    system: "mtg" as const,
    playerCount: 2,
    rollFirst: jest.fn(),
    pickFirst: jest.fn(),
    onRules: jest.fn(),
    mulligansOpen: true,
    hand: { playerId: ada.id, deck: "deck", free, keep: jest.fn() },
  }
}

const fullHand = { kind: "mulligan", handSize: 7, keeps: 7, help: false }

describe("usePregame", () => {
  it("renders and dispatches pick, die and coin offers", () => {
    const setup = localSetup()
    const { result, rerender } = renderHook(usePregame, { initialProps: setup })

    rerender({ ...setup, offerMode: "pick" })
    expect(result.current.seatFor(grace.id)).toEqual({ kind: "pickOffer" })
    act(() => result.current.pressOffer?.(grace))
    expect(setup.pickFirst).toHaveBeenCalledWith(grace)

    rerender({ ...setup, offerMode: "roll" })
    expect(result.current.seatFor(grace.id)).toEqual({ kind: "rollOffer", tool: "d20" })
    act(() => result.current.pressOffer?.(grace))
    expect(setup.rollFirst).toHaveBeenLastCalledWith("d20")

    rerender({ ...setup, system: "pokemon", offerMode: "roll" })
    expect(result.current.seatFor(grace.id)).toEqual({ kind: "rollOffer", tool: "coin" })
    act(() => result.current.pressOffer?.(grace))
    expect(setup.rollFirst).toHaveBeenLastCalledWith("coin")

    rerender({ ...setup, offerMode: "off" })
    expect(result.current.pressOffer).toBeUndefined()
    expect(result.current.seatFor(ada.id)).toMatchObject(fullHand)
  })

  it("keeps the count through help, close and rule, then logs it on keep", () => {
    const setup = localSetup()
    const { result } = renderHook(usePregame, { initialProps: setup })
    expect(result.current.seatFor(ada.id)).toMatchObject(fullHand)
    expect(result.current.seatFor(grace.id)).toBeUndefined()

    act(() => result.current.mulligan("mulligan"))
    expect(result.current.seatFor(ada.id)).toMatchObject({ keeps: 7, last: { free: true } })
    act(() => result.current.mulligan("mulligan"))
    expect(result.current.seatFor(ada.id)).toMatchObject({
      keeps: 6,
      last: { free: false, bottom: 1 },
    })

    act(() => result.current.mulligan("help"))
    expect(result.current.seatFor(ada.id)).toMatchObject({ keeps: 6, help: true })
    act(() => result.current.mulligan("rule"))
    expect(setup.onRules).toHaveBeenCalledWith("mtg", "103.5")
    expect(result.current.seatFor(ada.id)).toMatchObject({ keeps: 6, help: true })
    act(() => result.current.mulligan("close"))
    expect(result.current.seatFor(ada.id)).toMatchObject({ keeps: 6, help: false })
    expect(setup.hand.keep).not.toHaveBeenCalled()
    act(() => result.current.mulligan("keep"))
    expect(setup.hand.keep).toHaveBeenCalledWith(2)
  })

  it.each([
    { free: "none", cap: 7, keeps: 0 },
    { free: "first", cap: 8, keeps: 0 },
    { free: "all", cap: 99, keeps: 7 },
  ] as const)("caps $free at $cap mulligans", ({ free, cap, keeps }) => {
    const setup = localSetup(free)
    const { result } = renderHook(usePregame, { initialProps: setup })

    act(() => {
      for (let tap = 0; tap < cap + 2; tap++) result.current.mulligan("mulligan")
    })
    expect(result.current.seatFor(ada.id)).toMatchObject({ keeps })
    act(() => result.current.mulligan("keep"))
    expect(setup.hand.keep).toHaveBeenCalledWith(cap)
  })

  it.each(["game", "seat", "deck"] as const)("resets the draft on a %s change", (change) => {
    const setup = localSetup("none")
    const { result, rerender } = renderHook(usePregame, { initialProps: setup })

    act(() => result.current.mulligan("mulligan"))
    act(() => result.current.mulligan("help"))
    act(() => result.current.mulligan("skip"))
    expect(result.current.seatFor(ada.id)).toBeUndefined()
    expect(setup.hand.keep).not.toHaveBeenCalled()
    rerender({ ...setup, mulligansOpen: false })
    rerender(setup)
    expect(result.current.seatFor(ada.id)).toBeUndefined()

    const next = {
      ...setup,
      gameId: change === "game" ? "rematch" : setup.gameId,
      hand: {
        ...setup.hand,
        playerId: change === "seat" ? grace.id : ada.id,
        deck: change === "deck" ? "new-deck" : setup.hand.deck,
      },
    }
    rerender(next)
    expect(result.current.seatFor(next.hand.playerId)).toMatchObject(fullHand)
    rerender(setup)
    expect(result.current.seatFor(ada.id)).toMatchObject(fullHand)
    act(() => result.current.mulligan("keep"))
    expect(setup.hand.keep).toHaveBeenCalledWith(0)
  })
})

function connectedSetup() {
  const seats = [grace, ada].map(({ id, name, color, seat }) => ({
    playerId: id,
    displayName: name,
    color,
    seat,
    controlledByMe: id === ada.id,
    deckVersionId: `${id}-deck`,
  }))
  return {
    publicId: "game",
    game: {
      system: "mtg",
      status: "active",
      played: false,
      players: seats,
      freeMulligans: "first",
    },
    controlled: new Set([ada.id]),
    actions: {
      rollFirst: jest.fn(),
      chooseFirst: jest.fn(),
      skipFirst: jest.fn(),
      keepHand: jest.fn(),
    },
  } satisfies Parameters<typeof useConnectedPregame>[0]
}

describe("useConnectedPregame", () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it("shows the rolloff before giving the controlled winner a choice", () => {
    const setup = connectedSetup()
    const { result, rerender } = renderHook(useConnectedPregame, {
      initialProps: { ...setup, game: { ...setup.game, firstPlayer: { mode: "roll" } } },
    })
    expect(result.current.choosingFirst).toBe(true)
    expect(result.current.seatFor(grace.id)).toEqual({ kind: "rollOffer", tool: "d20" })
    act(() => result.current.pressOffer?.(grace))
    expect(setup.actions.rollFirst).toHaveBeenCalledTimes(1)

    const game = {
      ...setup.game,
      firstPlayer: {
        mode: "roll",
        chooser: { playerId: ada.id, reason: "roll" },
        rolls: { [ada.id]: 17, [grace.id]: 4 },
      },
    } as const
    rerender({ ...setup, game })
    expect(result.current.seatFor(ada.id)).toEqual({
      kind: "rolloff",
      die: "d20",
      value: 17,
      attempt: 1,
      status: "chooses",
    })
    expect(result.current.seatFor(grace.id)).toMatchObject({ kind: "rolloff", status: "lost" })
    expect(result.current.showsFirstChip(ada.id)).toBe(false)
    expect(result.current.pressOffer).toBeUndefined()

    act(() => jest.advanceTimersByTime(2500))
    expect(result.current.choosingFirst).toBe(true)
    expect(result.current.seatFor(grace.id)).toBeUndefined()
    expect(result.current.seatFor(ada.id)).toEqual({ kind: "choice", reason: "roll" })
    act(() => result.current.choose?.(ada.id, "first"))
    expect(setup.actions.chooseFirst).toHaveBeenLastCalledWith(ada.id)
    act(() => result.current.choose?.(ada.id, "second"))
    expect(setup.actions.chooseFirst).toHaveBeenLastCalledWith(grace.id)

    rerender({ ...setup, game, controlled: new Set([grace.id]) })
    expect(result.current.seatFor(ada.id)).toBeUndefined()
    rerender({
      ...setup,
      game: { ...game, firstPlayer: { ...game.firstPlayer, playerId: grace.id } },
    })
    expect(result.current.choosingFirst).toBe(false)
    expect(result.current.showsFirstChip(grace.id)).toBe(true)
    expect(result.current.seatFor(ada.id)).toMatchObject(fullHand)
  })

  it("shows a decided roll immediately and repeats it when undo reopens pregame", () => {
    const setup = connectedSetup()
    const game = {
      ...setup.game,
      firstPlayer: { mode: "roll", playerId: grace.id, rolls: { [ada.id]: 4, [grace.id]: 17 } },
    } as const
    const shown: boolean[] = []
    const { result, rerender } = renderHook(
      (props: Parameters<typeof useConnectedPregame>[0]) => {
        const pregame = useConnectedPregame(props)
        shown.push(pregame.showsFirstChip(grace.id))
        return pregame
      },
      { initialProps: { ...setup, game } },
    )

    expect(shown).not.toContain(true)
    expect(result.current.seatFor(grace.id)).toMatchObject({ kind: "rolloff", status: "won" })
    act(() => jest.advanceTimersByTime(2499))
    expect(result.current.showsFirstChip(grace.id)).toBe(false)
    act(() => jest.advanceTimersByTime(1))
    expect(result.current.showsFirstChip(grace.id)).toBe(true)

    rerender({ ...setup, game: { ...game, played: true } })
    expect(result.current.seatFor(ada.id)).toBeUndefined()
    expect(result.current.showsFirstChip(grace.id)).toBe(false)
    rerender({ ...setup, game })
    expect(result.current.showsFirstChip(grace.id)).toBe(false)
    expect(result.current.seatFor(grace.id)).toMatchObject({ kind: "rolloff", status: "won" })
  })

  it("resets the controlled seat's draft when the projected deck changes", () => {
    const setup = connectedSetup()
    const { result, rerender } = renderHook(useConnectedPregame, { initialProps: setup })
    act(() => result.current.mulligan("mulligan"))
    act(() => result.current.mulligan("skip"))
    expect(result.current.seatFor(ada.id)).toBeUndefined()

    const players = setup.game.players.map((seat) =>
      seat.playerId === ada.id ? { ...seat, deckVersionId: "new-deck" } : seat,
    )
    rerender({ ...setup, game: { ...setup.game, players } })
    expect(result.current.seatFor(ada.id)).toMatchObject(fullHand)
    rerender(setup)
    expect(result.current.seatFor(ada.id)).toMatchObject(fullHand)
    act(() => result.current.mulligan("keep"))
    expect(setup.actions.keepHand).toHaveBeenCalledWith(ada.seat, 0)
  })

  it("delegates skip to the round action without locally suppressing an incoming choice", () => {
    const setup = connectedSetup()
    const { result, rerender } = renderHook(useConnectedPregame, {
      initialProps: { ...setup, game: { ...setup.game, firstPlayer: { mode: "roll" } } },
    })
    expect(result.current.choosingFirst).toBe(true)
    expect(result.current.seatFor(grace.id)).toEqual({ kind: "rollOffer", tool: "d20" })

    act(() => result.current.skipFirst?.())
    expect(setup.actions.skipFirst).toHaveBeenCalledTimes(1)
    expect(setup.actions.rollFirst).not.toHaveBeenCalled()

    rerender({
      ...setup,
      game: {
        ...setup.game,
        firstPlayer: { mode: "roll", chooser: { playerId: ada.id, reason: "flip" } },
      },
    })
    expect(result.current.choosingFirst).toBe(true)
    expect(result.current.seatFor(ada.id)).toEqual({ kind: "choice", reason: "flip" })

    rerender({ ...setup, game: { ...setup.game, firstPlayer: undefined } })
    expect(result.current.choosingFirst).toBe(false)
    expect(result.current.pressOffer).toBeUndefined()
    expect(result.current.seatFor(grace.id)).toBeUndefined()
    expect(result.current.seatFor(ada.id)).toMatchObject(fullHand)
  })
})
