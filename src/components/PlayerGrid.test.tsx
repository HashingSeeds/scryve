import { AccessibilityInfo, Dimensions, StyleSheet } from "react-native"
import { act, fireEvent, render, within } from "@testing-library/react-native"
import { LinearGradient } from "react-native-svg"

import { ARM_IDLE_MS, WHO_MS } from "@/features/game/commanderWho"
import { asPlayerId } from "@/features/game/domain"
import { swapSeats } from "@/features/game/playerLayouts"
import { playSystemRules, playTableRules } from "@/features/game/playSystems"
import { createTableActions, type TableRuntime } from "@/features/game/tableRuntime"
import type { GamePlayer } from "@/features/game/types"
import { ThemeProvider } from "@/theme/context"
import { spacing } from "@/theme/spacing"
import { accessibleForeground } from "@/utils/colorContrast"

import { EdgeTabsShownContext } from "./EdgeTabs"
import { LifeCard } from "./LifeCard"
import { lifeControlTestId } from "./LifeControls"
import {
  COMPACT_LIFE_GLYPH_LINE_HEIGHT,
  COMPACT_LIFE_TARGET_SIZE,
  LIFE_GLYPH_LINE_HEIGHT,
  LIFE_TARGET_SIZE,
} from "./playerCardTypes"
import {
  getCellSize,
  getLifeFontSize,
  getPlayerContentRotation,
  getPlayerGridLayout,
  getPlayerGridLayoutOptions,
  getPlayerGridMenuAnchor,
  getPlayerGridRowFlex,
  getPlayerGridRows,
  getCornerCutout,
  getScreenCornerSquaringStyle,
  PlayerGrid,
} from "./PlayerGrid"
import { EDGE_TAB } from "./playerGridLayout"
import { seatMarkArt } from "./SeatIdentity"
import { shapeForSeat } from "../../convex/lib/appearance"
import type { OutState } from "../../convex/lib/outReason"
import { EMPTY_TABLE, type TableState } from "../../convex/lib/table"
import { teamTableRules } from "../../convex/lib/twoHeadedGiant"

function players(count: number) {
  return Array.from({ length: count }, (_, seat) => ({
    id: asPlayerId(`player-${seat}`),
    name: `Player ${seat + 1}`,
    color: "#41476E",
    life: 20,
    seat,
  }))
}

const idleCommanderDamage = {
  incomingFor: () => ({}),
  lethal: 21,
  commit: jest.fn(),
}

function tableGrid(table: TableState) {
  const seats = players(2)
  const rules = playTableRules("mtg", "commander")
  const submit = jest.fn(() => true)
  const runtime: TableRuntime = {
    table,
    tableRules: rules,
    ...createTableActions(
      () => ({
        table,
        rules,
        playerIds: seats.map(({ id }) => id),
        lifeOf: () => 40,
        canAct: () => true,
      }),
      submit,
    ),
  }
  const view = render(
    <ThemeProvider>
      <PlayerGrid
        players={seats}
        table={runtime}
        outState={{
          counter: playSystemRules("mtg").counter,
          tableRules: rules,
          table,
          lives: seats.map(({ id, life }) => ({ playerId: id, life })),
        }}
        onChange={jest.fn()}
      />
    </ThemeProvider>,
  )
  for (const seat of seats.keys())
    fireEvent(view.getByTestId(`life-card-seat-${seat + 1}`), "layout", {
      nativeEvent: { layout: { width: 300, height: 400, x: 0, y: 0 } },
    })
  return { view, submit }
}

// why: the table stays on its seat and puts Close on the grid, so it needs a measured board and grid.
function openTable(view: ReturnType<typeof render>, seat: number) {
  fireEvent(view.getByTestId("player-grid"), "layout", {
    nativeEvent: { layout: { width: 400, height: 800, x: 0, y: 0 } },
  })
  const layout = { nativeEvent: { layout: { width: 40, height: 40, x: 16, y: 16 } } }
  fireEvent(view.getByTestId(`commander-strip-seat-${seat}`), "layout", layout)
  fireEvent(view.getByTestId(`commander-grid-seat-${seat}`), "layout", layout)
  fireEvent.press(view.getByTestId(`commander-grid-seat-${seat}`))
}

function layoutCards(view: ReturnType<typeof render>) {
  for (const card of view.queryAllByTestId(/^life-card-seat-\d+$/))
    fireEvent(card, "layout", { nativeEvent: { layout: { width: 300, height: 400, x: 0, y: 0 } } })
}

describe("PlayerGrid", () => {
  it("names each teammate in their own top corner of one team zone, reading with the total", () => {
    const seats = players(4)
    const view = render(
      <ThemeProvider initialContext="dark">
        <PlayerGrid
          players={seats}
          teams={[
            [seats[0].id, seats[1].id],
            [seats[2].id, seats[3].id],
          ]}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    layoutCards(view)

    expect(view.queryAllByTestId(/^life-card-seat-\d+$/).map(({ props }) => props.testID)).toEqual([
      "life-card-seat-1",
      "life-card-seat-3",
    ])
    const zone = within(view.getByTestId("life-card-seat-1"))
    expect(zone.getByTestId("team-identity-seat-1")).toHaveTextContent("Player 1")
    expect(zone.getByTestId("team-identity-seat-2")).toHaveTextContent("Player 2")
    const [first, second] = ["team-identity-seat-1", "team-identity-seat-2"].map((id) =>
      StyleSheet.flatten(zone.getByTestId(id).props.style),
    )
    expect(first).toMatchObject({ flexDirection: "row" })
    expect(first.left).toBeGreaterThan(0)
    expect(second).toMatchObject({ flexDirection: "row-reverse" })
    expect(second.right).toBeGreaterThan(0)
  })

  it("sits a commander team's heads far enough in from the card that a grown ring stays on it", () => {
    const seats = players(4)
    const ids = seats.map(({ id }) => id)
    const heads = (commanderDamage?: typeof idleCommanderDamage) => {
      const view = render(
        <ThemeProvider>
          <PlayerGrid
            players={seats}
            teams={[ids.slice(0, 2), ids.slice(2)]}
            commanderDamage={commanderDamage}
            onChange={jest.fn()}
          />
        </ThemeProvider>,
      )
      layoutCards(view)
      return [1, 2].map((seat) =>
        StyleSheet.flatten(view.getByTestId(`team-identity-seat-${seat}`).props.style),
      )
    }
    const plain = heads()
    const commander = heads(idleCommanderDamage)
    commander.forEach((head, index) => {
      const art = seatMarkArt(shapeForSeat(index + 1))
      // why: the grown ring reaches 1.3 × 4 × 0.42 of the mark's shorter side across, centered on the mark.
      const ring = 1.3 * 4 * 0.42 * Math.min(art.width, art.height)
      expect(head.top).toBeGreaterThanOrEqual((ring - art.height) / 2)
      expect(head[index === 0 ? "left" : "right"]).toBeGreaterThanOrEqual((ring - art.width) / 2)
      expect(head.top).toBeGreaterThan(Number(plain[index]?.top))
    })
  })

  it("wakes the opposing team's heads after a − on a zone and lands the hit on the zone's lead", () => {
    const seats = players(4)
    const ids = seats.map(({ id }) => id)
    const onChange = jest.fn()
    const commit = jest.fn()
    const view = render(
      <ThemeProvider>
        <PlayerGrid
          players={seats}
          teams={[ids.slice(0, 2), ids.slice(2)]}
          commanderDamage={{ ...idleCommanderDamage, commit }}
          onChange={onChange}
        />
      </ThemeProvider>,
    )
    const zone = (seat: number) =>
      view.UNSAFE_getAllByType(LifeCard).find(({ props }) => props.seatNumber === seat)!
    act(() => zone(1).props.onChange(-2))
    expect(zone(1).props.team.heads[0].commander.who).toBeUndefined()
    act(() => zone(3).props.team.heads[1].commander.who.onPress(undefined, false))
    expect(onChange).toHaveBeenLastCalledWith(ids[0], 2)
    expect(commit).toHaveBeenCalledWith(ids[3], [{ toPlayerId: ids[0], delta: 2 }])
  })

  it("fills each team zone with its color and shows its own mark and one pip per opposing team at its stronger commander", () => {
    const colors = ["#B85636", "#39755C", "#A33A52"]
    const seats = players(6).map((seat) => ({ ...seat, color: colors[Math.floor(seat.seat / 2)] }))
    const ids = seats.map(({ id }) => id)
    const totals: Record<string, number> = { [ids[2]]: 9, [ids[3]]: 14, [ids[4]]: 3 }
    const view = render(
      <ThemeProvider>
        <PlayerGrid
          players={seats}
          teams={[ids.slice(0, 2), ids.slice(2, 4), ids.slice(4)]}
          commanderDamage={{
            ...idleCommanderDamage,
            incomingFor: (to, commander) =>
              to !== ids[0] ? {} : commander ? { [ids[4]]: 16 } : totals,
          }}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    const [zone] = view.UNSAFE_getAllByType(LifeCard)
    expect(zone.props.color).toBe("#B85636")
    const { seats: pips, incoming, split, players: shown } = zone.props.commanderDamage
    expect(pips.map(({ playerId }: { playerId: string }) => playerId)).toEqual([
      ids[0],
      ids[2],
      ids[4],
    ])
    expect(incoming).toEqual({ [ids[2]]: 14, [ids[4]]: 16 })
    expect(split).toEqual({})
    expect(shown.find(({ id }: { id: string }) => id === ids[2]).color).toBe("#39755C")
  })

  it("opens a seat's commander table from its grid, commits a tap like a hit, and closes from its X", () => {
    const seats = players(4)
    const ids = seats.map(({ id }) => id)
    const commit = jest.fn()
    const view = render(
      <ThemeProvider>
        <PlayerGrid
          players={seats}
          commanderDamage={{ ...idleCommanderDamage, commit }}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    openTable(view, 1)
    fireEvent.press(view.getByTestId(`commander-table-cell-1-${ids[2]}-add`))
    expect(commit).toHaveBeenCalledWith(ids[2], [{ toPlayerId: ids[0], delta: 1 }])
    fireEvent.press(view.getByTestId("commander-table-close-1"))
    expect(view.queryByTestId("commander-table-1")).toBeNull()
  })

  it("puts a 2HG table correction on the opposing team's stronger head", () => {
    const seats = players(4)
    const ids = seats.map(({ id }) => id)
    const commit = jest.fn()
    const view = render(
      <ThemeProvider>
        <PlayerGrid
          players={seats}
          teams={[ids.slice(0, 2), ids.slice(2)]}
          commanderDamage={{
            ...idleCommanderDamage,
            incomingFor: (to, commander) => (to === ids[0] && !commander ? { [ids[3]]: 5 } : {}),
            commit,
          }}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    openTable(view, 1)
    // why: the opposing team reads as one cell, under its lead, at its stronger head's total.
    const team = view.getByTestId(`commander-table-cell-1-${ids[2]}`)
    expect(team).toHaveTextContent(/^5/)
    expect(view.getByText("Damage to you")).toBeTruthy()
    fireEvent.press(view.getByTestId(`commander-table-cell-1-${ids[2]}-subtract`))
    expect(commit).toHaveBeenCalledWith(ids[3], [{ toPlayerId: ids[0], delta: -1 }])
  })

  it("leaves only the opened teammate's counters reachable while their bag sheet covers the zone", () => {
    const seats = players(4)
    const rules = teamTableRules(playTableRules("mtg", "limited"))
    const table: TableState = {
      ...EMPTY_TABLE,
      players: {
        [seats[0].id]: { counters: { poison: 2 } },
        [seats[1].id]: { counters: { poison: 2 } },
      },
    }
    const runtime: TableRuntime = {
      table,
      tableRules: rules,
      ...createTableActions(
        () => ({
          table,
          rules,
          playerIds: seats.map(({ id }) => id),
          lifeOf: () => 30,
          canAct: () => true,
        }),
        jest.fn(() => true),
      ),
    }
    const view = render(
      <ThemeProvider initialContext="dark">
        <PlayerGrid
          players={seats}
          table={runtime}
          teams={[
            [seats[0].id, seats[1].id],
            [seats[2].id, seats[3].id],
          ]}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    layoutCards(view)
    const zone = within(view.getByTestId("life-card-seat-1"))
    expect(zone.getByTestId("counter-chip-1-poison")).toBeTruthy()
    expect(zone.getByTestId("seat-bag-seat-2")).toBeTruthy()

    fireEvent.press(zone.getByTestId("seat-bag-seat-1"))
    expect(zone.getByTestId("counter-sheet-seat-1")).toBeTruthy()
    expect(zone.queryByTestId("counter-chip-1-poison")).toBeNull()
    expect(zone.queryByTestId("seat-bag-seat-2")).toBeNull()

    fireEvent.press(zone.getByTestId("counter-close-1"))
    expect(zone.getByTestId("counter-chip-1-poison")).toBeTruthy()
    expect(zone.getByTestId("seat-bag-seat-2")).toBeTruthy()

    fireEvent(zone.getByTestId("counter-chip-1-poison"), "longPress")
    expect(zone.getByTestId("counter-sheet-seat-1")).toBeTruthy()
    expect(zone.queryByTestId("seat-bag-seat-1")).toBeNull()
    expect(zone.queryByTestId("seat-bag-seat-2")).toBeNull()
  })

  it("acts as the second teammate on a device that holds only that seat", () => {
    const seats = players(4)
    const rules = teamTableRules(playTableRules("mtg", "commander"))
    const table: TableState = {
      ...EMPTY_TABLE,
      players: {
        [seats[0].id]: { counters: { poison: 2 } },
        [seats[1].id]: { counters: { poison: 2 } },
      },
    }
    const adjustCounter = jest.fn()
    const runtime: TableRuntime = {
      table,
      tableRules: rules,
      ...createTableActions(
        () => ({
          table,
          rules,
          playerIds: seats.map(({ id }) => id),
          lifeOf: () => 60,
          canAct: () => true,
        }),
        jest.fn(() => true),
      ),
      adjustCounter,
    }
    const onChange = jest.fn()
    const held = (player: GamePlayer) => player.id === seats[1].id
    const view = render(
      <ThemeProvider initialContext="dark">
        <PlayerGrid
          players={seats}
          table={runtime}
          teams={[
            [seats[0].id, seats[1].id],
            [seats[2].id, seats[3].id],
          ]}
          isPlayerOwned={held}
          isPlayerDisabled={(player) => !held(player)}
          commanderDamage={idleCommanderDamage}
          onChange={onChange}
        />
      </ThemeProvider>,
    )
    layoutCards(view)
    const zone = within(view.getByTestId("life-card-seat-1"))

    fireEvent.press(zone.getByTestId("counter-chip-1-poison"))
    expect(adjustCounter).toHaveBeenLastCalledWith(seats[1].id, "poison", 1)
    fireEvent.press(zone.getByTestId(lifeControlTestId(1, -1)))
    expect(onChange).toHaveBeenLastCalledWith(seats[1].id, expect.anything())

    expect(zone.queryByTestId("seat-bag-seat-1")).toBeNull()
    expect(zone.getByTestId("seat-bag-seat-2")).toBeTruthy()
  })

  it("gives a team zone the claim of the teammate this device holds, and keeps both teammates' rolls apart", () => {
    const seats = players(4)
    const roll = { kind: "roll" as const, roll: { tool: "d20" as const, value: 7 } }
    const claim = { kind: "claim" as const }
    const onPressChip = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <PlayerGrid
          players={seats}
          teams={[
            [seats[0].id, seats[1].id],
            [seats[2].id, seats[3].id],
          ]}
          dice={{
            seatFor: () => undefined,
            chipsFor: ({ id }) =>
              id === seats[1].id ? [roll, claim] : id === seats[0].id ? [roll] : [],
            onPressSeat: jest.fn(),
            onChoose: jest.fn(),
            onPressChip,
          }}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    layoutCards(view)

    fireEvent.press(view.getByTestId("dice-chip-1-claim"))
    expect(onPressChip).toHaveBeenLastCalledWith(seats[1], claim)
    fireEvent.press(view.getByTestId("dice-chip-1-d20"))
    expect(onPressChip).toHaveBeenLastCalledWith(seats[1], roll)
    fireEvent.press(view.getByTestId(`dice-chip-1-${seats[0].id}-d20`))
    expect(onPressChip).toHaveBeenLastCalledWith(
      seats[0],
      expect.objectContaining({ kind: "roll", seatId: seats[0].id }),
    )
  })

  it("draws a foil player's Pro mark in foil on a Pokémon seat, and leaves a free mark flat", () => {
    const rules = playTableRules("pokemon", "standard")
    const table = EMPTY_TABLE
    const runtime: TableRuntime = {
      table,
      tableRules: rules,
      ...createTableActions(
        () => ({ table, rules, playerIds: [], lifeOf: () => 6, canAct: () => true }),
        () => true,
      ),
    }
    const [crown, circle] = players(2)
    const view = render(
      <ThemeProvider>
        <PlayerGrid
          players={[
            { ...crown, shape: "crown" },
            { ...circle, shape: "circle" },
          ]}
          system="pokemon"
          table={runtime}
          isPlayerFoil={() => true}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )

    const gradients = (seat: number) =>
      within(view.getByTestId(`seat-identity-seat-${seat}`)).UNSAFE_queryAllByType(LinearGradient)
    expect(gradients(1)).toHaveLength(1)
    expect(gradients(2)).toHaveLength(0)
  })

  it("sends a seat's life change to the latest onChange after the board re-renders", () => {
    const first = jest.fn()
    const latest = jest.fn()
    const view = render(
      <ThemeProvider>
        <PlayerGrid players={players(2)} onChange={first} />
      </ThemeProvider>,
    )
    view.rerender(
      <ThemeProvider>
        <PlayerGrid players={players(2)} onChange={latest} />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("life-seat-1-1"))
    expect(first).not.toHaveBeenCalled()
    expect(latest).toHaveBeenCalledWith(asPlayerId("player-0"), 1)
  })

  it("reveals the board only once life totals have their measured size", () => {
    const window = Dimensions.get("window")
    Dimensions.set({
      window: { width: 390, height: 844, scale: 3, fontScale: 1 },
    })
    const view = render(
      <ThemeProvider initialContext="light">
        <PlayerGrid players={players(2)} onChange={jest.fn()} />
      </ThemeProvider>,
    )
    const grid = () => view.getByTestId("player-grid")
    const fontSize = () =>
      StyleSheet.flatten(view.getByTestId("life-total-seat-1").props.style).fontSize
    const initialFontSize = fontSize()
    const initialOpacity = StyleSheet.flatten(grid().props.style).opacity ?? 1

    fireEvent(grid(), "layout", {
      nativeEvent: { layout: { width: 390, height: 800, x: 0, y: 0 } },
    })

    const measuredFontSize = fontSize()
    const measuredOpacity = StyleSheet.flatten(grid().props.style).opacity ?? 1
    view.unmount()
    Dimensions.set({ window })
    expect(measuredFontSize).toBeGreaterThan(initialFontSize)
    expect(initialOpacity).toBe(0)
    expect(measuredOpacity).toBe(1)
  })

  it("shows each seat its own counters and designations and sends chip taps for that seat", () => {
    const { view, submit } = tableGrid({
      designations: { monarch: "player-1" },
      players: { "player-0": { counters: { poison: 2 } } },
    })

    expect(view.queryByTestId("designation-chip-1-monarch")).toBeNull()
    expect(view.getByTestId("designation-chip-2-monarch")).toBeTruthy()
    expect(view.queryByTestId("counter-chip-2-poison")).toBeNull()
    fireEvent.press(view.getByTestId("counter-chip-1-poison"))
    expect(submit).toHaveBeenCalledWith(
      { kind: "counter.changed", playerId: "player-0", counterId: "poison", delta: 1 },
      expect.any(String),
    )
  })

  it("shades a seat out on life but keeps its life controls live", () => {
    const seats = players(2).map((seat, index) => (index === 0 ? { ...seat, life: 0 } : seat))
    const onChange = jest.fn()
    const outState: OutState = {
      counter: playSystemRules("mtg").counter,
      tableRules: playTableRules("mtg", "standard"),
      lives: seats.map(({ id, life }) => ({ playerId: id, life })),
    }
    const view = render(
      <ThemeProvider>
        <PlayerGrid players={seats} system="mtg" outState={outState} onChange={onChange} />
      </ThemeProvider>,
    )

    expect(view.getByTestId("life-card-seat-1")).toHaveProp(
      "accessibilityLabel",
      "Seat 1, Player 1, out: life",
    )
    expect(view.getByTestId("life-out-label-seat-1")).toBeTruthy()
    expect(view.queryByTestId("life-eliminated-seat-2")).toBeNull()
    fireEvent.press(view.getByTestId(lifeControlTestId(1, 1)))
    expect(onChange).toHaveBeenCalledWith(seats[0].id, 1)
  })

  it("names the commander that knocked a seat out", () => {
    const seats = players(2)
    const outState: OutState = {
      counter: playSystemRules("mtg").counter,
      tableRules: playTableRules("mtg", "commander"),
      lives: seats.map(({ id, life }) => ({ playerId: id, life })),
      commanderDamage: {
        lethal: 21,
        totals: [{ fromPlayerId: seats[1].id, toPlayerId: seats[0].id, total: 21 }],
      },
    }
    const view = render(
      <ThemeProvider>
        <PlayerGrid players={seats} system="mtg" outState={outState} onChange={jest.fn()} />
      </ThemeProvider>,
    )

    expect(view.getByTestId("life-card-seat-1")).toHaveProp(
      "accessibilityLabel",
      "Seat 1, Player 1, out: 21 commander damage from Player 2",
    )
    expect(view.getByTestId("life-out-amount-seat-1").props.children).toBe("21")
  })

  it("reads a seat at its losing poison count as out, and keeps its counters editable", () => {
    const { view, submit } = tableGrid({
      designations: {},
      players: { "player-0": { counters: { poison: 10 } } },
    })

    expect(view.getByTestId("life-eliminated-seat-1")).toBeTruthy()
    expect(view.getByTestId("life-card-seat-1")).toHaveProp(
      "accessibilityLabel",
      "Seat 1, Player 1, out: poison",
    )
    expect(view.queryByTestId("life-eliminated-seat-2")).toBeNull()
    fireEvent(view.getByTestId("counter-chip-1-poison"), "longPress")
    fireEvent.press(view.getByTestId("counter-edit-1-poison-minus"))
    expect(submit).toHaveBeenCalledWith(
      { kind: "counter.changed", playerId: "player-0", counterId: "poison", delta: -1 },
      expect.any(String),
    )
  })

  it("asks whose commander dealt a −, labels it from the tapped mark, stops asking after a pause, and lands − taps after an armed mark as its damage", () => {
    jest.useFakeTimers()
    const seats = players(3)
    const ids = seats.map(({ id }) => id)
    const onChange = jest.fn()
    const commit = jest.fn()
    const view = render(
      <ThemeProvider>
        <PlayerGrid
          players={seats}
          commanderDamage={{ ...idleCommanderDamage, commit, canLabel: (id) => id !== ids[2] }}
          onChange={onChange}
        />
      </ThemeProvider>,
    )
    const who = (seat: number) => view.UNSAFE_getAllByType(LifeCard)[seat].props.commanderDamage.who
    try {
      act(() => view.UNSAFE_getAllByType(LifeCard)[1].props.onChange(-3))
      expect(onChange).toHaveBeenCalledWith(ids[1], -3)
      expect(who(1)).toBeUndefined()
      // why: this device holds the defender, so it may label the hit from any opponent.
      expect(who(2)).toBeDefined()
      act(() => who(0).onPress(undefined))
      expect(onChange).toHaveBeenLastCalledWith(ids[1], 3)
      expect(commit).toHaveBeenCalledWith(ids[0], [{ toPlayerId: ids[1], delta: 3 }])
      expect(who(0).chosen).toEqual({ commander: undefined, armed: false })
      expect(who(2).elsewhere).toBe(true)

      act(() => jest.advanceTimersByTime(WHO_MS))
      expect(who(0)).toMatchObject({ idle: true })

      act(() => who(0).onPress(undefined))
      expect(who(0).chosen).toEqual({ commander: undefined, armed: true })
      onChange.mockClear()
      act(() => view.UNSAFE_getAllByType(LifeCard)[2].props.onChange(-2))
      expect(onChange).not.toHaveBeenCalled()
      expect(commit).toHaveBeenLastCalledWith(ids[0], [{ toPlayerId: ids[2], delta: 2 }])
      // why: the defender of the waiting hit can't take it, so its mark stays asleep until the wait ends.
      expect(who(2)).toBeUndefined()

      // why: a − on the armed seat itself stays plain, and its mark can still drop the arm.
      act(() => view.UNSAFE_getAllByType(LifeCard)[0].props.onChange(-1))
      expect(onChange).toHaveBeenLastCalledWith(ids[0], -1)
      expect(who(0).chosen).toEqual({ commander: undefined, armed: true })
      expect(view.UNSAFE_getAllByType(LifeCard)[2].props.commanderDamage.asking).toBe(true)

      act(() => view.UNSAFE_getAllByType(LifeCard)[1].props.onChange(-1))
      expect(view.UNSAFE_getAllByType(LifeCard)[2].props.commanderDamage.asking).toBe(true)
      expect(view.UNSAFE_getAllByType(LifeCard)[1].props.commanderDamage.asking).toBe(true)
    } finally {
      jest.useRealTimers()
    }
  })

  it("drains each awake mark over the board's timer, and stops the ring once a hit is labeled while armed", () => {
    jest.useFakeTimers()
    const seats = players(3)
    const ids = seats.map(({ id }) => id)
    const view = render(
      <ThemeProvider>
        <PlayerGrid
          players={seats}
          commanderDamage={{
            ...idleCommanderDamage,
            commit: jest.fn(),
            canLabel: (id) => id !== ids[2],
          }}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    const cards = () => view.UNSAFE_getAllByType(LifeCard)
    const who = (seat: number) => cards()[seat].props.commanderDamage.who
    try {
      // why: a defender's − wakes the opposing marks for the wake window, and the ring drains over that window.
      act(() => cards()[1].props.onChange(-3))
      const firstStart = who(0).window?.startedAt ?? 0
      expect(who(0).window).toEqual({ ms: WHO_MS, startedAt: expect.any(Number) })
      expect(who(1)).toBeUndefined()
      // why: another − while the mark is still awake restarts its window, so the ring starts over and ends at the new deadline.
      act(() => jest.advanceTimersByTime(WHO_MS / 2))
      act(() => cards()[1].props.onChange(-1))
      expect(who(0).window).toEqual({ ms: WHO_MS, startedAt: firstStart + WHO_MS / 2 })
      act(() => jest.advanceTimersByTime(WHO_MS / 2))
      expect(who(0).window).toEqual({ ms: WHO_MS, startedAt: firstStart + WHO_MS / 2 })
      act(() => jest.advanceTimersByTime(WHO_MS / 2))
      expect(who(0).window).toBeUndefined()

      // why: an armed mark's ring drains over the idle window until its first − lands.
      act(() => who(0).onPress(undefined))
      expect(who(0).window).toEqual({ ms: ARM_IDLE_MS, startedAt: expect.any(Number) })
      act(() => jest.advanceTimersByTime(ARM_IDLE_MS))
      expect(who(0).window).toBeUndefined()
      expect(who(0).chosen).toBeUndefined()

      act(() => who(0).onPress(undefined))
      act(() => cards()[2].props.onChange(-2))
      // why: with a hit on board there is no idle timer, so the armed mark has no ring to drain.
      expect(who(0).window).toBeUndefined()
      expect(who(0).chosen).toEqual({ commander: undefined, armed: true })
    } finally {
      jest.useRealTimers()
    }
  })

  it("outlines the − of each seat an armed attacker can hit, in the attacker's seat ink, and only while armed", () => {
    const seats = players(3).map((seat, index) =>
      index === 0 ? { ...seat, color: "#FFD60A" } : seat,
    )
    const ids = seats.map(({ id }) => id)
    const view = render(
      <ThemeProvider>
        <PlayerGrid
          players={seats}
          commanderDamage={{
            ...idleCommanderDamage,
            commit: jest.fn(),
            canLabel: (id) => id !== ids[2],
          }}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    const cards = () => view.UNSAFE_getAllByType(LifeCard)
    const armedInk = (seat: number) => cards()[seat].props.commanderDamage.armedInk
    expect(armedInk(1)).toBeUndefined()
    act(() => cards()[0].props.commanderDamage.who.onPress(undefined))
    expect(armedInk(0)).toBeUndefined()
    expect(armedInk(1)).toBe(accessibleForeground("#FFD60A"))
    expect(armedInk(2)).toBe(accessibleForeground("#FFD60A"))
    act(() => cards()[0].props.commanderDamage.who.onPress(undefined))
    expect(armedInk(1)).toBeUndefined()
    expect(armedInk(2)).toBeUndefined()
  })

  it.each([-90, 90])(
    "preserves five-player seats and commander grids when the board turns %i°",
    (boardRotation) => {
      const window = Dimensions.get("window")
      const gamePlayers = players(5)
      const commanderDamage = idleCommanderDamage
      const view = render(
        <ThemeProvider initialContext="dark">
          <PlayerGrid
            boardOrientation={{
              width: 390,
              height: 844,
              screenWidth: 390,
              screenHeight: 844,
              fontScale: 1,
              rotation: 0,
            }}
            players={gamePlayers}
            commanderDamage={commanderDamage}
            onChange={jest.fn()}
          />
        </ThemeProvider>,
      )
      const seatLayout = () =>
        view.UNSAFE_getAllByType(LifeCard).map(({ props }) => ({
          seatNumber: props.seatNumber,
          contentRotation: props.contentRotation,
          menuCorner: props.menuCorner,
          commanderSeats: props.commanderDamage.seats,
          commanderRows: props.commanderDamage.rows,
          commanderColumns: props.commanderDamage.columns,
        }))
      const portrait = seatLayout()
      act(() => Dimensions.set({ window: { width: 844, height: 390, scale: 3, fontScale: 1 } }))
      const pendingStyle = StyleSheet.flatten(view.getByTestId("player-grid").props.style)
      const pendingSeats = seatLayout()
      view.rerender(
        <ThemeProvider initialContext="dark">
          <PlayerGrid
            boardOrientation={{
              width: 390,
              height: 844,
              screenWidth: 844,
              screenHeight: 390,
              fontScale: 1,
              rotation: boardRotation,
            }}
            players={gamePlayers}
            commanderDamage={commanderDamage}
            onChange={jest.fn()}
          />
        </ThemeProvider>,
      )
      const transitionStyle = StyleSheet.flatten(view.getByTestId("player-grid").props.style)
      const landscapeSeats = seatLayout()
      const landscapeStyle = StyleSheet.flatten(view.getByTestId("player-grid").props.style)
      view.unmount()
      act(() => Dimensions.set({ window }))
      expect(pendingStyle).toMatchObject({
        width: 390,
        height: 844,
        transform: [{ rotate: "0deg" }],
      })
      expect(pendingSeats).toEqual(portrait)
      expect(transitionStyle).toMatchObject({ width: 390, height: 844 })
      expect(landscapeSeats).toEqual(portrait)
      expect(landscapeStyle).toMatchObject({
        width: 390,
        height: 844,
        left: 227,
        top: -227,
        transform: [{ rotate: `${boardRotation}deg` }],
      })
    },
  )

  it("sizes a held preview by its digits without resizing other cards", () => {
    const initialPlayers = players(2)
    initialPlayers[1].life = 999
    const onChange = jest.fn()
    const renderGrid = (currentPlayers: typeof initialPlayers) => (
      <ThemeProvider initialContext="light">
        <PlayerGrid players={currentPlayers} onChange={onChange} />
      </ThemeProvider>
    )
    const view = render(renderGrid(initialPlayers))
    fireEvent(view.getByTestId("player-grid"), "layout", {
      nativeEvent: { layout: { width: 390, height: 690 } },
    })
    const fontSize = (seat: number) =>
      StyleSheet.flatten(view.getByTestId(`life-total-seat-${seat}`).props.style).fontSize as number
    const firstBefore = fontSize(1)
    const secondBefore = fontSize(2)

    fireEvent(view.getByTestId("life-seat-2-1"), "pressIn")
    const secondPreview = fontSize(2)
    expect(fontSize(1)).toBe(firstBefore)
    fireEvent(view.getByTestId("life-seat-2-1"), "pressOut")
    expect(fontSize(2)).toBe(secondBefore)

    view.rerender(renderGrid([initialPlayers[0], { ...initialPlayers[1], life: 1000 }]))

    expect(fontSize(1)).toBe(firstBefore)
    expect(fontSize(2)).toBeLessThan(secondBefore)
    expect(fontSize(2)).toBe(secondPreview)
    view.unmount()
    jest.clearAllMocks()
  })

  it("lets the player surface reach every screen edge", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <PlayerGrid players={players(4)} onChange={jest.fn()} />
      </ThemeProvider>,
    )

    expect(StyleSheet.flatten(view.getByTestId("player-grid").props.style)).toMatchObject({
      paddingHorizontal: 0,
      paddingBottom: 0,
    })
  })

  it("moves middle-row editor headers away from the center game menu", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <PlayerGrid players={players(5)} onChange={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-seat-3-1"), "longPress")
    fireEvent(view.getByTestId("life-seat-4-1"), "longPress")
    const header = (seat: number) =>
      StyleSheet.flatten(view.getByTestId(`life-editor-header-seat-${seat}`).props.style)
    expect(header(3).left).toBeGreaterThan(20)
    expect(header(4).right).toBeGreaterThan(20)
  })

  it("keeps a long two-player editor name clear of the centered menu", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <PlayerGrid players={players(2)} onChange={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-card-seat-1"), "layout", {
      nativeEvent: { layout: { width: 390, height: 400 } },
    })
    fireEvent(view.getByTestId("life-seat-1-1"), "longPress")
    const title = StyleSheet.flatten(view.getByTestId("life-editor-title-seat-1").props.style)
    expect(title.maxWidth).toBeLessThanOrEqual(390 / 2 - 40)
  })

  it("keeps landscape two-player editor names clear of the centered menu", () => {
    const window = Dimensions.get("window")
    Dimensions.set({ window: { width: 844, height: 390, scale: 3, fontScale: 1 } })
    const view = render(
      <ThemeProvider initialContext="dark">
        <PlayerGrid players={players(2)} onChange={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-card-seat-1"), "layout", {
      nativeEvent: { layout: { width: 420, height: 390 } },
    })
    fireEvent(view.getByTestId("life-seat-1-1"), "longPress")
    const title = StyleSheet.flatten(view.getByTestId("life-editor-title-seat-1").props.style)
    expect(title.maxWidth).toBeLessThanOrEqual(390 / 2 - 40)
    view.unmount()
    Dimensions.set({ window })
  })

  it("keeps the full title width for a center seat in three-player landscape", () => {
    const window = Dimensions.get("window")
    Dimensions.set({ window: { width: 844, height: 390, scale: 3, fontScale: 1 } })
    const view = render(
      <ThemeProvider initialContext="dark">
        <PlayerGrid players={players(3)} onChange={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-card-seat-2"), "layout", {
      nativeEvent: { layout: { width: 280, height: 390 } },
    })
    fireEvent(view.getByTestId("life-seat-2-1"), "longPress")
    const title = StyleSheet.flatten(view.getByTestId("life-editor-title-seat-2").props.style)
    expect(title.maxWidth).toBeUndefined()
    view.unmount()
    Dimensions.set({ window })
  })

  it("clears the centered menu at both corners of a three-player row", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <PlayerGrid players={players(3)} onChange={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-seat-2-1"), "longPress")
    fireEvent(view.getByTestId("life-seat-3-1"), "longPress")
    const header = (seat: number) =>
      StyleSheet.flatten(view.getByTestId(`life-editor-header-seat-${seat}`).props.style)
    expect(header(2).left).toBeGreaterThan(20)
    expect(header(3).right).toBeGreaterThan(20)
  })

  it.each([
    { insets: { top: 0, right: 84, bottom: 34, left: 0 }, cutout: { edge: "right", size: 84 } },
    { insets: { top: 59, right: 0, bottom: 34, left: 0 }, cutout: undefined },
  ])("reads a portrait side inset as a corner camera hole", ({ insets, cutout }) => {
    expect(getCornerCutout(insets, { width: 466, height: 678 })).toEqual(cutout)
    expect(getCornerCutout(insets, { width: 678, height: 466 })).toBeUndefined()
  })

  it("steps a seat's mark past the first-player tab beside it while the tabs show", () => {
    const grid = (tabsShown: boolean) => (
      <ThemeProvider initialContext="dark">
        <EdgeTabsShownContext.Provider value={tabsShown}>
          <PlayerGrid players={players(4)} onChange={jest.fn()} />
        </EdgeTabsShownContext.Provider>
      </ThemeProvider>
    )
    const view = render(grid(false))
    layoutCards(view)
    const markFromSeam = () =>
      Number(StyleSheet.flatten(view.getByTestId("life-identity-row-seat-3").props.style).left)
    const resting = markFromSeam()

    view.rerender(grid(true))
    expect(markFromSeam()).toBe(resting + EDGE_TAB.length / 2)
    view.rerender(grid(false))
    expect(markFromSeam()).toBe(resting)
  })

  it("steps a team zone's names past the first-player tabs on the seam", () => {
    const seats = players(6)
    const grid = (tabsShown: boolean) => (
      <ThemeProvider initialContext="dark">
        <EdgeTabsShownContext.Provider value={tabsShown}>
          <PlayerGrid
            players={seats}
            teams={[
              [seats[0].id, seats[1].id],
              [seats[2].id, seats[3].id],
              [seats[4].id, seats[5].id],
            ]}
            onChange={jest.fn()}
          />
        </EdgeTabsShownContext.Provider>
      </ThemeProvider>
    )
    const view = render(grid(false))
    layoutCards(view)
    const fromSides = () => {
      const [first, second] = [1, 2].map((seat) =>
        StyleSheet.flatten(view.getByTestId(`team-identity-seat-${seat}`).props.style),
      )
      return [Number(first.left), Number(second.right)]
    }
    const resting = fromSides()

    view.rerender(grid(true))
    expect(fromSides()).toEqual(resting.map((offset) => offset + EDGE_TAB.depth))
  })

  it("squares only the corners that meet the device's rounded screen corners", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <PlayerGrid players={players(4)} onChange={jest.fn()} />
      </ThemeProvider>,
    )

    const cardStyle = (seat: number) =>
      StyleSheet.flatten(view.getByTestId(`life-card-seat-${seat}`).props.style)
    expect(cardStyle(1)).toMatchObject({ borderTopLeftRadius: 0 })
    expect(cardStyle(1).borderTopRightRadius).toBeUndefined()
    expect(cardStyle(2)).toMatchObject({ borderTopRightRadius: 0 })
    expect(cardStyle(3)).toMatchObject({ borderBottomLeftRadius: 0 })
    expect(cardStyle(4)).toMatchObject({ borderBottomRightRadius: 0 })
    expect(cardStyle(4).borderTopLeftRadius).toBeUndefined()
  })

  it("squares both top corners of a full-width featured card", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <PlayerGrid players={players(3)} onChange={jest.fn()} />
      </ThemeProvider>,
    )

    const featuredStyle = StyleSheet.flatten(view.getByTestId("life-card-seat-1").props.style)
    expect(featuredStyle).toMatchObject({ borderTopLeftRadius: 0, borderTopRightRadius: 0 })
    expect(featuredStyle.borderBottomLeftRadius).toBeUndefined()
  })

  it.each([
    [2, 390, 844, 1, 2, "two-stacked"],
    [2, 844, 390, 2, 1, "two-side-by-side"],
    [3, 390, 844, 2, 2, "three-featured"],
    [3, 844, 390, 3, 1, "three-tabletop"],
    [4, 390, 844, 2, 2, "four-grid"],
    [5, 768, 1024, 2, 3, "dense-portrait"],
    [5, 1024, 768, 3, 2, "dense-landscape"],
    [6, 390, 844, 2, 3, "dense-portrait"],
    [6, 844, 390, 3, 2, "dense-landscape"],
  ])(
    "lays out %i players at %ix%i as %i columns by %i rows",
    (playerCount, width, height, columns, rows, layout) => {
      expect(getPlayerGridLayout({ playerCount, width, height })).toMatchObject({
        columnCount: columns,
        rowCount: rows,
        layout,
      })
    },
  )

  it.each([
    [5, 951, 669, 2, 3],
    [6, 951, 669, 2, 3],
    [5, 669, 951, 3, 2],
    [6, 669, 951, 3, 2],
    [9, 951, 669, 6, 2],
    [10, 951, 669, 6, 2],
  ])(
    "lays out %i players at %ix%i across a fold as %i columns by %i rows, an even count along the long side",
    (playerCount, width, height, columns, rows) => {
      expect(getPlayerGridLayout({ playerCount, width, height, spansHinge: true })).toMatchObject({
        columnCount: columns,
        rowCount: rows,
      })
    },
  )

  it("fills a big table's short last row with gaps across a fold so no card sits on the crease", () => {
    const layout = getPlayerGridLayout({
      playerCount: 9,
      width: 951,
      height: 669,
      spansHinge: true,
    })
    expect(getPlayerGridRows(9, layout)).toEqual([
      [0, 1, 2, 3, 4, 5],
      [6, 7, 8, null, null, null],
    ])
  })

  it("supports featured and even arrangements without dropping a player", () => {
    const inputs = [
      ["featured-first", [[0], [1, 2], [3, 4]]],
      ["featured-last", [[0, 1], [2, 3], [4]]],
      [
        "even-grid",
        [
          [0, 1],
          [2, 3],
          [4, null],
        ],
      ],
    ] as const

    for (const [layoutVariant, expectedRows] of inputs) {
      const layout = getPlayerGridLayout({
        playerCount: 5,
        width: 390,
        height: 844,
        layoutVariant,
      })
      expect(getPlayerGridRows(5, layout)).toEqual(expectedRows)
    }
  })

  it.each([3, 5])(
    "turns the last seat of a %i-player even grid to face its column's side",
    (playerCount) => {
      const layout = getPlayerGridLayout({
        playerCount,
        width: 390,
        height: 844,
        layoutVariant: "even-grid",
      })
      const rows = getPlayerGridRows(playerCount, layout)
      const rowIndex = rows.length - 1
      expect(
        getPlayerContentRotation({
          playerCount,
          layout,
          row: rows[rowIndex],
          rowIndex,
          columnIndex: 0,
          slot: playerCount - 1,
        }),
      ).toBe(90)
    },
  )

  it("supports the four-player tabletop arrangement", () => {
    const layout = getPlayerGridLayout({
      playerCount: 4,
      width: 390,
      height: 844,
      layoutVariant: "tabletop",
    })

    expect(getPlayerGridRows(4, layout)).toEqual([[0], [1, 2], [3]])
    expect(layout).toMatchObject({ columnCount: 2, rowCount: 3, variant: "tabletop" })
    expect(getPlayerGridRowFlex([0], layout)).toBe(0.8)
    expect(getPlayerGridRowFlex([1, 2], layout)).toBe(1)
    expect(getPlayerGridLayoutOptions(4)).toEqual([
      { variant: "auto", label: "Balanced" },
      { variant: "tabletop", label: "Table" },
    ])

    const invalidTabletop = getPlayerGridLayout({
      playerCount: 5,
      width: 390,
      height: 844,
      layoutVariant: "tabletop",
    })
    expect(invalidTabletop.variant).toBe("auto")
    expect(getPlayerGridRows(5, invalidTabletop).flat()).toEqual([0, 1, 2, 3, 4])
  })

  it("supports the six-player tabletop arrangement", () => {
    const layout = getPlayerGridLayout({
      playerCount: 6,
      width: 390,
      height: 844,
      layoutVariant: "tabletop",
    })

    expect(getPlayerGridRows(6, layout)).toEqual([[0], [1, 2], [3, 4], [5]])
    expect(layout).toMatchObject({ columnCount: 2, rowCount: 4, variant: "tabletop" })
    expect(getPlayerGridLayoutOptions(6)).toContainEqual({ variant: "tabletop", label: "Table" })
  })

  it("moves swapped players and their commander board cells together", () => {
    const view = render(
      <ThemeProvider>
        <PlayerGrid
          players={players(4)}
          seatOrder={swapSeats(undefined, 4, 0, 3)}
          commanderDamage={idleCommanderDamage}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(
      within(view.getByTestId("player-grid-row-0")).getByTestId("player-cell-seat-4"),
    ).toBeTruthy()
    expect(
      within(view.getByTestId("player-grid-row-1")).getByTestId("player-cell-seat-1"),
    ).toBeTruthy()
    const firstCard = view.UNSAFE_getAllByType(LifeCard)[0].props
    expect(firstCard.playerId).toBe("player-3")
    expect(firstCard.seatNumber).toBe(4)
    expect(firstCard.commanderDamage.seats).toEqual(
      expect.arrayContaining([
        { playerId: "player-3", row: 0, column: 0 },
        { playerId: "player-0", row: 1, column: 1 },
      ]),
    )
  })

  it("gives a full-width odd player less height than paired player rows", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <PlayerGrid players={players(5)} onChange={jest.fn()} />
      </ThemeProvider>,
    )

    expect(StyleSheet.flatten(view.getByTestId("player-grid-row-0").props.style).flex).toBe(1)
    expect(StyleSheet.flatten(view.getByTestId("player-grid-row-1").props.style).flex).toBe(1)
    expect(StyleSheet.flatten(view.getByTestId("player-grid-row-2").props.style).flex).toBe(0.8)
  })

  it("anchors the game menu to weighted row intersections", () => {
    const threePlayerLayout = getPlayerGridLayout({ playerCount: 3, width: 390, height: 844 })
    const fivePlayerLayout = getPlayerGridLayout({ playerCount: 5, width: 390, height: 844 })
    const fourPlayerLayout = getPlayerGridLayout({ playerCount: 4, width: 390, height: 844 })

    expect(getPlayerGridMenuAnchor(3, threePlayerLayout)).toEqual({
      x: 0.5,
      y: expect.closeTo(4 / 9),
    })
    expect(getPlayerGridMenuAnchor(5, fivePlayerLayout)).toEqual({
      x: 0.5,
      y: expect.closeTo(5 / 14),
    })
    expect(getPlayerGridMenuAnchor(4, fourPlayerLayout)).toEqual({ x: 0.5, y: 0.5 })
  })

  it("keeps the 10-player game menu one corner in from the board's edges", () => {
    const landscape = getPlayerGridLayout({ playerCount: 10, width: 844, height: 390 })
    const portrait = getPlayerGridLayout({ playerCount: 10, width: 390, height: 844 })

    expect(getPlayerGridMenuAnchor(10, landscape)).toEqual({ x: 0.6, y: 0.5 })
    expect(getPlayerGridMenuAnchor(10, portrait)).toEqual({ x: 0.5, y: expect.closeTo(0.6) })
  })

  it("moves the game menu anchor down with a padded board top", () => {
    const layout = getPlayerGridLayout({ playerCount: 4, width: 390, height: 844 })

    expect(getPlayerGridMenuAnchor(4, layout, 0.2)).toEqual({ x: 0.5, y: expect.closeTo(0.6) })
  })

  it("orients tabletop players toward their nearest outside edge", () => {
    const sixPlayerView = render(
      <ThemeProvider initialContext="light">
        <PlayerGrid players={players(6)} onChange={jest.fn()} />
      </ThemeProvider>,
    )
    expect(
      StyleSheet.flatten(sixPlayerView.getByTestId("life-upright-seat-1").props.style),
    ).toMatchObject({ transform: [{ rotate: "90deg" }] })
    expect(
      StyleSheet.flatten(sixPlayerView.getByTestId("life-upright-seat-2").props.style),
    ).toMatchObject({ transform: [{ rotate: "-90deg" }] })

    const twoPlayerView = render(
      <ThemeProvider initialContext="light">
        <PlayerGrid players={players(2)} onChange={jest.fn()} />
      </ThemeProvider>,
    )
    expect(
      StyleSheet.flatten(twoPlayerView.getByTestId("life-upright-seat-1").props.style),
    ).toMatchObject({ transform: [{ rotate: "180deg" }] })
    expect(
      StyleSheet.flatten(twoPlayerView.getByTestId("life-upright-seat-2").props.style).transform,
    ).toBe(undefined)
  })

  describe("life total sizing", () => {
    const board = { width: 390, height: 690 }

    function glyphReserve(compact: boolean) {
      return 2 * ((compact ? COMPACT_LIFE_GLYPH_LINE_HEIGHT : LIFE_GLYPH_LINE_HEIGHT) + spacing.xs)
    }

    function sizeFor(playerCount: number, digits = 2, fontScale = 1) {
      const layout = getPlayerGridLayout({ playerCount, width: 390, height: 844 })
      return getLifeFontSize({
        ...getCellSize({ board, layout, gap: 4 }),
        digits,
        fontScale,
        targetSize: layout.compact ? COMPACT_LIFE_TARGET_SIZE : LIFE_TARGET_SIZE,
        sidewaysGlyphReserve: glyphReserve(layout.compact),
      })
    }

    it("stays unset until the board has been measured", () => {
      const layout = getPlayerGridLayout({ playerCount: 6, width: 390, height: 844 })
      expect(
        getLifeFontSize({
          ...getCellSize({ board: { width: 0, height: 0 }, layout, gap: 4 }),
          digits: 2,
          fontScale: 1,
          targetSize: COMPACT_LIFE_TARGET_SIZE,
          sidewaysGlyphReserve: glyphReserve(true),
        }),
      ).toBeUndefined()
    })

    it("never grows as seats are added, and shrinks once rows get tight", () => {
      const [two, four, six] = [2, 4, 6].map((count) => sizeFor(count)!)
      expect(two).toBeGreaterThanOrEqual(four)
      expect(six).toBeLessThan(four)
      expect(six).toBeGreaterThanOrEqual(22)
      expect(two).toBeLessThanOrEqual(160)
    })

    it("shrinks for longer totals once width rather than height binds", () => {
      expect(sizeFor(4, 3)!).toBeLessThan(sizeFor(4, 2)!)
      expect(sizeFor(6, 4)!).toBeLessThan(sizeFor(6, 2)!)
    })

    it("fits compact two-digit totals inside the readout at large Android text sizes", () => {
      const layout = getPlayerGridLayout({ playerCount: 6, width: 390, height: 844 })
      const size = getLifeFontSize({
        ...getCellSize({ board, layout, gap: 4 }),
        digits: 2,
        fontScale: 1.3,
        targetSize: COMPACT_LIFE_TARGET_SIZE,
        sidewaysGlyphReserve: glyphReserve(true),
      })!

      expect(size * 1.3 * 2 * 0.62).toBeLessThanOrEqual(COMPACT_LIFE_TARGET_SIZE - 16)
    })

    it("leaves room for the edge glyphs beside long sideways totals", () => {
      const layout = getPlayerGridLayout({ playerCount: 6, width: 390, height: 844 })
      const { cellHeight } = getCellSize({ board, layout, gap: 4 })
      for (const digits of [2, 3, 4]) {
        const size = sizeFor(6, digits)!
        expect(size * digits * 0.62).toBeLessThanOrEqual(cellHeight - glyphReserve(true))
      }
    })

    it("gives paired seats equal cell width in the three-player layout", () => {
      const layout = getPlayerGridLayout({ playerCount: 3, width: 390, height: 844 })
      const { cellWidth } = getCellSize({ board, layout, gap: 4 })
      expect(layout.layout).toBe("three-featured")
      expect(cellWidth).toBe((board.width - 4) / 2)
    })

    it("never drops below the readable floor on an extreme board", () => {
      const layout = getPlayerGridLayout({ playerCount: 6, width: 390, height: 844 })
      expect(
        getLifeFontSize({
          ...getCellSize({ board: { width: 60, height: 60 }, layout, gap: 4 }),
          digits: 9,
          fontScale: 1,
          targetSize: COMPACT_LIFE_TARGET_SIZE,
          sidewaysGlyphReserve: glyphReserve(true),
        }),
      ).toBe(12)
    })
  })

  it("increases reachability height at large text sizes without reducing touch targets", () => {
    const normal = getPlayerGridLayout({ playerCount: 4, width: 390, height: 844, fontScale: 1 })
    const large = getPlayerGridLayout({
      playerCount: 4,
      width: 390,
      height: 844,
      fontScale: 1.6,
    })
    expect(large.largeText).toBe(true)
    expect(large.minCellHeight).toBeGreaterThan(normal.minCellHeight)
  })

  it("bounds dense board typography while retaining full accessible labels", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <PlayerGrid players={players(6)} onChange={jest.fn()} />
      </ThemeProvider>,
    )
    layoutCards(view)

    expect(view.getByTestId("player-mark-seat-6", { includeHiddenElements: true })).toBeTruthy()
    expect(view.getAllByText("20")[5].props.maxFontSizeMultiplier).toBe(1.3)
    expect(view.getByTestId("life-total-seat-6").props.accessibilityLabel).toBe(
      "Seat 6, Player 6, 20 life",
    )
  })

  it("uses stable seat identity when names are duplicate or empty", () => {
    const duplicatePlayers = players(3).map((player, index) => ({
      ...player,
      name: index === 2 ? "" : "Ada",
    }))
    const view = render(
      <ThemeProvider initialContext="light">
        <PlayerGrid players={duplicatePlayers} onChange={jest.fn()} />
      </ThemeProvider>,
    )
    expect(view.getByTestId("life-card-seat-1")).toBeTruthy()
    expect(view.getByTestId("life-card-seat-2")).toBeTruthy()
    expect(view.getByTestId("life-card-seat-3")).toBeTruthy()
    expect(view.getByTestId("life-total-seat-1").props.accessibilityLabel).toBe(
      "Seat 1, Ada, 20 life",
    )
    expect(view.getByTestId("life-total-seat-2").props.accessibilityLabel).toBe(
      "Seat 2, Ada, 20 life",
    )
    expect(view.getByTestId("life-total-seat-3").props.accessibilityLabel).toBe(
      "Seat 3, unnamed player, 20 life",
    )
  })

  it("announces a changed life total after initial render", () => {
    const initial = players(2)
    const view = render(
      <ThemeProvider initialContext="light">
        <PlayerGrid players={initial} onChange={jest.fn()} />
      </ThemeProvider>,
    )
    expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled()
    view.rerender(
      <ThemeProvider initialContext="light">
        <PlayerGrid
          players={initial.map((player, index) => (index === 0 ? { ...player, life: 21 } : player))}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith(
      "Seat 1, Player 1, now 21 life",
    )
  })

  it("squares only the corners next to a reported inset when given insets", () => {
    const rows = [
      [0, 1],
      [2, 3],
    ]
    const insets = { top: 0, bottom: 34, left: 0, right: 0 }
    expect(
      getScreenCornerSquaringStyle({ rows, rowIndex: 0, columnIndex: 0, insets }),
    ).toBeUndefined()
    expect(getScreenCornerSquaringStyle({ rows, rowIndex: 1, columnIndex: 0, insets })).toEqual({
      borderBottomLeftRadius: 0,
    })
    expect(getScreenCornerSquaringStyle({ rows, rowIndex: 0, columnIndex: 0 })).toEqual({
      borderTopLeftRadius: 0,
    })
  })
})
