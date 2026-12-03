import { fireEvent, render, within } from "@testing-library/react-native"

import * as seatCommander from "@/features/decks/seatCommander"
import { asPlayerId } from "@/features/game/domain"
import type { CommanderBoardPlayer } from "@/features/game/types"
import { ThemeProvider } from "@/theme/context"

import { commanderBoardSeats } from "./commanderDamageLayout"
import { CommanderTable, type CommanderTableProps } from "./CommanderTable"

const players: CommanderBoardPlayer[] = [
  { id: asPlayerId("ada"), name: "Ada", color: "#41476E" },
  { id: asPlayerId("bo"), name: "Bo", color: "#B85535" },
  { id: asPlayerId("cy"), name: "Cy", color: "#3A7358" },
]
const [ada, bo, cy] = players.map(({ id }) => id)
const { seats } = commanderBoardSeats(
  [[0, 1], [2]],
  players.map(({ id }) => id),
)

function renderTable(props: Partial<CommanderTableProps> = {}) {
  const onAdjust = jest.fn()
  const view = render(
    <ThemeProvider initialContext="dark">
      <CommanderTable
        seat={{ x: 0, y: 0, width: 300, height: 400 }}
        grid={{ x: 40, y: 40 }}
        rotation={0}
        seatNumber={1}
        color="#41476E"
        ownerPlayerId={ada}
        players={players}
        seats={seats}
        first={{}}
        partner={{}}
        lethal={21}
        canAdjust={() => true}
        onAdjust={onAdjust}
        onClose={jest.fn()}
        {...props}
      />
    </ThemeProvider>,
  )
  return { view, onAdjust }
}

const cell = (view: ReturnType<typeof render>, id: string) =>
  view.getByTestId(`commander-table-cell-1-${id}`)
const addStep = (view: ReturnType<typeof render>, id: string) =>
  view.getByTestId(`commander-table-cell-1-${id}-add`)
const subtractStep = (view: ReturnType<typeof render>, id: string) =>
  view.getByTestId(`commander-table-cell-1-${id}-subtract`)

describe("CommanderTable", () => {
  it("adds 1 on the top half and takes 1 off on the bottom half, disabling subtract at 0", () => {
    const { view, onAdjust } = renderTable({ first: { [bo]: 4 } })
    const boAdd = addStep(view, bo)
    const boSub = subtractStep(view, bo)
    expect(boAdd.props.accessibilityRole).toBe("button")
    expect(boAdd.props.accessibilityLabel).toBe("4 commander damage from Bo, Add 1")
    expect(boSub.props.accessibilityRole).toBe("button")
    expect(boSub.props.accessibilityLabel).toBe("4 commander damage from Bo, Take 1 off")
    expect(boSub.props.accessibilityState).toEqual({ disabled: false })

    fireEvent.press(boAdd)
    fireEvent.press(boSub)
    expect(onAdjust.mock.calls).toEqual([
      [bo, undefined, 1],
      [bo, undefined, -1],
    ])

    const cySub = subtractStep(view, cy)
    expect(cySub.props.accessibilityState).toEqual({ disabled: true })
    fireEvent.press(cySub)
    expect(onAdjust).toHaveBeenCalledTimes(2)
  })

  it("shows an opponent's mark at 0, then the number and their name", () => {
    const { view } = renderTable({ first: { [bo]: 4 } })
    expect(
      within(cell(view, cy)).getByTestId("player-mark-seat-3", { includeHiddenElements: true }),
    ).toBeTruthy()
    expect(within(cell(view, cy)).queryByText("Cy")).toBeNull()
    expect(cell(view, bo)).toHaveTextContent("4Bo")
    expect(within(cell(view, bo)).queryByTestId("player-mark-seat-2")).toBeNull()
  })

  it("labels the reader's own cell and gives it no taps", () => {
    const { view } = renderTable()
    expect(view.getByText("Damage to you")).toBeTruthy()
    expect(view.queryByTestId(`commander-table-cell-1-${ada}`)).toBeNull()
    expect(view.queryByTestId(`commander-table-cell-1-${ada}-add`)).toBeNull()
    expect(view.queryByTestId(`commander-table-cell-1-${ada}-subtract`)).toBeNull()
  })

  it("splits partners into halves named for each commander, each half stepping independently", () => {
    const decks = jest
      .spyOn(seatCommander, "useSeatCommanders")
      .mockImplementation((deck) => (deck ? [{ name: "Tymna" }, { name: "Kraum" }] : []))
    try {
      const { view, onAdjust } = renderTable({
        first: { [bo]: 3 },
        partner: { [bo]: 0 },
        deckOf: (id) => (id === bo ? { deckKey: "k", fingerprint: "f" } : undefined),
      })
      expect(cell(view, bo)).toHaveTextContent("3Tymna")
      expect(cell(view, `${bo}-partner`)).toHaveTextContent("Kraum")
      fireEvent.press(addStep(view, bo))
      fireEvent.press(subtractStep(view, bo))
      fireEvent.press(addStep(view, `${bo}-partner`))
      expect(subtractStep(view, `${bo}-partner`).props.accessibilityState).toEqual({
        disabled: true,
      })
      fireEvent.press(subtractStep(view, `${bo}-partner`))
      expect(onAdjust.mock.calls).toEqual([
        [bo, undefined, 1],
        [bo, undefined, -1],
        [bo, 1, 1],
      ])
      expect(view.queryByTestId(`commander-table-cell-1-${cy}-partner`)).toBeNull()
    } finally {
      decks.mockRestore()
    }
  })

  it("splits an opponent whose partner has dealt damage even without their deck, and never when the game has one commander", () => {
    const { view, onAdjust } = renderTable({ first: { [bo]: 3 }, partner: { [bo]: 2 } })
    expect(cell(view, `${bo}-partner`)).toHaveTextContent("2Partner")
    fireEvent.press(subtractStep(view, `${bo}-partner`))
    expect(onAdjust).toHaveBeenCalledWith(bo, 1, -1)
    view.unmount()

    const single = renderTable({ first: { [bo]: 3 }, partner: { [bo]: 2 }, singleCommander: true })
    expect(single.view.queryByTestId(`commander-table-cell-1-${bo}-partner`)).toBeNull()
  })

  it("reads only, rendering no steppers where this device can't write for the attacker", () => {
    const { view, onAdjust } = renderTable({ first: { [bo]: 4 }, canAdjust: (from) => from !== bo })
    expect(view.queryByTestId(`commander-table-cell-1-${bo}-add`)).toBeNull()
    expect(view.queryByTestId(`commander-table-cell-1-${bo}-subtract`)).toBeNull()
    expect(cell(view, bo).props.accessibilityRole).toBe("text")
    expect(cell(view, bo).props.accessibilityLabel).toBe("4 commander damage from Bo")
    fireEvent.press(cell(view, bo))
    fireEvent.press(addStep(view, cy))
    expect(onAdjust.mock.calls).toEqual([[cy, undefined, 1]])
  })
})
