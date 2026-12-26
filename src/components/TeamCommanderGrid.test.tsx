import { Dimensions, StyleSheet } from "react-native"
import { act, fireEvent, render, within } from "@testing-library/react-native"

import { createLocalGame } from "@/features/game/domain"
import { ThemeProvider } from "@/theme/context"

import { PlayerGrid } from "./PlayerGrid"
import { PLAYER_GRID_LAYOUT_VARIANTS, type PlayerGridLayoutVariant } from "../../convex/lib/layouts"

const PORTRAIT = { width: 390, height: 844 }

function renderTeams(teams: number, layoutVariant: PlayerGridLayoutVariant) {
  act(() => Dimensions.set({ window: { ...PORTRAIT, scale: 3, fontScale: 1 } }))
  const { players } = createLocalGame({
    players: Array.from({ length: teams * 2 }, (_, seat) => ({
      name: `Player ${seat + 1}`,
      color: "#41476E",
    })),
    startingLife: 60,
    system: "mtg",
    format: "commander",
    now: 1,
  })
  const commit = jest.fn()
  const view = render(
    <ThemeProvider>
      <PlayerGrid
        players={players}
        teams={Array.from({ length: teams }, (_, team) =>
          players.slice(team * 2, team * 2 + 2).map(({ id }) => id),
        )}
        layoutVariant={layoutVariant}
        commanderDamage={{ incomingFor: () => ({}), lethal: 21, commit }}
        onChange={jest.fn()}
      />
    </ThemeProvider>,
  )
  fireEvent(view.getByTestId("player-grid"), "layout", {
    nativeEvent: { layout: { x: 0, y: 0, ...PORTRAIT } },
  })
  const leads = Array.from({ length: teams }, (_, team) => team * 2 + 1)
  for (const lead of leads)
    fireEvent(view.getByTestId(`life-card-seat-${lead}`), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 180, height: 180 } },
    })
  const board = view
    .getAllByTestId(/^player-grid-row-/)
    .map((row) =>
      within(row)
        .queryAllByTestId(/^player-cell-seat-/)
        .map(({ props }) => Number(props.testID.replace("player-cell-seat-", ""))),
    )
    .filter((row) => row.length > 0)
  return { view, players, commit, leads, board }
}

describe("a team zone's commander damage grid", () => {
  it.each(
    [2, 3, 4, 5].flatMap((teams) =>
      PLAYER_GRID_LAYOUT_VARIANTS.map((layout) => ({ teams, layout })),
    ),
  )("arranges $teams teams like the $layout board", ({ teams, layout }) => {
    const { view, players, leads, board } = renderTeams(teams, layout)
    for (const lead of leads) {
      const rows = view
        .getByTestId(`commander-map-seat-${lead}`)
        .children.filter((row) => typeof row !== "string")
        .map((row) =>
          within(row)
            .getAllByTestId(/^commander-(own|cell)-seat-/, { includeHiddenElements: true })
            .map(({ props }) => {
              const from = players.findIndex(({ id }) => props.testID.endsWith(`-${id}`))
              return from < 0 ? lead : from + 1
            }),
        )
      expect(rows).toEqual(board)
    }
  })

  it("opens a table with side-by-side teams beside each other, and corrects the right team", () => {
    const { view, players, commit } = renderTeams(4, "tabletop")
    fireEvent(view.getByTestId("commander-strip-seat-7"), "layout", {
      nativeEvent: { layout: { x: 80, y: 90, width: 60, height: 80 } },
    })
    fireEvent.press(view.getByTestId("commander-grid-seat-7"))
    const cell = (seat: number) => `commander-table-cell-7-${players[seat - 1].id}`
    const tile = (seat: number) => StyleSheet.flatten(view.getByTestId(cell(seat)).props.style)

    expect(tile(3).top).toBe(tile(5).top)
    expect(tile(3).left).toBeLessThan(Number(tile(5).left))
    expect(tile(1).top).toBeLessThan(Number(tile(3).top))

    fireEvent.press(view.getByTestId(`${cell(5)}-add`))
    expect(commit).toHaveBeenCalledWith(players[4].id, [{ toPlayerId: players[6].id, delta: 1 }])
  })
})
