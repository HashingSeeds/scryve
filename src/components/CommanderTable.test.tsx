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
        safe={{ x: 0, y: 0, width: 600, height: 800 }}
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

describe("CommanderTable", () => {
  it("adds 1 on a tap and takes 1 off on a hold, never below 0", () => {
    const { view, onAdjust } = renderTable({ first: { [bo]: 4 } })
    fireEvent.press(cell(view, bo))
    fireEvent(cell(view, bo), "longPress")
    expect(onAdjust.mock.calls).toEqual([
      [bo, undefined, 1],
      [bo, undefined, -1],
    ])
    fireEvent(cell(view, cy), "longPress")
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
  })

  it("splits partners into halves named for each commander, each half its own slot", () => {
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
      expect(view.getByTestId(`commander-table-cell-1-${bo}-partner`)).toHaveTextContent("Kraum")
      fireEvent.press(view.getByTestId(`commander-table-cell-1-${bo}-partner`))
      expect(onAdjust).toHaveBeenCalledWith(bo, 1, 1)
      expect(view.queryByTestId(`commander-table-cell-1-${cy}-partner`)).toBeNull()
    } finally {
      decks.mockRestore()
    }
  })

  it("splits an opponent whose partner has dealt damage even without their deck, and never when the game has one commander", () => {
    const { view } = renderTable({ first: { [bo]: 3 }, partner: { [bo]: 2 } })
    expect(view.getByTestId(`commander-table-cell-1-${bo}-partner`)).toHaveTextContent("2Partner")
    view.unmount()

    const single = renderTable({ first: { [bo]: 3 }, partner: { [bo]: 2 }, singleCommander: true })
    expect(single.view.queryByTestId(`commander-table-cell-1-${bo}-partner`)).toBeNull()
  })

  it("reads only, where this device can't write for the attacker", () => {
    const { view, onAdjust } = renderTable({ first: { [bo]: 4 }, canAdjust: (from) => from !== bo })
    fireEvent.press(cell(view, bo))
    fireEvent.press(cell(view, cy))
    expect(onAdjust.mock.calls).toEqual([[cy, undefined, 1]])
  })
})
