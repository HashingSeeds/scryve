import { StyleSheet } from "react-native"
import { fireEvent, render } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import { GamePicker, GamePickerBody } from "./GamePicker"
import {
  gameTypeCounterDetail,
  gameTypeDetail,
  newGameTabs,
  recentGameTypes,
  type GameType,
} from "./gameTypes"

function renderThemed(ui: React.ReactElement) {
  return render(<ThemeProvider initialContext="dark">{ui}</ThemeProvider>)
}

const ALL_TABS = newGameTabs({ recent: [], connected: false })
const detail = (type: GameType) => gameTypeDetail(type, 4)
const counterDetail = (type: GameType) => gameTypeCounterDetail(type, 4)

describe("GamePicker", () => {
  it("shows format and system detail for multi-format games, and system + counter for single-format games", () => {
    const view = renderThemed(
      <GamePicker
        tabs={ALL_TABS}
        selectedId="commander"
        detail={detail}
        counterDetail={counterDetail}
        onChoose={jest.fn()}
      />,
    )
    expect(view.getByTestId("game-picker-title").props.children).toBe("Commander")
    expect(view.getByTestId("game-picker-subtitle").props.children).toBe("Magic · 40 life")

    view.rerender(
      <ThemeProvider initialContext="dark">
        <GamePicker
          tabs={ALL_TABS}
          selectedId="onepiece-standard"
          detail={detail}
          counterDetail={counterDetail}
          onChoose={jest.fn()}
        />
      </ThemeProvider>,
    )
    expect(view.getByTestId("game-picker-title").props.children).toBe("One Piece")
    expect(view.getByTestId("game-picker-subtitle").props.children).toBe("5 Life")
  })

  it("disables the trigger and hides Change when locked to a single game type", () => {
    const onOpenPicker = jest.fn()
    const locked = [
      {
        system: "mtg" as const,
        types: [{ id: "commander", system: "mtg" as const, format: "commander" }],
      },
    ]
    const view = renderThemed(
      <GamePicker
        tabs={locked}
        selectedId="commander"
        detail={detail}
        counterDetail={counterDetail}
        onChoose={jest.fn()}
        onOpenPicker={onOpenPicker}
      />,
    )
    expect(view.getByTestId("game-picker-trigger").props.accessibilityState.disabled).toBe(true)
    expect(view.queryByText("Change")).toBeNull()
    fireEvent.press(view.getByTestId("game-picker-trigger"))
    expect(onOpenPicker).not.toHaveBeenCalled()
  })

  it("browses multi-format systems without calling onChoose until a format is picked", () => {
    const onChoose = jest.fn()
    const view = renderThemed(
      <GamePicker
        tabs={ALL_TABS}
        selectedId="commander"
        detail={detail}
        counterDetail={counterDetail}
        onChoose={onChoose}
      />,
    )

    fireEvent.press(view.getByTestId("game-picker-trigger"))
    expect(view.getByTestId("game-picker-games")).toBeTruthy()
    expect(view.getByTestId("game-tab-mtg")).toBeTruthy()
    expect(view.getByTestId("game-tab-onepiece")).toBeTruthy()
    expect(view.getByTestId("game-tab-none")).toBeTruthy()

    fireEvent.press(view.getByTestId("game-tab-ygo"))
    expect(onChoose).not.toHaveBeenCalled()
    expect(view.getByTestId("game-picker-formats")).toBeTruthy()

    fireEvent.press(view.getByTestId("game-picker-back"))
    expect(view.getByTestId("game-picker-games")).toBeTruthy()
    expect(onChoose).not.toHaveBeenCalled()

    fireEvent.press(view.getByTestId("game-tab-ygo"))
    fireEvent.press(view.getByTestId("game-type-ygo-speed"))
    expect(onChoose).toHaveBeenCalledWith(expect.objectContaining({ id: "ygo-speed" }))
  })

  it("selects single-format games directly from the grid in one tap", () => {
    const onChoose = jest.fn()
    const view = renderThemed(
      <GamePickerBody
        tabs={ALL_TABS}
        selectedId="commander"
        counterDetail={counterDetail}
        onClose={jest.fn()}
        onChoose={onChoose}
      />,
    )

    fireEvent.press(view.getByTestId("game-tab-onepiece"))
    expect(onChoose).toHaveBeenCalledWith(expect.objectContaining({ id: "onepiece-standard" }))

    fireEvent.press(view.getByTestId("game-tab-none"))
    expect(onChoose).toHaveBeenCalledWith(expect.objectContaining({ id: "none" }))
  })

  it("shows recent setups only when another setup is available and switches in one tap", () => {
    const onChoose = jest.fn()
    const onlyCurrent = recentGameTypes({
      tabs: ALL_TABS,
      recent: [{ system: "mtg", format: "commander" }],
    })
    const view = renderThemed(
      <GamePickerBody
        tabs={ALL_TABS}
        recentTypes={onlyCurrent}
        selectedId="commander"
        counterDetail={counterDetail}
        onClose={jest.fn()}
        onChoose={onChoose}
      />,
    )
    expect(view.queryByTestId("game-recent-commander")).toBeNull()

    const multiple = recentGameTypes({
      tabs: ALL_TABS,
      recent: [
        { system: "mtg", format: "commander" },
        { system: "lorcana", format: "core" },
      ],
    })
    view.rerender(
      <ThemeProvider initialContext="dark">
        <GamePickerBody
          tabs={ALL_TABS}
          recentTypes={multiple}
          selectedId="commander"
          counterDetail={counterDetail}
          onClose={jest.fn()}
          onChoose={onChoose}
        />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("game-recent-lorcana-core"))
    expect(onChoose).toHaveBeenCalledWith(expect.objectContaining({ id: "lorcana-core" }))
  })

  it("gives every grid tile the same width basis and lets its text shrink to fit", () => {
    const view = renderThemed(
      <GamePickerBody
        tabs={ALL_TABS}
        selectedId="commander"
        counterDetail={counterDetail}
        onClose={jest.fn()}
        onChoose={jest.fn()}
      />,
    )

    for (const tile of view.getAllByTestId(/^game-tab-/)) {
      expect(StyleSheet.flatten(tile.props.style)).toMatchObject({
        flexGrow: 1,
        flexShrink: 1,
        width: 0,
        minWidth: 0,
      })
    }
    expect(view.getByText("6 shields").props.adjustsFontSizeToFit).toBe(true)
  })

  it("delegates opening to onOpenPicker when hosted inside a parent sheet", () => {
    const onOpenPicker = jest.fn()
    const view = renderThemed(
      <GamePicker
        tabs={ALL_TABS}
        selectedId="commander"
        detail={detail}
        counterDetail={counterDetail}
        onChoose={jest.fn()}
        onOpenPicker={onOpenPicker}
      />,
    )
    fireEvent.press(view.getByTestId("game-picker-trigger"))
    expect(onOpenPicker).toHaveBeenCalledTimes(1)
    expect(view.queryByTestId("game-picker-sheet")).toBeNull()
  })
})
