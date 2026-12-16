import { StyleSheet, type ViewStyle } from "react-native"
import * as Haptics from "expo-haptics"
import { act, fireEvent, render, within } from "@testing-library/react-native"

import * as seatCommander from "@/features/decks/seatCommander"
import {
  asActorId,
  asDeviceId,
  asGameId,
  asOperationId,
  asPlayerId,
  PARTNER_COMMANDER,
  PLAYER_COLORS,
} from "@/features/game/domain"
import { LifeLogContext } from "@/features/game/LifeLog"
import { playTableRules } from "@/features/game/playSystems"
import type { LifeChangedEvent } from "@/features/game/types"
import { ThemeProvider } from "@/theme/context"
import { darkTheme } from "@/theme/theme"
import { accessibleForeground, contrastRatio, relativeLuminance } from "@/utils/colorContrast"
import * as reducedMotion from "@/utils/useReducedMotion"

import { commanderBoardSeats, lifeInk } from "./commanderDamageLayout"
import { mixColorsInLinearLight } from "./GameMenuButtonShape"
import {
  centeredRow,
  identityRowEnd,
  LifeCard,
  type LifeCardCommanderDamage,
  type LifeCardProps,
  proWatermarkPlacement,
  seatIdentityPlacement,
} from "./LifeCard"
import { lifeControlTestId } from "./LifeControls"
import { MENU_BUTTON_SIZE, pentagonReach } from "./menuPentagon"
import { LIFE_TARGET_SIZE } from "./playerCardTypes"
import { MARK_ART_BOUNDS } from "./PlayerMark"
import { seatIdentityMetrics, seatMarkArt } from "./SeatIdentity"
import { shapeForSeat } from "../../convex/lib/appearance"
import { mockHardwareBack } from "../../test/support/hardwareBack"

const commanderIds = [asPlayerId("player-1"), asPlayerId("player-2")]
const commanderSeats = commanderBoardSeats([[0], [1]], commanderIds)
const commanderPlayers = commanderIds.map((id, seat) => ({
  id,
  seat,
  name: `Player ${seat + 1}`,
  life: 40,
  color: "#41476E",
}))

function commanderDamage(
  overrides: Partial<LifeCardCommanderDamage> = {},
): LifeCardCommanderDamage {
  return {
    ownerPlayerId: commanderIds[0],
    ...commanderSeats,
    incoming: {},
    lethal: 21,
    ...overrides,
  }
}

function card(life: number, onChange = jest.fn()) {
  return (
    <ThemeProvider initialContext="light">
      <LifeCard playerName="Ada" seatNumber={1} life={life} color="#41476E" onChange={onChange} />
    </ThemeProvider>
  )
}

const renderCard = (life: number) => render(card(life))
const rowMiddle = (style: ViewStyle) => Number(style.bottom) + Number(style.height) / 2

describe("identityRowEnd", () => {
  it("tracks the rightmost edge from child widths on a commander seat even when a rename shifts a sibling turn chip", () => {
    expect(
      identityRowEnd({
        headMark: true,
        gap: 8,
        identityRowAt: { x: 60, width: 160 },
        nameWidth: 80,
      }),
    ).toBe(180)

    expect(
      identityRowEnd({
        headMark: true,
        gap: 8,
        identityRowAt: { x: 96, width: 108 },
        nameWidth: 0,
        turnChip: { shown: true, width: 86 },
      }),
    ).toBe(197)

    expect(
      identityRowEnd({
        headMark: true,
        gap: 8,
        identityRowAt: { x: 96, width: 108 },
        nameWidth: 0,
        turnChip: { shown: true },
      }),
    ).toBe(204)

    expect(
      identityRowEnd({
        headMark: true,
        gap: 8,
        identityRowAt: { x: 60, width: 160 },
        nameWidth: 60,
        turnChip: { shown: true, width: 52 },
      }),
    ).toBe(200)

    const beforeRename = identityRowEnd({
      headMark: true,
      gap: 8,
      identityRowAt: { x: 60, width: 200 },
      nameWidth: 40,
      turnChip: { shown: true, width: 86 },
    })
    const afterRename = identityRowEnd({
      headMark: true,
      gap: 8,
      identityRowAt: { x: 60, width: 200 },
      nameWidth: 84,
      turnChip: { shown: true, width: 86 },
    })
    expect(beforeRename).toBe(227)
    expect(afterRename).toBe(249)
  })

  it("accounts for an overflowing turn chip on non-commander seats too", () => {
    expect(
      identityRowEnd({
        headMark: false,
        gap: 8,
        identityRowAt: { x: 16, width: 90 },
        nameWidth: 20,
        turnChip: { shown: true, width: 95 },
      }),
    ).toBe(139)
  })
})

describe("centeredRow", () => {
  it("centers a team zone's bottom row and skips its empty parts", () => {
    expect(centeredRow(300, 8, [100, 0, 40])).toEqual({
      start: 76,
      end: 224,
      starts: [76, 184, 184],
    })
    expect(centeredRow(300, 8, [0, 0, 0])).toEqual({
      start: 150,
      end: 150,
      starts: [150, 150, 150],
    })
  })
})

describe("LifeCard", () => {
  beforeEach(() => jest.useFakeTimers())

  it("bleeds a Pro mark's watermark off the corner opposite the name", () => {
    const proCard = (shape: "crown" | "heart") => (
      <ThemeProvider initialContext="light">
        <LifeCard
          playerName="Ada"
          seatNumber={1}
          shape={shape}
          life={40}
          color="#41476E"
          onChange={jest.fn()}
        />
      </ThemeProvider>
    )
    const view = render(proCard("crown"))
    fireEvent(view.getByTestId("life-card-seat-1"), "layout", {
      nativeEvent: { layout: { width: 200, height: 300 } },
    })
    const watermark = view.getByTestId("pro-mark-watermark-seat-1", {
      includeHiddenElements: true,
    })
    expect(StyleSheet.flatten(watermark.props.style)).toMatchObject({ width: 240, top: -52.8 })
    expect(StyleSheet.flatten(watermark.props.style).right).toBeCloseTo(-79.2)

    view.rerender(proCard("heart"))
    expect(
      view.queryByTestId("pro-mark-watermark-seat-1", { includeHiddenElements: true }),
    ).toBeNull()
  })

  it("turns the watermark corner with the seat", () => {
    expect(proWatermarkPlacement(180, { width: 200, height: 300 })).toMatchObject({
      bottom: -52.8,
      transform: [{ rotate: "180deg" }],
    })
    expect(proWatermarkPlacement(90, { width: 300, height: 200 })).toMatchObject({
      width: 240,
      right: -52.8,
    })
  })
  afterEach(() => jest.useRealTimers())

  it("gives the seat to the dice: chips and life controls leave touch and focus, the overlay takes the tap", () => {
    const adjustCounter = jest.fn()
    const onChange = jest.fn()
    const onPress = jest.fn()
    const view = render(
      <ThemeProvider initialContext="light">
        <LifeCard
          playerName="Ada"
          seatNumber={1}
          life={20}
          color="#41476E"
          seatTable={{
            rules: playTableRules("mtg", "commander"),
            counters: { poison: 2 },
            held: [],
            editable: true,
            adjustCounter,
            takeDesignation: jest.fn(),
            releaseDesignation: jest.fn(),
          }}
          dice={{ view: { kind: "roll", roll: { tool: "d20", value: 7 }, attempt: 1 }, onPress }}
          onChange={onChange}
        />
      </ThemeProvider>,
    )

    expect(view.queryByTestId("counter-chip-1-poison", { includeHiddenElements: true })).toBeNull()
    expect(view.queryByTestId("life-seat-1--1", { includeHiddenElements: true })).toBeNull()
    expect(view.queryByTestId("life-total-seat-1")).toBeNull()
    expect(view.getByTestId("life-total-seat-1", { includeHiddenElements: true })).toBeTruthy()
    fireEvent.press(view.getByTestId("dice-seat-1"))
    expect(onPress).toHaveBeenCalledTimes(1)
    expect(adjustCounter).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
  })

  it("adds up recent changes on the matching side, even while its controls are hidden", () => {
    const seat = (life: number, ownership?: "unowned") => (
      <ThemeProvider initialContext="light">
        <LifeCard
          playerName="Ada"
          seatNumber={1}
          life={life}
          color="#41476E"
          ownership={ownership}
          onChange={jest.fn()}
        />
      </ThemeProvider>
    )
    const view = render(seat(20))
    view.rerender(seat(22))
    view.rerender(seat(21))
    expect(view.getByText("+1")).toBeTruthy()
    expect(view.getByText("−")).toBeTruthy()

    view.rerender(seat(22, "unowned"))
    expect(view.queryByText("+2")).toBeNull()
    view.rerender(seat(22))
    expect(view.getByText("+2")).toBeTruthy()

    view.rerender(seat(19))
    expect(view.getByText("−1")).toBeTruthy()
    act(() => jest.advanceTimersByTime(1800))
    expect(view.getByText("+")).toBeTruthy()
    expect(view.getByText("−")).toBeTruthy()
  })

  it("starts a new player in the seat clean: no life flash, sheet, or editor from the last game", () => {
    const seat = (playerId: string, life: number, counters: Record<string, number>) => (
      <ThemeProvider initialContext="light">
        <LifeCard
          playerId={playerId}
          playerName="Ada"
          seatNumber={1}
          life={life}
          color="#41476E"
          seatTable={{
            rules: playTableRules("mtg", "commander"),
            counters,
            held: [],
            editable: true,
            adjustCounter: jest.fn(),
            takeDesignation: jest.fn(),
            releaseDesignation: jest.fn(),
          }}
          onChange={jest.fn()}
        />
      </ThemeProvider>
    )
    const view = render(seat("game-1-seat-1", 40, { poison: 2 }))
    fireEvent(view.getByTestId("life-card-seat-1"), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 200 } },
    })
    view.rerender(seat("game-1-seat-1", 12, { poison: 2 }))
    expect(view.getByText("−28")).toBeTruthy()
    fireEvent.press(view.getByTestId("seat-bag-seat-1"))
    expect(view.getByTestId("counter-sheet-seat-1")).toBeTruthy()

    view.rerender(seat("game-2-seat-1", 40, {}))

    expect(view.queryByText("+28")).toBeNull()
    expect(view.queryByText("−28")).toBeNull()
    expect(view.queryByTestId("counter-sheet-seat-1")).toBeNull()
    expect(view.queryByTestId("counter-chip-1-poison")).toBeNull()
    expect(view.getByText("+")).toBeTruthy()
    fireEvent(view.getByTestId("life-seat-1-1"), "longPress")
    expect(view.getByTestId("life-editor-seat-1")).toBeTruthy()
    view.rerender(seat("game-3-seat-1", 40, {}))
    expect(view.queryByTestId("life-editor-seat-1")).toBeNull()
  })

  it.each([false, true])(
    "keeps seat colors and theme rounding on a commander seat, compact=%s",
    (compact) => {
      const color = darkTheme.colors.palette.primary200
      const view = render(
        <ThemeProvider initialContext="dark">
          <LifeCard
            playerName="Ada"
            seatNumber={1}
            life={40}
            color={color}
            compact={compact}
            onChange={jest.fn()}
            commanderDamage={commanderDamage()}
          />
        </ThemeProvider>,
      )
      expect(StyleSheet.flatten(view.getByTestId("life-card-seat-1").props.style)).toMatchObject({
        backgroundColor: color,
        borderWidth: 0,
        borderRadius: compact ? darkTheme.spacing.md : darkTheme.spacing.lg,
      })
      expect(StyleSheet.flatten(view.getByTestId("life-total-seat-1").props.style).color).toBe(
        accessibleForeground(color),
      )
    },
  )

  it("hides the name on a commander seat whose grid and bag leave it too little of the foot row", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <LifeCard
          playerName="Ada"
          seatNumber={1}
          life={40}
          contentRotation={90}
          color="#41476E"
          compact
          onChange={jest.fn()}
          commanderDamage={commanderDamage({
            players: commanderPlayers,
          })}
        />
      </ThemeProvider>,
    )
    const layout = (height: number) =>
      fireEvent(view.getByTestId("life-card-seat-1"), "layout", {
        nativeEvent: { layout: { width: 225, height } },
      })

    layout(400)
    expect(view.getByTestId("player-name-seat-1")).toBeVisible()

    // why: a 10-seat grid runs most of a compact seat's foot.
    fireEvent(view.getByTestId("commander-strip-seat-1"), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 54, height: 126 } },
    })
    fireEvent(view.getByTestId("commander-grid-seat-1"), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 54, height: 126 } },
    })
    layout(183)
    expect(view.queryByTestId("player-name-seat-1")).toBeNull()
    expect(view.getByTestId("commander-mark-seat-1")).toBeVisible()
  })

  it("sizes the life total in JavaScript rather than relying on native auto-shrink", () => {
    const twoDigits = StyleSheet.flatten(
      renderCard(20).getByTestId("life-total-seat-1").props.style,
    )
    const sixDigits = StyleSheet.flatten(
      renderCard(123456).getByTestId("life-total-seat-1").props.style,
    )

    expect(sixDigits.fontSize).toBeLessThan(twoDigits.fontSize)
    expect(sixDigits.fontSize * 6 * 0.62).toBeLessThanOrEqual(LIFE_TARGET_SIZE)
  })

  it("pairs the player mark with the name in the content's bottom-left corner", () => {
    const view = renderCard(20)

    const corner = view.getByTestId("life-corner-layer-seat-1")
    expect(within(corner).getByTestId("player-name-seat-1")).toHaveTextContent("Ada")
    expect(
      within(corner).getByTestId("player-mark-seat-1", { includeHiddenElements: true }),
    ).toBeTruthy()
    expect(StyleSheet.flatten(view.getByTestId("seat-identity-seat-1").props.style)).toMatchObject({
      flexDirection: "row",
    })
    const art = MARK_ART_BOUNDS.heart
    const scale = 32 / (art.bottom - art.top)
    expect(
      StyleSheet.flatten(
        view.getByTestId("player-mark-seat-1", { includeHiddenElements: true }).props.style,
      ),
    ).toMatchObject({
      width: 44 * scale,
      height: 44 * scale,
      marginLeft: -art.left * scale,
      marginBottom: -(44 - art.bottom) * scale,
    })
    expect(view.getByTestId("life-card-seat-1").props.accessibilityLabel).toBe("Seat 1, Ada")
  })

  it.each([false, true])(
    "centers a taller name and status on the mark, which keeps to the corner line (compact %s)",
    (compact) => {
      const view = render(
        <ThemeProvider initialContext="light">
          <LifeCard
            playerName="Ada"
            seatNumber={1}
            shape="eye"
            life={20}
            color="#41476E"
            compact={compact}
            staleSince={Date.now() - 42_000}
            onChange={jest.fn()}
          />
        </ThemeProvider>,
      )

      const row = StyleSheet.flatten(view.getByTestId("life-identity-row-seat-1").props.style)
      const { edge, icon } = seatIdentityMetrics(compact)
      // why: the row stands tall enough for the name pill's text, so iOS keeps its descenders.
      expect(row.height).toBeGreaterThan(icon)
      expect(rowMiddle(row)).toBe(edge + icon / 2)
    },
  )

  it.each([0, 90, -90, 180] as const)(
    "turns the identity layer with the content at %s degrees and keeps the pair bottom left",
    (contentRotation) => {
      const view = render(
        <ThemeProvider initialContext="light">
          <LifeCard
            playerName="Ada"
            seatNumber={1}
            life={20}
            color="#41476E"
            contentRotation={contentRotation}
            staleSince={Date.now() - 42_000}
            onChange={jest.fn()}
          />
        </ThemeProvider>,
      )
      fireEvent(view.getByTestId("life-card-seat-1"), "layout", {
        nativeEvent: { layout: { width: 200, height: 300 } },
      })

      const layer = StyleSheet.flatten(view.getByTestId("life-corner-layer-seat-1").props.style)
      expect(layer.transform).toEqual([{ rotate: `${contentRotation}deg` }])
      expect(view.getByTestId("life-status-seat-1")).toHaveTextContent(/Updated 0:42 ago/)
    },
  )

  it("keeps the pair clear of the content's own insets", () => {
    expect(
      seatIdentityPlacement({
        rotation: 180,
        cardSize: { width: 390, height: 300 },
        gap: 16,
        insets: { top: 47, bottom: 0, left: 0, right: 0 },
        markHeight: 64,
        buttonSize: 32,
      }).position,
    ).toEqual({ left: 16, bottom: 63, maxWidth: 390 / 2 - 16 - 16 })
  })

  it("rises past a notch only when the card has room above it for the mark", () => {
    const place = (height: number) =>
      seatIdentityPlacement({
        rotation: 180,
        cardSize: { width: 390, height },
        gap: 12,
        insets: { top: 59, bottom: 0, left: 0, right: 0 },
        screenEdges: { top: true, left: true, right: true, bottom: false },
        markHeight: 48,
        buttonSize: 32,
      }).position
    expect(place(400).bottom).toBe(59)
    expect(place(150).bottom).toBeLessThan(59)
    expect(place(150).maxWidth).toBeLessThanOrEqual(390 / 2 - 64)
  })

  it("slides a top seat's name along its edge, clear of a camera hole in its corner", () => {
    const position = seatIdentityPlacement({
      rotation: 180,
      cardSize: { width: 466, height: 330 },
      gap: 12,
      insets: {
        top: 0,
        bottom: 0,
        left: 0,
        right: 0,
        cutout: { edge: "right", side: "top", size: 84 },
      },
      screenEdges: { top: true, left: true, right: true, bottom: false },
      markHeight: 48,
      buttonSize: 32,
    }).position
    expect(position.left).toBe(12 + 84)
    expect(position.bottom).toBe(12)
  })

  it("ends a side seat's identity row before a camera hole at its far end", () => {
    const { rowMaxWidth } = seatIdentityPlacement({
      rotation: -90,
      cardSize: { width: 229, height: 222 },
      gap: 12,
      insets: {
        top: 0,
        bottom: 0,
        left: 0,
        right: 0,
        cutout: { edge: "top", side: "right", size: 84 },
      },
      screenEdges: { top: true, left: false, right: true, bottom: false },
      markHeight: 48,
      buttonSize: 32,
    })
    expect(rowMaxWidth).toBe(222 - 12 - (84 - 11))
  })

  it.each([
    { inset: 34, bottom: 34 },
    { inset: 0, bottom: 16 },
  ])("sits the pair $bottom above a bottom seat with a $inset inset", ({ inset, bottom }) => {
    expect(
      seatIdentityPlacement({
        rotation: 0,
        cardSize: { width: 390, height: 422 },
        gap: 16,
        insets: { top: 0, bottom: inset, left: 0, right: 0 },
        screenEdges: { top: false, left: true, right: true, bottom: true },
        markHeight: 64,
        buttonSize: 32,
      }).position.bottom,
    ).toBe(bottom)
  })

  it("centers a bottom seat's bag on its mark and name above the home indicator", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <LifeCard
          playerName="Ada"
          seatNumber={1}
          life={40}
          color="#41476E"
          contentInsets={{ top: 0, bottom: 34, left: 0, right: 0 }}
          screenEdges={{ top: false, left: true, right: true, bottom: true }}
          seatTable={{
            rules: playTableRules("mtg", "commander"),
            counters: {},
            held: [],
            editable: true,
            adjustCounter: jest.fn(),
            takeDesignation: jest.fn(),
            releaseDesignation: jest.fn(),
          }}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-card-seat-1"), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 300 } },
    })

    const row = StyleSheet.flatten(view.getByTestId("life-identity-row-seat-1").props.style)
    const bag = StyleSheet.flatten(view.getByTestId("seat-bag-seat-1").props.style)
    expect(rowMiddle(row)).toBe(34 + 16)
    expect((bag.bottom as number) + (bag.height as number) / 2).toBe(34 + 16)
  })

  it("uses a light home-bar floor on a sideways commander seat instead of doubling the edge gap", () => {
    const [p1, p2] = commanderIds
    const view = render(
      <ThemeProvider initialContext="dark">
        <LifeCard
          playerId={p2}
          playerName="Player 2"
          seatNumber={2}
          life={40}
          color="#41476E"
          contentRotation={-90}
          contentInsets={{ top: 0, right: 20, bottom: 0, left: 0 }}
          screenEdges={{ top: false, left: false, right: true, bottom: true }}
          commanderDamage={{
            ownerPlayerId: p2,
            players: [
              { id: p1, name: "Player 1", color: "#A24F32" },
              { id: p2, name: "Player 2", color: "#41476E" },
            ],
            seats: [
              { playerId: p1, row: 0, column: 0 },
              { playerId: p2, row: 0, column: 1 },
            ],
            incoming: {},
            lethal: 21,
          }}
          seatTable={{
            rules: playTableRules("mtg", "commander"),
            counters: {},
            held: [],
            editable: true,
            adjustCounter: jest.fn(),
            takeDesignation: jest.fn(),
            releaseDesignation: jest.fn(),
          }}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-card-seat-2"), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 332, height: 473 } },
    })

    const strip = StyleSheet.flatten(view.getByTestId("commander-strip-seat-2").props.style)
    const bag = StyleSheet.flatten(view.getByTestId("seat-bag-seat-2").props.style)
    expect(strip.right).toBe(20)
    expect(bag.bottom).toBe(24)
  })

  it("stops a sideways seat's signs short of the insets its long edges carry", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <LifeCard
          playerName="Player 2"
          seatNumber={2}
          life={40}
          color="#41476E"
          contentRotation={-90}
          contentInsets={{ top: 0, right: 0, bottom: 21, left: 0 }}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-card-seat-2"), "layout", {
      nativeEvent: { layout: { width: 187, height: 158, x: 0, y: 0 } },
    })

    // why: the home bar band rides the box bottom edge this seat pins − to, so the − floors past it like the identity row and bag do; the + sits on the far edge and keeps the plain pad.
    const minus = StyleSheet.flatten(view.getByTestId("life-seat-2--1").props.style)
    const plus = StyleSheet.flatten(view.getByTestId("life-seat-2-1").props.style)
    expect(minus).toMatchObject({ paddingBottom: 25 })
    expect(plus).toMatchObject({ paddingTop: 8 })
  })

  it("swaps the identity layer's sides before turning a sideways card", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <LifeCard
          playerName="Ada"
          seatNumber={1}
          life={20}
          color="#41476E"
          contentRotation={90}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-card-seat-1"), "layout", {
      nativeEvent: { layout: { width: 158, height: 187, x: 0, y: 0 } },
    })

    expect(
      StyleSheet.flatten(view.getByTestId("life-corner-layer-seat-1").props.style),
    ).toMatchObject({ width: 187, height: 158, left: -14.5, top: 14.5 })
  })

  it("stacks a commander seat's sword mark above its life, and lines up grid, name and bag on one foot row", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <LifeCard
          playerName="Ada"
          seatNumber={1}
          life={40}
          color="#41476E"
          contentRotation={-90}
          commanderDamage={commanderDamage({
            players: commanderPlayers,
            incoming: { [commanderIds[1]]: 3 },
          })}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-card-seat-1"), "layout", {
      nativeEvent: { layout: { width: 200, height: 340 } },
    })

    // why: turned -90, the content's foot is the card's right edge, its start the bottom edge.
    const strip = StyleSheet.flatten(view.getByTestId("commander-strip-seat-1").props.style)
    expect(strip).toMatchObject({ bottom: 16 })
    const row = StyleSheet.flatten(view.getByTestId("life-identity-row-seat-1").props.style)
    expect(row).toMatchObject({ justifyContent: "center" })
    // why: the grid's cells sit its 4pt padding inside the strip, so cells, name and bag share a 16pt bottom.
    expect(strip.right).toBe(12)
    expect(Number(row.bottom) + (Number(row.height) - seatIdentityMetrics().icon) / 2).toBe(16)
    expect(
      StyleSheet.flatten(view.getByTestId("commander-marks-seat-1").props.style),
    ).toMatchObject({ left: 0, right: 0 })
    expect(view.getByTestId("player-mark-sword", { includeHiddenElements: true })).toBeTruthy()
    expect(view.getByTestId("commander-mark-seat-1")).toBeDisabled()
    expect(
      within(view.getByTestId("life-identity-row-seat-1")).queryByTestId("player-mark-seat-1", {
        includeHiddenElements: true,
      }),
    ).toBeNull()
    expect(view.getByTestId("player-name-seat-1")).toBeVisible()
  })

  it("wakes the mark while another seat's − waits, splits partners from the deck or the seat sheet, says who on a tap, and arms the seat from one mark when nothing waits", () => {
    const onPress = jest.fn()
    const seat = (who?: LifeCardCommanderDamage["who"], partners?: boolean) => (
      <ThemeProvider initialContext="dark">
        <LifeCard
          playerName="Ada"
          seatNumber={1}
          life={40}
          color="#41476E"
          commanderDamage={commanderDamage({ players: commanderPlayers, who, partners })}
          onChange={jest.fn()}
        />
      </ThemeProvider>
    )
    const asking = { elsewhere: false, idle: false, singleCommander: false, onPress }
    const commanders = jest
      .spyOn(seatCommander, "useSeatCommanders")
      .mockReturnValue([{ name: "Tymna" }, { name: "Kraum" }])
    try {
      const view = render(seat(asking))
      expect(view.getByTestId("commander-mark-seat-1-name")).toHaveTextContent("Tymna")
      fireEvent.press(view.getByTestId("commander-mark-seat-1-partner"))
      expect(onPress).toHaveBeenCalledWith(PARTNER_COMMANDER)

      commanders.mockReturnValue([])
      view.rerender(seat(asking))
      expect(view.queryByTestId("commander-mark-seat-1-partner")).toBeNull()
      fireEvent.press(view.getByTestId("commander-mark-seat-1"))
      expect(onPress).toHaveBeenLastCalledWith(undefined)

      view.rerender(seat(asking, true))
      expect(view.getByTestId("commander-mark-seat-1-partner-name")).toHaveTextContent("Partner")
      fireEvent.press(view.getByTestId("commander-mark-seat-1-partner"))
      expect(onPress).toHaveBeenLastCalledWith(PARTNER_COMMANDER)

      commanders.mockReturnValue([{ name: "Tymna" }, { name: "Kraum" }])
      view.rerender(seat({ elsewhere: false, idle: true, singleCommander: false, onPress }, true))
      expect(view.getByTestId("commander-mark-seat-1-partner")).toBeTruthy()
      fireEvent.press(view.getByTestId("commander-mark-seat-1-partner"))
      expect(onPress).toHaveBeenLastCalledWith(PARTNER_COMMANDER)
      fireEvent.press(view.getByTestId("commander-mark-seat-1"))
      expect(onPress).toHaveBeenLastCalledWith(undefined)

      view.rerender(seat())
      expect(view.getByTestId("commander-mark-seat-1")).toBeDisabled()
    } finally {
      commanders.mockRestore()
    }
  })

  it("gives split partners room for their grown rings, and gives the gap back when the row is short", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <LifeCard
          playerName="Ada"
          seatNumber={1}
          life={40}
          color="#41476E"
          commanderDamage={commanderDamage({
            players: commanderPlayers,
            who: { elsewhere: false, idle: false, singleCommander: false, onPress: jest.fn() },
            partners: true,
          })}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    const art = seatMarkArt(shapeForSeat(1))
    // why: the ring is a circle of 0.42 of a 2× mark-height box, and the mark grows 1.15 times.
    const ringDiameter = 1.15 * 4 * 0.42 * art.height
    const gap = StyleSheet.flatten(view.getByTestId("commander-marks-seat-1-gap").props.style)
    const row = StyleSheet.flatten(view.getByTestId("commander-marks-seat-1").props.style)
    expect(gap.flexBasis + art.width).toBeGreaterThan(ringDiameter)
    expect(gap.flexShrink).toBe(1)
    // why: the pair's old gap, the least a short row can give it back to.
    expect(gap.minWidth).toBeCloseTo(art.height * 0.15 + 6)
    expect(Number(row.paddingHorizontal) * 2 + art.width).toBeGreaterThanOrEqual(ringDiameter)
  })

  it.each([
    { name: "4-player regular", compact: false, card: { width: 191, height: 418 } },
    { name: "6-player compact", compact: true, card: { width: 191, height: 277 } },
  ])(
    "keeps a commander head mark's grown ring inside the card and clear of the life total ($name)",
    ({ compact, card }) => {
      const view = render(
        <ThemeProvider initialContext="dark">
          <LifeCard
            playerName="Player 3"
            seatNumber={3}
            shape="banner"
            life={39}
            color="#39755C"
            compact={compact}
            contentRotation={90}
            commanderDamage={commanderDamage({ players: commanderPlayers })}
            onChange={jest.fn()}
          />
        </ThemeProvider>,
      )
      fireEvent(view.getByTestId("life-card-seat-3"), "layout", {
        nativeEvent: { layout: { x: 0, y: 0, ...card } },
      })
      const art = seatMarkArt("banner", compact)
      const ringRadius = (1.15 * 4 * 0.42 * art.height) / 2
      const markTop = Number(
        StyleSheet.flatten(view.getByTestId("commander-marks-seat-3").props.style).top,
      )
      const ringTop = markTop + art.height / 2 - ringRadius
      const ringBottom = markTop + art.height / 2 + ringRadius
      expect(ringTop).toBeGreaterThanOrEqual(0)

      const lifeFontSize = Number(
        StyleSheet.flatten(view.getByTestId("life-total-seat-3").props.style).fontSize,
      )
      const readoutTransform = StyleSheet.flatten(
        view.getByTestId("life-readout-seat-3").props.style,
      ).transform as { translateX?: number }[]
      // why: at +90° rotation, shifting life downward in upright space moves the readout toward -X in card space.
      const lifeShift = -(readoutTransform?.[0]?.translateX ?? 0)
      const ink = lifeInk(lifeFontSize, 2)
      const lifeInkTop = card.width / 2 + lifeShift + ink.y - ink.height / 2
      expect(lifeInkTop).toBeGreaterThan(ringBottom)
    },
  )

  it("adds no spacer or padding to a seat's single mark row", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <LifeCard
          playerName="Ada"
          seatNumber={1}
          life={40}
          color="#41476E"
          commanderDamage={commanderDamage({ players: commanderPlayers })}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    expect(view.queryByTestId("commander-marks-seat-1-gap")).toBeNull()
    expect(
      StyleSheet.flatten(view.getByTestId("commander-marks-seat-1").props.style),
    ).toMatchObject({ paddingHorizontal: 0 })
  })

  it("lets the name run the whole row when no commander strip holds the far corner", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <LifeCard
          playerName="Player 3"
          seatNumber={3}
          life={40}
          color="#41476E"
          compact
          contentRotation={-90}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-card-seat-3"), "layout", {
      nativeEvent: { layout: { width: 157, height: 185 } },
    })

    expect(
      StyleSheet.flatten(view.getByTestId("life-identity-row-seat-3").props.style),
    ).toMatchObject({ maxWidth: 185 - 12 * 2 })
    expect(
      StyleSheet.flatten(view.getByTestId("life-identity-seat-3").props.style).maxWidth,
    ).toBeUndefined()
  })

  it("closes the life editor on Android Back", () => {
    const pressBack = mockHardwareBack()
    const view = render(card(20, jest.fn()))
    fireEvent(view.getByTestId("life-seat-1-1"), "longPress")
    expect(view.getByTestId("life-editor-seat-1")).toBeTruthy()

    act(() => void pressBack())

    expect(view.queryByTestId("life-editor-seat-1")).toBeNull()
    expect(pressBack()).toBe(false)
    jest.restoreAllMocks()
  })

  it("closes the life editor when the card freezes", () => {
    const view = render(card(20, jest.fn()))
    fireEvent(view.getByTestId("life-seat-1-1"), "longPress")
    expect(view.getByTestId("life-editor-seat-1")).toBeTruthy()
    view.rerender(
      <ThemeProvider initialContext="light">
        <LifeCard
          playerName="Ada"
          seatNumber={1}
          life={20}
          color="#41476E"
          out={{ cause: "commanderDamage", amount: 21, reason: "commander damage" }}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    expect(view.queryByTestId("life-editor-seat-1")).toBeNull()
  })

  it("shows a held change right away and records it once on release", () => {
    const onChange = jest.fn()
    const view = render(card(20, onChange))
    const plus = view.getByTestId("life-seat-1-1")

    fireEvent(plus, "pressIn")
    expect(view.getByTestId("life-total-seat-1").props.children).toBe("21")
    expect(view.getByText("+1")).toBeTruthy()
    expect(onChange).not.toHaveBeenCalled()

    fireEvent.press(plus)
    view.rerender(card(21, onChange))
    fireEvent(plus, "pressOut")
    expect(onChange.mock.calls).toEqual([[1]])
    expect(view.getByTestId("life-total-seat-1").props.children).toBe("21")
    expect(view.getByText("+1")).toBeTruthy()
  })

  it("drops a held change that slides off", () => {
    const onChange = jest.fn()
    const view = render(card(20, onChange))
    const minus = view.getByTestId("life-seat-1--1")

    fireEvent(minus, "pressIn")
    expect(view.getByTestId("life-total-seat-1").props.children).toBe("19")
    fireEvent(minus, "pressOut")
    expect(view.getByTestId("life-total-seat-1").props.children).toBe("20")
    expect(view.getByText("−")).toBeTruthy()
    expect(onChange).not.toHaveBeenCalled()
  })

  it("withdraws the preview once a press outlasts a tap, so a hold opens the editor unchanged", () => {
    const onChange = jest.fn()
    const view = render(card(20, onChange))
    const minus = view.getByTestId("life-seat-1--1")

    fireEvent(minus, "pressIn")
    act(() => jest.advanceTimersByTime(149))
    expect(view.getByTestId("life-total-seat-1").props.children).toBe("19")
    act(() => jest.advanceTimersByTime(1))
    expect(view.getByTestId("life-total-seat-1").props.children).toBe("20")
    expect(view.getByText("−")).toBeTruthy()

    fireEvent(minus, "longPress")
    fireEvent(minus, "pressOut")
    expect(view.getByTestId("life-editor-seat-1")).toBeTruthy()
    expect(onChange).not.toHaveBeenCalled()
  })

  it("sizes a held change for the digits it shows", () => {
    const fontSize = (view: ReturnType<typeof renderCard>) =>
      StyleSheet.flatten(view.getByTestId("life-total-seat-1").props.style).fontSize
    const threeDigits = fontSize(renderCard(100))
    const view = renderCard(99)
    expect(fontSize(view)).toBeGreaterThan(threeDigits)

    fireEvent(view.getByTestId("life-seat-1-1"), "pressIn")
    expect(fontSize(view)).toBe(threeDigits)
  })

  it("lets the control zones handle touches at the life total", () => {
    const view = render(card(20, jest.fn()))
    expect(view.queryByTestId("life-total-button-seat-1")).toBeNull()
    expect(StyleSheet.flatten(view.getByTestId("life-readout-seat-1").props.style)).toMatchObject({
      justifyContent: "center",
    })
    expect(view.getByTestId("life-readout-seat-1").props.pointerEvents).toBe("none")
  })

  it("opens the seat editor from either control long press", () => {
    const view = render(card(20, jest.fn()))
    fireEvent(view.getByTestId("life-seat-1-1"), "longPress")
    expect(view.getByTestId("life-editor-seat-1")).toBeTruthy()
    fireEvent.press(view.getByLabelText("Close life controls"))
    expect(view.queryByTestId("life-editor-seat-1")).toBeNull()
    fireEvent(view.getByTestId("life-seat-1--1"), "longPress")
    expect(view.getByTestId("life-editor-seat-1")).toBeTruthy()
  })

  it.each([
    { rotation: 0, menuCorner: "topLeft", top: 66, left: 30, right: 40 },
    { rotation: 90, menuCorner: "topRight", top: 36, left: 70, right: 50 },
    { rotation: -90, menuCorner: "topLeft", top: 26, left: 50, right: 70 },
    { rotation: 180, menuCorner: "bottomRight", top: 46, left: 40, right: 30 },
  ] as const)("keeps the $rotation° editor header clear of the menu and safe area", (entry) => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <LifeCard
          playerName="Ada"
          seatNumber={1}
          life={20}
          color="#41476E"
          contentRotation={entry.rotation}
          contentInsets={{ top: 50, bottom: 30, left: 10, right: 20 }}
          menuCorner={entry.menuCorner}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-card-seat-1"), "layout", {
      nativeEvent: { layout: { width: 400, height: 300 } },
    })
    fireEvent(view.getByTestId("life-seat-1-1"), "longPress")
    expect(
      StyleSheet.flatten(view.getByTestId("life-editor-header-seat-1").props.style),
    ).toMatchObject({
      top: entry.top,
      left: entry.left,
      right: entry.right,
    })
  })

  it("stops the editor at a corner camera hole's side", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <LifeCard
          playerName="Ada"
          seatNumber={1}
          life={20}
          color="#41476E"
          contentRotation={180}
          contentInsets={{
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
            cutout: { edge: "right", side: "top", size: 84 },
          }}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-card-seat-1"), "layout", {
      nativeEvent: { layout: { width: 466, height: 330 } },
    })
    fireEvent(view.getByTestId("life-seat-1-1"), "longPress")

    expect(StyleSheet.flatten(view.getByTestId("life-editor-seat-1").props.style)).toMatchObject({
      paddingLeft: 12 + 84,
      paddingRight: 12,
    })
  })

  it("aligns a compact editor title with its quick actions", () => {
    const view = render(card(20, jest.fn()))
    fireEvent(view.getByTestId("life-card-seat-1"), "layout", {
      nativeEvent: { layout: { width: 200, height: 300 } },
    })
    fireEvent(view.getByTestId("life-seat-1-1"), "longPress")
    const overlay = StyleSheet.flatten(view.getByTestId("life-editor-seat-1").props.style)
    const header = StyleSheet.flatten(view.getByTestId("life-editor-header-seat-1").props.style)
    const actions = StyleSheet.flatten(view.getByTestId("life-editor-actions-seat-1").props.style)
    expect(header.left).toBe(overlay.padding + actions.marginHorizontal)
    expect(
      StyleSheet.flatten(view.getByTestId("life-editor-close-seat-1").props.style),
    ).toMatchObject({
      alignItems: "center",
      justifyContent: "center",
      height: 32,
    })
  })

  it("accounts for the bottom safe area beside a landscape center menu", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <LifeCard
          playerName="A long player name"
          seatNumber={1}
          life={20}
          color="#41476E"
          contentRotation={-90}
          contentInsets={{ top: 0, bottom: 21, left: 0, right: 0 }}
          menuEdgeCenter="left"
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-card-seat-1"), "layout", {
      nativeEvent: { layout: { width: 400, height: 300 } },
    })
    fireEvent(view.getByTestId("life-seat-1-1"), "longPress")
    const title = StyleSheet.flatten(view.getByTestId("life-editor-title-seat-1").props.style)
    const reach = pentagonReach({ apex: "top", size: MENU_BUTTON_SIZE }, "bottom", {
      edge: "left",
      depth: 16,
    })
    expect(title.maxWidth).toBe(300 / 2 - reach - 20 - 21)
  })

  const editorColorFor = (color: string) => mixColorsInLinearLight(color, "#000000", 0.82)

  it.each(PLAYER_COLORS)("keeps the life editor visibly tied to seat color %s", (color) => {
    const editorColor = editorColorFor(color)
    expect(relativeLuminance(editorColor)).toBeLessThan(relativeLuminance(color) * 0.25)
    expect(contrastRatio("#FFFFFF", editorColor)).toBeGreaterThan(7)
  })

  it("paints the life editor and its title from the seat color", () => {
    const color = PLAYER_COLORS[0]
    const view = render(
      <ThemeProvider initialContext="dark">
        <LifeCard playerName="Ada" seatNumber={1} life={20} color={color} onChange={jest.fn()} />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-seat-1-1"), "longPress")
    const editor = view.getByTestId("life-editor-seat-1")
    const editorColor = StyleSheet.flatten(editor.props.style).backgroundColor as string
    expect(editorColor).toBe(editorColorFor(color))
    const title = view.getByTestId("life-editor-title-seat-1")
    expect(title.props.children).toBe("Ada")
    expect(title.props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ color: accessibleForeground(editorColor) }),
      ]),
    )
  })

  it("opens the editor from a tap on the total", () => {
    const onChange = jest.fn()
    const view = render(card(20, onChange))
    fireEvent(view.getByTestId("life-control-zones"), "layout", {
      nativeEvent: { layout: { width: 400, height: 300 } },
    })
    fireEvent.press(view.getByTestId("life-total-target-seat-1"))
    expect(view.getByTestId("life-editor-seat-1")).toBeTruthy()
    expect(onChange).not.toHaveBeenCalled()
  })

  it("uses Magic quick amounts", () => {
    const onChange = jest.fn()
    const view = render(card(20, onChange))
    fireEvent(view.getByTestId("life-seat-1-1"), "longPress")
    fireEvent.press(view.getByTestId("life-editor-step-1--5"))
    expect(onChange).toHaveBeenCalledWith(-5)
    expect(view.getByTestId("life-editor-value-seat-1")).toHaveTextContent("20")
    view.rerender(card(15, onChange))
    expect(view.getByText("15")).toBeTruthy()
  })

  it("scrubs Magic life one point per step without applying twice", () => {
    const onChange = jest.fn()
    const view = render(card(20, onChange))
    fireEvent(view.getByTestId("life-seat-1-1"), "longPress")
    const slider = view.getByTestId("life-editor-slider-seat-1")
    fireEvent(slider, "layout", { nativeEvent: { layout: { width: 200 } } })
    fireEvent(slider, "responderGrant", { nativeEvent: { pageX: 100, pageY: 100 } })
    fireEvent(slider, "responderMove", { nativeEvent: { pageX: 105, pageY: 100 } })
    fireEvent(slider, "responderRelease")
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith(1)
    expect(view.getByTestId("life-editor-value-seat-1")).toHaveTextContent("20")
    view.rerender(card(21, onChange))
    expect(view.getByText("21")).toBeTruthy()
  })

  it.each([
    [90, 0, 0, 5],
    [90, 90, -5, 0],
    [90, -90, 5, 0],
    [90, 180, 0, -5],
    [-90, 0, 0, -5],
    [-90, 90, 5, 0],
    [-90, -90, -5, 0],
    [-90, 180, 0, 5],
  ] as const)(
    "scrubs toward plus with board %i° and seat %i°",
    (boardRotation, contentRotation, dx, dy) => {
      const onChange = jest.fn()
      const view = render(
        <ThemeProvider initialContext="dark">
          <LifeCard
            playerName="Ada"
            seatNumber={1}
            life={20}
            color="#41476E"
            boardRotation={boardRotation}
            contentRotation={contentRotation}
            onChange={onChange}
          />
        </ThemeProvider>,
      )
      fireEvent(view.getByTestId("life-seat-1-1"), "longPress")
      const slider = view.getByTestId("life-editor-slider-seat-1")
      fireEvent(slider, "layout", { nativeEvent: { layout: { width: 200 } } })
      fireEvent(slider, "responderGrant", { nativeEvent: { pageX: 100, pageY: 100 } })
      fireEvent(slider, "responderMove", { nativeEvent: { pageX: 100 + dx, pageY: 100 + dy } })
      fireEvent(slider, "responderRelease")
      expect(onChange).toHaveBeenCalledWith(1)
    },
  )

  it("keeps the drag delta when the saved life changes mid-drag", () => {
    const onChange = jest.fn()
    const view = render(card(20, onChange))
    fireEvent(view.getByTestId("life-seat-1-1"), "longPress")
    const slider = view.getByTestId("life-editor-slider-seat-1")
    fireEvent(slider, "layout", { nativeEvent: { layout: { width: 400 } } })
    fireEvent(slider, "responderGrant", { nativeEvent: { pageX: 100, pageY: 100 } })
    fireEvent(slider, "responderMove", { nativeEvent: { pageX: 150, pageY: 100 } })
    expect(view.getByTestId("life-editor-value-seat-1")).toHaveTextContent("25")
    view.rerender(card(30, onChange))
    expect(view.getByTestId("life-editor-value-seat-1")).toHaveTextContent("35")
    fireEvent(slider, "responderRelease")
    expect(onChange).toHaveBeenCalledWith(5)
    expect(view.getByTestId("life-editor-value-seat-1")).toHaveTextContent("30")
  })

  it("keeps scrubbing while held at the end and stops on release", () => {
    const onChange = jest.fn()
    const view = render(card(20, onChange))
    fireEvent(view.getByTestId("life-seat-1-1"), "longPress")
    const slider = view.getByTestId("life-editor-slider-seat-1")
    fireEvent(slider, "layout", { nativeEvent: { layout: { width: 400 } } })
    fireEvent(slider, "responderGrant", { nativeEvent: { pageX: 100, pageY: 100 } })
    fireEvent(slider, "responderMove", { nativeEvent: { pageX: 300, pageY: 100 } })
    expect(
      StyleSheet.flatten(view.getByTestId("life-editor-balloon-pointer-seat-1").props.style),
    ).toMatchObject({ borderTopWidth: 10, borderLeftWidth: 8, borderRightWidth: 8 })
    act(() => jest.advanceTimersByTime(350 + 3 * 110))
    expect(view.getByText("+23")).toBeTruthy()
    fireEvent(slider, "responderMove", { nativeEvent: { pageX: 280, pageY: 100 } })
    expect(view.getByText("+21")).toBeTruthy()
    fireEvent(slider, "responderRelease")
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith(21)
    act(() => jest.advanceTimersByTime(1000))
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  function yugiohCard(life: number, onChange = jest.fn()) {
    return (
      <ThemeProvider initialContext="dark">
        <LifeCard
          playerName="Ada"
          seatNumber={1}
          life={life}
          color="#41476E"
          system="ygo"
          onChange={onChange}
        />
      </ThemeProvider>
    )
  }

  it("deals a typed Yu-Gi-Oh! amount from the calculator a long-press opens", () => {
    const onChange = jest.fn()
    const view = render(yugiohCard(8000, onChange))
    fireEvent(view.getByTestId("life-seat-1--1000"), "longPress")
    expect(view.queryByTestId("life-editor-slider-seat-1")).toBeNull()
    for (const key of ["2", "5", "00"]) {
      fireEvent.press(view.getByTestId(`life-calculator-key-${key}-seat-1`))
    }
    expect(view.getByTestId("life-calculator-value-seat-1")).toHaveTextContent("2500")
    fireEvent.press(view.getByTestId("life-calculator-damage-seat-1"))
    expect(onChange).toHaveBeenCalledWith(-2500)
    expect(view.queryByTestId("life-calculator-seat-1")).toBeNull()
  })

  it("halves Yu-Gi-Oh! Life Points from the corner button, rounding up", () => {
    const onChange = jest.fn()
    const view = render(yugiohCard(4050, onChange))
    fireEvent.press(view.getByTestId("life-calculator-open-seat-1"))
    fireEvent.press(view.getByTestId("life-calculator-half-seat-1"))
    expect(onChange).toHaveBeenCalledWith(-2025)
  })

  it("previews Yu-Gi-Oh! damage floored at zero", () => {
    const view = render(yugiohCard(500))
    fireEvent.press(view.getByTestId("life-calculator-open-seat-1"))
    fireEvent.press(view.getByTestId("life-calculator-key-1-seat-1"))
    fireEvent.press(view.getByTestId("life-calculator-key-00-seat-1"))
    fireEvent.press(view.getByTestId("life-calculator-key-0-seat-1"))
    expect(view.getByText("− → 0 · + → 1500")).toBeTruthy()
  })

  it("trails the seat's recent Life Point changes under the calculator total, dropping the oldest to fit", () => {
    const ada = asPlayerId("ada")
    const change = (id: string, delta: number): LifeChangedEvent => ({
      type: "life.changed",
      operationId: asOperationId(id),
      gameId: asGameId("game"),
      actorId: asActorId("local"),
      deviceId: asDeviceId("device"),
      clientCreatedAt: 1,
      playerId: ada,
      delta,
    })
    const view = render(
      <LifeLogContext.Provider
        value={{ kind: "local", events: [change("op-1", -2000), change("op-2", 800)] }}
      >
        <ThemeProvider initialContext="dark">
          <LifeCard
            playerId={ada}
            playerName="Ada"
            seatNumber={1}
            life={6800}
            color="#41476E"
            system="ygo"
            onChange={jest.fn()}
          />
        </ThemeProvider>
      </LifeLogContext.Provider>,
    )
    fireEvent.press(view.getByTestId("life-calculator-open-seat-1"))
    const log = view.getByTestId("life-calculator-log-seat-1")
    expect(log).toHaveProp(
      "accessibilityLabel",
      "Ada's life log: 8000, −2000 to 6000, +800 to 6800",
    )
    fireEvent(log, "layout", { nativeEvent: { layout: { width: 120 } } })
    expect(within(log).getByText("…")).toBeTruthy()
    expect(within(log).queryByText("−2000")).toBeNull()
    expect(within(log).getByText("6000")).toBeTruthy()
    expect(within(log).getByText("+800")).toBeTruthy()
    fireEvent(log, "layout", { nativeEvent: { layout: { width: 360 } } })
    expect(within(log).queryByText("…")).toBeNull()
    expect(within(log).getByText("8000")).toBeTruthy()
    expect(within(log).getByText("−2000")).toBeTruthy()
    expect(within(log).queryByText("6800")).toBeNull()
    fireEvent.press(view.getByTestId("life-calculator-key-5-seat-1"))
    expect(within(log).getByText("6800")).toBeTruthy()
    fireEvent(log, "layout", { nativeEvent: { layout: { width: 60 } } })
    expect(within(log).queryByText("+800")).toBeNull()
    expect(within(log).getByText("6800")).toBeTruthy()
  })

  it("shrinks the Yu-Gi-Oh! running change in its glyph to fit beside the total", () => {
    const view = render(yugiohCard(8000))
    fireEvent(view.getByTestId("life-control-zones"), "layout", {
      nativeEvent: { layout: { width: 360, height: 240 } },
    })
    view.rerender(yugiohCard(7000))
    const delta = within(view.getByTestId("life-seat-1--1000")).getByText("−1000")
    const plus = within(view.getByTestId("life-seat-1-1000")).getByText("+")
    expect(StyleSheet.flatten(delta.props.style).fontSize).toBeLessThan(
      StyleSheet.flatten(plus.props.style).fontSize,
    )
  })

  it("removes steppers from a view-only card instead of dimming them", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <LifeCard
          playerName="Grace"
          seatNumber={1}
          life={40}
          color="#41476E"
          ownership="unowned"
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    expect(view.queryByTestId("life-seat-1-1")).toBeNull()
    expect(view.queryByTestId("life-seat-1--1")).toBeNull()
    expect(view.getByTestId("life-total-seat-1")).toBeTruthy()
  })

  it("sizes the pair down with a compact card", () => {
    const heart = MARK_ART_BOUNDS.heart
    const view = render(
      <ThemeProvider initialContext="dark">
        <LifeCard
          playerName="Player 1"
          seatNumber={1}
          life={20}
          color="#B85636"
          compact
          contentRotation={180}
          contentInsets={{ top: 59, bottom: 0, left: 0, right: 0 }}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-card-seat-1"), "layout", {
      nativeEvent: { layout: { width: 390, height: 150 } },
    })
    expect(
      StyleSheet.flatten(
        view.getByTestId("player-mark-seat-1", { includeHiddenElements: true }).props.style,
      ).width,
    ).toBeCloseTo((44 * 24) / (heart.bottom - heart.top))
    expect(StyleSheet.flatten(view.getByTestId("player-name-seat-1").props.style)).toMatchObject({
      fontSize: 16,
    })
  })

  it("locks a card out on commander damage, and a press buzzes and says why", () => {
    const motion = jest.spyOn(reducedMotion, "useReducedMotion").mockReturnValue(false)
    const onChange = jest.fn()
    const view = render(
      <ThemeProvider initialContext="light">
        <LifeCard
          playerName="Ada"
          seatNumber={1}
          life={13}
          color="#41476E"
          out={{ cause: "commanderDamage", amount: 21, reason: "commander damage" }}
          onChange={onChange}
        />
      </ThemeProvider>,
    )
    expect(view.getByTestId("life-eliminated-seat-1")).toBeTruthy()
    const readout = within(view.getByTestId("life-readout-seat-1"))
    expect(readout.getAllByText(/^\d+$/).map((text) => text.props.children)).toEqual(["13", "21"])
    expect(view.getByTestId("life-out-amount-seat-1")).toHaveStyle({ fontSize: 26 })
    const minus = view.getByTestId(lifeControlTestId(1, -1))
    expect(minus).toHaveProp("accessibilityState", { disabled: true })
    expect(minus).toHaveProp("accessibilityHint", "out: commander damage")
    jest.mocked(Haptics.notificationAsync).mockClear()
    act(() => {
      fireEvent.press(minus)
      fireEvent.press(view.getByTestId(lifeControlTestId(1, 1)))
    })
    expect(onChange).not.toHaveBeenCalled()
    expect(Haptics.notificationAsync).toHaveBeenCalledTimes(2)
    expect(view.getByTestId("life-total-seat-1").props.children).toBe("13")
    motion.mockRestore()
  })

  it("keeps commander tokens clear of coin-flip and first-player chips, then restores them once dismissed", () => {
    const seatProps = (chips: NonNullable<LifeCardProps["dice"]>["chips"]) => (
      <ThemeProvider initialContext="dark">
        <LifeCard
          playerId={commanderIds[0]}
          playerName="Player 1"
          seatNumber={1}
          life={41}
          color="#EC297B"
          contentRotation={-90}
          contentInsets={{
            top: 44,
            bottom: 0,
            left: 0,
            right: 0,
            cutout: { edge: "top", side: "right", size: 44 },
          }}
          commanderDamage={commanderDamage({ players: commanderPlayers })}
          seatTable={{
            rules: playTableRules("mtg", "commander"),
            counters: {},
            held: ["monarch"],
            editable: true,
            adjustCounter: jest.fn(),
            takeDesignation: jest.fn(),
            releaseDesignation: jest.fn(),
          }}
          dice={{
            chips,
            onPress: jest.fn(),
            onPressChip: jest.fn(),
            bag: { tools: ["d20", "coin"], rollFor: jest.fn() },
          }}
          onChange={jest.fn()}
        />
      </ThemeProvider>
    )

    const view = render(
      seatProps([
        { kind: "roll", roll: { tool: "coin", value: "Heads" }, seatId: commanderIds[0] },
        { kind: "first" },
      ]),
    )
    fireEvent(view.getByTestId("life-card-seat-1"), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 200, height: 340 } },
    })
    fireEvent(view.getByTestId("life-identity-row-seat-1"), "layout", {
      nativeEvent: { layout: { x: 121, y: 150, width: 98, height: 32 } },
    })
    fireEvent(view.getByTestId("life-identity-seat-1"), "layout", {
      nativeEvent: { layout: { x: 6, y: 0, width: 40, height: 32 } },
    })

    expect(view.getByTestId("first-player-slot-seat-1")).toBeTruthy()
    expect(view.getByTestId("dice-chip-1-first")).toHaveTextContent("1st")
    expect(view.getByTestId("dice-chip-1-first-dismiss")).toBeTruthy()
    expect(view.getByTestId("counter-overflow-seat-1")).toHaveTextContent("+2")

    view.rerender(seatProps([{ kind: "first" }]))
    expect(view.getByTestId("dice-chip-1-first")).toHaveTextContent("1st")
    expect(view.getByTestId("designation-chip-1-monarch")).toBeTruthy()
    expect(view.queryByTestId("counter-overflow-seat-1")).toBeNull()
  })

  it("places a coin chip in the counter row so it steps down from Heads to H to icon to +2 as room narrows", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <LifeCard
          playerId={commanderIds[0]}
          playerName="Ada"
          seatNumber={1}
          life={40}
          color="#EC297B"
          contentRotation={-90}
          commanderDamage={commanderDamage({ players: commanderPlayers })}
          seatTable={{
            rules: playTableRules("mtg", "commander"),
            counters: {},
            held: ["monarch"],
            editable: true,
            adjustCounter: jest.fn(),
            takeDesignation: jest.fn(),
            releaseDesignation: jest.fn(),
          }}
          dice={{
            chips: [
              { kind: "roll", roll: { tool: "coin", value: "Heads" }, seatId: commanderIds[0] },
            ],
            onPress: jest.fn(),
            onPressChip: jest.fn(),
            bag: { tools: ["d20", "coin"], rollFor: jest.fn() },
          }}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent(view.getByTestId("life-card-seat-1"), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 200, height: 420 } },
    })
    fireEvent(view.getByTestId("life-identity-row-seat-1"), "layout", {
      nativeEvent: { layout: { x: 110, y: 150, width: 200, height: 32 } },
    })
    fireEvent(view.getByTestId("roll-measure-full-1", { includeHiddenElements: true }), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 90, height: 32 } },
    })
    fireEvent(view.getByTestId("roll-measure-short-1", { includeHiddenElements: true }), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 48, height: 32 } },
    })
    fireEvent(view.getByTestId("roll-measure-icon-1", { includeHiddenElements: true }), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 32, height: 32 } },
    })

    fireEvent(view.getByTestId("life-identity-seat-1"), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 0, height: 32 } },
    })
    expect(view.getByTestId("designation-chip-1-monarch")).toBeTruthy()
    expect(view.getByTestId("dice-chip-1-coin")).toHaveTextContent("Heads")

    fireEvent(view.getByTestId("life-identity-seat-1"), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 80, height: 32 } },
    })
    expect(view.getByTestId("designation-chip-1-monarch")).toBeTruthy()
    expect(view.getByTestId("dice-chip-1-coin")).toHaveTextContent("H")

    fireEvent(view.getByTestId("life-identity-seat-1"), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 120, height: 32 } },
    })
    expect(view.getByTestId("designation-chip-1-monarch")).toBeTruthy()
    expect(view.getByTestId("dice-chip-1-coin")).toHaveTextContent("")

    fireEvent(view.getByTestId("life-identity-seat-1"), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 180, height: 32 } },
    })
    expect(view.getByTestId("counter-overflow-seat-1")).toHaveTextContent("+2")
  })

  it("keeps the first-player badge clear of the counter row when a reused seat switches players", () => {
    const seat = (playerId: string) => (
      <ThemeProvider initialContext="dark">
        <LifeCard
          playerId={playerId}
          playerName="Ada"
          seatNumber={1}
          life={40}
          color="#EC297B"
          contentRotation={-90}
          commanderDamage={commanderDamage({ players: commanderPlayers })}
          seatTable={{
            rules: playTableRules("mtg", "commander"),
            counters: {},
            held: ["monarch"],
            editable: true,
            adjustCounter: jest.fn(),
            takeDesignation: jest.fn(),
            releaseDesignation: jest.fn(),
          }}
          dice={{
            chips: [{ kind: "first" }],
            onPress: jest.fn(),
            onPressChip: jest.fn(),
            bag: { tools: ["d20", "coin"], rollFor: jest.fn() },
          }}
          onChange={jest.fn()}
        />
      </ThemeProvider>
    )
    const view = render(seat("game-1-seat-1"))
    fireEvent(view.getByTestId("life-card-seat-1"), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 200, height: 340 } },
    })
    fireEvent(view.getByTestId("life-identity-row-seat-1"), "layout", {
      nativeEvent: { layout: { x: 70, y: 150, width: 200, height: 32 } },
    })
    fireEvent(view.getByTestId("life-identity-seat-1"), "layout", {
      nativeEvent: { layout: { x: 54, y: 0, width: 40, height: 32 } },
    })
    expect(view.getByTestId("dice-chip-1-first")).toBeTruthy()
    expect(view.getByTestId("designation-chip-1-monarch")).toBeTruthy()

    view.rerender(seat("game-2-seat-1"))
    expect(view.getByTestId("dice-chip-1-first")).toBeTruthy()
    expect(view.getByTestId("designation-chip-1-monarch")).toBeTruthy()
  })

  it("raises life controls above the readout while a commander sword is planted", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <LifeCard
          playerId={commanderIds[0]}
          playerName="Ada"
          seatNumber={1}
          life={40}
          color="#E5484D"
          commanderDamage={commanderDamage({
            players: commanderPlayers,
            plantedAttack: {
              attackerColor: "#7F56D9",
              power: 1,
              flying: false,
              onHit: jest.fn(),
              onDismiss: jest.fn(),
            },
          })}
          onChange={jest.fn()}
        />
      </ThemeProvider>,
    )
    let node = view.getByTestId("life-control-zones").parent
    while (node && StyleSheet.flatten(node.props.style)?.zIndex === undefined) {
      node = node.parent
    }
    expect(StyleSheet.flatten(node?.props.style)).toMatchObject({ zIndex: 3 })
  })
})
