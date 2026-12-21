import { type ContextType } from "react"
import { View } from "react-native"
import { act, fireEvent, render, screen, within } from "@testing-library/react-native"
import { NavigationContext, NavigationRouteContext } from "expo-router/react-navigation"

import { prefetchRules } from "@/features/rules/rulesSource"
import { ThemeProvider } from "@/theme/context"

import { asPlayerId } from "./domain"
import { type BoardChromeOptions, GameBoard, useBoardChrome } from "./GameBoard"
import { requestReturnToGame, resetReturnToGameForTests } from "./returnToGame"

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

  it("closes the search and the menu only when the return targets this board", () => {
    resetReturnToGameForTests()
    const listeners = new Set<() => void>()
    const navigation = {
      isFocused: () => true,
      addListener: (_event: string, listener: () => void) => {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
    } as unknown as NonNullable<ContextType<typeof NavigationContext>>
    const route = { key: "board-1", name: "game/current" } as NonNullable<
      ContextType<typeof NavigationRouteContext>
    >
    render(
      <ThemeProvider initialContext="dark">
        <NavigationContext.Provider value={navigation}>
          <NavigationRouteContext.Provider value={route}>
            <Board system="mtg" />
          </NavigationRouteContext.Provider>
        </NavigationContext.Provider>
      </ThemeProvider>,
    )
    openMenu()

    act(() => listeners.forEach((listener) => listener()))
    expect(screen.getByTestId("board-search")).toBeTruthy()

    act(() => {
      requestReturnToGame("other-board")
      listeners.forEach((listener) => listener())
    })
    expect(screen.getByTestId("board-search")).toBeTruthy()

    act(() => {
      requestReturnToGame("board-1")
      listeners.forEach((listener) => listener())
    })
    expect(screen.queryByTestId("board-search")).toBeNull()
    expect(screen.queryByTestId("game-menu-backdrop")).toBeNull()
    expect(screen.getByTestId("game-menu-button").props.accessibilityState.expanded).toBe(false)
  })

  it("joins a connected game from the search", () => {
    const onJoin = jest.fn()
    renderBoard({ game: { onJoin } })
    openMenu()
    fireEvent.changeText(screen.getByTestId("board-search-field"), "code")
    fireEvent.press(screen.getByTestId("board-search-row-screen:join"))
    expect(onJoin).toHaveBeenCalledTimes(1)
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
