import { Dimensions, PixelRatio, StyleSheet, type TextStyle, type ViewStyle } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"

import { CLAIM_CHIP } from "@/features/game/dice"
import { createLocalGame } from "@/features/game/domain"
import { playTableRules } from "@/features/game/playSystems"
import { createTableActions } from "@/features/game/tableRuntime"
import { ThemeProvider } from "@/theme/context"
import { spacing } from "@/theme/spacing"

import { lifeInk } from "./commanderDamageLayout"
import { LIFE_MAX_FONT_SCALE } from "./playerCardTypes"
import { PlayerGrid } from "./PlayerGrid"
import { TEAM_CHIP_MAX_HEIGHT } from "./TurnChip"
import type { PlayerGridLayoutVariant } from "../../convex/lib/layouts"
import { EMPTY_TABLE } from "../../convex/lib/table"

const PHONE = { width: 375, height: 667 }
const SMALLEST_READABLE_INK = 30
const FIRST_CHIP_WIDTH = 28

/** why: Jest lays nothing out, so each zone reports the size an iPhone SE gives it, read from the app. */
function renderZone(input: {
  teams: number
  lead: number
  layout: PlayerGridLayoutVariant
  card: { width: number; height: number }
  life: number
  fontScale: number
  stale?: boolean
}) {
  const { teams, lead, layout, card, life, fontScale, stale } = input
  act(() => Dimensions.set({ window: { ...PHONE, scale: 2, fontScale } }))
  const { players } = createLocalGame({
    players: Array.from({ length: teams * 2 }, (_, seat) => ({
      name: `Player ${seat + 1}`,
      color: "#41476E",
    })),
    startingLife: life,
    system: "mtg",
    format: "commander",
    now: 1,
  })
  const view = render(
    <ThemeProvider>
      <PlayerGrid
        players={players}
        teams={Array.from({ length: teams }, (_, team) =>
          players.slice(team * 2, team * 2 + 2).map(({ id }) => id),
        )}
        layoutVariant={layout}
        commanderDamage={{ incomingFor: () => ({}), lethal: 21, commit: jest.fn() }}
        dice={{
          seatFor: () => undefined,
          chipsFor: () => [CLAIM_CHIP],
          onPressSeat: jest.fn(),
          onChoose: jest.fn(),
          onPressChip: jest.fn(),
        }}
        getStaleSince={stale ? () => 1 : undefined}
        onChange={jest.fn()}
      />
    </ThemeProvider>,
  )
  const layOut = (testID: string, size: { width: number; height: number }) =>
    fireEvent(view.getByTestId(testID), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, ...size } },
    })
  const styleOf = (testID: string): ViewStyle & { fontSize?: number } =>
    StyleSheet.flatten(view.getByTestId(testID).props.style)

  layOut("player-grid", PHONE)
  layOut(`life-card-seat-${lead}`, card)
  const cell = teams > 2 ? 22 : 26
  const rows = view
    .getByTestId(`commander-map-seat-${lead}`)
    .children.flatMap((row) => (typeof row === "string" ? [] : [row.children.length]))
  const span = (cells: number) => cells * cell + (cells - 1) * spacing.xxxs + 2 * spacing.xxs
  const grid = { width: span(Math.max(...rows)), height: span(rows.length) }
  layOut(`commander-strip-seat-${lead}`, grid)
  layOut(`dice-chips-seat-${lead}`, { width: FIRST_CHIP_WIDTH, height: 0 })

  const [foot, high, depth, down] = (
    {
      "0": ["bottom", card.height, grid.height, 1],
      "180deg": ["top", card.height, grid.height, -1],
      "90deg": ["left", card.width, grid.width, -1],
      "-90deg": ["right", card.width, grid.width, 1],
    } as const
  )[rotationOf(styleOf(`life-upright-seat-${lead}`))]
  const strip = styleOf(`commander-strip-seat-${lead}`)
  const shift = (styleOf(`life-readout-seat-${lead}`).transform ?? []) as readonly {
    translateX?: number
    translateY?: number
  }[]
  const [x = 0, y = 0] = [shift[0]?.translateX, shift[1]?.translateY]
  const ink = lifeInk(
    (styleOf(`life-total-seat-${lead}`).fontSize ?? 0) * Math.min(fontScale, LIFE_MAX_FONT_SCALE),
    String(life).length,
  )
  const top = high / 2 + (x + y) * down + ink.y - ink.height / 2
  const run = foot === "left" || foot === "right" ? card.height : card.width
  const name = styleOf(`team-identity-seat-${lead}`)
  const mate = styleOf(`team-identity-seat-${lead + 1}`)
  const slot = styleOf(`first-player-slot-seat-${lead}`)
  const chip = styleOf(`dice-chip-${lead}-claim`)
  const chipLeft = (run - Number(slot.right) - FIRST_CHIP_WIDTH) / 2
  return {
    nameEnd: Number(name.left) + Number(name.maxWidth),
    mateStart: run - Number(mate.right) - Number(mate.maxWidth),
    nameTop: Number(name.top),
    chip: {
      left: chipLeft,
      right: chipLeft + FIRST_CHIP_WIDTH,
      top: Number(slot.top),
      bottom: Number(slot.top) + Number(chip.height),
    },
    lifeStart: (run - ink.width) / 2,
    ink: { top, bottom: top + ink.height, height: ink.height },
    gridTop: high - Number(strip[foot]) - depth + spacing.xxs,
  }
}

function rotationOf({ transform }: ViewStyle) {
  const [turn] = (transform ?? []) as readonly { rotate: "90deg" | "-90deg" | "180deg" }[]
  return turn?.rotate ?? "0"
}

const HALF = (PHONE.width - 4) / 2
const ZONES = [
  {
    zone: "upright, five teams",
    teams: 5,
    lead: 9,
    layout: "auto",
    card: { width: 375, height: 188 },
  },
  {
    zone: "upright, four teams",
    teams: 4,
    lead: 7,
    layout: "tabletop",
    card: { width: 375, height: 203 },
  },
  {
    zone: "upside down, four teams",
    teams: 4,
    lead: 1,
    layout: "tabletop",
    card: { width: 375, height: 203 },
  },
  {
    zone: "sideways, two teams",
    teams: 2,
    lead: 1,
    layout: "auto",
    card: { width: HALF, height: 667 },
  },
  {
    zone: "other sideways, two teams",
    teams: 2,
    lead: 3,
    layout: "auto",
    card: { width: HALF, height: 667 },
  },
] as const

describe("a team zone's total and its commander damage grid", () => {
  it.each(
    ZONES.flatMap((zone) =>
      [60, 125].flatMap((life) => [1, 3].map((fontScale) => ({ ...zone, life, fontScale }))),
    ),
  )("$zone: $life at $fontScale× text stays readable above the grid", (input) => {
    const { ink, gridTop } = renderZone(input)
    expect(gridTop - ink.bottom).toBeGreaterThanOrEqual(spacing.xs)
    expect(ink.top).toBeGreaterThanOrEqual(spacing.xs)
    expect(ink.height).toBeGreaterThanOrEqual(SMALLEST_READABLE_INK)
  })

  it.each([
    { ...ZONES[0], stale: false, fontScale: 1 },
    { ...ZONES[1], stale: false, fontScale: 3 },
    { ...ZONES[1], stale: true, fontScale: 1 },
    { ...ZONES[1], stale: true, fontScale: 3 },
  ])(
    "$zone: names stop short of a total lifted beside them (stale: $stale, $fontScale× text)",
    (input) => {
      const { nameEnd, lifeStart } = renderZone({ ...input, life: 60 })
      expect(nameEnd).toBeLessThan(lifeStart)
    },
  )
})

describe("a team zone's first-player chip", () => {
  it.each(
    [
      ...ZONES,
      {
        zone: "sideways, five teams",
        teams: 5,
        lead: 1,
        layout: "auto",
        card: { width: HALF, height: 235 },
      } as const,
    ].flatMap((zone) =>
      [60, 125].flatMap((life) => [1, 3].map((fontScale) => ({ ...zone, life, fontScale }))),
    ),
  )("$zone: stays clear of the names and a total of $life at $fontScale× text", (input) => {
    const { chip, ink, lifeStart, nameTop, nameEnd, mateStart } = renderZone(input)
    expect(chip.bottom <= ink.top || chip.right <= lifeStart).toBe(true)
    const inNameRow = chip.top < nameTop + (chip.bottom - chip.top)
    expect(!inNameRow || (nameEnd <= chip.left && chip.right <= mateStart)).toBe(true)
  })
})

const SIDEWAYS_CARD = { width: 185.5, height: 253 }

/** why: one team holds the turn on the zone an 8-player tabletop board gives an iPhone SE at the largest text size. */
function renderTurnZone({
  lead = 3,
  card = SIDEWAYS_CARD,
  energy,
}: { lead?: number; card?: { width: number; height: number }; energy?: boolean } = {}) {
  act(() => Dimensions.set({ window: { ...PHONE, scale: 2, fontScale: 3 } }))
  const { players } = createLocalGame({
    players: Array.from({ length: 8 }, (_, seat) => ({ name: `P${seat + 1}`, color: "#41476E" })),
    startingLife: 60,
    system: "mtg",
    format: "commander",
    now: 1,
  })
  const turnPlayer = players[lead - 1]!
  const view = render(
    <ThemeProvider>
      <PlayerGrid
        players={players}
        teams={[0, 2, 4, 6].map((at) => players.slice(at, at + 2).map(({ id }) => id))}
        layoutVariant="tabletop"
        table={{
          ...createTableActions(() => null, jest.fn()),
          tableRules: playTableRules("mtg", "commander"),
          table: energy
            ? { ...EMPTY_TABLE, players: { [turnPlayer.id]: { counters: { energy: 2 } } } }
            : EMPTY_TABLE,
        }}
        commanderDamage={{ incomingFor: () => ({}), lethal: 21, commit: jest.fn() }}
        dice={{
          seatFor: () => undefined,
          chipsFor: ({ id }) =>
            id === turnPlayer.id
              ? [
                  {
                    kind: "turn",
                    state: {
                      turn: { playerId: id, number: 1, startedAt: 1, operationId: "start" },
                      canPress: true,
                      nameOf: () => `P${lead}`,
                      passLabelShown: true,
                      onStart: jest.fn(),
                      onPass: jest.fn(),
                      onLongPress: jest.fn(),
                    },
                  },
                ]
              : [],
          onPressSeat: jest.fn(),
          onChoose: jest.fn(),
          onPressChip: jest.fn(),
        }}
        onChange={jest.fn()}
      />
    </ThemeProvider>,
  )
  const layOut = (testID: string, layout: { x: number; width: number; height: number }) =>
    fireEvent(view.getByTestId(testID), "layout", { nativeEvent: { layout: { y: 0, ...layout } } })
  layOut("player-grid", { x: 0, ...PHONE })
  layOut(`life-card-seat-${lead}`, { x: 0, ...card })
  layOut(`commander-strip-seat-${lead}`, { x: 0, width: 54, height: 78 })
  return { view, layOut }
}

/** why: Jest lays nothing out, so this measures the row as the app does, from the pixel its start lands on to the pixel its end lands on. */
it("a turn chip's row settles in place on a sideways zone", () => {
  const { view, layOut } = renderTurnZone()
  const rowLeft = () =>
    Number(StyleSheet.flatten(view.getByTestId("life-identity-row-seat-3").props.style).left)

  const rowWidth = 298.85
  const layerLeft = (SIDEWAYS_CARD.width - SIDEWAYS_CARD.height) / 2
  const snap = PixelRatio.roundToNearestPixel

  const lefts = Array.from({ length: 6 }, () => {
    const start = layerLeft + rowLeft()
    layOut("life-identity-row-seat-3", {
      x: snap(rowLeft()),
      width: snap(start + rowWidth) - snap(start),
      height: 40,
    })
    return rowLeft()
  })
  expect(lefts.at(-1)).toBeLessThan(0)
  expect(lefts.at(-1)).toBe(lefts.at(-2))
})

it("a turn chip too wide for its team zone drops words, and its text stays inside the chip's height", () => {
  const { view, layOut } = renderTurnZone()
  const time = () => view.getByTestId("turn-chip-time", { includeHiddenElements: true })
  expect(time()).toHaveTextContent("Turn 1")

  // why: between the corner bags, beside the grid, this zone holds 93 points.
  layOut("turn-row-chip-seat-3", { x: 0, width: 80, height: TEAM_CHIP_MAX_HEIGHT })
  expect(time()).toHaveTextContent("Turn 1")
  layOut("turn-row-chip-seat-3", { x: 0, width: 221, height: TEAM_CHIP_MAX_HEIGHT })
  expect(time()).toHaveTextContent(/^1$/)

  const { allowFontScaling, style } = time().props
  expect(allowFontScaling).toBe(false)
  expect(StyleSheet.flatten<TextStyle>(style).lineHeight).toBeLessThanOrEqual(TEAM_CHIP_MAX_HEIGHT)
})

it.each([
  { energy: false, width: 375, chip: 200, shown: "Turn 1" },
  { energy: true, width: 375, chip: 200, shown: "1" },
  { energy: true, width: 300, chip: 100, shown: "1" },
])(
  "a team's turn chip makes room for a teammate's counters (energy: $energy, zone: $width)",
  ({ energy, width, chip, shown }) => {
    const { view, layOut } = renderTurnZone({ lead: 7, card: { width, height: 203 }, energy })
    layOut("turn-row-chip-seat-7", { x: 0, width: chip, height: TEAM_CHIP_MAX_HEIGHT })
    const time = view.getByTestId("turn-chip-time", { includeHiddenElements: true })
    expect(time.props.children).toBe(shown)
    // why: anything else in the row, even empty, adds its gap to the chip's width.
    expect(view.getByTestId("life-identity-row-seat-7").children).toHaveLength(1)
  },
)
