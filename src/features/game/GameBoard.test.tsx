import { View } from "react-native"
import { fireEvent, render, screen, within } from "@testing-library/react-native"

import { prefetchRules } from "@/features/rules/rulesSource"
import { ThemeProvider } from "@/theme/context"

import { asPlayerId } from "./domain"
import { type BoardChromeOptions, GameBoard, useBoardChrome } from "./GameBoard"
import { LocalGameRepository } from "./localPersistence"
import { MemoryStorage } from "../../../test/support/memoryStorage"

jest.mock("@/features/rules/rulesSource", () => ({ prefetchRules: jest.fn() }))

const NAMES = ["Ada", "Grace", "Katherine", "Dorothy"]

function Board(options: Partial<BoardChromeOptions> & { playerCount?: number }) {
  const { playerCount = 2, ...rest } = options
  const chrome = useBoardChrome({
    gameId: "game-1",
    system: undefined,
    players: NAMES.slice(0, playerCount).map((name, seat) => ({
      id: asPlayerId(`player-${seat + 1}`),
      name,
    })),
    layout: { value: "auto", onChange: jest.fn() },
    game: { kind: "setup", label: "Game", onPress: jest.fn() },
    end: { kind: "end-game", label: "End", onPress: jest.fn() },
    attack: { armedPlayerId: null },
    ...rest,
  })
  return <GameBoard chrome={chrome} renderGrid={() => <View testID="grid" />} />
}

function renderBoard(options: Parameters<typeof Board>[0] = {}) {
  return render(
    <ThemeProvider initialContext="dark">
      <Board {...options} />
    </ThemeProvider>,
  )
}

const openMenu = () => fireEvent.press(screen.getByTestId("game-menu-button"))

describe("GameBoard chrome", () => {
  it("fans Game, Log, Decks, Layout and End, and puts the search where the app menu was", () => {
    const onDecks = jest.fn()
    renderBoard({ system: "mtg", onDecks })

    expect(prefetchRules).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId("board-search")).toBeNull()
    openMenu()
    for (const petal of ["setup", "history", "decks", "layout", "end-game"])
      expect(screen.getByTestId(`${petal}-button`)).toBeTruthy()
    expect(screen.queryByTestId("rules-button")).toBeNull()
    expect(screen.getByTestId("board-search")).toBeTruthy()
    fireEvent.press(screen.getByTestId("decks-button"))
    expect(onDecks).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId("board-search")).toBeNull()
  })

  it("opens the Game sheet, whose Start new game leaves for setup", () => {
    const onNewGame = jest.fn()
    renderBoard({ game: { turnsStore: new LocalGameRepository(new MemoryStorage()), onNewGame } })
    openMenu()
    fireEvent.press(screen.getByTestId("setup-button"))
    expect(screen.getByTestId("turns-choice-turns")).toBeTruthy()
    fireEvent.press(screen.getByTestId("game-sheet-new-game"))
    expect(onNewGame).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId("game-sheet")).toBeNull()
  })

  it("joins or hosts a connected game from the Game sheet or the search", () => {
    const onJoin = jest.fn()
    const onHost = jest.fn()
    renderBoard({
      game: { turnsStore: new LocalGameRepository(new MemoryStorage()), onJoin, onHost },
    })
    openMenu()
    fireEvent.press(screen.getByTestId("setup-button"))
    fireEvent.press(screen.getByTestId("game-sheet-join"))
    expect(onJoin).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId("game-sheet")).toBeNull()
    openMenu()
    fireEvent.press(screen.getByTestId("setup-button"))
    fireEvent.press(screen.getByTestId("game-sheet-host"))
    expect(onHost).toHaveBeenCalledTimes(1)

    openMenu()
    fireEvent.changeText(screen.getByTestId("board-search-field"), "code")
    fireEvent.press(screen.getByTestId("board-search-row-screen:join"))
    expect(onJoin).toHaveBeenCalledTimes(2)
  })

  it("leaves the menu shut while an attack is open, so only its check ends it", () => {
    renderBoard({ attack: { armedPlayerId: asPlayerId("player-1") } })
    openMenu()
    expect(screen.queryByTestId("setup-button")).toBeNull()
  })

  it("runs a game's own petal after closing the menu", () => {
    const onPlayers = jest.fn()
    renderBoard({
      game: { kind: "setup", label: "Game", onPress: onPlayers },
      end: { kind: "end-game", label: "End", disabled: true, onPress: jest.fn() },
    })
    openMenu()
    expect(screen.getByTestId("end-game-button").props.accessibilityState.disabled).toBe(true)
    fireEvent.press(screen.getByTestId("setup-button"))
    expect(onPlayers).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId("game-menu-backdrop")).toBeNull()
  })

  it("offers layouts only when there is a choice, and closes once one is picked", () => {
    const twoPlayers = renderBoard()
    openMenu()
    expect(screen.getByTestId("layout-button").props.accessibilityState.disabled).toBe(true)
    twoPlayers.unmount()

    const onChange = jest.fn()
    renderBoard({ playerCount: 4, layout: { value: "auto", onChange } })
    openMenu()
    fireEvent.press(screen.getByTestId("layout-button"))
    expect(within(screen.getByTestId("layout-picker-dialog")).getByText("Cancel")).toBeTruthy()
    fireEvent.press(screen.getByTestId("layout-tabletop"))
    expect(onChange).toHaveBeenCalledWith("tabletop")
    expect(screen.queryByTestId("layout-picker-dialog")).toBeNull()
  })

  it("keeps a seat map under the layouts with Done, even when there is one layout", () => {
    renderBoard({ layout: { value: "auto", onChange: jest.fn(), seats: <View testID="seats" /> } })
    openMenu()
    fireEvent.press(screen.getByTestId("layout-button"))
    expect(within(screen.getByTestId("layout-picker-scroll")).getByTestId("seats")).toBeTruthy()
    expect(screen.queryByTestId("layout-auto")).toBeNull()
    fireEvent.press(within(screen.getByTestId("layout-picker-dialog")).getByText("Done"))
    expect(screen.queryByTestId("layout-picker-dialog")).toBeNull()
  })
})
